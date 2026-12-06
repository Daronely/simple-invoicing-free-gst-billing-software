"""Sales persons: the setting, the list and a sales person on each sales bill (#1456)."""

from datetime import date

import pytest

from src.models.company import CompanyProfile
from src.models.invoice import Invoice
from src.models.sales_person import SalesPerson
from src.models.user import UserRole
from src.services.company_access import add_membership
from tests.api import test_tenant_isolation as iso
from tests.api.test_tenant_isolation import act_as, shared_hosting  # noqa: F401 -- fixtures


def _ok(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def _refused(response, status=400) -> str:
    assert response.status_code == status, response.text
    return response.json()["detail"]


@pytest.fixture
def company(client, db_session):
    assert client.get("/api/company/").status_code == 200
    return db_session.query(CompanyProfile).first()


@pytest.fixture
def bill_parts(client, company):
    ledger = _ok(client.post("/api/ledgers/", json={
        "name": "Counter Customer", "address": "Pune", "gst": "", "phone_number": "9876543210",
    }))["id"]
    product = _ok(client.post("/api/products/", json={
        "sku": "SP-1", "name": "Widget", "price": 100, "gst_rate": 18, "maintain_inventory": False,
    }))["id"]
    return ledger, product


def _person(client, name: str) -> dict:
    return _ok(client.post("/api/sales-persons/", json={"name": name}))


def _body(bill_parts, **extra) -> dict:
    ledger, product = bill_parts
    return {
        "ledger_id": ledger,
        "voucher_type": "sales",
        "items": [{"product_id": product, "quantity": 1, "unit_price": 100}],
        **extra,
    }


def _bill(client, bill_parts, **extra):
    return client.post("/api/invoices/", json=_body(bill_parts, **extra))


def _edit(client, bill_parts, invoice_id: int, **extra):
    return client.put(f"/api/invoices/{invoice_id}", json=_body(bill_parts, **extra))


# ── The setting ──────────────────────────────────────────────────────────────


def test_setting_is_off_by_default_and_a_partial_update_keeps_it(client, company):
    profile = _ok(client.get("/api/company/"))
    assert profile["enable_sales_persons"] is False
    payload = {key: profile[key] for key in ("name", "address", "gst", "phone_number")}

    assert _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": True}))["enable_sales_persons"] is True
    # A client that doesn't know the setting (or sends null) keeps it.
    assert _ok(client.put("/api/company/", json=payload))["enable_sales_persons"] is True
    assert _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": None}))["enable_sales_persons"] is True
    assert _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": False}))["enable_sales_persons"] is False
    assert _ok(client.get("/api/company/"))["enable_sales_persons"] is False


def test_a_new_company_starts_with_the_setting_off(client, db_session, shared_hosting, act_as):
    act_as(iso._user(db_session, "new@shop.example"))
    created = _ok(client.post("/api/company/companies", json=iso._company_payload("Second Shop")))
    assert created["enable_sales_persons"] is False
    assert _ok(client.get("/api/company/", headers=iso._headers(created["id"])))["enable_sales_persons"] is False


def test_turning_the_setting_off_deletes_nothing(client, company, bill_parts):
    profile = _ok(client.get("/api/company/"))
    payload = {key: profile[key] for key in ("name", "address", "gst", "phone_number")}
    _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": True}))
    ravi = _person(client, "Ravi")
    bill = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))

    _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": False}))

    assert [p["name"] for p in _ok(client.get("/api/sales-persons/"))] == ["Ravi"]
    assert _ok(client.get(f"/api/invoices/{bill['id']}"))["sales_person_name"] == "Ravi"
    # An old bill with a name still saves while the setting is off.
    assert _ok(_edit(client, bill_parts, bill["id"]))["sales_person_id"] == ravi["id"]


# ── The list ─────────────────────────────────────────────────────────────────


def test_add_trims_the_name_and_starts_active(client, company):
    ravi = _ok(client.post("/api/sales-persons/", json={"name": "  Ravi Kumar  "}))
    assert ravi["name"] == "Ravi Kumar"
    assert ravi["is_active"] is True
    assert [p["id"] for p in _ok(client.get("/api/sales-persons/"))] == [ravi["id"]]


@pytest.mark.parametrize("name", ["", "   ", "x" * 101])
def test_a_blank_or_too_long_name_is_refused(client, company, name):
    assert client.post("/api/sales-persons/", json={"name": name}).status_code == 422


def test_a_100_character_name_is_kept(client, company):
    assert _person(client, "x" * 100)["name"] == "x" * 100


def test_the_same_name_twice_is_refused_ignoring_case(client, company):
    _person(client, "Ravi")
    assert _refused(client.post("/api/sales-persons/", json={"name": " RAVI "}), 409) == "Ravi is already in your list."
    assert len(_ok(client.get("/api/sales-persons/?include_inactive=true"))) == 1


