import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import api, { getApiErrorMessage } from '../api/client';
import type { CompanyProfile } from '../types/api';
import { useAuth } from '../context/AuthContext';
import { useFY } from '../context/FYContext';
import ScopeBar, { Metric } from '../components/ScopeBar';
import DateRangePresets from '../components/DateRangePresets';
import EmptyState from '../components/EmptyState';
import Pagination from '../components/Pagination';
import ReceiptModal from '../components/ReceiptModal';
import StatusToasts from '../components/StatusToasts';
import useMediaQuery, { NARROW_QUERY } from '../hooks/useMediaQuery';
import formatCurrency, { formatDate, plural } from '../utils/formatting';
import type { DateRange } from '../utils/dateRanges';
import {
  BILLS_PAGE_SIZE,
  NO_SALES_PERSON,
  billsTitle,
  buildSalesReportParams,
  canRecordPayments,
  fetchPersonBills,
  fetchReportSalesPersons,
  fetchSalesSummary,
  noBillsMessage,
  orderSummaryRows,
  parseSalesReportFilters,
  paymentStatusChip,
  personLabel,
  isReversedRange,
  REVERSED_RANGE_MESSAGE,
  CREDIT_TDS_HINT,
  rangeLabel,
  salesPersonFilterOptions,
  salesReportPresets,
  salesReportQueryKeys,
  showPaymentReceived,
  type PersonBill,
  type PersonFilter,
  type SalesPersonsSetting,
  type SalesSummaryRow,
  type SalesTotals,
} from '../features/salesPersons/report';

export const SALES_PERSONS_SETTINGS_PATH = '/settings/sales-persons';

const SUMMARY_HINT =
  'Active sales bills by bill date. Cancelled bills and purchases are left out. “No sales person” is bills with no name on them, such as bills made before you turned this on.';
const PAYMENTS_HINT =
  'Payments come from each customer’s ledger. “Payment received” records a normal payment, so the customer’s ledger shows it too.';

function billHref(invoiceId: number) {
  return `/invoices-view?invoice_id=${invoiceId}`;
}

function rowLabel(row: SalesSummaryRow) {
  if (row.sales_person_id === null) return <span className="muted-text">{NO_SALES_PERSON}</span>;
  return (
    <>
      <strong>{row.name}</strong>
      {row.is_active === false ? <span className="muted-text"> (removed)</span> : null}
    </>
  );
}

