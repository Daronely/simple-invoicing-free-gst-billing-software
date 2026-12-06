import api from '../../api/client';
import { buildRangePresets, toIsoDate, type DateRange, type RangePreset } from '../../utils/dateRanges';

/**
 * Reports › Sales by person (#1484): the calls, the URL filters and the words
 * of the page, kept here so they can be tested without rendering.
 *
 * The API is #1457 (summary and a person's bills) plus `/sales-persons/none/invoices`
 * (#1484) for the bills with no sales person. Payments are never stored here:
 * "Payment received" opens the normal payment sheet.
 */

/** A name in the company's list (#1456). Removed ones are inactive, never deleted. */
export type ReportSalesPerson = { id: number; name: string; is_active: boolean };

/** The company setting (#1456) the sidebar and this page read. */
export type SalesPersonsSetting = { enable_sales_persons?: boolean };

export type SalesTotals = {
  bills: number;
  billed: number;
  credit_notes: number;
  received: number;
  tds: number;
  balance: number;
};

/** One row of the summary. `sales_person_id` null: the bills with no sales person. */
export type SalesSummaryRow = SalesTotals & {
  sales_person_id: number | null;
  name: string | null;
  is_active: boolean | null;
};

export type SalesSummary = { rows: SalesSummaryRow[]; totals: SalesTotals };

export type PersonBill = {
  invoice_id: number;
  invoice_number: string | null;
  invoice_date: string;
  ledger_id: number | null;
  ledger_name: string | null;
  total_amount: number;
  credit_notes: number;
  received: number;
  tds: number;
  balance: number;
  payment_status: string;
};