def test_a_deactivated_name_is_still_taken(client, company):
    imran = _person(client, "Imran")
    _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": False}))
    detail = _refused(client.post("/api/sales-persons/", json={"name": "imran"}), 409)
    assert "Imran is already in your list" in detail and "active again" in detail


def test_the_same_name_in_another_company_is_fine(client, db_session, company):
    other = CompanyProfile(name="Other Shop", address="", gst="", phone_number="")
    db_session.add(other)
    db_session.commit()
    db_session.add(SalesPerson(company_id=other.id, name="Ravi"))
    db_session.commit()

    assert _person(client, "Ravi")["name"] == "Ravi"


def test_rename(client, company, bill_parts):
    ravi = _person(client, "Ravi")
    suresh = _person(client, "Suresh")
    bill = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))

    renamed = _ok(client.put(f"/api/sales-persons/{ravi['id']}", json={"name": "Ravi Kumar"}))
    assert (renamed["name"], renamed["is_active"]) == ("Ravi Kumar", True)
    # The bill stores the person, not the text, so it shows the new name.
    assert _ok(client.get(f"/api/invoices/{bill['id']}"))["sales_person_name"] == "Ravi Kumar"

    # Only the case changes: not a duplicate of itself.
    assert _ok(client.put(f"/api/sales-persons/{ravi['id']}", json={"name": "RAVI KUMAR"}))["name"] == "RAVI KUMAR"
    # Someone else's name is.
    assert _refused(client.put(f"/api/sales-persons/{suresh['id']}", json={"name": "ravi kumar"}), 409) == (
        "RAVI KUMAR is already in your list."
    )
    assert client.put(f"/api/sales-persons/{suresh['id']}", json={"name": " "}).status_code == 422


def test_deactivate_and_reactivate(client, company):
    imran = _person(client, "Imran")
    _person(client, "ravi")
    _person(client, "Anil")

    off = _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": False}))
    assert (off["name"], off["is_active"]) == ("Imran", False)
    # Active only by default, A-Z ignoring case; inactive ones on request.
    assert [p["name"] for p in _ok(client.get("/api/sales-persons/"))] == ["Anil", "ravi"]
    everyone = _ok(client.get("/api/sales-persons/", params={"include_inactive": "true"}))
    assert [(p["name"], p["is_active"]) for p in everyone] == [("Anil", True), ("Imran", False), ("ravi", True)]

    back = _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": True}))
    assert back["is_active"] is True
    assert [p["name"] for p in _ok(client.get("/api/sales-persons/"))] == ["Anil", "Imran", "ravi"]


def test_there_is_no_delete(client, company):
    ravi = _person(client, "Ravi")
    assert client.delete(f"/api/sales-persons/{ravi['id']}").status_code == 405
    assert len(_ok(client.get("/api/sales-persons/"))) == 1


def test_an_unknown_sales_person_is_404_on_change(client, company):
    assert client.put("/api/sales-persons/999", json={"name": "Nobody"}).status_code == 404


# ── On the bill ──────────────────────────────────────────────────────────────


def test_a_new_bill_has_no_sales_person_unless_one_is_picked(client, company, bill_parts):
    plain = _ok(_bill(client, bill_parts))
    assert (plain["sales_person_id"], plain["sales_person_name"]) == (None, None)

    ravi = _person(client, "Ravi")
    bill = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))
    assert (bill["sales_person_id"], bill["sales_person_name"]) == (ravi["id"], "Ravi")

    fetched = _ok(client.get(f"/api/invoices/{bill['id']}"))
    assert (fetched["sales_person_id"], fetched["sales_person_name"]) == (ravi["id"], "Ravi")
    listed = {row["id"]: row["sales_person_name"] for row in _ok(client.get("/api/invoices/"))["items"]}
    assert listed == {plain["id"]: None, bill["id"]: "Ravi"}


def test_edit_keeps_the_sales_person_when_left_out_and_clears_it_on_null(client, company, bill_parts):
    ravi = _person(client, "Ravi")
    suresh = _person(client, "Suresh")
    bill = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))

    kept = _ok(_edit(client, bill_parts, bill["id"], reference_notes="edited"))
    assert (kept["sales_person_id"], kept["sales_person_name"]) == (ravi["id"], "Ravi")

    changed = _ok(_edit(client, bill_parts, bill["id"], sales_person_id=suresh["id"]))
    assert (changed["sales_person_id"], changed["sales_person_name"]) == (suresh["id"], "Suresh")

    cleared = _ok(_edit(client, bill_parts, bill["id"], sales_person_id=None))
    assert (cleared["sales_person_id"], cleared["sales_person_name"]) == (None, None)
    assert _ok(_edit(client, bill_parts, bill["id"]))["sales_person_id"] is None

    added = _ok(_edit(client, bill_parts, bill["id"], sales_person_id=ravi["id"]))
    assert added["sales_person_id"] == ravi["id"]


