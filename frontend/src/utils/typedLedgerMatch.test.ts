import { describe, expect, it } from 'vitest';
import { blurAction, customerProblem, deferredPickStillDue, isTypedOverLedger, keepPickedLedger, ledgersContaining, ledgersMayBePartial, matchTypedLedger, needsServerLookup, outsideMouseDownAction, savedLedgerToFetch, withLedger } from './typedLedgerMatch';

/* #1252: a name typed into the Customer box and not picked. */
const ledgers = [
  { id: 1, name: 'Ramesh Stores', gst: '27AAAAA0000A1Z5' },
  { id: 2, name: 'Ramesh Traders', gst: '' },
  { id: 3, name: 'Gupta Kirana', gst: '29BBBBB1111B1Z6' },
  { id: 4, name: 'Mehta Sons', gst: '' },
  { id: 5, name: 'mehta sons', gst: '' },
];

describe('matchTypedLedger', () => {
  it('picks the one ledger whose name is the typed text, in any case and with spaces around', () => {
    expect(matchTypedLedger('Ramesh Stores', ledgers)).toEqual({ kind: 'exact', ledger: ledgers[0] });
    expect(matchTypedLedger('ramesh stores', ledgers)).toEqual({ kind: 'exact', ledger: ledgers[0] });
    expect(matchTypedLedger('  RAMESH STORES  ', ledgers)).toEqual({ kind: 'exact', ledger: ledgers[0] });
  });

  it('picks by the box label "Name (GSTIN)" but not by the GSTIN alone', () => {
    expect(matchTypedLedger('Gupta Kirana (29BBBBB1111B1Z6)', ledgers)).toEqual({ kind: 'exact', ledger: ledgers[2] });
    expect(matchTypedLedger('29BBBBB1111B1Z6', ledgers)).toEqual({ kind: 'several', count: 1 });
  });

  it('says none when nothing is saved under the name', () => {
    expect(matchTypedLedger('Sharma Ji', ledgers)).toEqual({ kind: 'none' });
    expect(matchTypedLedger('Sharma Ji', [])).toEqual({ kind: 'none' });
  });

  it('says several when the text is part of two or more ledgers and none exactly', () => {
    expect(matchTypedLedger('Ramesh', ledgers)).toEqual({ kind: 'several', count: 2 });
    expect(matchTypedLedger(' ramesh ', ledgers)).toEqual({ kind: 'several', count: 2 });
  });

  it('says several when two ledgers have exactly that name, whatever the case', () => {
    expect(matchTypedLedger('Mehta Sons', ledgers)).toEqual({ kind: 'several', count: 2 });
  });

  it('treats a part of only one ledger as that ledger to pick, not a new name: "Gupta"', () => {
    expect(matchTypedLedger('Gupta', ledgers)).toEqual({ kind: 'several', count: 1 });
  });

  it('counts a ledger once when it comes from both the server and the loaded list', () => {
    expect(matchTypedLedger('ramesh stores', [ledgers[0], ...ledgers])).toEqual({ kind: 'exact', ledger: ledgers[0] });
    expect(ledgersContaining('ramesh', [ledgers[0], ...ledgers])).toHaveLength(2);
  });

  it('has nothing to say about an empty box', () => {
    expect(matchTypedLedger('   ', ledgers)).toEqual({ kind: 'empty' });
  });
});

describe('ledgersContaining', () => {
  it('lists what the dropdown shows for the text: name or GSTIN contains it', () => {
    expect(ledgersContaining('ramesh', ledgers).map((ledger) => ledger.id)).toEqual([1, 2]);
    expect(ledgersContaining('29bbb', ledgers).map((ledger) => ledger.id)).toEqual([3]);
    expect(ledgersContaining('  ', ledgers)).toEqual([]);
  });
});

