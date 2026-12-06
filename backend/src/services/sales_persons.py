"""Sales persons on sales bills (#1456): which one a bill may carry.

A sales person is a name in the company's list. A bill points at it, so a rename
shows on every bill. Every lookup here is scoped to the bill's company: an id
from another company reads as unknown, the same as an id that does not exist.

The company setting ``enable_sales_persons`` is not checked here on purpose. It
only tells the screens to show the feature; turning it off must not make an old
bill that has a sales person fail to save.
"""

from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session, lazyload, load_only

from src.models.invoice import Invoice
from src.models.sales_person import SalesPerson
from src.schemas.invoice import InvoiceCreate
from src.services.invoice_payments import InvoicePaymentSummary, build_invoice_payment_summaries

NOT_SALES = "A sales person can only be put on a sales bill, not on a purchase bill."
NOT_FOUND = "That sales person isn't in this company's list. Pick one from the list."


def sales_person_query(db: Session, company_id: int):
    return db.query(SalesPerson).filter(SalesPerson.company_id == company_id)


def find_sales_person(db: Session, company_id: int, person_id: int) -> SalesPerson | None:
    return sales_person_query(db, company_id).filter(SalesPerson.id == person_id).first()


def find_by_name(db: Session, company_id: int, name: str) -> SalesPerson | None:
    """The person with this name in the company, ignoring case."""
    return (
        sales_person_query(db, company_id)
        .filter(func.lower(SalesPerson.name) == name.lower())
        .first()
    )


def inactive_message(person: SalesPerson) -> str:
    return (
        f"{person.name} is no longer an active sales person. Pick someone else, "
        "or make them active again in Settings."
    )


def _require_usable(db: Session, company_id: int, voucher_type: str, person_id: int) -> int:
    if voucher_type != "sales":
        raise HTTPException(status_code=400, detail=NOT_SALES)
    person = find_sales_person(db, company_id, person_id)
    if person is None:
        raise HTTPException(status_code=400, detail=NOT_FOUND)
    if not person.is_active:
        raise HTTPException(status_code=400, detail=inactive_message(person))
    return person.id


def sales_person_for_new_bill(db: Session, company_id: int, payload: InvoiceCreate) -> int | None:
    """The sales person a new bill gets, or a 400 when it can't have that one."""
    if payload.sales_person_id is None:
        return None
    return _require_usable(db, company_id, payload.voucher_type, payload.sales_person_id)


def sales_person_after_edit(db: Session, invoice: Invoice, payload: InvoiceCreate) -> int | None:
    """The sales person an edited bill ends up with.

    Left out keeps what is stored and null clears it. Sending the stored one again
    keeps it even if that person has since been deactivated, so an old bill stays
    editable; any other person must be active and in this company's list.
    """
    if "sales_person_id" not in payload.model_fields_set:
        return invoice.sales_person_id
    requested = payload.sales_person_id
    if requested is None or requested == invoice.sales_person_id:
        return requested
    return _require_usable(db, invoice.company_id, payload.voucher_type, requested)


def copied_sales_person_id(db: Session, original: Invoice) -> int | None:
    """What a server-side copy of ``original`` carries: its person, if still active."""
    if original.sales_person_id is None or original.voucher_type != "sales":
        return None
    person = find_sales_person(db, original.company_id, original.sales_person_id)
    return person.id if person is not None and person.is_active else None


# ── Sales and payment status per sales person (#1457) ───────────────────────