def test_an_unknown_sales_person_is_refused(client, db_session, company, bill_parts):
    detail = _refused(_bill(client, bill_parts, sales_person_id=999))
    assert "isn't in this company's list" in detail
    assert db_session.query(Invoice).count() == 0

    bill = _ok(_bill(client, bill_parts))
    assert "isn't in this company's list" in _refused(_edit(client, bill_parts, bill["id"], sales_person_id=999))


def test_another_companys_sales_person_is_refused(client, db_session, company, bill_parts):
    other = CompanyProfile(name="Other Shop", address="", gst="", phone_number="")
    db_session.add(other)
    db_session.commit()
    theirs = SalesPerson(company_id=other.id, name="Theirs")
    db_session.add(theirs)
    db_session.commit()

    assert "isn't in this company's list" in _refused(_bill(client, bill_parts, sales_person_id=theirs.id))
    bill = _ok(_bill(client, bill_parts))
    assert "isn't in this company's list" in _refused(_edit(client, bill_parts, bill["id"], sales_person_id=theirs.id))
    assert _ok(client.get(f"/api/invoices/{bill['id']}"))["sales_person_id"] is None
    # Not listed, not changeable.
    assert _ok(client.get("/api/sales-persons/?include_inactive=true")) == []
    assert client.put(f"/api/sales-persons/{theirs.id}", json={"name": "Mine now"}).status_code == 404
    db_session.refresh(theirs)
    assert theirs.name == "Theirs"


def test_a_purchase_bill_cannot_have_a_sales_person(client, company, bill_parts):
    ravi = _person(client, "Ravi")
    detail = _refused(_bill(client, bill_parts, voucher_type="purchase", sales_person_id=ravi["id"]))
    assert detail == "A sales person can only be put on a sales bill, not on a purchase bill."

    purchase = _ok(_bill(client, bill_parts, voucher_type="purchase"))
    assert purchase["sales_person_id"] is None
    assert "sales bill" in _refused(
        _edit(client, bill_parts, purchase["id"], voucher_type="purchase", sales_person_id=ravi["id"])
    )
    # null on a purchase bill is just "none".
    assert _ok(_edit(client, bill_parts, purchase["id"], voucher_type="purchase", sales_person_id=None))["sales_person_id"] is None


def test_a_deactivated_person_cannot_go_on_a_bill_but_an_old_bill_still_edits(client, company, bill_parts):
    imran = _person(client, "Imran")
    old = _ok(_bill(client, bill_parts, sales_person_id=imran["id"]))
    other = _ok(_bill(client, bill_parts))
    _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": False}))

    detail = _refused(_bill(client, bill_parts, sales_person_id=imran["id"]))
    assert detail.startswith("Imran is no longer an active sales person.")
    assert "no longer an active" in _refused(_edit(client, bill_parts, other["id"], sales_person_id=imran["id"]))

    # The old bill keeps Imran whether the edit leaves the field out or sends it back.
    assert _ok(_edit(client, bill_parts, old["id"], reference_notes="x"))["sales_person_name"] == "Imran"
    resent = _ok(_edit(client, bill_parts, old["id"], sales_person_id=imran["id"]))
    assert (resent["sales_person_id"], resent["sales_person_name"]) == (imran["id"], "Imran")
    # Once cleared, Imran can't be put back while inactive.
    _ok(_edit(client, bill_parts, old["id"], sales_person_id=None))
    assert "no longer an active" in _refused(_edit(client, bill_parts, old["id"], sales_person_id=imran["id"]))


def test_cancel_and_restore_keep_the_sales_person(client, company, bill_parts):
    ravi = _person(client, "Ravi")
    bill = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))

    cancelled = _ok(client.delete(f"/api/invoices/{bill['id']}"))
    assert (cancelled["status"], cancelled["sales_person_id"], cancelled["sales_person_name"]) == ("cancelled", ravi["id"], "Ravi")

    # Restoring works even after the person has been deactivated.
    _ok(client.put(f"/api/sales-persons/{ravi['id']}", json={"is_active": False}))
    restored = _ok(client.post(f"/api/invoices/{bill['id']}/restore"))
    assert (restored["status"], restored["sales_person_id"], restored["sales_person_name"]) == ("active", ravi["id"], "Ravi")


