import { describe, expect, it } from 'vitest';
import type { SalesPerson } from '../../types/api';
import {
  canManageSalesPersons,
  composerSalesPersonOptions,
  noSalesPersonsHint,
  duplicateNameError,
  effectiveSalesPersonId,
  removedSalesPersonIds,
  salesPersonLabel,
  salesPersonPayload,
  showSalesPersonColumn,
  splitSalesPersons,
} from './salesPersons';

const ravi: SalesPerson = { id: 1, name: 'Ravi', is_active: true };
const sunita: SalesPerson = { id: 2, name: 'Sunita', is_active: true };
const imran: SalesPerson = { id: 3, name: 'Imran', is_active: false };

describe('who may change the list', () => {
  it('is admin and manager, not staff', () => {
    expect(canManageSalesPersons('admin')).toBe(true);
    expect(canManageSalesPersons('manager')).toBe(true);
    expect(canManageSalesPersons('staff')).toBe(false);
    expect(canManageSalesPersons(null)).toBe(false);
  });
});

describe('the composer line when the list is empty', () => {
  it('points admin and manager to Settings, and tells staff to ask the owner', () => {
    expect(noSalesPersonsHint('admin')).toBe('No sales persons yet.');
    expect(noSalesPersonsHint('manager')).toBe('No sales persons yet.');
    expect(noSalesPersonsHint('staff')).toBe('No sales persons yet. Ask the owner to add them.');
    expect(noSalesPersonsHint(null)).toBe('No sales persons yet. Ask the owner to add them.');
  });
});

describe('the Settings list', () => {
  it('puts removed names in their own section, both A–Z as the server sends them', () => {
    expect(splitSalesPersons([imran, ravi, sunita])).toEqual({ active: [ravi, sunita], removed: [imran] });
  });

  it('refuses a name already in the list, in any case, removed ones too', () => {
    expect(duplicateNameError('ravi', [ravi, sunita])).toBe('Ravi is already in your list.');
    expect(duplicateNameError('  RAVI ', [ravi])).toBe('Ravi is already in your list.');
    expect(duplicateNameError('Imran', [ravi, imran])).toBe('Imran is already in your list.');
    expect(duplicateNameError('Ravi Kumar', [ravi])).toBe('');
    expect(duplicateNameError('', [ravi])).toBe('');
  });

  it('lets a rename keep the same name in another case', () => {
    expect(duplicateNameError('RAVI', [ravi, sunita], ravi.id)).toBe('');
    expect(duplicateNameError('sunita', [ravi, sunita], ravi.id)).toBe('Sunita is already in your list.');
  });
});

describe('the composer box', () => {
  it('offers None first, then the active persons, never a removed one', () => {
    expect(composerSalesPersonOptions([ravi, sunita], null)).toEqual([
      { value: '', label: 'None' },
      { value: '1', label: 'Ravi' },
      { value: '2', label: 'Sunita' },
    ]);
    expect(composerSalesPersonOptions([ravi, imran], null).map((o) => o.label)).toEqual(['None', 'Ravi']);
  });

  it('shows only None when there are no persons yet', () => {
    expect(composerSalesPersonOptions([], null)).toEqual([{ value: '', label: 'None' }]);
  });

  it('keeps a removed person picked on the bill being edited, as "(removed)"', () => {
    const options = composerSalesPersonOptions([ravi, sunita], { id: 3, name: 'Imran' });
    expect(options.map((o) => o.label)).toEqual(['None', 'Ravi', 'Sunita', 'Imran (removed)']);
    expect(effectiveSalesPersonId('3', options)).toBe('3');
  });

  it('does not repeat an edited bill\'s active person', () => {
    expect(composerSalesPersonOptions([ravi], { id: 1, name: 'Ravi' }).map((o) => o.label)).toEqual(['None', 'Ravi']);
  });

  it('shows the edited bill\'s person by name while the list loads', () => {
    expect(composerSalesPersonOptions(undefined, { id: 1, name: 'Ravi' }).map((o) => o.label)).toEqual(['None', 'Ravi']);
  });

  it('starts at None when the remembered or copied person is no longer offered', () => {
    const options = composerSalesPersonOptions([ravi, sunita], null);
    expect(effectiveSalesPersonId('1', options)).toBe('1');
    expect(effectiveSalesPersonId('3', options)).toBe('');
    expect(effectiveSalesPersonId('', options)).toBe('');
  });
});

describe('what the bill sends', () => {
  it('sends the person, or null for None, on a sales bill while the setting is on', () => {
    expect(salesPersonPayload(true, 'sales', '2')).toEqual({ sales_person_id: 2 });
    expect(salesPersonPayload(true, 'sales', '')).toEqual({ sales_person_id: null });
  });

  it('leaves the field out on purchases and other documents', () => {
    expect(salesPersonPayload(true, 'purchase', '2')).toEqual({});
    expect(salesPersonPayload(true, 'quotation', '2')).toEqual({});
    expect(salesPersonPayload(true, 'proforma', '2')).toEqual({});
  });

  it('leaves the field out while the setting is off, so an old bill keeps its name', () => {
    expect(salesPersonPayload(false, 'sales', '2')).toEqual({});
    expect(salesPersonPayload(false, 'sales', '')).toEqual({});
  });
});

describe('the Invoice Feed', () => {
  const removed = removedSalesPersonIds([ravi, imran]);

  it('labels a removed person', () => {
    expect([...removed]).toEqual([3]);
    expect(salesPersonLabel({ sales_person_id: 1, sales_person_name: 'Ravi' }, removed)).toBe('Ravi');
    expect(salesPersonLabel({ sales_person_id: 3, sales_person_name: 'Imran' }, removed)).toBe('Imran (removed)');
    expect(salesPersonLabel({ sales_person_id: null, sales_person_name: null }, removed)).toBe('');
  });

  it('shows the column only while the setting is on and a listed bill has a person', () => {
    const named = { sales_person_name: 'Ravi' };
    const none = { sales_person_name: null };
    expect(showSalesPersonColumn(true, [none, named])).toBe(true);
    expect(showSalesPersonColumn(true, [none, none])).toBe(false);
    expect(showSalesPersonColumn(true, [])).toBe(false);
    expect(showSalesPersonColumn(false, [named])).toBe(false);
  });
});
