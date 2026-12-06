"""A paged MCP list must reach every row: no page may be cut after it was fetched (#1459)."""

from __future__ import annotations

from datetime import datetime

import pytest

import src.mcp_server.truncation as truncation
from src.models.invoice import Invoice, InvoiceItem
from src.models.product import Product

INVOICES = 51
# 42 invoices carry two GST rates and 9 carry one: 42 * 2 + 9 = 93 tax ledger entries.
TWO_RATE_INVOICES = 42
LEDGER_ENTRIES = 93
PERIOD = {"from_date": "2026-01-01", "to_date": "2026-12-31"}


@pytest.fixture
def invoices(db_session, db_user, company):
    product = Product(company_id=company.id, name="Widget", sku="W-1", price=100, gst_rate=18)
    db_session.add(product)
    db_session.flush()
    created = []
    for index in range(INVOICES):
        invoice = Invoice(
            company_id=company.id,
            ledger_name=f"Customer {index:03d} " + "x" * 80,
            ledger_address="12 Long Road " + "y" * 120,
            created_by=db_user.id,
            invoice_number=f"INV-{index:03d}",
            voucher_type="sales",
            status="active",
            total_amount=118,
            invoice_date=datetime(2026, 2, 1 + index % 27),
            due_date=datetime(2026, 3, 1 + index % 27),
        )
        db_session.add(invoice)
        db_session.flush()
        rates = (5, 18) if index < TWO_RATE_INVOICES else (18,)
        for rate in rates:
            db_session.add(
                InvoiceItem(
                    invoice_id=invoice.id, product_id=product.id, quantity=1, unit_price=100,
                    gst_rate=rate, taxable_amount=100, tax_amount=rate, cgst_amount=rate / 2,
                    sgst_amount=rate / 2, igst_amount=0, line_total=100 + rate,
                )
            )
        created.append(invoice)
    db_session.commit()
    return created


@pytest.fixture
def small_budget(monkeypatch):
    # A page of 50 invoices is far over this, a handful of rows is not.
    monkeypatch.setattr(truncation, "MAX_RESPONSE_BYTES", 12_000)


def _structured(body):
    return body["result"]["structuredContent"]


def _walk(mcp_call, tool, arguments, row_key, rows_field="items"):
    """Page the way a model would: with the page_size and page numbers the result reports."""
    arguments = dict(arguments)
    seen, calls, first = [], 0, None
    while True:
        result = _structured(mcp_call.call_tool(tool, arguments))
        calls += 1
        first = first or result
        assert "_truncated" not in result, result.get("_truncated")
        seen.extend(row_key(row) for row in result[rows_field])
        assert result["page"] <= result["total_pages"]
        if result["page"] >= result["total_pages"] or calls > 200:
            return seen, first
        arguments = {**arguments, "page": result["page"] + 1, "page_size": result["page_size"]}


def test_invoices_list_walk_reaches_every_invoice_once(mcp_call, invoices, small_budget):
    seen, first = _walk(mcp_call, "invoices_list", {"page_size": 50}, lambda row: row["id"])
    assert sorted(seen) == sorted(invoice.id for invoice in invoices)
    assert len(seen) == len(set(seen)) == INVOICES
    assert first["page_size"] < 50
    assert first["_page_size_reduced"]["requested_page_size"] == 50
    assert len(first["items"]) == first["page_size"]


def test_invoices_list_at_the_default_page_size_loses_nothing(mcp_call, invoices, small_budget):
    seen, _ = _walk(mcp_call, "invoices_list", {}, lambda row: row["id"])
    assert sorted(seen) == sorted(invoice.id for invoice in invoices)


def test_asking_for_a_later_page_starts_at_the_same_row(mcp_call, client, company, invoices, small_budget):
    """page=2 of 20 is rows 21-40 however far the page size is lowered."""
    expected = [
        row["id"]
        for row in client.get(
            "/api/invoices/", params={"page": 2, "page_size": 20}, headers={"X-Company-Id": str(company.id)}
        ).json()["items"]
    ]
    result = _structured(mcp_call.call_tool("invoices_list", {"page": 2, "page_size": 20}))
    assert result["page_size"] < 20
    start = (result["page"] - 1) * result["page_size"]
    assert start == 20
    assert [row["id"] for row in result["items"]] == expected[: len(result["items"])]


def test_dues_walk_reaches_every_invoice_once(mcp_call, invoices, small_budget):
    seen, first = _walk(mcp_call, "invoices_list_dues", {"page_size": 50}, lambda row: row["id"])
    assert sorted(seen) == sorted(invoice.id for invoice in invoices)
    assert len(seen) == len(set(seen))
    assert first["page_size"] < 50


def test_tax_ledger_walk_reaches_every_entry_once(mcp_call, invoices, small_budget):
    seen, first = _walk(mcp_call, "tax_ledger_get", PERIOD, lambda row: (row["entry_id"], row["gst_rate"]), "entries")
    assert len(seen) == len(set(seen)) == LEDGER_ENTRIES
    assert first["total"] == LEDGER_ENTRIES
    assert first["total_pages"] > 1


def test_tax_ledger_rest_pages_entries_but_keeps_full_totals(client, company, invoices):
    headers = {"X-Company-Id": str(company.id)}
    whole = client.get("/api/ledgers/tax-ledger/", params=PERIOD, headers=headers).json()
    assert len(whole["entries"]) == LEDGER_ENTRIES
    assert whole["page"] is None and whole["total_pages"] is None
    page = client.get("/api/ledgers/tax-ledger/", params={**PERIOD, "page": 2, "page_size": 40}, headers=headers).json()
    assert [(e["entry_id"], e["gst_rate"]) for e in page["entries"]] == [
        (e["entry_id"], e["gst_rate"]) for e in whole["entries"][40:80]
    ]
    assert (page["page"], page["page_size"], page["total"], page["total_pages"]) == (2, 40, LEDGER_ENTRIES, 3)
    assert page["totals"] == whole["totals"]
    assert page["liability"] == whole["liability"]


def test_a_single_row_over_budget_is_cut_and_the_note_does_not_lie(mcp_call, invoices, monkeypatch):
    monkeypatch.setattr(truncation, "MAX_RESPONSE_BYTES", 600)
    result = _structured(mcp_call.call_tool("invoices_list", {"page_size": 5}))
    note = result["_truncated"]
    assert result["page_size"] == 1
    assert note["returned"] == len(result["items"])
    assert "NOT on any other page" in note["hint"]