def test_duplicate_copies_the_sales_person_only_while_active(client, db_session, company, bill_parts):
    ravi = _person(client, "Ravi")
    imran = _person(client, "Imran")
    with_ravi = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))
    with_imran = _ok(_bill(client, bill_parts, sales_person_id=imran["id"]))
    _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": False}))

    copy = _ok(client.post(f"/api/invoices/{with_ravi['id']}/duplicate"))
    assert _ok(client.get(f"/api/invoices/{copy['id']}"))["sales_person_id"] == ravi["id"]

    copy = _ok(client.post(f"/api/invoices/{with_imran['id']}/duplicate"))
    assert _ok(client.get(f"/api/invoices/{copy['id']}"))["sales_person_id"] is None


def test_existing_bills_are_not_back_filled(client, db_session, company, bill_parts):
    bill = _ok(_bill(client, bill_parts))
    _person(client, "Ravi")
    assert db_session.get(Invoice, bill["id"]).sales_person_id is None


# ── Roles and company scoping (shared hosting, real memberships) ─────────────


@pytest.fixture
def two_shops(client, db_session, shared_hosting, act_as):
    """Alice runs Alpha with a sales person; Bob runs Beta with one of his own."""
    alice = iso._user(db_session, "alice@alpha.example")
    bob = iso._user(db_session, "bob@beta.example")

    act_as(bob)
    beta = iso._create_company(client, "Beta Stores")
    bobs_person = _person(client, "Bobs Seller")

    act_as(alice)
    alpha = iso._create_company(client, "Alpha Traders")
    ledger = iso._create_ledger(client, "Alpha Customer")
    product = iso._create_product(client, "ALPHA-1")
    alices_person = _person(client, "Alices Seller")
    return alice, bob, alpha, beta, (ledger, product), alices_person, bobs_person


def test_another_companys_sales_persons_are_never_visible_or_usable(client, two_shops, act_as):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    in_alpha = iso._headers(alpha)

    listed = _ok(client.get("/api/sales-persons/?include_inactive=true", headers=in_alpha))
    assert [p["id"] for p in listed] == [alices_person["id"]]
    assert client.put(f"/api/sales-persons/{bobs_person['id']}", headers=in_alpha, json={"is_active": False}).status_code == 404

    ledger, product = parts
    body = {
        "ledger_id": ledger, "voucher_type": "sales",
        "items": [{"product_id": product, "quantity": 1, "unit_price": 100}],
    }
    refused = client.post("/api/invoices/", headers=in_alpha, json={**body, "sales_person_id": bobs_person["id"]})
    assert "isn't in this company's list" in _refused(refused)
    bill = _ok(client.post("/api/invoices/", headers=in_alpha, json={**body, "sales_person_id": alices_person["id"]}))
    assert bill["sales_person_name"] == "Alices Seller"

    # Bob can't reach Alpha's list at all, and his own list is his alone.
    act_as(bob)
    assert client.get("/api/sales-persons/", headers=in_alpha).status_code in (403, 404)
    assert [p["name"] for p in _ok(client.get("/api/sales-persons/", headers=iso._headers(beta)))] == ["Bobs Seller"]
    assert client.put(
        f"/api/sales-persons/{alices_person['id']}", headers=iso._headers(beta), json={"name": "Taken"},
    ).status_code == 404


def test_the_same_name_is_allowed_in_two_companies(client, two_shops, act_as):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    act_as(bob)
    assert _ok(client.post("/api/sales-persons/", headers=iso._headers(beta), json={"name": "alices seller"}))


@pytest.mark.parametrize("role, can_change", [
    (UserRole.admin, True),
    (UserRole.manager, True),
    (UserRole.staff, False),
])
def test_any_member_lists_only_admin_and_manager_change(client, db_session, two_shops, act_as, role, can_change):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    add_membership(db_session, bob, db_session.get(CompanyProfile, alpha), role)
    db_session.commit()

    act_as(bob)
    in_alpha = iso._headers(alpha)
    assert [p["name"] for p in _ok(client.get("/api/sales-persons/", headers=in_alpha))] == ["Alices Seller"]
    assert _ok(client.get("/api/sales-persons/?include_inactive=true", headers=in_alpha))

    added = client.post("/api/sales-persons/", headers=in_alpha, json={"name": f"New {role.value}"})
    changed = client.put(f"/api/sales-persons/{alices_person['id']}", headers=in_alpha, json={"is_active": False})
    expected = 200 if can_change else 403
    assert (added.status_code, changed.status_code) == (expected, expected), (added.text, changed.text)

    # Staff can still put a sales person on a bill they make.
    if not can_change:
        ledger, product = parts
        bill = _ok(client.post("/api/invoices/", headers=in_alpha, json={
            "ledger_id": ledger, "voucher_type": "sales", "sales_person_id": alices_person["id"],
            "items": [{"product_id": product, "quantity": 1, "unit_price": 100}],
        }))
        assert bill["sales_person_name"] == "Alices Seller"


