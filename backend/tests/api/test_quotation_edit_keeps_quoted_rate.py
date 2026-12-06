"""Editing a quotation keeps each line's quoted GST rate and HSN/SAC (#1452)."""

import pytest
from quotation_helpers import create_ledger, create_product, ok, seed_company


@pytest.fixture
def setup(client):
    seed_company(client)
    return create_ledger(client), create_product(client, gst_rate=18)


def change_product(client, product, **fields):
    ok(client.put(f"/api/products/{product['id']}/with-inventory", json=fields))


def line(product, **extra):
    return {"product_id": product["id"], "quantity": 1, "unit_price": 1000, **extra}


def quote(ledger, items, **extra):
    return {"ledger_id": ledger["id"], "items": items, **extra}


def test_note_edit_keeps_quoted_rate_hsn_and_totals(client, setup):
    ledger, product = setup
    created = ok(client.post("/api/quotations/", json=quote(ledger, [line(product)])))
    assert created["total_amount"] == 1180
    change_product(client, product, gst_rate=28, hsn_sac="9988")

    edited = ok(client.put(
        f"/api/quotations/{created['id']}", json=quote(ledger, [line(product)], reference_notes="Sent to buyer")
    ))

    assert edited["items"][0]["gst_rate"] == 18
    assert edited["items"][0]["hsn_sac"] == "84713010"
    assert edited["total_amount"] == 1180


def test_added_line_uses_the_current_rate(client, setup):
    ledger, product = setup
    other = create_product(client, sku="OTHER-1", gst_rate=18)
    created = ok(client.post("/api/quotations/", json=quote(ledger, [line(product)])))
    change_product(client, product, gst_rate=28)
    change_product(client, other, gst_rate=5)

    edited = ok(client.put(
        f"/api/quotations/{created['id']}", json=quote(ledger, [line(product), line(other)])
    ))

    rates = {item["product_id"]: item["gst_rate"] for item in edited["items"]}
    assert rates == {product["id"]: 18, other["id"]: 5}
    assert edited["total_amount"] == 1180 + 1050


def test_line_whose_product_changed_takes_the_new_products_rate(client, setup):
    ledger, product = setup
    other = create_product(client, sku="OTHER-2", gst_rate=5, hsn_sac="9988")
    created = ok(client.post("/api/quotations/", json=quote(ledger, [line(product)])))

    edited = ok(client.put(f"/api/quotations/{created['id']}", json=quote(ledger, [line(other)])))

    assert edited["items"][0]["gst_rate"] == 5
    assert edited["items"][0]["hsn_sac"] == "9988"
    assert edited["total_amount"] == 1050


def test_edited_quantity_keeps_the_quoted_rate(client, setup):
    ledger, product = setup
    created = ok(client.post("/api/quotations/", json=quote(ledger, [line(product)])))
    change_product(client, product, gst_rate=28)

    edited = ok(client.put(f"/api/quotations/{created['id']}", json=quote(ledger, [line(product, quantity=2)])))

    assert edited["items"][0]["gst_rate"] == 18
    assert edited["total_amount"] == 2360


def test_tax_inclusive_edit_keeps_the_quoted_rate_and_total(client, setup):
    ledger, product = setup
    created = ok(client.post(
        "/api/quotations/", json=quote(ledger, [line(product, unit_price=1180)], tax_inclusive=True)
    ))
    assert created["total_amount"] == 1180
    change_product(client, product, gst_rate=28)

    edited = ok(client.put(
        f"/api/quotations/{created['id']}",
        json=quote(ledger, [line(product, unit_price=1180)], tax_inclusive=True, reference_notes="Hi"),
    ))

    assert edited["items"][0]["gst_rate"] == 18
    assert edited["total_amount"] == 1180


def test_same_product_on_two_lines_reordered_keeps_each_lines_rate(client, setup):
    ledger, product = setup
    first = ok(client.post("/api/quotations/", json=quote(ledger, [line(product, unit_price=1000)])))
    change_product(client, product, gst_rate=5)
    both = ok(client.put(
        f"/api/quotations/{first['id']}",
        json=quote(ledger, [line(product, unit_price=1000), line(product, unit_price=2000)]),
    ))
    assert [item["gst_rate"] for item in both["items"]] == [18, 5]

    swapped = ok(client.put(
        f"/api/quotations/{first['id']}",
        json=quote(ledger, [line(product, unit_price=2000), line(product, unit_price=1000)]),
    ))

    assert [(item["unit_price"], item["gst_rate"]) for item in swapped["items"]] == [(2000, 5), (1000, 18)]


def test_edit_with_an_unpicked_product_is_refused_not_a_server_error(client, setup):
    ledger, product = setup
    created = ok(client.post("/api/quotations/", json=quote(ledger, [line(product)])))

    response = client.put(
        f"/api/quotations/{created['id']}", json=quote(ledger, [{"product_id": 0, "quantity": 1, "unit_price": 10}])
    )

    assert response.status_code == 422
    assert "Choose a product" in response.text


def test_create_with_an_unpicked_product_is_refused(client, setup):
    ledger, _ = setup

    response = client.post("/api/quotations/", json=quote(ledger, [{"product_id": 0, "quantity": 1, "unit_price": 10}]))

    assert response.status_code == 422