export type PersonBills = {
  sales_person_id: number | null;
  name: string | null;
  is_active: boolean | null;
  items: PersonBill[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  /** Over every bill in the range, not only this page. */
  totals: SalesTotals;
};

/** `all`, `none` (bills with no sales person) or a sales person's id. */
export type PersonFilter = 'all' | 'none' | number;

export const salesReportQueryKeys = {
  /** The same key as the Settings page's full list (#1483), so a change there shows here. */
  persons: ['sales-persons', 'all'] as const,
  summary: (range: DateRange) => ['sales-persons', 'summary', range.fromDate, range.toDate] as const,
  bills: (person: 'none' | number, range: DateRange, page: number) =>
    ['sales-persons', 'invoices', person, range.fromDate, range.toDate, page] as const,
};

export const BILLS_PAGE_SIZE = 50;

export async function fetchReportSalesPersons(): Promise<ReportSalesPerson[]> {
  const res = await api.get<ReportSalesPerson[]>('/sales-persons/', { params: { include_inactive: true } });
  return res.data;
}

export async function fetchSalesSummary(range: DateRange): Promise<SalesSummary> {
  const res = await api.get<SalesSummary>('/sales-persons/summary', {
    params: { date_from: range.fromDate, date_to: range.toDate },
  });
  return res.data;
}

export async function fetchPersonBills(person: 'none' | number, range: DateRange, page: number): Promise<PersonBills> {
  const res = await api.get<PersonBills>(`/sales-persons/${person}/invoices`, {
    params: { date_from: range.fromDate, date_to: range.toDate, page, page_size: BILLS_PAGE_SIZE },
  });
  return res.data;
}

// ── Dates ────────────────────────────────────────────────────────────────────

const PRESET_KEYS = ['month', 'last-month', 'quarter', 'fy'] as const;

/** The April–March financial year that holds `today`, for a company with none set up. */
export function financialYearOf(today: Date = new Date()): { start_date: string; end_date: string } {
  const startYear = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
  return { start_date: `${startYear}-04-01`, end_date: `${startYear + 1}-03-31` };
}

/** `This month`, `Last month`, `This quarter`, `Financial year`, in that order. */
export function salesReportPresets(fy?: { start_date: string; end_date: string } | null): RangePreset[] {
  const all = buildRangePresets(fy?.start_date && fy?.end_date ? fy : financialYearOf());
  return PRESET_KEYS.map((key) => all.find((preset) => preset.key === key)).filter(
    (preset): preset is RangePreset => preset !== undefined,
  );
}

/** This month: the page's default range. */
export function defaultSalesRange(today: Date = new Date()): DateRange {
  return { fromDate: toIsoDate(new Date(today.getFullYear(), today.getMonth(), 1)), toDate: toIsoDate(today) };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dayMonth(iso: string): string {
  const [, month, day] = iso.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]}`;
}

/** `1 Apr 2026 – 31 Mar 2027`: the eyebrow over the table. */
export function rangeLabel(range: DateRange): string {
  return `${dayMonth(range.fromDate)} ${range.fromDate.slice(0, 4)} – ${dayMonth(range.toDate)} ${range.toDate.slice(0, 4)}`;
}

/** `1 Nov and 30 Nov`, with the years only when they differ. */
export function betweenLabel(range: DateRange): string {
  const sameYear = range.fromDate.slice(0, 4) === range.toDate.slice(0, 4);
  if (sameYear) return `${dayMonth(range.fromDate)} and ${dayMonth(range.toDate)}`;
  return `${dayMonth(range.fromDate)} ${range.fromDate.slice(0, 4)} and ${dayMonth(range.toDate)} ${range.toDate.slice(0, 4)}`;
}

// ── URL filters ──────────────────────────────────────────────────────────────

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `?person=12&from=…&to=…`. Anything missing or malformed falls back to All and this month. */
export function parseSalesReportFilters(params: URLSearchParams, fallback: DateRange = defaultSalesRange()): {
  person: PersonFilter;
  range: DateRange;
} {
  const raw = params.get('person');
  let person: PersonFilter = 'all';
  if (raw === 'none') person = 'none';
  else if (raw && /^\d+$/.test(raw)) person = Number(raw);

  const from = params.get('from');
  const to = params.get('to');
  return {
    person,
    range: {
      fromDate: from && ISO_DATE.test(from) ? from : fallback.fromDate,
      toDate: to && ISO_DATE.test(to) ? to : fallback.toDate,
    },
  };
}

export function buildSalesReportParams(person: PersonFilter, range: DateRange): URLSearchParams {
  const params = new URLSearchParams();
  if (person !== 'all') params.set('person', String(person));
  params.set('from', range.fromDate);
  params.set('to', range.toDate);
  return params;
}

// ── Words ────────────────────────────────────────────────────────────────────

export const NO_SALES_PERSON = 'No sales person';

/**
 * The `Sales person` select: `All sales persons`, the active names, removed ones
 * as `Imran (removed)`, then `No sales person`. The server sends them A–Z.
 */
export function salesPersonFilterOptions(persons: ReportSalesPerson[]): { value: string; label: string }[] {
  return [
    { value: 'all', label: 'All sales persons' },
    ...persons.filter((person) => person.is_active).map((person) => ({ value: String(person.id), label: person.name })),
    ...persons.filter((person) => !person.is_active).map((person) => ({ value: String(person.id), label: `${person.name} (removed)` })),
    { value: 'none', label: NO_SALES_PERSON },
  ];
}

/** The All table's order: active persons, then removed ones, then the no-sales-person row. */
export function orderSummaryRows(rows: SalesSummaryRow[]): SalesSummaryRow[] {
  const rank = (row: SalesSummaryRow) => (row.sales_person_id === null ? 2 : row.is_active ? 0 : 1);
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

/** The Dashboard's words and chips for a bill's payment status. */
export function paymentStatusChip(status: string): { label: string; className: string } {
  if (status === 'paid') return { label: 'Paid', className: 'status-chip status-chip--success' };
  if (status === 'partial') return { label: 'Part paid', className: 'status-chip status-chip--pending' };
  return { label: 'Unpaid', className: 'status-chip status-chip--error' };
}

/** `Payment received` shows on Unpaid and Part paid bills, to people who can record payments. */
export function showPaymentReceived(bill: Pick<PersonBill, 'payment_status' | 'balance' | 'ledger_id'>, canRecord: boolean): boolean {
  return canRecord && bill.payment_status !== 'paid' && bill.balance > 0 && Boolean(bill.ledger_id);
}

/** Admin and manager: the roles the payments API lets record a payment. */
export function canRecordPayments(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'manager';
}

/** `Ravi`, `Imran (removed)` or `No sales person`, for the eyebrow and the empty state. */
export function personName(person: PersonFilter, persons: ReportSalesPerson[]): string {
  if (person === 'none') return NO_SALES_PERSON;
  const found = persons.find((candidate) => candidate.id === person);
  return found ? found.name : '';
}

/** The name as the select shows it: `Imran (removed)` for a removed person. */
export function personLabel(person: PersonFilter, persons: ReportSalesPerson[]): string {
  if (person === 'none') return NO_SALES_PERSON;
  const found = persons.find((candidate) => candidate.id === person);
  if (!found) return '';
  return found.is_active ? found.name : `${found.name} (removed)`;
}

/** True when From is after To: the page shows a field error and sends nothing. */
export function isReversedRange(range: DateRange): boolean {
  return Boolean(range.fromDate) && Boolean(range.toDate) && range.fromDate > range.toDate;
}

export const REVERSED_RANGE_MESSAGE = 'Pick a To date on or after the From date.';
export const CREDIT_TDS_HINT = 'Credit notes and TDS also reduce what is still due.';

/** `Ravi's bills`, or `Bills with no sales person`. */
export function billsTitle(person: PersonFilter, persons: ReportSalesPerson[]): string {
  if (person === 'none') return 'Bills with no sales person';
  return `${personName(person, persons)}’s bills`;
}

/** `No bills for Ravi between 1 Nov and 30 Nov.` */
export function noBillsMessage(person: PersonFilter, persons: ReportSalesPerson[], range: DateRange): string {
  if (person === 'none') return `Every bill between ${betweenLabel(range)} has a sales person.`;
  return `No bills for ${personLabel(person, persons)} between ${betweenLabel(range)}.`;
}