# ── Sales and payment status per sales person (#1457) ───────────────────────


from tests.api.tds_helpers import add_sections, create_ledger as create_tds_ledger, post_voucher, set_company_pan  # noqa: E402


@pytest.fixture
def plain_parts(client, company):
    """A ledger and a no-GST product, so a bill's total is exactly its unit price."""
    ledger = _ok(client.post("/api/ledgers/", json={
        "name": "Counter Customer", "address": "Pune", "gst": "", "phone_number": "9876543210",
    }))["id"]
    product = _ok(client.post("/api/products/", json={
        "sku": "RPT-1", "name": "Plain Widget", "price": 100, "gst_rate": 0, "maintain_inventory": False,
    }))["id"]
    return ledger, product


def _sale(client, parts, price, day, person=None, ledger=None):
    ledger_id, product = parts
    body = {
        "ledger_id": ledger or ledger_id,
        "voucher_type": "sales",
        "invoice_date": day,
        "tax_inclusive": False,
        "apply_round_off": False,
        "items": [{"product_id": product, "quantity": 1, "unit_price": price}],
    }
    if person is not None:
        body["sales_person_id"] = person
    return _ok(client.post("/api/invoices/", json=body))


def _receipt(client, ledger_id, allocations, amount=None, day="2026-03-20"):
    amount = amount if amount is not None else sum(a["allocated_amount"] for a in allocations)
    return _ok(client.post("/api/payments/", json={
        "ledger_id": ledger_id, "voucher_type": "receipt", "amount": amount,
        "date": f"{day}T12:00:00", "mode": "bank", "invoice_allocations": allocations,
    }))


def _discount_note(client, bill, amount):
    return _ok(client.post("/api/credit-notes/", json={
        "ledger_id": bill["ledger_id"], "invoice_ids": [bill["id"]], "credit_note_type": "discount",
        "items": [{"invoice_id": bill["id"], "invoice_item_id": bill["items"][0]["id"], "discount_amount_inclusive": amount}],
    }), 201)


def _summary(client, **params):
    return _ok(client.get("/api/sales-persons/summary", params=params))


def _row(summary, person_id):
    return next(row for row in summary["rows"] if row["sales_person_id"] == person_id)


def _figures(row):
    return {key: row[key] for key in ("bills", "billed", "credit_notes", "received", "tds", "balance")}


def test_summary_matches_hand_sums_for_part_full_credit_and_cancelled(client, plain_parts):
    ledger, _ = plain_parts
    ravi, sita = _person(client, "Ravi"), _person(client, "Sita")

    # Ravi: 1000 part paid 400, 500 paid in full, 300 with a 100 credit note, 700 cancelled.
    part = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    full = _sale(client, plain_parts, 500, "2026-03-11", ravi["id"])
    credited = _sale(client, plain_parts, 300, "2026-03-12", ravi["id"])
    cancelled = _sale(client, plain_parts, 700, "2026-03-13", ravi["id"])
    _receipt(client, ledger, [{"invoice_id": part["id"], "allocated_amount": 400}, {"invoice_id": full["id"], "allocated_amount": 500}])
    _discount_note(client, credited, 100)
    _ok(client.delete(f"/api/invoices/{cancelled['id']}"))
    # Sita: one unpaid bill.
    _sale(client, plain_parts, 250, "2026-03-14", sita["id"])

    summary = _summary(client)

    assert _figures(_row(summary, ravi["id"])) == {
        "bills": 3, "billed": 1800.0, "credit_notes": 100.0, "received": 900.0, "tds": 0.0, "balance": 800.0,
    }
    assert _figures(_row(summary, sita["id"])) == {
        "bills": 1, "billed": 250.0, "credit_notes": 0.0, "received": 0.0, "tds": 0.0, "balance": 250.0,
    }
    assert _figures(summary["totals"]) == {
        "bills": 4, "billed": 2050.0, "credit_notes": 100.0, "received": 900.0, "tds": 0.0, "balance": 1050.0,
    }

    listed = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))
    by_id = {row["invoice_id"]: row for row in listed["items"]}
    assert set(by_id) == {part["id"], full["id"], credited["id"]}  # the cancelled bill is out
    assert (by_id[part["id"]]["received"], by_id[part["id"]]["balance"], by_id[part["id"]]["payment_status"]) == (400.0, 600.0, "partial")
    assert (by_id[full["id"]]["balance"], by_id[full["id"]]["payment_status"]) == (0.0, "paid")
    assert (by_id[credited["id"]]["credit_notes"], by_id[credited["id"]]["balance"], by_id[credited["id"]]["payment_status"]) == (100.0, 200.0, "unpaid")
    assert by_id[part["id"]]["invoice_number"] == part["invoice_number"]
    assert (by_id[part["id"]]["ledger_id"], by_id[part["id"]]["ledger_name"]) == (ledger, "Counter Customer")
    assert _figures(listed["totals"]) == _figures(_row(summary, ravi["id"]))


