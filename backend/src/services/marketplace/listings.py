"""Publishing local products to the marketplace and keeping them in step.

The published quantity is an advisory snapshot only — the seller's instance holds
the real stock and the accept-time check is the actual reservation. This module
just keeps the advisory number from drifting too far.
"""

from __future__ import annotations

import logging
from datetime import datetime
from decimal import Decimal

from sqlalchemy import case
from sqlalchemy.orm import Session, sessionmaker

from src.db.tenant_context import set_tenant_context
from src.models.inventory import Inventory
from src.models.marketplace import MarketplaceConnection, MarketplaceListing
from src.models.product import Product
from src.services.marketplace.client import (
    MarketplaceConflict,
    MarketplaceError,
    client_for_connection,
)
from src.services.company_access import company_scope

logger = logging.getLogger(__name__)


def local_quantity(db: Session, company_id: int, product_id: int) -> Decimal:
    """Current local stock, preferring the tenant row over the global fallback."""
    row = (
        db.query(Inventory)
        .filter(
            Inventory.product_id == product_id,
            company_scope(Inventory.company_id, company_id),
        )
        .order_by(case((Inventory.company_id == company_id, 0), else_=1))
        .first()
    )
    return Decimal(str(row.quantity or 0)) if row else Decimal("0")


def _wire_payload(listing: MarketplaceListing, available: Decimal | None) -> dict:
    """All money and quantity values go out as decimal strings — float
    round-tripping silently corrupts tax arithmetic (contract §1)."""
    payload = {
        "title": listing.title,
        "description": listing.description,
        "asking_price": str(Decimal(str(listing.asking_price or 0))),
        "currency_code": listing.currency_code or "INR",
        "gst_rate": str(Decimal(str(listing.gst_rate or 0))),
        "hsn_sac": listing.hsn_sac,
        "unit": listing.unit or "Pieces",
        "allow_decimal": bool(listing.allow_decimal),
        "listing_type": listing.listing_type or "buy_now",
        "external_ref": str(listing.product_id),
    }
    if listing.min_order_quantity is not None:
        payload["min_order_quantity"] = str(Decimal(str(listing.min_order_quantity)))
    if listing.max_order_quantity is not None:
        payload["max_order_quantity"] = str(Decimal(str(listing.max_order_quantity)))
    if available is not None:
        payload["available_quantity"] = str(available)
    return payload


def apply_create_fields(listing: MarketplaceListing, product: Product, payload) -> None:
    """Fill a listing from a product plus the user's overrides.

    Used for a new row and for a retry over an unpublished draft, so a retry
    sends what the user just typed, not what the failed attempt stored.
    """
    listing.title = (payload.title or product.name)[:255]
    listing.description = payload.description or product.description
    listing.asking_price = Decimal(str(payload.asking_price))
    listing.currency_code = "INR"
    listing.gst_rate = Decimal(str(product.gst_rate or 0))
    listing.hsn_sac = product.hsn_sac
    listing.unit = product.unit or "Pieces"
    listing.allow_decimal = bool(product.allow_decimal)
    listing.min_order_quantity = (
        Decimal(str(payload.min_order_quantity))
        if payload.min_order_quantity is not None
        else None
    )
    listing.max_order_quantity = (
        Decimal(str(payload.max_order_quantity))
        if payload.max_order_quantity is not None
        else None
    )
    listing.listing_type = payload.listing_type or "buy_now"


def is_unpublished_draft(listing: MarketplaceListing) -> bool:
    """A draft the marketplace never accepted (publish failed or was cut short)."""
    return listing.status == "draft" and not listing.remote_listing_id


def build_listing(
    db: Session,
    connection: MarketplaceConnection,
    product: Product,
    payload,
) -> MarketplaceListing:
    """Create the local listing row from a product plus the user's overrides.

    gst_rate/hsn_sac/unit come from the product master — they are what the buyer
    will book, so they must be the seller's real figures.
    """
    listing = MarketplaceListing(
        company_id=connection.company_id,
        product_id=product.id,
        status="draft",
    )
    apply_create_fields(listing, product, payload)
    db.add(listing)
    db.flush()
    return listing


def publish_listing(
    db: Session,
    connection: MarketplaceConnection,
    listing: MarketplaceListing,
    client,
    *,
    available_quantity: Decimal | None = None,
) -> MarketplaceListing:
    """Push a draft listing to the marketplace and record the remote id."""
    if available_quantity is None:
        available_quantity = local_quantity(db, connection.company_id, listing.product_id)

    try:
        response = client.create_listing(_wire_payload(listing, available_quantity))
    except MarketplaceError as exc:
        listing.last_error = f"{exc.code}: {exc}"[:1000]
        db.commit()
        raise

    listing.remote_listing_id = response.get("listing_id")
    listing.status = response.get("status") or "active"
    listing.available_quantity_published = available_quantity
    listing.last_published_at = datetime.utcnow()
    listing.last_error = None
    db.commit()
    return listing


