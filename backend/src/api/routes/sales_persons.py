"""The company's sales persons (#1456): add, rename, deactivate, reactivate.

No delete: a bill keeps its sales person for life. Anyone in the company can
list them (the bill composer needs the names); only an admin or manager changes
the list. Every query is scoped to the active company.
"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.api.deps import get_active_company, get_current_user, require_company_role
from src.db.session import get_db
from src.models.company import CompanyProfile
from src.models.sales_person import SalesPerson
from src.models.user import User, UserRole
from src.api.pagination import MAX_PAGE
from src.schemas.sales_person import (
    SalesPersonCreate,
    SalesPersonInvoicesOut,
    SalesPersonOut,
    SalesPersonSummaryOut,
    SalesPersonUpdate,
)
from src.services.sales_persons import (
    find_by_name,
    find_sales_person,
    person_invoices,
    sales_person_query,
    summary_rows,
)

router = APIRouter()
editor = require_company_role(UserRole.admin, UserRole.manager)


def _duplicate(existing: SalesPerson) -> HTTPException:
    if existing.is_active:
        detail = f"{existing.name} is already in your list."
    else:
        detail = f"{existing.name} is already in your list, but not active. Make them active again instead."
    return HTTPException(status_code=409, detail=detail)


def _refuse_duplicate(db: Session, company_id: int, name: str, *, keep_id: int | None = None) -> None:
    existing = find_by_name(db, company_id, name)
    if existing is not None and existing.id != keep_id:
        raise _duplicate(existing)


def _commit(db: Session, company_id: int, name: str) -> None:
    """Commit; two saves of the same name at once end in one row and a 409."""
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = find_by_name(db, company_id, name)
        if existing is None:
            raise
        raise _duplicate(existing)


@router.get("", response_model=list[SalesPersonOut], include_in_schema=False)
@router.get("/", response_model=list[SalesPersonOut])
def list_sales_persons(
    include_inactive: bool = Query(False),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    query = sales_person_query(db, active_company.id)
    if not include_inactive:
        query = query.filter(SalesPerson.is_active.is_(True))
    return query.order_by(func.lower(SalesPerson.name).asc(), SalesPerson.id.asc()).all()


def _check_range(date_from: date | None, date_to: date | None) -> None:
    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(status_code=400, detail="date_from must be before or equal to date_to")


# Declared before the "/{sales_person_id}" routes so "summary" is never read as an id.
@router.get("/summary", response_model=SalesPersonSummaryOut)
def sales_person_summary(
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Each sales person's bills, billed, credit notes, received, TDS and balance (#1457)."""
    _check_range(date_from, date_to)
    rows, totals = summary_rows(db, active_company.id, date_from, date_to)
    return SalesPersonSummaryOut(date_from=date_from, date_to=date_to, rows=rows, totals=totals)


def _invoices_out(
    db: Session,
    company_id: int,
    person: SalesPerson | None,
    date_from: date | None,
    date_to: date | None,
    page: int,
    page_size: int,
) -> SalesPersonInvoicesOut:
    items, total, totals = person_invoices(db, company_id, person, date_from, date_to, page, page_size)
    return SalesPersonInvoicesOut(
        sales_person_id=person.id if person else None,
        name=person.name if person else None,
        is_active=person.is_active if person else None,
        date_from=date_from,
        date_to=date_to,
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size if total > 0 else 1,
        totals=totals,
    )


# Also before "/{sales_person_id}/invoices", so "none" is never read as an id.
@router.get("/none/invoices", response_model=SalesPersonInvoicesOut)
def no_sales_person_invoices(
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    page: int = Query(1, ge=1, le=MAX_PAGE),
    page_size: int = Query(20, ge=1, le=500),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """The bills with no sales person: the summary's no-sales-person row (#1484)."""
    _check_range(date_from, date_to)
    return _invoices_out(db, active_company.id, None, date_from, date_to, page, page_size)


@router.get("/{sales_person_id}/invoices", response_model=SalesPersonInvoicesOut)
def sales_person_invoices(
    sales_person_id: int,
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    page: int = Query(1, ge=1, le=MAX_PAGE),
    page_size: int = Query(20, ge=1, le=500),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """One sales person's bills, newest first, with totals over the whole filtered set (#1457)."""
    _check_range(date_from, date_to)
    person = find_sales_person(db, active_company.id, sales_person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="Sales person not found")
    return _invoices_out(db, active_company.id, person, date_from, date_to, page, page_size)


@router.post("", response_model=SalesPersonOut, include_in_schema=False)
@router.post("/", response_model=SalesPersonOut)
def create_sales_person(
    payload: SalesPersonCreate,
    db: Session = Depends(get_db),
    _: User = Depends(editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    _refuse_duplicate(db, active_company.id, payload.name)
    person = SalesPerson(company_id=active_company.id, name=payload.name, is_active=True)
    db.add(person)
    _commit(db, active_company.id, payload.name)
    db.refresh(person)
    return person


@router.put("/{sales_person_id}", response_model=SalesPersonOut)
def update_sales_person(
    sales_person_id: int,
    payload: SalesPersonUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    person = find_sales_person(db, active_company.id, sales_person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="Sales person not found")

    if payload.name is not None and payload.name != person.name:
        _refuse_duplicate(db, active_company.id, payload.name, keep_id=person.id)
        person.name = payload.name
    if payload.is_active is not None:
        person.is_active = payload.is_active
    _commit(db, active_company.id, person.name)
    db.refresh(person)
    return person