def test_tds_is_counted_and_settles_like_cash(client, db_session, plain_parts):
    sections = add_sections(db_session)
    set_company_pan(client, db_session, "AAACM1234M")
    customer = create_tds_ledger(client, "Acme Clients Pvt Ltd", pan="AAACA1234A", party_type="company")
    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-05-10", ravi["id"], ledger=customer)
    section = sections["prof"].id
    response = post_voucher(client, customer, 900, [
        {"invoice_id": bill["id"], "allocated_amount": 900, "tds_amount": 100, "tds_section_id": section},
    ], "2026-05-20T10:00:00")
    assert response.status_code == 200, response.text

    row = _row(_summary(client), ravi["id"])
    assert _figures(row) == {"bills": 1, "billed": 1000.0, "credit_notes": 0.0, "received": 900.0, "tds": 100.0, "balance": 0.0}
    listed = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))
    assert listed["items"][0]["payment_status"] == "paid"


def test_dates_include_both_ends_and_either_may_be_left_out(client, plain_parts):
    ravi = _person(client, "Ravi")
    for price, day in ((1, "2026-03-09"), (10, "2026-03-10"), (100, "2026-03-15"), (1000, "2026-03-20"), (10000, "2026-03-21")):
        _sale(client, plain_parts, price, day, ravi["id"])

    def billed(**params):
        return _row(_summary(client, **params), ravi["id"])["billed"]

    assert billed(date_from="2026-03-10", date_to="2026-03-20") == 1110.0  # both end days are in
    assert billed(date_from="2026-03-10") == 11110.0
    assert billed(date_to="2026-03-10") == 11.0
    assert billed(date_from="2026-03-15", date_to="2026-03-15") == 100.0
    assert billed() == 11111.0
    assert billed(date_from="2027-01-01") == 0.0

    listed = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices", params={"date_from": "2026-03-10", "date_to": "2026-03-20"}))
    assert [row["total_amount"] for row in listed["items"]] == [1000.0, 100.0, 10.0]  # newest first
    assert client.get("/api/sales-persons/summary", params={"date_from": "2026-03-21", "date_to": "2026-03-10"}).status_code == 400


def test_bills_with_no_sales_person_get_their_own_row_and_rows_add_up(client, plain_parts):
    ravi = _person(client, "Ravi")
    _sale(client, plain_parts, 100, "2026-03-10", ravi["id"])
    loose = _sale(client, plain_parts, 40, "2026-03-11")
    _sale(client, plain_parts, 60, "2026-03-12")
    _receipt(client, plain_parts[0], [{"invoice_id": loose["id"], "allocated_amount": 15}])

    summary = _summary(client)
    nobody = _row(summary, None)
    assert nobody["name"] is None
    assert _figures(nobody) == {"bills": 2, "billed": 100.0, "credit_notes": 0.0, "received": 15.0, "tds": 0.0, "balance": 85.0}
    assert sum(row["billed"] for row in summary["rows"]) == summary["totals"]["billed"] == 200.0
    assert sum(row["bills"] for row in summary["rows"]) == summary["totals"]["bills"] == 3

    # No bills at all: the row is still there, at zero.
    assert _figures(_row(_summary(client, date_from="2030-01-01"), None))["bills"] == 0


def test_purchases_are_left_out(client, plain_parts):
    ledger, product = plain_parts
    ravi = _person(client, "Ravi")
    _sale(client, plain_parts, 100, "2026-03-10", ravi["id"])
    _ok(client.post("/api/invoices/", json={
        "ledger_id": ledger, "voucher_type": "purchase", "supplier_invoice_number": "S-1",
        "invoice_date": "2026-03-10", "tax_inclusive": False, "apply_round_off": False,
        "items": [{"product_id": product, "quantity": 1, "unit_price": 900}],
    }))
    assert _summary(client)["totals"]["billed"] == 100.0


def test_a_deactivated_person_with_bills_still_appears_and_an_idle_one_does_not(client, plain_parts):
    gone, idle, active_idle = _person(client, "Gone"), _person(client, "Idle"), _person(client, "Active Idle")
    _sale(client, plain_parts, 100, "2026-03-10", gone["id"])
    for person in (gone, idle):
        _ok(client.put(f"/api/sales-persons/{person['id']}", json={"is_active": False}))

    summary = _summary(client)
    names = [row["name"] for row in summary["rows"]]
    assert names == ["Active Idle", "Gone", None]
    assert _row(summary, gone["id"])["is_active"] is False
    assert _row(summary, gone["id"])["billed"] == 100.0
    assert _row(summary, active_idle["id"])["bills"] == 0
    # Outside the bill's date the deactivated person has nothing to show.
    assert "Gone" not in [row["name"] for row in _summary(client, date_from="2027-01-01")["rows"]]
    listed = _ok(client.get(f"/api/sales-persons/{gone['id']}/invoices"))
    assert (listed["is_active"], listed["total"]) == (False, 1)