def update_listing(
    db: Session,
    connection: MarketplaceConnection,
    listing: MarketplaceListing,
    payload,
    client,
) -> MarketplaceListing:
    changes: dict = {}
    if payload.title is not None:
        listing.title = payload.title[:255]
        changes["title"] = listing.title
    if payload.description is not None:
        listing.description = payload.description
        changes["description"] = listing.description
    if payload.asking_price is not None:
        listing.asking_price = Decimal(str(payload.asking_price))
        changes["asking_price"] = str(listing.asking_price)
    if payload.min_order_quantity is not None:
        listing.min_order_quantity = Decimal(str(payload.min_order_quantity))
        changes["min_order_quantity"] = str(listing.min_order_quantity)
    if payload.max_order_quantity is not None:
        listing.max_order_quantity = Decimal(str(payload.max_order_quantity))
        changes["max_order_quantity"] = str(listing.max_order_quantity)
    if payload.available_quantity is not None:
        listing.available_quantity_published = Decimal(str(payload.available_quantity))
        changes["available_quantity"] = str(listing.available_quantity_published)
    if is_unpublished_draft(listing):
        # Nothing exists on the marketplace yet, so there is nothing to update
        # and "active"/"paused" would be a lie. Saving a draft sends it.
        if payload.status == "paused":
            db.commit()
            raise MarketplaceConflict(
                "This listing was never published. Save it to publish first.",
                code="listing_not_published",
                status_code=409,
            )
        available = (
            Decimal(str(payload.available_quantity))
            if payload.available_quantity is not None
            else None
        )
        return publish_listing(
            db, connection, listing, client, available_quantity=available
        )

    if payload.status is not None:
        listing.status = payload.status
        changes["status"] = payload.status

    if changes and listing.remote_listing_id:
        try:
            client.update_listing(listing.remote_listing_id, changes)
            listing.last_error = None
            listing.last_published_at = datetime.utcnow()
        except MarketplaceError as exc:
            listing.last_error = f"{exc.code}: {exc}"[:1000]
            db.commit()
            raise
    db.commit()
    return listing


def resync_listings_for_product(
    db: Session, company_id: int, product: Product
) -> list[dict]:
    """Bring a product's open listings in line with its tax fields.

    A listing copies gst_rate/hsn_sac/unit from the product master once, at
    creation. When the seller later corrects the product (a GST council
    reclassification, a fixed HSN, a corrected unit), the listing kept
    advertising the old figures and new orders booked the stale rate, which
    the posted invoice then filed. This closes that gap: every open listing
    for the product (anything not withdrawn) is brought back in line with
    the product master.

    Local phase only: the listing rows are updated in the caller's
    transaction, and the remote pushes still needed come back as a list of
    ``{"listing_id", "product_id", "remote_listing_id", "changes"}`` dicts,
    one per changed listing that has a remote id. No network call happens
    here, so the product edit never waits on the marketplace. Hand the list
    to push_resync_to_marketplace after the edit commits.

    Clearing an HSN is a change like any other: when the new hsn_sac is
    None, the change carries ``"hsn_sac": None`` so the remote listing is
    cleared too instead of keeping the old HSN.
    """
    connection = (
        db.query(MarketplaceConnection)
        .filter(MarketplaceConnection.company_id == company_id)
        .first()
    )
    if connection is None:
        return []

    listings = (
        db.query(MarketplaceListing)
        .filter(
            MarketplaceListing.company_id == company_id,
            MarketplaceListing.product_id == product.id,
            MarketplaceListing.status != "withdrawn",
        )
        .order_by(MarketplaceListing.id.asc())
        .all()
    )
    if not listings:
        return []

    new_rate = Decimal(str(product.gst_rate or 0))
    new_hsn = product.hsn_sac
    new_unit = product.unit or "Pieces"

    pending: list[dict] = []
    for listing in listings:
        changes: dict = {}
        if Decimal(str(listing.gst_rate or 0)) != new_rate:
            listing.gst_rate = new_rate
            changes["gst_rate"] = str(new_rate)
        if listing.hsn_sac != new_hsn:
            listing.hsn_sac = new_hsn
            changes["hsn_sac"] = new_hsn
        if listing.unit != new_unit:
            listing.unit = new_unit
            changes["unit"] = new_unit
        if not changes:
            continue
        if listing.remote_listing_id:
            pending.append(
                {
                    "listing_id": listing.id,
                    "product_id": product.id,
                    "remote_listing_id": listing.remote_listing_id,
                    "changes": changes,
                }
            )
    return pending


