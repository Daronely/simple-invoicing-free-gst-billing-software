import type { Invoice, SalesPerson } from '../../types/api';

/**
 * Sales persons on sales bills (#1483): the words and choices of the Settings
 * page, the composer box and the Invoice Feed column, kept here so they can be
 * tested without rendering.
 */

/** Admin and manager add, rename, remove and bring back (the same roles as the API). */
export function canManageSalesPersons(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'manager';
}

/** The list as the Settings page shows it: active names, then the removed ones. Both stay A–Z. */
export function splitSalesPersons(persons: SalesPerson[]): { active: SalesPerson[]; removed: SalesPerson[] } {
  return {
    active: persons.filter((person) => person.is_active),
    removed: persons.filter((person) => !person.is_active),
  };
}

/**
 * `Ravi is already in your list.` when the typed name is one in the list, in any
 * case, removed ones too (the server refuses those as well). `keepId` is the
 * person being renamed, who may keep their own name.
 */
export function duplicateNameError(typed: string, persons: SalesPerson[], keepId?: number): string {
  const name = typed.trim().toLowerCase();
  if (!name) return '';
  const existing = persons.find((person) => person.id !== keepId && person.name.trim().toLowerCase() === name);
  return existing ? `${existing.name} is already in your list.` : '';
}

export type SalesPersonOption = { value: string; label: string };

/** The bill's own person while it is edited, so a removed one stays picked. */
export type KeptSalesPerson = { id: number; name: string } | null;

/**
 * The composer's options: `None` first, then the active persons A–Z. A bill being
 * edited keeps its own person even after they were removed, as `Imran (removed)`;
 * a removed person is never offered on any other bill. `active` is undefined
 * while the list loads: the edited bill's person shows by name until it is known.
 */
export function composerSalesPersonOptions(active: SalesPerson[] | undefined, kept: KeptSalesPerson): SalesPersonOption[] {
  const options: SalesPersonOption[] = [
    { value: '', label: 'None' },
    ...(active ?? []).filter((person) => person.is_active).map((person) => ({ value: String(person.id), label: person.name })),
  ];
  if (kept && !options.some((option) => option.value === String(kept.id))) {
    options.push({ value: String(kept.id), label: active ? `${kept.name} (removed)` : kept.name });
  }
  return options;
}

/**
 * What the box shows and the bill saves. A pick that is not among the options
 * (the remembered person was removed, or a copied bill's person is no longer
 * active) is `None`, never a name the box does not list.
 */
export function effectiveSalesPersonId(picked: string, options: SalesPersonOption[]): string {
  return options.some((option) => option.value === picked) ? picked : '';
}

/**
 * The field on the saved bill. Only a sales bill, and only while the setting is
 * on, sends it: with the setting off an old bill keeps its name because the
 * field is left out, and `null` would clear it.
 */
export function salesPersonPayload(enabled: boolean, voucherType: string, picked: string): { sales_person_id?: number | null } {
  if (!enabled || voucherType !== 'sales') return {};
  return { sales_person_id: picked ? Number(picked) : null };
}

/** `Imran (removed)` for a removed person, else the name. Empty when the bill has none. */
export function salesPersonLabel(
  invoice: Pick<Invoice, 'sales_person_id' | 'sales_person_name'>,
  removedIds: ReadonlySet<number>,
): string {
  const name = invoice.sales_person_name?.trim();
  if (!name) return '';
  return invoice.sales_person_id != null && removedIds.has(invoice.sales_person_id) ? `${name} (removed)` : name;
}

/** The Invoice Feed column: only while the setting is on and a listed bill has a person. */
export function showSalesPersonColumn(enabled: boolean, invoices: Pick<Invoice, 'sales_person_name'>[]): boolean {
  return enabled && invoices.some((invoice) => Boolean(invoice.sales_person_name?.trim()));
}

/** The removed persons' ids, for the `(removed)` label. */
export function removedSalesPersonIds(persons: SalesPerson[] | undefined): Set<number> {
  return new Set((persons ?? []).filter((person) => !person.is_active).map((person) => person.id));
}

/** The composer's line under the box when the list is empty. Staff cannot open Settings, so they are told who can. */
export function noSalesPersonsHint(role: string | null | undefined): string {
  return canManageSalesPersons(role) ? 'No sales persons yet.' : 'No sales persons yet. Ask the owner to add them.';
}