def test_totals_cover_the_whole_set_and_pages_split_it(client, plain_parts):
    ravi = _person(client, "Ravi")
    for index in range(5):
        _sale(client, plain_parts, 10 * (index + 1), f"2026-03-1{index}", ravi["id"])

    first = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices", params={"page": 1, "page_size": 2}))
    last = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices", params={"page": 3, "page_size": 2}))
    assert (first["total"], first["total_pages"], len(first["items"]), len(last["items"])) == (5, 3, 2, 1)
    assert [row["total_amount"] for row in first["items"]] == [50.0, 40.0]
    assert first["totals"] == last["totals"]
    assert first["totals"]["billed"] == 150.0 and first["totals"]["bills"] == 5


def test_an_unknown_person_is_a_404(client, company):
    assert client.get("/api/sales-persons/99999/invoices").status_code == 404


def test_a_payment_made_with_post_payments_shows_here_and_on_the_ledger_statement(client, plain_parts):
    ledger, _ = plain_parts
    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    assert _row(_summary(client), ravi["id"])["received"] == 0.0

    receipt = _receipt(client, ledger, [{"invoice_id": bill["id"], "allocated_amount": 250}])

    row = _row(_summary(client), ravi["id"])
    assert (row["received"], row["balance"]) == (250.0, 750.0)
    listed = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))["items"][0]
    assert (listed["received"], listed["balance"], listed["payment_status"]) == (250.0, 750.0, "partial")

    entries = _ok(client.get(f"/api/ledgers/{ledger}/statement", params={"from_date": "2026-01-01", "to_date": "2026-12-31"}))["entries"]
    payment = next(entry for entry in entries if entry["entry_type"] == "payment" and entry["entry_id"] == receipt["id"])
    assert payment["invoice_allocations"][0]["invoice_id"] == bill["id"]
    assert payment["invoice_allocations"][0]["allocated_amount"] == 250


def test_a_receipt_on_account_does_not_mark_a_bill_paid(client, plain_parts):
    ledger, _ = plain_parts
    ravi = _person(client, "Ravi")
    _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    _receipt(client, ledger, [], amount=1000)

    row = _row(_summary(client), ravi["id"])
    assert (row["received"], row["balance"]) == (0.0, 1000.0)
    assert _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))["items"][0]["payment_status"] == "unpaid"


def test_another_companys_sales_data_never_appears(client, two_shops, act_as):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    ledger, product = parts
    in_alpha, in_beta = iso._headers(alpha), iso._headers(beta)

    act_as(alice)
    bill = _ok(client.post("/api/invoices/", headers=in_alpha, json={
        "ledger_id": ledger, "voucher_type": "sales", "sales_person_id": alices_person["id"],
        "invoice_date": date.today().isoformat(), "tax_inclusive": False, "apply_round_off": False,
        "items": [{"product_id": product, "quantity": 1, "unit_price": 100}],
    }))

    mine = _ok(client.get("/api/sales-persons/summary", headers=in_alpha))
    assert [row["name"] for row in mine["rows"]] == ["Alices Seller", None]
    assert mine["totals"]["bills"] == 1

    act_as(bob)
    theirs = _ok(client.get("/api/sales-persons/summary", headers=in_beta))
    assert [row["name"] for row in theirs["rows"]] == ["Bobs Seller", None]
    assert theirs["totals"] == {"bills": 0, "billed": 0.0, "credit_notes": 0.0, "received": 0.0, "tds": 0.0, "balance": 0.0}
    assert client.get(f"/api/sales-persons/{alices_person['id']}/invoices", headers=in_beta).status_code == 404
    assert _ok(client.get(f"/api/sales-persons/{bobs_person['id']}/invoices", headers=in_beta))["items"] == []
    assert bill["id"] not in [row["invoice_id"] for row in _ok(client.get(f"/api/sales-persons/{bobs_person['id']}/invoices", headers=in_beta))["items"]]


def test_a_cancelled_bill_counts_again_once_restored(client, plain_parts):
    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    _ok(client.delete(f"/api/invoices/{bill['id']}"))
    assert _row(_summary(client), ravi["id"])["bills"] == 0
    assert _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))["total"] == 0

    _ok(client.post(f"/api/invoices/{bill['id']}/restore"))

    row = _row(_summary(client), ravi["id"])
    assert (row["bills"], row["billed"], row["balance"]) == (1, 1000.0, 1000.0)
    assert _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))["total"] == 1