def push_resync_to_marketplace(bind, company_id: int, pending: list[dict]) -> int:
    """Push already-committed local resyncs to the remote marketplace.

    Runs after the product edit commits, usually as a FastAPI background
    task, so a slow or down marketplace never holds the product save open
    and a failed push can never roll the edit back. Opens its own session:
    the request's session is closed by the time a background task runs, so
    the session is built on the ``bind`` the caller passes (the request
    session's engine), which keeps this working wherever the app's data
    lives. Each listing is pushed and committed on its own, so one
    listing's failure does not lose another's success, and a failure is
    recorded on the listing (last_error) and logged rather than raised.

    The pushed values come from the product row as it stands when the push
    runs, not from the pending snapshot: if the seller edited the product
    again before this task ran, the remote gets the newest figures.
    """
    factory = sessionmaker(bind=bind)
    db = factory()
    pushed = 0
    try:
        set_tenant_context(db, company_id=company_id, user_id=None)
        connection = (
            db.query(MarketplaceConnection)
            .filter(MarketplaceConnection.company_id == company_id)
            .first()
        )
        if connection is None:
            return 0

        client = None
        try:
            for item in pending:
                listing = (
                    db.query(MarketplaceListing)
                    .filter(
                        MarketplaceListing.id == item["listing_id"],
                        MarketplaceListing.company_id == company_id,
                    )
                    .first()
                )
                if listing is None or listing.status == "withdrawn":
                    continue
                remote_id = listing.remote_listing_id or item["remote_listing_id"]
                if not remote_id:
                    continue
                product = (
                    db.query(Product).filter(Product.id == item["product_id"]).first()
                )
                if product is None:
                    continue
                targets = {
                    "gst_rate": str(Decimal(str(product.gst_rate or 0))),
                    "hsn_sac": product.hsn_sac,
                    "unit": product.unit or "Pieces",
                }
                changes = {key: targets[key] for key in item["changes"]}
                if client is None:
                    client = client_for_connection(connection)
                try:
                    client.update_listing(remote_id, changes)
                    listing.last_error = None
                    listing.last_published_at = datetime.utcnow()
                    pushed += 1
                except MarketplaceError as exc:
                    logger.warning(
                        "marketplace: tax resync for %s failed: %s",
                        remote_id,
                        exc,
                    )
                    listing.last_error = f"{exc.code}: {exc}"[:1000]
                db.commit()
        finally:
            if client is not None:
                try:
                    client.close()
                except Exception:  # noqa: BLE001 - close is best effort here
                    pass
    finally:
        db.close()
    return pushed


def withdraw_listing(
    db: Session,
    connection: MarketplaceConnection,
    listing: MarketplaceListing,
    client,
) -> None:
    """Soft withdrawal on both sides — the row stays so posted orders that
    reference the listing can still resolve their product."""
    if listing.remote_listing_id:
        try:
            client.delete_listing(listing.remote_listing_id)
        except MarketplaceError as exc:
            listing.last_error = f"{exc.code}: {exc}"[:1000]
            db.commit()
            raise
    listing.status = "withdrawn"
    db.commit()


def refresh_published_quantities(
    db: Session, connection: MarketplaceConnection, client, *, limit: int = 50
) -> int:
    """Republish the advisory quantity wherever local stock has drifted."""
    listings = (
        db.query(MarketplaceListing)
        .filter(
            MarketplaceListing.company_id == connection.company_id,
            MarketplaceListing.status == "active",
            MarketplaceListing.remote_listing_id.isnot(None),
        )
        .order_by(MarketplaceListing.id.asc())
        .limit(limit)
        .all()
    )

    refreshed = 0
    for listing in listings:
        current = local_quantity(db, connection.company_id, listing.product_id)
        published = listing.available_quantity_published
        if published is not None and Decimal(str(published)) == current:
            continue
        try:
            client.update_listing(
                listing.remote_listing_id, {"available_quantity": str(current)}
            )
        except MarketplaceError as exc:
            logger.warning(
                "marketplace: quantity refresh for %s failed: %s",
                listing.remote_listing_id,
                exc,
            )
            continue
        listing.available_quantity_published = current
        listing.last_published_at = datetime.utcnow()
        refreshed += 1
    db.commit()
    return refreshed
