import { useCallback, useEffect, useRef, useState } from 'react';
import { invoiceToastMessage } from '../utils/invoiceToast';
import { Lock } from 'lucide-react';
import ConfirmDialog from './ConfirmDialog';
import ModalCloseButton from './ModalCloseButton';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { FieldError, LineFieldErrors, useFormFieldErrors } from '../hooks/useFormFieldErrors';
import api, { getApiErrorMessage } from '../api/client';
import type { InvoiceCreate, Invoice, Ledger, Product, TaxWithholdingSection } from '../types/api';
import { useFY } from '../context/FYContext';
import FYDateWarning from './FYDateWarning';
import TaxInclusiveToggle from './TaxInclusiveToggle';
import formatCurrency from '../utils/formatting';
import { computeInvoiceTotals, computeLineTotal, priceColumnLabel, priceIncludesGstExample, type InvoiceTotalLine } from '../utils/invoiceTotals';
import { toIsoDate } from '../utils/dateRanges';
import { formatInvoiceDateLabel, resolveDueDate, type DueDateMode } from '../utils/invoiceDueDate.ts';
import { formatInvoiceTaxBreakdown, isInterstateSupply } from '../utils/invoiceTax';
import { LAST_BILL_PLACE_OF_SUPPLY_HINT, isInterstatePlaceOfSupply, lastPlaceOfSupplyLookups, looksUpLastPlaceOfSupply, resolvePlaceOfSupply, showsLastBillHint, type PlaceOfSupplyChoice } from '../utils/gstStates';
import PlaceOfSupplyField from './PlaceOfSupplyField';
import { invoiceDraftSnapshot, shouldRetakePristine } from '../utils/invoiceDraft';
import ProductCombobox from './ProductCombobox';
import LedgerCombobox from './LedgerCombobox';
import { withLedger } from '../utils/typedLedgerMatch';
import { readStockShortage, type StockShortage } from '../features/invoices/stockShortage';
import SerialChips from '../pages/invoices/components/SerialChips';
import TcsFields from '../pages/invoices/components/TcsFields';
import { fetchLastSalesBill, fetchTcsSections } from '../features/invoices/api';
import { autoPickedPrice, lineUnpicked, pickReturned, type DroppedPick } from '../pages/invoices/typedItem';
import { EMPTY_TCS_FORM, buildTcsPayload, findTcsSection, reconcileTcsSection, tcsTotalsInput, type TcsFormState } from '../pages/invoices/tcsForm';
import { reportUnsavedBill } from '../lib/pageCompany';

type ModalInvoiceFormItem = {
  id: number;
  productId: string;
  quantity: string;
  unit_price: string;
  description: string;
  discount_type: string;
  discount_value: string;
  /** Serial / IMEI numbers on this line. Empty for products that are fungible. */
  serials: string[];
  /** The item typed over on this line and its serials, until an item is picked again (#1374). */
  droppedPick?: DroppedPick;
};

function createItem(id: number, productId = '', unitPrice = ''): ModalInvoiceFormItem {
  return { id, productId, quantity: '1', unit_price: unitPrice, description: '', discount_type: '', discount_value: '', serials: [] };
}

type CreateInvoiceModalProps = {
  /** Pre-selected ledger ID (used when opened from ledger view) */
  preselectedLedgerId?: number;
  /** The pre-selected ledger itself: the list loads only 500, and this one may be past them (#1351). */
  preselectedLedger?: Ledger | null;
  /** Pre-selected voucher type */
  preselectedVoucherType?: 'sales' | 'purchase';
  onClose: () => void;
  /** Called after a successful invoice creation with message, optional FY warning, and created invoice */
  onCreated: (message: string, warningMessage: string | undefined, invoice: Invoice) => void;
  onError: (message: string) => void;
};