/** All sales persons: one row each, the no-sales-person row, then the total. */
export function SalesSummaryTable({
  rows,
  totals,
  currencyCode,
  narrow,
  onSeeBills,
}: {
  rows: SalesSummaryRow[];
  totals: SalesTotals;
  currencyCode: string;
  narrow: boolean;
  onSeeBills: (person: 'none' | number) => void;
}) {
  const money = (value: number) => formatCurrency(value, currencyCode);
  const ordered = orderSummaryRows(rows);
  const target = (row: SalesSummaryRow) => row.sales_person_id ?? 'none';

  if (narrow) {
    return (
      <div className="sales-person-cards">
        {ordered.map((row) => (
          <div key={row.sales_person_id ?? 'none'} className="sales-person-card">
            <div className="sales-person-card__top">
              <span className="sales-person-card__name">{rowLabel(row)}</span>
              <span className="table-subtext">{plural(row.bills, 'bill')}</span>
            </div>
            <div className="sales-person-card__bottom">
              <div className="sales-person-card__figures">
                <span className="sales-person-card__due">{money(row.balance)} due</span>
                <span className="table-subtext">Billed {money(row.billed)} · {money(row.received)} received</span>
              </div>
              <button type="button" className="button button--ghost button--small" onClick={() => onSeeBills(target(row))}>
                See bills
              </button>
            </div>
          </div>
        ))}
        <div className="sales-person-card sales-person-card--total">
          <div className="sales-person-card__top">
            <strong>Total</strong>
            <span className="table-subtext">{plural(totals.bills, 'bill')}</span>
          </div>
          <span className="sales-person-card__due">{money(totals.balance)} due</span>
          <span className="table-subtext">Billed {money(totals.billed)} · {money(totals.received)} received</span>
        </div>
      </div>
    );
  }

  return (
    <div className="invoice-feed-table-wrap">
      <table className="invoice-feed-table sales-person-table">
        <thead>
          <tr>
            <th>Sales person</th>
            <th className="sales-person-table__num">Bills</th>
            <th className="sales-person-table__num">Billed</th>
            <th className="sales-person-table__num">Received</th>
            <th className="sales-person-table__num">Still due</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {ordered.map((row) => (
            <tr key={row.sales_person_id ?? 'none'}>
              <td>{rowLabel(row)}</td>
              <td className="sales-person-table__num">{row.bills}</td>
              <td className="sales-person-table__num">{money(row.billed)}</td>
              <td className="sales-person-table__num">{money(row.received)}</td>
              <td className="sales-person-table__num"><strong>{money(row.balance)}</strong></td>
              <td className="sales-person-table__action">
                <button type="button" className="button button--ghost button--small" onClick={() => onSeeBills(target(row))}>
                  See bills
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="sales-person-table__total">
            <td>Total</td>
            <td className="sales-person-table__num">{totals.bills}</td>
            <td className="sales-person-table__num">{money(totals.billed)}</td>
            <td className="sales-person-table__num">{money(totals.received)}</td>
            <td className="sales-person-table__num">{money(totals.balance)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function PaymentButton({ bill, onRecordPayment }: { bill: PersonBill; onRecordPayment: (bill: PersonBill) => void }) {
  const number = bill.invoice_number || `#${bill.invoice_id}`;
  return (
    <button
      type="button"
      className="button button--secondary button--small"
      onClick={() => onRecordPayment(bill)}
      aria-label={`Payment received for invoice ${number}`}
    >
      Payment received
    </button>
  );
}

function CustomerName({ bill, className }: { bill: PersonBill; className?: string }) {
  const name = bill.ledger_name || 'Unknown ledger';
  return bill.ledger_id ? (
    <Link className={className} to={`/ledgers/${bill.ledger_id}`}>{name}</Link>
  ) : (
    <strong className={className}>{name}</strong>
  );
}

/** One person's bills: a table on a wide screen, Dues-like cards on a phone. */
export function PersonBillsList({
  bills,
  totals,
  currencyCode,
  narrow,
  canRecord,
  onRecordPayment,
}: {
  bills: PersonBill[];
  totals: SalesTotals;
  currencyCode: string;
  narrow: boolean;
  canRecord: boolean;
  onRecordPayment: (bill: PersonBill) => void;
}) {
  const money = (value: number) => formatCurrency(value, currencyCode);

  if (narrow) {
    return (
      <div className="sales-person-cards">
        {bills.map((bill) => {
          const chip = paymentStatusChip(bill.payment_status);
          const paid = bill.payment_status === 'paid';
          return (
            <div key={bill.invoice_id} className="sales-person-card">
              <div className="sales-person-card__top">
                <CustomerName bill={bill} className="sales-person-card__name" />
                <span className={chip.className}>{chip.label}</span>
              </div>
              <span className="table-subtext">
                <Link className="ledger-contact-link" to={billHref(bill.invoice_id)}>{bill.invoice_number || `#${bill.invoice_id}`}</Link>
                {' · '}
                {formatDate(bill.invoice_date)}
              </span>
              <div className="sales-person-card__bottom">
                <div className="sales-person-card__figures">
                  <span className="sales-person-card__due">{paid ? money(bill.total_amount) : `${money(bill.balance)} due`}</span>
                  <span className="table-subtext">
                    {paid ? 'Paid in full' : (
                      <>
                        Bill {money(bill.total_amount)}
                        {bill.received >= 0.005 ? <>{' · '}<span className="sales-person-card__nowrap">{money(bill.received)} received</span></> : null}
                      </>
                    )}
                  </span>
                </div>
                {showPaymentReceived(bill, canRecord) ? <PaymentButton bill={bill} onRecordPayment={onRecordPayment} /> : null}
              </div>
            </div>
          );
        })}
        <div className="sales-person-card sales-person-card--total">
          <div className="sales-person-card__top">
            <strong>Total · {plural(totals.bills, 'bill')}</strong>
          </div>
          <span className="sales-person-card__due">{money(totals.balance)} due</span>
          <span className="table-subtext">Billed {money(totals.billed)} · {money(totals.received)} received</span>
        </div>
      </div>
    );
  }

  return (
    <div className="invoice-feed-table-wrap">
      <table className="invoice-feed-table sales-person-table">
        <thead>
          <tr>
            <th>Bill</th>
            <th>Date</th>
            <th>Customer</th>
            <th className="sales-person-table__num">Amount</th>
            <th className="sales-person-table__num">Received</th>
            <th className="sales-person-table__num">Still due</th>
            <th>Status</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {bills.map((bill) => {
            const chip = paymentStatusChip(bill.payment_status);
            return (
              <tr key={bill.invoice_id}>
                <td>
                  <Link className="ledger-contact-link" to={billHref(bill.invoice_id)}>{bill.invoice_number || `#${bill.invoice_id}`}</Link>
                </td>
                <td>{formatDate(bill.invoice_date)}</td>
                <td><CustomerName bill={bill} className="sales-person-table__customer" /></td>
                <td className="sales-person-table__num">{money(bill.total_amount)}</td>
                <td className="sales-person-table__num">{money(bill.received)}</td>
                <td className="sales-person-table__num"><strong>{money(bill.balance)}</strong></td>
                <td><span className={chip.className}>{chip.label}</span></td>
                <td className="sales-person-table__action">
                  {showPaymentReceived(bill, canRecord) ? <PaymentButton bill={bill} onRecordPayment={onRecordPayment} /> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="sales-person-table__total">
            <td colSpan={3}>Total · {plural(totals.bills, 'bill')}</td>
            <td className="sales-person-table__num">{money(totals.billed)}</td>
            <td className="sales-person-table__num">{money(totals.received)}</td>
            <td className="sales-person-table__num">{money(totals.balance)}</td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export default function SalesByPersonPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeFY } = useFY();
  const { companyRole, userRole } = useAuth();
  const narrow = useMediaQuery(NARROW_QUERY);
  const [searchParams, setSearchParams] = useSearchParams();
  const { person, range } = parseSalesReportFilters(searchParams);
  const [page, setPage] = useState(1);
  const [paymentBill, setPaymentBill] = useState<PersonBill | null>(null);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');

  const presets = useMemo(() => salesReportPresets(activeFY), [activeFY]);
  const fyPreset = presets.find((preset) => preset.key === 'fy');
  const reversed = isReversedRange(range);
  const canRecord = canRecordPayments(companyRole ?? userRole);

  // The sidebar's key: one request, and a Settings change shows here too.
  const companyQuery = useQuery({
    queryKey: ['company-setup-required'],
    queryFn: async () => (await api.get<CompanyProfile>('/company/')).data,
    retry: false,
  });
  const enabled = (companyQuery.data as SalesPersonsSetting | undefined)?.enable_sales_persons === true;

  const personsQuery = useQuery({
    queryKey: salesReportQueryKeys.persons,
    queryFn: fetchReportSalesPersons,
    enabled,
  });
  const summaryQuery = useQuery({
    queryKey: salesReportQueryKeys.summary(range),
    queryFn: () => fetchSalesSummary(range),
    enabled: enabled && !reversed && person === 'all',
  });
  const billsQuery = useQuery({
    queryKey: salesReportQueryKeys.bills(person === 'all' ? 'none' : person, range, page),
    queryFn: () => fetchPersonBills(person === 'all' ? 'none' : person, range, page),
    enabled: enabled && !reversed && person !== 'all',
    placeholderData: keepPreviousData,
  });

  // A new person or range starts at the first page.
  useEffect(() => {
    setPage(1);
  }, [person, range.fromDate, range.toDate]);

  const loadError = person === 'all' ? summaryQuery.error ?? personsQuery.error : billsQuery.error ?? personsQuery.error;
  useEffect(() => {
    if (loadError) setError(getApiErrorMessage(loadError, 'Couldn’t load sales.'));
  }, [loadError]);

  if (companyQuery.isSuccess && !enabled) {
    return <Navigate to={SALES_PERSONS_SETTINGS_PATH} replace />;
  }

  const currencyCode = companyQuery.data?.currency_code || 'INR';
  const persons = personsQuery.data ?? [];

  // Pushed, not replaced: Back returns to the previous person or range.
  function setFilters(nextPerson: PersonFilter, nextRange: DateRange) {
    setSearchParams(buildSalesReportParams(nextPerson, nextRange));
  }

  function handlePaymentRecorded(message: string) {
    setPaymentBill(null);
    setSuccess(message);
    void queryClient.invalidateQueries({ queryKey: ['sales-persons'] });
  }

  function retry() {
    setError('');
    void personsQuery.refetch();
    if (person === 'all') void summaryQuery.refetch();
    else void billsQuery.refetch();
  }

  const totals = person === 'all' ? summaryQuery.data?.totals : billsQuery.data?.totals;
  const activeQuery = person === 'all' ? summaryQuery : billsQuery;
  const loading = companyQuery.isPending || personsQuery.isPending || activeQuery.isPending;
  const failed = Boolean(loadError) && !activeQuery.data;
  const period = rangeLabel(range);
  const eyebrow = person === 'all' ? period : `${personLabel(person, persons)} · ${period}`;
  const title = person === 'all' ? 'Each person’s sales' : billsTitle(person, persons);
  const selectValue = person === 'all' ? 'all' : String(person);

  let body: React.ReactNode;
  if (reversed) {
    body = null;
  } else if (failed) {
    body = (
      <EmptyState
        message="Couldn’t load sales. Check your internet and try again."
        action={{ label: 'Retry', onClick: retry }}
      />
    );
  } else if (loading) {
    body = <EmptyState message="Loading sales…" />;
  } else if (persons.length === 0) {
    body = (
      <EmptyState
        message="Add your sales persons first."
        action={{ label: 'Open Settings', onClick: () => navigate(SALES_PERSONS_SETTINGS_PATH) }}
      />
    );
  } else if (person === 'all' && summaryQuery.data) {
    body = (
      <>
        <SalesSummaryTable
          rows={summaryQuery.data.rows}
          totals={summaryQuery.data.totals}
          currencyCode={currencyCode}
          narrow={narrow}
          onSeeBills={(target) => setFilters(target, range)}
        />
        <p className="muted-text">{SUMMARY_HINT}</p>
        {summaryQuery.data.totals.credit_notes > 0 || summaryQuery.data.totals.tds > 0 ? <p className="muted-text">{CREDIT_TDS_HINT}</p> : null}
      </>
    );
  } else if (person !== 'all' && billsQuery.data) {
    const data = billsQuery.data;
    body = data.total === 0 ? (
      <EmptyState
        message={noBillsMessage(person, persons, range)}
        action={fyPreset && !(range.fromDate === fyPreset.fromDate && range.toDate === fyPreset.toDate) ? (
          <button
            type="button"
            className="button button--ghost sales-person-report__fy"
            onClick={() => setFilters(person, { fromDate: fyPreset.fromDate, toDate: fyPreset.toDate })}
          >
            Show this financial year
          </button>
        ) : undefined}
      />
    ) : (
      <>
        <PersonBillsList
          bills={data.items}
          totals={data.totals}
          currencyCode={currencyCode}
          narrow={narrow}
          canRecord={canRecord}
          onRecordPayment={setPaymentBill}
        />
        {data.total_pages > 1 ? (
          <Pagination
            page={data.page}
            totalPages={data.total_pages}
            total={data.total}
            pageSize={BILLS_PAGE_SIZE}
            onPageChange={setPage}
            itemLabel="bills"
          />
        ) : null}
        <p className="muted-text">{PAYMENTS_HINT}</p>
        {data.totals.credit_notes > 0 || data.totals.tds > 0 ? <p className="muted-text">{CREDIT_TDS_HINT}</p> : null}
      </>
    );
  }

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Reports</p>
          <h1 className="page-title">Sales by person</h1>
          <p className="section-copy">Each sales person’s bills, what was received and what is still due.</p>
        </div>
      </section>

      <StatusToasts
        success={success}
        error={error}
        onClearError={() => setError('')}
        onClearSuccess={() => setSuccess('')}
      />

      <ScopeBar
        className="sales-person-report__scope"
        presets={(
          <DateRangePresets
            value={range}
            onChange={(next) => setFilters(person, next)}
            presets={presets}
          />
        )}
        metrics={(
          <>
            <Metric label="Billed" value={formatCurrency(totals?.billed ?? 0, currencyCode)} />
            <Metric label="Received" value={formatCurrency(totals?.received ?? 0, currencyCode)} />
            <Metric
              label="Still due"
              value={formatCurrency(totals?.balance ?? 0, currencyCode)}
              tone={(totals?.balance ?? 0) > 0 ? 'danger' : undefined}
            />
          </>
        )}
      >
        <div className="field sales-person-report__person">
          <label htmlFor="sales-report-person">Sales person</label>
          <select
            id="sales-report-person"
            className="select"
            value={selectValue}
            onChange={(event) => {
              const value = event.target.value;
              setFilters(value === 'all' || value === 'none' ? value : Number(value), range);
            }}
          >
            {salesPersonFilterOptions(persons).map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="sales-report-from">From</label>
          <input
            id="sales-report-from"
            className="input"
            type="date"
            value={range.fromDate}
            max={range.toDate || undefined}
            onChange={(event) => event.target.value && setFilters(person, { ...range, fromDate: event.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="sales-report-to">To</label>
          <input
            id="sales-report-to"
            className="input"
            type="date"
            value={range.toDate}
            min={range.fromDate || undefined}
            aria-invalid={reversed ? true : undefined}
            aria-describedby={reversed ? 'sales-report-to-error' : undefined}
            onChange={(event) => event.target.value && setFilters(person, { ...range, toDate: event.target.value })}
          />
          {reversed ? (
            <span id="sales-report-to-error" className="field-error field-error--block" role="alert">
              {REVERSED_RANGE_MESSAGE}
            </span>
          ) : null}
        </div>
      </ScopeBar>

      <section className="content-grid content-grid--single">
        <article className="panel stack sales-person-report__panel">
          <div className="panel__header">
            <div>
              <p className="eyebrow">{eyebrow}</p>
              <h2 className="nav-panel__title">
                {title}
                {person !== 'all' && billsQuery.data && billsQuery.data.total > 0 ? (
                  <span className="sales-person-report__count"> ({billsQuery.data.total})</span>
                ) : null}
              </h2>
            </div>
          </div>
          {body}
        </article>
      </section>

      {paymentBill && paymentBill.ledger_id ? (
        <ReceiptModal
          ledgerId={paymentBill.ledger_id}
          ledgerName={paymentBill.ledger_name || 'customer'}
          currencyCode={currencyCode}
          invoiceId={paymentBill.invoice_id}
          invoiceNumber={paymentBill.invoice_number}
          amountDue={paymentBill.balance}
          onClose={() => setPaymentBill(null)}
          onSuccess={handlePaymentRecorded}
          onError={(message) => setError(message)}
        />
      ) : null}
    </div>
  );
}