def _money(value) -> Decimal:
    return Decimal(str(value or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def sales_bills_query(db: Session, company_id: int, date_from: date | None, date_to: date | None):
    """Active sales bills of the company with a bill date in the range, ends included.

    Cancelled bills and purchases are out. The date test is the one the invoice
    list uses, so a bill dated at any time on the end day counts.
    """
    query = db.query(Invoice).filter(
        Invoice.company_id == company_id,
        Invoice.voucher_type == "sales",
        Invoice.status == "active",
    )
    if date_from is not None:
        query = query.filter(func.date(Invoice.invoice_date) >= date_from)
    if date_to is not None:
        query = query.filter(func.date(Invoice.invoice_date) <= date_to)
    return query


# Only what the totals and ``build_invoice_payment_summaries`` read. Loading whole
# rows would pull the logo copy saved on every bill (``company_logo_data``).
_TOTAL_COLUMNS = (Invoice.id, Invoice.total_amount, Invoice.sales_person_id, Invoice.due_date)
_PAGE_COLUMNS = (Invoice.invoice_number, Invoice.invoice_date, Invoice.ledger_id, Invoice.ledger_name)


def totals_for(invoices: list[Invoice], summaries: dict[int, InvoicePaymentSummary]) -> dict:
    billed = credit = received = tds = balance = Decimal("0.00")
    for invoice in invoices:
        summary = summaries[invoice.id]
        billed += _money(invoice.total_amount)
        credit += _money(summary.credited_amount)
        received += _money(summary.paid_amount)
        tds += _money(summary.tds_amount)
        balance += _money(summary.remaining_amount)
    return {
        "bills": len(invoices),
        "billed": float(billed),
        "credit_notes": float(credit),
        "received": float(received),
        "tds": float(tds),
        "balance": float(balance),
    }


def summary_rows(db: Session, company_id: int, date_from: date | None, date_to: date | None) -> tuple[list[dict], dict]:
    """One row per sales person plus one for bills with none, and the grand totals.

    Every payment figure comes from ``build_invoice_payment_summaries``, the code
    the invoice list and Dues use; nothing is stored per sales person. People who
    are active are listed even with no bills; a deactivated one is listed only if
    they have bills in the range. The no-sales-person row is always there so the
    rows add up to the period's sales.
    """
    invoices = (
        sales_bills_query(db, company_id, date_from, date_to)
        .options(load_only(*_TOTAL_COLUMNS), lazyload("*"))
        .all()
    )
    summaries = build_invoice_payment_summaries(db, invoices)

    by_person: dict[int | None, list[Invoice]] = {}
    for invoice in invoices:
        by_person.setdefault(invoice.sales_person_id, []).append(invoice)

    people = sales_person_query(db, company_id).all()
    rows = [
        {"sales_person_id": person.id, "name": person.name, "is_active": person.is_active,
         **totals_for(by_person.get(person.id, []), summaries)}
        for person in people
        if person.is_active or person.id in by_person
    ]
    rows.sort(key=lambda row: (row["name"].lower(), row["sales_person_id"]))
    rows.append({"sales_person_id": None, "name": None, "is_active": None,
                 **totals_for(by_person.get(None, []), summaries)})
    return rows, totals_for(invoices, summaries)


def person_invoices(
    db: Session,
    company_id: int,
    person: SalesPerson | None,
    date_from: date | None,
    date_to: date | None,
    page: int,
    page_size: int,
) -> tuple[list[dict], int, dict]:
    """One page of the person's bills, newest first, and totals over all of them.

    ``person`` None lists the bills with no sales person (#1484): the summary's
    no-sales-person row, so its "See bills" shows exactly the bills it counts.
    """
    query = sales_bills_query(db, company_id, date_from, date_to)
    if person is None:
        query = query.filter(Invoice.sales_person_id.is_(None))
    else:
        query = query.filter(Invoice.sales_person_id == person.id)
    everything = query.options(load_only(*_TOTAL_COLUMNS), lazyload("*")).all()
    summaries = build_invoice_payment_summaries(db, everything)
    totals = totals_for(everything, summaries)

    page_rows = (
        query.options(load_only(*_TOTAL_COLUMNS, *_PAGE_COLUMNS), lazyload("*"))
        .order_by(Invoice.invoice_date.desc(), Invoice.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    items = []
    for invoice in page_rows:
        summary = summaries[invoice.id]
        items.append({
            "invoice_id": invoice.id,
            "invoice_number": invoice.invoice_number,
            "invoice_date": invoice.invoice_date,
            "ledger_id": invoice.ledger_id,
            "ledger_name": invoice.ledger_name,
            "total_amount": float(_money(invoice.total_amount)),
            "credit_notes": summary.credited_amount,
            "received": summary.paid_amount,
            "tds": summary.tds_amount,
            "balance": summary.remaining_amount,
            "payment_status": summary.payment_status,
        })
    return items, len(everything), totals
