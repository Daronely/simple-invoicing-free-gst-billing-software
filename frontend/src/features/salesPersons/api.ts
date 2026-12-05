import api from '../../api/client';
import type { SalesPerson } from '../../types/api';

/** Who made a sale (#1456, #1483). Anyone in the company can list; admin and manager change. */
export const salesPersonQueryKeys = {
  all: ['sales-persons'] as const,
  list: (includeInactive: boolean) => ['sales-persons', includeInactive ? 'all' : 'active'] as const,
};

/** A–Z by name, as the server sorts them. Without `includeInactive`, only the active ones. */
export async function fetchSalesPersons(includeInactive = false): Promise<SalesPerson[]> {
  const res = await api.get<SalesPerson[]>('/sales-persons/', { params: includeInactive ? { include_inactive: true } : undefined });
  return res.data;
}

export async function addSalesPerson(name: string): Promise<SalesPerson> {
  const res = await api.post<SalesPerson>('/sales-persons/', { name });
  return res.data;
}

/** Rename, remove (is_active false) or bring back (is_active true). */
export async function updateSalesPerson(id: number, patch: { name?: string; is_active?: boolean }): Promise<SalesPerson> {
  const res = await api.put<SalesPerson>(`/sales-persons/${id}`, patch);
  return res.data;
}
