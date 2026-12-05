"""Sales persons: the setting, the list and a sales person on each sales bill (#1456)."""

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


# ── Invoice Feed CSV (#1483) ─────────────────────────────────────────────────


def _set_sales_persons(client, on: bool) -> None:
    profile = _ok(client.get("/api/company/"))
    payload = {key: profile[key] for key in ("name", "address", "gst", "phone_number")}
    _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": on}))


def _csv_rows(client) -> list[list[str]]:
    import csv
    import io

    response = client.get("/api/invoices/export")
    assert response.status_code == 200, response.text
    return list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))


def test_csv_has_no_sales_person_column_while_the_setting_is_off(client, company, bill_parts):
    ravi = _person(client, "Ravi")
    _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))

    header, *rows = _csv_rows(client)
    assert "Sales person" not in header
    assert header[-1] == "Payment Status"
    assert all(len(row) == len(header) for row in rows)
    assert "Ravi" not in {cell for row in rows for cell in row}


def test_csv_ends_with_the_sales_person_while_the_setting_is_on(client, company, bill_parts):
    _set_sales_persons(client, True)
    ravi = _person(client, "Ravi")
    imran = _person(client, "Imran")
    with_ravi = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))
    with_imran = _ok(_bill(client, bill_parts, sales_person_id=imran["id"]))
    without = _ok(_bill(client, bill_parts))
    # A rename shows on the bill, and a removed person's bills keep the name.
    _ok(client.put(f"/api/sales-persons/{ravi['id']}", json={"name": "Ravi Kumar"}))
    _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": False}))

    header, *rows = _csv_rows(client)
    assert header[-2:] == ["Payment Status", "Sales person"]
    by_number = {row[0]: row[-1] for row in rows}
    assert by_number[with_ravi["invoice_number"]] == "Ravi Kumar"
    assert by_number[with_imran["invoice_number"]] == "Imran"
    assert by_number[without["invoice_number"]] == ""
    assert all(len(row) == len(header) for row in rows)

    # Turned off again: the file is as before, and nothing was deleted.
    _set_sales_persons(client, False)
    header, *_ = _csv_rows(client)
    assert header[-1] == "Payment Status"
