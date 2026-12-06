from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, StringConstraints

# Trimmed, then 1-100 characters: the column is VARCHAR(100).
SalesPersonName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class SalesPersonCreate(BaseModel):
    name: SalesPersonName


class SalesPersonUpdate(BaseModel):
    """Rename, deactivate or reactivate. A field left out stays as it is."""

    name: SalesPersonName | None = None
    is_active: bool | None = None


class SalesPersonOut(BaseModel):
    id: int
    name: str
    is_active: bool
    created_at: datetime | None = None
    updated_at: datetime | None = None

    class Config:
        from_attributes = True


class SalesPersonTotals(BaseModel):
    """Money figures for a set of bills. `balance` is the sum of each bill's own
    remaining amount, which never goes below zero on a bill."""

    bills: int
    billed: float
    credit_notes: float
    received: float
    tds: float
    balance: float


class SalesPersonSummaryRow(SalesPersonTotals):
    # Null on the one row for bills that have no sales person.
    sales_person_id: int | None = None
    name: str | None = None
    is_active: bool | None = None


class SalesPersonSummaryOut(BaseModel):
    date_from: date | None = None
    date_to: date | None = None
    rows: list[SalesPersonSummaryRow]
    totals: SalesPersonTotals


class SalesPersonInvoiceRow(BaseModel):
    invoice_id: int
    invoice_number: str | None = None
    invoice_date: datetime
    ledger_id: int | None = None
    ledger_name: str | None = None
    total_amount: float
    credit_notes: float
    received: float
    tds: float
    balance: float
    payment_status: str


class SalesPersonInvoicesOut(BaseModel):
    # All three null on /sales-persons/none/invoices: the bills with no sales person.
    sales_person_id: int | None = None
    name: str | None = None
    is_active: bool | None = None
    date_from: date | None = None
    date_to: date | None = None
    items: list[SalesPersonInvoiceRow]
    total: int
    page: int
    page_size: int
    total_pages: int
    # Over every bill in the filtered set, not only this page.
    totals: SalesPersonTotals