describe('customerProblem', () => {
  it('is nothing once a customer is picked', () => {
    expect(customerProblem('1', 'whatever', ledgers, undefined, false)).toBeNull();
  });

  it('keeps the old words for an empty box', () => {
    expect(customerProblem('', '', ledgers, undefined, false)).toEqual({ kind: 'customer' });
    expect(customerProblem('', '   ', ledgers, undefined, false)).toEqual({ kind: 'customer' });
  });

  it('says an unsaved name is not saved, with the text trimmed', () => {
    expect(customerProblem('', ' Sharma Ji ', ledgers, undefined, false)).toEqual({ kind: 'customer-unsaved', name: 'Sharma Ji' });
  });

  it('says how many customers a partial name matches', () => {
    expect(customerProblem('', 'Ramesh', ledgers, undefined, false)).toEqual({ kind: 'customer-ambiguous', name: 'Ramesh', count: 2 });
    expect(customerProblem('', 'Gupta', ledgers, undefined, false)).toEqual({ kind: 'customer-ambiguous', name: 'Gupta', count: 1 });
  });

  it('says nothing yet about an exact name that is about to be picked', () => {
    expect(customerProblem('', 'ramesh stores', ledgers, undefined, false)).toEqual({ kind: 'customer-pending' });
  });

  it('with only the first page loaded, waits for the server before saying a name is not saved', () => {
    expect(customerProblem('', 'Sharma Ji', ledgers, undefined, true)).toEqual({ kind: 'customer-pending' });
    expect(customerProblem('', 'Sharma Ji', ledgers, { name: 'Sharma Ji', found: null }, true)).toEqual({ kind: 'customer-pending' });
    expect(customerProblem('', 'Sharma Ji', ledgers, { name: 'Sharma Ji', found: [] }, true)).toEqual({ kind: 'customer-unsaved', name: 'Sharma Ji' });
    /* An answer about another name does not count. */
    expect(customerProblem('', 'Sharma Ji', ledgers, { name: 'Sharma', found: [] }, true)).toEqual({ kind: 'customer-pending' });
  });

  it('uses what the server found: a partial name that only it knows', () => {
    const found = [{ id: 900, name: 'Sharma Ji Traders', gst: '' }];
    expect(customerProblem('', 'Sharma Ji', ledgers, { name: 'Sharma Ji', found }, true)).toEqual({ kind: 'customer-ambiguous', name: 'Sharma Ji', count: 1 });
  });
});

/* Vikram's review of #1350: leaving the box with text typed over a picked ledger. */
describe('blurAction', () => {
  const ramesh = 'Ramesh Stores (27AAAAA0000A1Z5)';

  it('does nothing when the box shows the picked label, or nothing is typed', () => {
    expect(blurAction(ramesh, ramesh, ledgers)).toEqual({ kind: 'none' });
    expect(blurAction('  ', null, ledgers)).toEqual({ kind: 'none' });
  });

  it('picks the other ledger when its exact name is typed over a picked one (Ramesh Stores, then "Gupta Kirana", Tab)', () => {
    expect(blurAction('Gupta Kirana', ramesh, ledgers)).toEqual({ kind: 'select', ledger: ledgers[2] });
  });

  it('puts the picked label back when what was typed over it is not one name', () => {
    expect(blurAction('Gupta', ramesh, ledgers)).toEqual({ kind: 'restore' });
    expect(blurAction('Sharma Ji', ramesh, ledgers)).toEqual({ kind: 'restore' });
    expect(blurAction('mehta sons', ramesh, ledgers)).toEqual({ kind: 'restore' });
    expect(blurAction('', ramesh, ledgers)).toEqual({ kind: 'restore' });
  });

  it('picks an exact name when nothing is picked, and hands anything else to the page', () => {
    expect(blurAction('ramesh stores', null, ledgers)).toEqual({ kind: 'select', ledger: ledgers[0] });
    expect(blurAction('Sharma Ji', null, ledgers)).toEqual({ kind: 'leave', text: 'Sharma Ji' });
    expect(blurAction('Ramesh', null, ledgers)).toEqual({ kind: 'leave', text: 'Ramesh' });
  });

  it('matches only the ledgers it is given: a name that is only on the server is left to the page, which adds the ledger when it picks it', () => {
    const pageOnly = ledgers.slice(0, 2);
    expect(blurAction('Gupta Kirana', null, pageOnly)).toEqual({ kind: 'leave', text: 'Gupta Kirana' });
    expect(blurAction('Gupta Kirana', ramesh, pageOnly)).toEqual({ kind: 'restore' });
  });
});

describe('ledgersMayBePartial', () => {
  it('is true until the composer has loaded, so a saved name goes to the server and is not offered as new', () => {
    expect(ledgersMayBePartial(false, 0)).toBe(true);
    expect(customerProblem('', 'Gupta Kirana', [], undefined, ledgersMayBePartial(false, 0))).toEqual({ kind: 'customer-pending' });
  });

  it('is true for a full page and false for a short loaded one', () => {
    expect(ledgersMayBePartial(true, 500)).toBe(true);
    expect(ledgersMayBePartial(true, 499)).toBe(false);
    expect(customerProblem('', 'Sharma Ji', [], undefined, ledgersMayBePartial(true, 0))).toEqual({ kind: 'customer-unsaved', name: 'Sharma Ji' });
  });
});

