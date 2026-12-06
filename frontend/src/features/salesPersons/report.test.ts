import { describe, expect, it } from 'vitest';
import {
  betweenLabel,
  billsTitle,
  buildSalesReportParams,
  canRecordPayments,
  defaultSalesRange,
  financialYearOf,
  isReversedRange,
  noBillsMessage,
  personLabel,
  orderSummaryRows,
  parseSalesReportFilters,
  paymentStatusChip,
  rangeLabel,
  salesPersonFilterOptions,
  salesReportPresets,
  showPaymentReceived,
  type SalesSummaryRow,
} from './report';

const persons = [
  { id: 3, name: 'Imran', is_active: false },
  { id: 1, name: 'Ravi', is_active: true },
  { id: 2, name: 'Sunita', is_active: true },
];

const zero = { bills: 0, billed: 0, credit_notes: 0, received: 0, tds: 0, balance: 0 };

describe('the Sales person select', () => {
  it('lists All, the active names, removed names marked, then No sales person', () => {
    expect(salesPersonFilterOptions(persons).map((option) => option.label)).toEqual([
      'All sales persons', 'Ravi', 'Sunita', 'Imran (removed)', 'No sales person',
    ]);
    expect(salesPersonFilterOptions(persons).map((option) => option.value)).toEqual(['all', '1', '2', '3', 'none']);
  });
});

describe('range presets', () => {
  it('offers This month, Last month, This quarter and Financial year, in that order', () => {
    const presets = salesReportPresets({ start_date: '2026-04-01', end_date: '2027-03-31' });
    expect(presets.map((preset) => preset.label)).toEqual(['This month', 'Last month', 'This quarter', 'Financial year']);
    expect(presets[3]).toMatchObject({ fromDate: '2026-04-01', toDate: '2027-03-31' });
  });

  it('still offers a financial year when none is set up', () => {
    expect(salesReportPresets(null).map((preset) => preset.key)).toEqual(['month', 'last-month', 'quarter', 'fy']);
    expect(financialYearOf(new Date(2026, 11, 6))).toEqual({ start_date: '2026-04-01', end_date: '2027-03-31' });
    expect(financialYearOf(new Date(2027, 1, 6))).toEqual({ start_date: '2026-04-01', end_date: '2027-03-31' });
  });

  it('defaults to this month', () => {
    expect(defaultSalesRange(new Date(2026, 11, 6))).toEqual({ fromDate: '2026-12-01', toDate: '2026-12-06' });
  });
});

describe('filters in the URL', () => {
  const fallback = { fromDate: '2026-12-01', toDate: '2026-12-06' };

  it('reads ?person=12&from=…&to=…', () => {
    expect(parseSalesReportFilters(new URLSearchParams('person=12&from=2026-11-01&to=2026-11-30'), fallback)).toEqual({
      person: 12,
      range: { fromDate: '2026-11-01', toDate: '2026-11-30' },
    });
    expect(parseSalesReportFilters(new URLSearchParams('person=none'), fallback).person).toBe('none');
  });

  it('falls back to All and this month', () => {
    expect(parseSalesReportFilters(new URLSearchParams('person=abc&from=yesterday'), fallback)).toEqual({
      person: 'all',
      range: fallback,
    });
  });

  it('writes the same shape back, leaving person out for All', () => {
    const range = { fromDate: '2026-11-01', toDate: '2026-11-30' };
    expect(buildSalesReportParams(12, range).toString()).toBe('person=12&from=2026-11-01&to=2026-11-30');
    expect(buildSalesReportParams('none', range).toString()).toBe('person=none&from=2026-11-01&to=2026-11-30');
    expect(buildSalesReportParams('all', range).toString()).toBe('from=2026-11-01&to=2026-11-30');
  });
});

describe('words', () => {
  it('uses the Dashboard words and chips for payment status', () => {
    expect(paymentStatusChip('paid')).toEqual({ label: 'Paid', className: 'status-chip status-chip--success' });
    expect(paymentStatusChip('partial')).toEqual({ label: 'Part paid', className: 'status-chip status-chip--pending' });
    expect(paymentStatusChip('unpaid')).toEqual({ label: 'Unpaid', className: 'status-chip status-chip--error' });
  });

  it('labels the range', () => {
    expect(rangeLabel({ fromDate: '2026-04-01', toDate: '2027-03-31' })).toBe('1 Apr 2026 – 31 Mar 2027');
    expect(betweenLabel({ fromDate: '2026-11-01', toDate: '2026-11-30' })).toBe('1 Nov and 30 Nov');
  });

  it('names the empty state and the title', () => {
    const nov = { fromDate: '2026-11-01', toDate: '2026-11-30' };
    expect(noBillsMessage(1, persons, nov)).toBe('No bills for Ravi between 1 Nov and 30 Nov.');
    expect(billsTitle(1, persons)).toBe('Ravi’s bills');
    expect(noBillsMessage('none', persons, nov)).toBe('Every bill between 1 Nov and 30 Nov has a sales person.');
  });

  it('marks a removed person in the label but not in the title', () => {
    const nov = { fromDate: '2026-11-01', toDate: '2026-11-30' };
    const withRemoved = [...persons, { id: 9, name: 'Imran Sheikh', is_active: false }];
    expect(personLabel(9, withRemoved)).toBe('Imran Sheikh (removed)');
    expect(billsTitle(9, withRemoved)).toBe('Imran Sheikh’s bills');
    expect(noBillsMessage(9, withRemoved, nov)).toBe('No bills for Imran Sheikh (removed) between 1 Nov and 30 Nov.');
  });

  it('spots a reversed range', () => {
    expect(isReversedRange({ fromDate: '2026-11-30', toDate: '2026-11-01' })).toBe(true);
    expect(isReversedRange({ fromDate: '2026-11-01', toDate: '2026-11-01' })).toBe(false);
  });

  it('orders the All table: active, removed, then no sales person', () => {
    const rows: SalesSummaryRow[] = [
      { ...zero, sales_person_id: null, name: null, is_active: null },
      { ...zero, sales_person_id: 3, name: 'Imran', is_active: false },
      { ...zero, sales_person_id: 1, name: 'Ravi', is_active: true },
    ];
    expect(orderSummaryRows(rows).map((row) => row.sales_person_id)).toEqual([1, 3, null]);
  });
});

describe('Payment received', () => {
  const unpaid = { payment_status: 'unpaid', balance: 100, ledger_id: 4 };

  it('shows on Unpaid and Part paid bills only', () => {
    expect(showPaymentReceived(unpaid, true)).toBe(true);
    expect(showPaymentReceived({ ...unpaid, payment_status: 'partial' }, true)).toBe(true);
    expect(showPaymentReceived({ ...unpaid, payment_status: 'paid', balance: 0 }, true)).toBe(false);
  });

  it('is hidden from people who can’t record payments', () => {
    expect(showPaymentReceived(unpaid, false)).toBe(false);
    expect([canRecordPayments('admin'), canRecordPayments('manager'), canRecordPayments('staff')]).toEqual([true, true, false]);
  });
});