export default function CreateInvoiceModal({
  preselectedLedgerId,
  preselectedLedger,
  preselectedVoucherType,
  onClose,
  onCreated,
  onError,
}: CreateInvoiceModalProps) {
  const { activeFY } = useFY();
  const [products, setProducts] = useState<Product[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [selectedLedgerId, setSelectedLedgerId] = useState(preselectedLedgerId ? String(preselectedLedgerId) : '');
  const [voucherType, setVoucherType] = useState<'sales' | 'purchase'>(preselectedVoucherType || 'sales');
  const [taxInclusive, setTaxInclusive] = useState(false);
  const [invoiceDate, setInvoiceDate] = useState(toIsoDate(new Date()));
  const [dueDateMode, setDueDateMode] = useState<DueDateMode>('none');
  const [dueDate, setDueDate] = useState('');
  const [dueDateDays, setDueDateDays] = useState('');
  const [referenceNotes, setReferenceNotes] = useState('');
  const [placeOfSupplyChoice, setPlaceOfSupplyChoice] = useState<PlaceOfSupplyChoice | null>(null);
  /* The place of supply taken from the customer's last sales bill (#1524), for a
     customer with no GSTIN. It is set as placeOfSupplyChoice too; this copy says
     where it came from, so the hint shows until the user picks a state. */
  const [lastBillPlace, setLastBillPlace] = useState<PlaceOfSupplyChoice | null>(null);
  const lastPlaceLookupsRef = useRef(lastPlaceOfSupplyLookups());
  const placeOfSupplyChoiceRef = useRef(placeOfSupplyChoice);
  useEffect(() => {
    placeOfSupplyChoiceRef.current = placeOfSupplyChoice;
  }, [placeOfSupplyChoice]);
  const [items, setItems] = useState<ModalInvoiceFormItem[]>([createItem(1)]);
  const [nextItemId, setNextItemId] = useState(2);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [stockShortage, setStockShortage] = useState<StockShortage | null>(null);
  const [currencyCode, setCurrencyCode] = useState('INR');
  const [companyGst, setCompanyGst] = useState<string | null>(null);
  const [pristineSnapshot, setPristineSnapshot] = useState<string | null>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  /* TCS (#769), as on the full invoice form. Only for sales, only when the company has it on. */
  const [enableTcs, setEnableTcs] = useState(false);
  const [tcsForm, setTcsForm] = useState<TcsFormState>(EMPTY_TCS_FORM);
  const [tcsSections, setTcsSections] = useState<TaxWithholdingSection[] | undefined>(undefined);
  const [tcsNotice, setTcsNotice] = useState('');
  const fieldErrors = useFormFieldErrors();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const [productsRes, ledgersRes, companyRes] = await Promise.all([
          api.get<{ items: Product[] }>('/products/', { params: { page_size: 500 } }),
          api.get<{ items: Ledger[] }>('/ledgers/', { params: { page_size: 500 } }),
          api.get<{ currency_code: string | null; gst: string | null; enable_tcs?: boolean }>('/company/'),
        ]);
        if (cancelled) return;
        setProducts(productsRes.data.items);
        /* The customer this window opened for may be past the first 500: keep it so its GSTIN sets the place of supply (#1351). */
        setLedgers(withLedger(ledgersRes.data.items, preselectedLedger));
        setCurrencyCode(companyRes.data.currency_code || 'INR');
        setCompanyGst(companyRes.data.gst || null);
        setEnableTcs(companyRes.data.enable_tcs === true);

      } catch (err) {
        onError(getApiErrorMessage(err, 'Unable to load form data'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const selectedLedger = ledgers.find((ledger) => ledger.id === Number(selectedLedgerId));
  const placeOfSupply = resolvePlaceOfSupply(placeOfSupplyChoice, selectedLedgerId, companyGst, selectedLedger?.gst);
  const lastPlaceLookupWanted = looksUpLastPlaceOfSupply({
    voucherType,
    /* This window only creates; a saved bill is edited on the full invoice form. */
    editing: false,
    companyGst,
    ledgerId: selectedLedgerId,
    ledgerGst: selectedLedger ? (selectedLedger.gst ?? null) : undefined,
    choice: placeOfSupplyChoice,
  });
  /* A customer with no GSTIN starts at the place of supply of their last sales
     bill (#1524), the same as the main invoice form (#1463). A hand pick, or a
     customer change, cancels a lookup still running; a failed one changes nothing. */
  useEffect(() => {
    const lookups = lastPlaceLookupsRef.current;
    if (!lastPlaceLookupWanted) return undefined;
    void lookups.run({
      ledgerId: selectedLedgerId,
      companyGst,
      fetchBills: fetchLastSalesBill,
      currentChoice: () => placeOfSupplyChoiceRef.current,
      apply: (choice) => {
        /* Against the state as queued, not the ref: a place of supply another
           effect has not copied yet must not be overwritten by the prefill. */
        setPlaceOfSupplyChoice((cur) => (cur && cur.ledgerId === choice.ledgerId ? cur : choice));
        setLastBillPlace(choice);
        /* The prefill is not an edit: on a form still the loaded one, retake the
           pristine snapshot so the untouched window does not warn about unsaved
           changes (and does not flag the tab as holding one, #1313). A form the
           user has typed into keeps it, so the retake cannot hide a real edit. */
        setPristineSnapshot((cur) =>
          shouldRetakePristine(cur, pristineAtLoadRef.current, draftSnapshotRef.current) ? null : cur,
        );
      },
    });
    return () => lookups.cancel();
  }, [lastPlaceLookupWanted, selectedLedgerId, companyGst]);
  const composerInterstateSupply = voucherType === 'sales' && placeOfSupply
    ? isInterstatePlaceOfSupply(placeOfSupply, companyGst)
    : isInterstateSupply(companyGst, selectedLedger?.gst);

  const firstItem = items[0];
  const firstProduct = products.find((p) => p.id === Number(firstItem?.productId));
  const firstLineGstExample = priceIncludesGstExample({
    unitPrice: firstItem?.unit_price ? Number(firstItem.unit_price) : (firstProduct?.price || 0),
    gstRate: firstProduct?.gst_rate || 0,
    taxInclusive,
    interstateSupply: composerInterstateSupply,
    format: (value) => formatCurrency(value, currencyCode),
  });

  const totalLines = items.flatMap((item): InvoiceTotalLine[] => {
    const product = products.find((p) => p.id === Number(item.productId));
    if (!product) return [];
    return [{
      quantity: product.track_serials ? item.serials.length : Number(item.quantity),
      unitPrice: item.unit_price ? Number(item.unit_price) : product.price || 0,
      gstRate: product.gst_rate || 0,
      discountType: item.discount_type,
      discountValue: Number(item.discount_value),
    }];
  });
  const tcsVisible = enableTcs && voucherType === 'sales';
  useEffect(() => {
    if (!tcsVisible || !invoiceDate) return undefined;
    let cancelled = false;
    setTcsSections(undefined);
    fetchTcsSections(invoiceDate)
      .then((sections) => { if (!cancelled) setTcsSections(sections); })
      .catch(() => { /* The section list stays empty; the invoice can still be saved without TCS. */ });
    return () => { cancelled = true; };
  }, [tcsVisible, invoiceDate]);
  /* A section chosen for one date may not be in force on another. */
  useEffect(() => {
    if (!tcsSections) return;
    const result = reconcileTcsSection(tcsForm, tcsSections);
    if (result.cleared) {
      setTcsForm(result.form);
      setTcsNotice('That TCS section is not in force on this date, so it was cleared. Choose another if TCS applies.');
    }
  }, [tcsSections, tcsForm]);
  const tcsSection = tcsVisible ? findTcsSection(tcsForm, tcsSections) : null;
  const { total: totalAmount, tcsAmount: tcsPreviewAmount } = computeInvoiceTotals(totalLines, {
    taxInclusive, interstateSupply: composerInterstateSupply,
    tcs: tcsSection ? tcsTotalsInput(tcsForm, tcsSection, selectedLedger) : null,
  });

  function addItem() {
    setItems((c) => [...c, createItem(nextItemId)]);
    setNextItemId((c) => c + 1);
  }

  function removeItem(id: number) {
    setItems((c) => (c.length === 1 ? c : c.filter((i) => i.id !== id)));
  }

  function updateItem(id: number, key: 'productId' | 'quantity' | 'unit_price' | 'description' | 'discount_type' | 'discount_value', value: string) {
    // Serials belong to the product that was on the line, not to its successor.
    setItems((c) => c.map((i) => (i.id === id ? { ...i, [key]: value, ...(key === 'productId' ? { serials: [] } : {}) } : i)));
  }

  /**
   * An item put on a line. Picked from the list it takes the catalogue price;
   * picked by the box (Escape, or a name typed and left), a typed price stays.
   * Serials belong to the item that was on the line, except the ones of an item
   * typed over and now back (#1374).
   */
  function pickItem(id: number, product: Product, how: 'list' | 'typed') {
    setItems((c) => c.map((i) => (i.id === id
      ? {
        ...i,
        productId: String(product.id),
        unit_price: how === 'typed' ? autoPickedPrice(i.unit_price, product.price) : String(product.price),
        serials: [],
        ...pickReturned(i, String(product.id)),
      }
      : i)));
  }

  /** Typed over the picked item (#1374): no item on the line, not the old item's price, serials kept aside. */
  function unpickItem(id: number, previous: Product | null) {
    setItems((c) => c.map((i) => (i.id === id ? lineUnpicked(i, previous?.price) : i)));
  }

  function setLineSerials(id: number, serials: string[]) {
    setItems((c) => c.map((i) => (i.id === id ? { ...i, serials } : i)));
  }

  const resolvedDueDate = resolveDueDate({
    mode: dueDateMode,
    invoiceDate,
    exactDate: dueDate,
    daysFromInvoice: dueDateDays,
  });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStockShortage(null);
    /* A tracked line with no serials is worth nothing and the backend refuses it.
       The serial box has no `required` of its own; the line already says what is missing. */
    const missingSerials = items.find(
      (item) => products.find((p) => p.id === Number(item.productId))?.track_serials && item.serials.length === 0,
    );
    if (missingSerials) {
      const input = document.getElementById(`modal-inv-line-${missingSerials.id}-serial-input`);
      input?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      input?.focus({ preventScroll: true });
      return;
    }
    try {
      setSubmitting(true);
      const payload: InvoiceCreate = {
        ledger_id: Number(selectedLedgerId),
        voucher_type: voucherType,
        invoice_date: invoiceDate,
        due_date: resolvedDueDate ?? invoiceDate,
        reference_notes: voucherType === 'sales' ? (referenceNotes.trim() || null) : null,
        tax_inclusive: taxInclusive,
        place_of_supply: voucherType === 'sales' ? (placeOfSupply || null) : null,
        // No keys at all unless TCS is in play, so the payload is as before for everyone else.
        ...(tcsVisible ? buildTcsPayload(tcsForm, tcsSection, selectedLedger, false) : {}),
        items: items.map((item) => {
          const product = products.find((p) => p.id === Number(item.productId));
          return {
            product_id: Number(item.productId),
            quantity: product?.track_serials ? item.serials.length : Number(item.quantity),
            unit_price: item.unit_price ? Number(item.unit_price) : undefined,
            description: item.description || undefined,
            discount_type: (item.discount_type || null) as 'percentage' | 'net' | null,
            discount_value: item.discount_value ? Number(item.discount_value) : null,
            serial_numbers: item.serials.length > 0 ? item.serials : undefined,
          };
        }),
      };
      const res = await api.post<Invoice>('/invoices/', payload);
      const msg = invoiceToastMessage({
        action: 'create',
        voucherType,
        number: res.data.invoice_number,
        lines: payload.items,
        products,
      });
      const warningMsg =
        res.data.warnings?.includes('invoice_date_outside_fy') && activeFY
          ? `⚠️ This date is outside the active financial year (${activeFY.label}). The invoice was still created.`
          : undefined;
      onCreated(msg, warningMsg, res.data);
    } catch (err) {
      setStockShortage(readStockShortage(err));
      onError(getApiErrorMessage(err, 'Unable to create invoice'));
    } finally {
      setSubmitting(false);
    }
  }

  const draftSnapshot = invoiceDraftSnapshot({
    ledgerId: selectedLedgerId,
    voucherType,
    taxInclusive,
    invoiceDate,
    dueDateMode,
    dueDate,
    dueDateDays,
    referenceNotes,
    placeOfSupplyChoice: placeOfSupplyChoice?.code ?? '',
    tcsForm,
    items,
  });

  // The pristine form is the one the load leaves behind, with the first ledger
  // and product already filled in, so those defaults don't count as edits.
  const pristineAtLoadRef = useRef<string | null>(null);
  // The form as it stands now, so a prefill landing mid-edit can tell whether
  // it is still looking at the loaded one.
  const draftSnapshotRef = useRef<string | null>(null);
  useEffect(() => {
    draftSnapshotRef.current = draftSnapshot;
  }, [draftSnapshot]);
  useEffect(() => {
    if (!loading && pristineSnapshot === null) {
      // Kept apart so a late last-bill prefill can tell an untouched form from an edited one.
      pristineAtLoadRef.current = draftSnapshot;
      setPristineSnapshot(draftSnapshot);
    }
  }, [loading, pristineSnapshot, draftSnapshot]);

  const isDirty = pristineSnapshot !== null && draftSnapshot !== pristineSnapshot;
  // Read by the dialog another tab's company switch opens (#1313).
  useEffect(() => {
    reportUnsavedBill('create-invoice-modal', isDirty);
    return () => reportUnsavedBill('create-invoice-modal', false);
  }, [isDirty]);

  /* Every way out of the modal (backdrop, Escape, Close, Cancel) comes through
     here, so an edited invoice is never thrown away by a stray click. A
     successful save closes through onCreated and is not asked about. */
  const requestClose = useCallback(() => {
    if (isDirty) setConfirmingDiscard(true);
    else onClose();
  }, [isDirty, onClose]);

  // The confirm dialog closes itself on Escape; without this guard the same
  // keypress would also reach the modal behind it.
  useEscapeClose(useCallback(() => {
    if (!confirmingDiscard) requestClose();
  }, [confirmingDiscard, requestClose]));

  return (
    <>
      <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="create-invoice-modal-title" onClick={requestClose}>
        <div className="modal-panel modal-panel--invoice-preview" onClick={(e) => e.stopPropagation()}>
          <div className="panel__header">
            <div>
              <p className="eyebrow">Quick create</p>
              <h2 id="create-invoice-modal-title" className="nav-panel__title">Create invoice</h2>
            </div>
            <div className="button-row">
              <div className="status-chip">Total {formatCurrency(totalAmount, currencyCode)}</div>
              <ModalCloseButton onClick={requestClose} label="Close create invoice" />
            </div>
          </div>

          {loading ? (
            <div className="empty-state">Loading form data...</div>
          ) : (
            <form className="stack" onSubmit={(e) => void handleSubmit(e)} onInvalidCapture={fieldErrors.onInvalidCapture}>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="modal-inv-voucher-type">Voucher type</label>
                  <select
                    id="modal-inv-voucher-type"
                    className="select"
                    value={voucherType}
                    onChange={(e) => setVoucherType(e.target.value as 'sales' | 'purchase')}
                  >
                    <option value="sales">Sales</option>
                    <option value="purchase">Purchase</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="modal-inv-ledger">Ledger</label>
                  <LedgerCombobox
                    id="modal-inv-ledger"
                    ledgers={ledgers}
                    value={selectedLedgerId}
                    onChange={(ledgerId, ledger) => {
                      /* A customer found by search is not in the loaded 500: keep it so its GSTIN sets the place of supply (#1351). */
                      setLedgers((current) => withLedger(current, ledger));
                      setSelectedLedgerId(ledgerId);
                    }}
                    required
                    disabled={!!preselectedLedgerId}
                  />
                  <FieldError id="modal-inv-ledger" errors={fieldErrors.errors} />
                </div>

                {voucherType === 'sales' && companyGst?.trim() ? (
                  <PlaceOfSupplyField
                    id="modal-inv-place-of-supply"
                    value={placeOfSupply}
                    onChange={(code) => {
                      // A state picked by hand: no lookup still running may replace it, and the hint goes.
                      placeOfSupplyChoiceRef.current = { ledgerId: selectedLedgerId, code };
                      setPlaceOfSupplyChoice({ ledgerId: selectedLedgerId, code });
                    }}
                    hint={showsLastBillHint(lastBillPlace, placeOfSupplyChoice, selectedLedgerId) ? LAST_BILL_PLACE_OF_SUPPLY_HINT : null}
                  />
                ) : null}

                <div className="field">
                  <label htmlFor="modal-inv-date">Invoice date</label>
                  <input
                    id="modal-inv-date"
                    className="input"
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    required
                  />
                  <FieldError id="modal-inv-date" errors={fieldErrors.errors} />
                  <FYDateWarning date={invoiceDate} outcome="The invoice will still be created." />
                </div>

                <div className="field">
                  <label htmlFor="modal-inv-due-mode">Due date</label>
                  <select
                    id="modal-inv-due-mode"
                    className="select"
                    value={dueDateMode}
                    onChange={(e) => setDueDateMode(e.target.value as DueDateMode)}
                  >
                    <option value="none">Due on the invoice date</option>
                    <option value="exact">Choose exact date</option>
                    <option value="days">Set days from invoice date</option>
                  </select>
                </div>

                {dueDateMode === 'exact' ? (
                  <div className="field">
                    <label htmlFor="modal-inv-due-date">Exact due date</label>
                    <input
                      id="modal-inv-due-date"
                      className="input"
                      type="date"
                      value={dueDate}
                      min={invoiceDate || undefined}
                      onChange={(e) => setDueDate(e.target.value)}
                    />
                  </div>
                ) : null}

                {dueDateMode === 'days' ? (
                  <div className="field">
                    <label htmlFor="modal-inv-due-days">Days from invoice date</label>
                    <input
                      id="modal-inv-due-days"
                      className="input"
                      type="number"
                      min="0"
                      max="9999"
                      step="1"
                      value={dueDateDays}
                      onChange={(e) => setDueDateDays(e.target.value)}
                      placeholder="0"
                    />
                  </div>
                ) : null}

                {voucherType === 'sales' ? (
                  <div className="field" style={{ gridColumn: '1 / -1' }}>
                    <label htmlFor="modal-inv-reference-notes">Reference Notes</label>
                    <input
                      id="modal-inv-reference-notes"
                      className="input"
                      type="text"
                      value={referenceNotes}
                      onChange={(e) => setReferenceNotes(e.target.value)}
                      placeholder="PO number or customer reference"
                    />
                  </div>
                ) : null}

                {tcsVisible ? (
                  <TcsFields
                    idPrefix="modal-inv"
                    form={tcsForm}
                    onChange={(next) => { setTcsNotice(''); setTcsForm(next); }}
                    sections={tcsSections}
                    section={tcsSection}
                    buyer={selectedLedger}
                    previewAmount={tcsPreviewAmount}
                    currencyCode={currencyCode}
                    notice={tcsNotice}
                    invoiceValue={totalAmount - (tcsPreviewAmount ?? 0)}
                  />
                ) : null}
              </div>

              {dueDateMode !== 'none' ? (
                <p className="muted-text" style={{ margin: 0 }}>
                  {resolvedDueDate
                    ? `Resolved due date: ${formatInvoiceDateLabel(resolvedDueDate)}`
                    : 'Select a valid due date or enter the number of days from the invoice date.'}
                </p>
              ) : null}

              <TaxInclusiveToggle
                id="modal-inv-tax-inclusive"
                checked={taxInclusive}
                onChange={setTaxInclusive}
                example={firstLineGstExample}
              />

              <div className="stack">
                {items.map((item, index) => {
                  const selectedProduct = products.find((p) => p.id === Number(item.productId));
                  const selectedUnit = selectedProduct?.unit || 'Pieces';
                  const allowDecimalQuantity = Boolean(selectedProduct?.allow_decimal);
                  const tracked = Boolean(selectedProduct?.track_serials);
                  const quantityValue = tracked ? String(item.serials.length) : item.quantity;
                  const unitPrice = item.unit_price ? Number(item.unit_price) : (selectedProduct?.price || 0);
                  const gstRate = selectedProduct?.gst_rate || 0;
                  const { lineTotal, taxAmount } = computeLineTotal({
                    unitPrice,
                    quantity: Number(quantityValue || 0),
                    gstRate,
                    taxInclusive,
                    discountType: item.discount_type,
                    discountValue: Number(item.discount_value),
                    interstateSupply: composerInterstateSupply,
                  });

                  return (
                    <div key={item.id} className="line-item">
                      <div className="field">
                        <label htmlFor={`modal-inv-product-${item.id}`}>Line {index + 1}</label>
                        <ProductCombobox
                          id={`modal-inv-product-${item.id}`}
                          products={products}
                          value={item.productId}
                          onChange={(_productId, newProduct, how) => pickItem(item.id, newProduct, how)}
                          onUnpick={(previous) => unpickItem(item.id, previous)}
                          required
                        />
                      </div>

                      <div className="field">
                        <label htmlFor={`modal-inv-qty-${item.id}`}>
                          Qty ({selectedUnit})
                          {tracked ? <Lock size={11} className="field__lock" aria-hidden="true" /> : null}
                        </label>
                        <input
                          id={`modal-inv-qty-${item.id}`}
                          className="input"
                          type="number"
                          min={allowDecimalQuantity ? '0.001' : '1'}
                          step={allowDecimalQuantity ? '0.001' : '1'}
                          value={quantityValue}
                          disabled={tracked}
                          title={tracked ? 'Quantity follows the serial numbers' : undefined}
                          onChange={(e) => updateItem(item.id, 'quantity', e.target.value)}
                          required
                        />
                      </div>

                      <div className="field">
                        <label htmlFor={`modal-inv-price-${item.id}`}>{priceColumnLabel(taxInclusive)}</label>
                        <input
                          id={`modal-inv-price-${item.id}`}
                          className="input"
                          type="number"
                          step="0.01"
                          min="0"
                          value={item.unit_price}
                          onChange={(e) => updateItem(item.id, 'unit_price', e.target.value)}
                          placeholder={selectedProduct ? String(selectedProduct.price) : '0.00'}
                        />
                      </div>

                      <div className="line-item__price">
                        {formatCurrency(lineTotal, currencyCode)}
                        <div className="table-subtext">
                          {formatInvoiceTaxBreakdown({
                            gstRate,
                            taxAmount,
                            currencyCode,
                            interstateSupply: composerInterstateSupply,
                          })}
                        </div>
                      </div>
                      <button type="button" className="button button--danger" onClick={() => removeItem(item.id)} title={`Remove line item ${index + 1}`} aria-label={`Remove line item ${index + 1}`}>Remove</button>
                      <LineFieldErrors
                        errors={fieldErrors.errors}
                        fields={[
                          { id: `modal-inv-product-${item.id}`, label: 'Product' },
                          { id: `modal-inv-qty-${item.id}`, label: 'Qty' },
                        ]}
                      />
                        {tracked ? (
                          <div className="field field--full serial-line">
                            <SerialChips
                              value={item.serials}
                              onChange={(serials) => setLineSerials(item.id, serials)}
                              productId={Number(item.productId) || null}
                              mode={voucherType === 'purchase' ? 'purchase' : 'sales'}
                              idPrefix={`modal-inv-line-${item.id}`}
                            />
                            {item.serials.length === 0 ? (
                              <p className="serial-line__message">
                                This product is serial tracked — add at least one serial before saving.
                              </p>
                            ) : null}
                          </div>
                        ) : null}
                        <div className="field field--full">
                          <label htmlFor={`modal-inv-description-${item.id}`}>Description (optional)</label>
                          <textarea
                            id={`modal-inv-description-${item.id}`}
                            className="input"
                            rows={1}
                            value={item.description}
                            onChange={(e) => updateItem(item.id, 'description', e.target.value)}
                            placeholder="Serial number, batch code, or item notes"
                          />
                        </div>
                    </div>
                  );
                })}
              </div>

              {stockShortage ? (
                <div className="form-error stock-shortage" role="alert" data-testid="stock-shortage">
                  <p style={{ margin: 0 }}>
                    Only {stockShortage.available} of {stockShortage.productName} in stock, and this invoice needs {stockShortage.required}.
                  </p>
                  <p style={{ margin: '4px 0 0' }}>
                    <a href="/catalogue" target="_blank" rel="noopener" style={{ color: 'var(--accent)', textDecoration: 'underline' }}>
                      Open catalogue to add stock
                    </a>
                    . Then come back here and press Create invoice again; your form stays as it is.
                  </p>
                </div>
              ) : null}

              <div className="button-row">
                <button type="button" className="button button--ghost" onClick={addItem} disabled={products.length === 0} title="Add line item" aria-label="Add line item">
                  Add line item
                </button>
                <button type="button" className="button button--secondary" onClick={requestClose} title="Cancel invoice creation" aria-label="Cancel invoice creation">Cancel</button>
                <button className="button button--primary" disabled={submitting} title="Create invoice" aria-label="Create invoice">
                  {submitting ? 'Creating invoice...' : 'Create invoice'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {confirmingDiscard ? (
        <ConfirmDialog
          title="Discard this invoice?"
          message="Your changes will be lost."
          confirmText="Discard"
          cancelText="Keep editing"
          danger
          onConfirm={onClose}
          onCancel={() => setConfirmingDiscard(false)}
        />
      ) : null}
    </>
  );
}