/* The mouse: the document mousedown runs first, then the input's blur, then the click (#1252). */
describe('outsideMouseDownAction', () => {
  const ramesh = 'Ramesh Stores';

  it('leaves the text alone while the input has focus, so the blur decides', () => {
    expect(outsideMouseDownAction(true)).toBe('close-only');
    expect(outsideMouseDownAction(false)).toBe('close-and-restore');
  });

  /** What the box does for a click outside it: the mousedown, then the blur. Returns the text left in the box and the blur's action. */
  function mouseClickOutside(typed: string, focused: boolean) {
    let text = typed;
    if (outsideMouseDownAction(focused) === 'close-and-restore') text = ramesh;
    return { text, blur: blurAction(text, ramesh, ledgers) };
  }

  it('picks the other customer when an exact name is typed over a picked one and a mouse click leaves the box', () => {
    expect(mouseClickOutside('Gupta Kirana', true).blur).toEqual({ kind: 'select', ledger: ledgers[2] });
  });

  it('puts the picked label back when the typed text is not one name', () => {
    expect(mouseClickOutside('Sharma Ji', true).blur).toEqual({ kind: 'restore' });
  });

  it('gives the same answer as Tab, which is a blur with no mousedown', () => {
    for (const typed of ['Gupta Kirana', 'Sharma Ji', 'Ramesh', ramesh]) {
      expect(mouseClickOutside(typed, true).blur).toEqual(blurAction(typed, ramesh, ledgers));
    }
  });
});

describe('customerProblem after a failed lookup', () => {
  it('says the check failed, with no add offer, when the lookup for this name failed', () => {
    expect(customerProblem('', 'Sharma Ji', ledgers, { name: 'Sharma Ji', found: null, failed: true }, true)).toEqual({ kind: 'customer-lookup-failed', name: 'Sharma Ji' });
  });

  it('forgets the failure when the text changes', () => {
    expect(customerProblem('', 'Sharma Jii', ledgers, { name: 'Sharma Ji', found: null, failed: true }, true)).toEqual({ kind: 'customer-pending' });
  });

  it('still names an ambiguous or exact match first', () => {
    expect(customerProblem('', 'Ramesh', ledgers, { name: 'Ramesh', found: null, failed: true }, true)).toEqual({ kind: 'customer-ambiguous', name: 'Ramesh', count: 2 });
  });
});

/* #1350 should-fix 3: the composer's load replaces the list while a server-found customer is picked. */
describe('keepPickedLedger', () => {
  const page = [ledgers[0], ledgers[1]];
  const past = { id: 900, name: 'Sharma Traders', gst: '' };

  it('keeps a picked ledger that is not in the loaded page', () => {
    expect(keepPickedLedger(page, [...ledgers, past], '900')).toEqual([...page, past]);
  });

  it('does not add it twice when the loaded page has it, and adds nothing when none is picked', () => {
    expect(keepPickedLedger([...page, past], [past], '900')).toEqual([...page, past]);
    expect(keepPickedLedger(page, [past], '')).toEqual(page);
    expect(keepPickedLedger(page, [], '900')).toEqual(page);
  });
});

/* #1350 should-fix 4: a part of a name on the page does not settle a partial list. */
describe('server lookup on a partial list', () => {
  const page = [{ id: 1, name: 'Ravi Traders', gst: '' }];
  const ravi = { id: 77, name: 'Ravi', gst: '' };

  it('asks the server when the page has only a part of the name, and not when it has the exact name', () => {
    expect(needsServerLookup(matchTypedLedger('Ravi', page), true)).toBe(true);
    expect(needsServerLookup(matchTypedLedger('Zed', page), true)).toBe(true);
    expect(needsServerLookup(matchTypedLedger('Ravi Traders', page), true)).toBe(false);
    expect(needsServerLookup(matchTypedLedger('Ravi', page), false)).toBe(false);
  });

  it('says nothing about a partly matching name until the server answers, then counts what it found', () => {
    expect(customerProblem('', 'Ravi', page, { name: 'Ravi', found: null }, true)).toEqual({ kind: 'customer-pending' });
    expect(customerProblem('', 'Ravi', page, undefined, true)).toEqual({ kind: 'customer-pending' });
    expect(customerProblem('', 'Ravi', page, { name: 'Ravi', found: [ravi] }, true)).toEqual({ kind: 'customer-pending' });
    expect(customerProblem('', 'Ravi', page, { name: 'Ravi', found: [page[0]] }, true)).toEqual({ kind: 'customer-ambiguous', name: 'Ravi', count: 1 });
    expect(customerProblem('', 'Ravi', page, undefined, false)).toEqual({ kind: 'customer-ambiguous', name: 'Ravi', count: 1 });
  });
});