def test_a_deleted_receipt_no_longer_counts_as_received(client, plain_parts):
    ledger, _ = plain_parts
    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    receipt = _receipt(client, ledger, [{"invoice_id": bill["id"], "allocated_amount": 400}])
    assert _row(_summary(client), ravi["id"])["received"] == 400.0

    _ok(client.delete(f"/api/payments/{receipt['id']}"))

    row = _row(_summary(client), ravi["id"])
    assert (row["received"], row["balance"]) == (0.0, 1000.0)
    listed = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))["items"][0]
    assert (listed["received"], listed["payment_status"]) == (0.0, "unpaid")


def test_the_report_queries_do_not_load_the_logo_copy_saved_on_each_bill(client, db_session, company, plain_parts):
    from sqlalchemy import event, inspect

    from src.services.sales_persons import person_invoices, summary_rows

    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    row = db_session.get(Invoice, bill["id"])
    row.company_logo_data = "x" * 1000
    db_session.commit()
    person = db_session.get(SalesPerson, ravi["id"])
    company_id = person.company_id

    loaded: list[Invoice] = []

    def remember(target, context):
        loaded.append(target)

    event.listen(Invoice, "load", remember)
    try:
        for run in (
            lambda: summary_rows(db_session, company_id, None, None),
            lambda: person_invoices(db_session, company_id, person, None, None, 1, 10),
        ):
            db_session.expunge_all()
            person = db_session.get(SalesPerson, ravi["id"])
            loaded.clear()
            run()
            assert loaded
            assert all("company_logo_data" in inspect(o).unloaded for o in loaded)
    finally:
        event.remove(Invoice, "load", remember)


# ── The bills with no sales person (#1484) ───────────────────────────────────


def test_none_lists_exactly_the_bills_the_no_sales_person_row_counts(client, plain_parts):
    ledger, _ = plain_parts
    ravi = _person(client, "Ravi")
    _sale(client, plain_parts, 100, "2026-03-10", ravi["id"])
    older = _sale(client, plain_parts, 40, "2026-03-11")
    newer = _sale(client, plain_parts, 60, "2026-03-12")
    cancelled = _sale(client, plain_parts, 70, "2026-03-12")
    _ok(client.delete(f"/api/invoices/{cancelled['id']}"))
    _receipt(client, ledger, [{"invoice_id": older["id"], "allocated_amount": 15}])

    listed = _ok(client.get("/api/sales-persons/none/invoices"))
    assert (listed["sales_person_id"], listed["name"], listed["is_active"]) == (None, None, None)
    assert [row["invoice_id"] for row in listed["items"]] == [newer["id"], older["id"]]
    assert [row["payment_status"] for row in listed["items"]] == ["unpaid", "partial"]
    assert _figures(listed["totals"]) == _figures(_row(_summary(client), None))
    assert _figures(listed["totals"]) == {"bills": 2, "billed": 100.0, "credit_notes": 0.0, "received": 15.0, "tds": 0.0, "balance": 85.0}


def test_none_takes_the_same_dates_and_pages_as_a_person(client, plain_parts):
    for index in range(3):
        _sale(client, plain_parts, 10 * (index + 1), f"2026-03-1{index}")

    in_range = _ok(client.get("/api/sales-persons/none/invoices", params={"date_from": "2026-03-11", "date_to": "2026-03-12"}))
    assert [row["total_amount"] for row in in_range["items"]] == [30.0, 20.0]
    second = _ok(client.get("/api/sales-persons/none/invoices", params={"page": 2, "page_size": 2}))
    assert (second["total"], second["total_pages"], len(second["items"]), second["totals"]["bills"]) == (3, 2, 1, 3)
    reversed_range = client.get("/api/sales-persons/none/invoices", params={"date_from": "2026-03-12", "date_to": "2026-03-11"})
    assert reversed_range.status_code == 400


def test_none_never_shows_another_companys_bills(client, two_shops, act_as):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    ledger, product = parts

    act_as(alice)
    bill = _ok(client.post("/api/invoices/", headers=iso._headers(alpha), json={
        "ledger_id": ledger, "voucher_type": "sales",
        "invoice_date": date.today().isoformat(), "tax_inclusive": False, "apply_round_off": False,
        "items": [{"product_id": product, "quantity": 1, "unit_price": 100}],
    }))
    assert [row["invoice_id"] for row in _ok(client.get("/api/sales-persons/none/invoices", headers=iso._headers(alpha)))["items"]] == [bill["id"]]

    act_as(bob)
    theirs = _ok(client.get("/api/sales-persons/none/invoices", headers=iso._headers(beta)))
    assert (theirs["items"], theirs["total"]) == ([], 0)