/* #1373, Vikram's must 1: an exact name picked on blur waits for the press to end. */
describe('deferredPickStillDue', () => {
  const atBlur = { query: 'acme traders ', value: '' };

  it('picks when the box is as it was at the blur', () => {
    expect(deferredPickStillDue(atBlur, { query: 'acme traders ', value: '' })).toBe(true);
  });

  it('does not pick once the text has changed', () => {
    expect(deferredPickStillDue(atBlur, { query: 'acme traders 2', value: '' })).toBe(false);
  });

  it('does not pick once a customer was picked meanwhile (Create invoice picked it, or a row was chosen)', () => {
    expect(deferredPickStillDue(atBlur, { query: 'Acme Traders', value: '7' })).toBe(false);
    expect(deferredPickStillDue(atBlur, { query: 'acme traders ', value: '7' })).toBe(false);
  });

  it('over a picked customer, does not pick once that pick changed or was cleared', () => {
    const over = { query: 'Bharat Steel', value: '3' };
    expect(deferredPickStillDue(over, { query: 'Bharat Steel', value: '3' })).toBe(true);
    expect(deferredPickStillDue(over, { query: 'Bharat Steel', value: '' })).toBe(false);
  });
});

/* #1393: typing over a picked customer drops the pick. Agent notes, tests 1 and 3. */
describe('isTypedOverLedger', () => {
  const sharma = { id: 1, name: 'Sharma Traders', gst: '07AAACS1234A1ZB' };

  it('is false for the name or the box label, case and extra spaces ignored', () => {
    expect(isTypedOverLedger('Sharma Traders', sharma)).toBe(false);
    expect(isTypedOverLedger('  sharma   TRADERS ', sharma)).toBe(false);
    expect(isTypedOverLedger('Sharma Traders (07AAACS1234A1ZB)', sharma)).toBe(false);
    expect(isTypedOverLedger('sharma traders (07aaacs1234a1zb)', sharma)).toBe(false);
  });

  it('is true for another name, a part of the name, and an empty box', () => {
    expect(isTypedOverLedger('Patel Brothers', sharma)).toBe(true);
    expect(isTypedOverLedger('Sharma Trader', sharma)).toBe(true);
    expect(isTypedOverLedger('', sharma)).toBe(true);
    expect(isTypedOverLedger('   ', sharma)).toBe(true);
  });

  it('with no GSTIN, only the name counts', () => {
    expect(isTypedOverLedger('Kumar Stores', { name: 'Kumar Stores', gst: '' })).toBe(false);
    expect(isTypedOverLedger('Kumar Stores ()', { name: 'Kumar Stores', gst: '' })).toBe(true);
  });
});

describe('customerProblem once typing dropped the pick', () => {
  const page = [{ id: 1, name: 'Sharma Traders', gst: '' }, { id: 2, name: 'Mehta Traders', gst: '' }];

  it('an emptied box asks for a customer', () => {
    expect(customerProblem('', '', page, undefined, false)).toEqual({ kind: 'customer' });
  });

  it('a name that is not saved says so', () => {
    expect(customerProblem('', 'Patel Brothers', page, undefined, false)).toEqual({ kind: 'customer-unsaved', name: 'Patel Brothers' });
  });
});

/* #1486: a quotation's customer past the first page of ledgers. */
describe('savedLedgerToFetch', () => {
  const page = [{ id: 1 }, { id: 2 }];

  it('asks for the customer that is not in the loaded page', () => {
    expect(savedLedgerToFetch(true, page, '600')).toBe(600);
  });

  it('asks for nothing when the customer is in the page, so no extra request is made', () => {
    expect(savedLedgerToFetch(true, page, '2')).toBeNull();
  });

  it('waits until the page is loaded, and asks for nothing when no customer is picked', () => {
    expect(savedLedgerToFetch(false, [], '600')).toBeNull();
    expect(savedLedgerToFetch(true, page, '')).toBeNull();
  });

  it('counts the page that just arrived even while the state is still empty', () => {
    const state: { id: number }[] = [];
    expect(savedLedgerToFetch(true, [...page, ...state], '2')).toBeNull();
    expect(savedLedgerToFetch(true, [...page, ...state], '600')).toBe(600);
  });

  it('adds the fetched customer to the list once, with withLedger', () => {
    const fetched = { id: 600, name: 'Zzz Out Of State Traders', gst: '29ABCDE1234F1Z0' };
    const next = withLedger<{ id: number }>(page, fetched);
    expect(next.map((l) => l.id)).toEqual([1, 2, 600]);
    expect(savedLedgerToFetch(true, next, '600')).toBeNull();
    expect(withLedger(next, fetched)).toBe(next);
  });
});
