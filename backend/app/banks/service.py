import logging
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import TypeVar

from plaid.api.plaid_api import PlaidApi
from plaid.exceptions import ApiException
from plaid.model.account_base import AccountBase
from plaid.model.accounts_get_request import AccountsGetRequest
from plaid.model.investments_holdings_get_request import InvestmentsHoldingsGetRequest
from plaid.model.item_get_request import ItemGetRequest
from plaid.model.item_remove_request import ItemRemoveRequest
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session as DbSession

from app.accounts.models import Account
from app.auth.models import User
from app.banks import relink
from app.banks.models import Bank, PlaidAPICall, PlaidItem
from app.core.encryption import decrypt, encrypt
from app.core.errors import AppError
from app.core.plaid_client import (
    ensure_plaid_enabled,
    get_plaid_client,
    plaid_error_body,
    plaid_error_to_app_error,
)
from app.holdings.models import Holding
from app.holdings.service import known_cost_basis
from app.metrics.models import Metric
from app.notifications import service as notifications_service

T = TypeVar("T")

logger = logging.getLogger("app.banks")

# The health states only the user can fix: what the bank "needs", and the notification's body.
BANK_HEALTH_ACTIONS = {
    "needs_reauth": (
        "you to log in again",
        "Its accounts and transactions may stop updating until you do.",
    ),
    "needs_relink": (
        "to be linked again",
        "Its connection was removed, so nothing updates. Unlink it, then link it again.",
    ),
}


class HoldingsSyncError(AppError):
    """Plaid refused the holdings request, after the accounts themselves were saved. Keeps the
    original code, so the bank's health follows from it as from any other Plaid error."""

    def __init__(self, cause: AppError) -> None:
        super().__init__(
            cause.status_code,
            cause.code,
            f"Investment holdings could not be updated: {cause.message}",
        )


def log_plaid_call(
    db: DbSession, user_id: uuid.UUID, endpoint: str, status: str, error_code: str | None = None
) -> None:
    db.add(PlaidAPICall(user_id=user_id, endpoint=endpoint, status=status, error_code=error_code))
    db.commit()


def call_plaid(db: DbSession, user_id: uuid.UUID, endpoint: str, fn: Callable[[], T]) -> T:
    """Every real Plaid SDK call in the app funnels through this (banks/plaid_link/sync
    service functions) — logs one PlaidAPICall row per call (API_SPEC.md §18) and
    translates a raw ApiException into the app's error envelope, so neither concern needs
    repeating at each of the ~10 call sites. Never used for a sandbox-only test-fixture call
    (e.g. sandbox/public_token/create) — those aren't calls the app itself makes."""
    try:
        result = fn()
    except ApiException as exc:
        app_error = plaid_error_to_app_error(exc)
        log_plaid_call(db, user_id, endpoint, status="error", error_code=app_error.code)
        raise app_error from exc
    log_plaid_call(db, user_id, endpoint, status="success")
    return result


def get_bank(db: DbSession, user: User, bank_id: uuid.UUID) -> Bank:
    bank = db.scalar(select(Bank).where(Bank.id == bank_id, Bank.owner_id == user.id))
    if bank is None:
        raise AppError(404, "not_found", "Bank not found.")
    return bank


def get_bank_with_item(db: DbSession, user: User, bank_id: uuid.UUID) -> tuple[Bank, PlaidItem]:
    bank = get_bank(db, user, bank_id)
    if bank.plaid_item_id is None:
        raise AppError(400, "not_plaid_linked", "This bank isn't linked to Plaid.")
    item = db.get(PlaidItem, bank.plaid_item_id)
    assert item is not None  # FK guarantees this; a Plaid-linked Bank never outlives its PlaidItem.
    return bank, item


def create_manual_bank(db: DbSession, user: User, name: str) -> Bank:
    """`POST /banks` — a bank with no Plaid connection, for tracking accounts at an
    institution the user hasn't (or won't) link. See SPEC.md's deferred notes for linking
    one of these to Plaid later."""
    bank = Bank(owner_id=user.id, name=name)
    db.add(bank)
    db.commit()
    db.refresh(bank)
    return bank


def create_bank_from_exchange(
    db: DbSession,
    user: User,
    access_token: str,
    item_id: str,
    institution_id: str,
    institution_name: str,
) -> tuple[Bank, PlaidItem]:
    """Persists a brand-new Bank/PlaidItem pair from a completed Link exchange
    (API_SPEC.md §2/§3). `access_token` is encrypted here — the one place a raw Plaid
    access_token exists outside Plaid's own systems is in memory, mid-request."""
    item = PlaidItem(
        access_token=encrypt(access_token),
        item_id=item_id,
        institution_id=institution_id,
        institution_name=institution_name,
    )
    db.add(item)
    db.flush()
    bank = Bank(owner_id=user.id, plaid_item_id=item.id)
    db.add(bank)
    db.commit()
    db.refresh(bank)
    db.refresh(item)
    return bank, item


def count_active_accounts(db: DbSession, bank_id: uuid.UUID) -> int:
    stmt = (
        select(func.count())
        .select_from(Account)
        .where(Account.bank_id == bank_id, Account.is_active.is_(True))
    )
    return db.scalar(stmt) or 0


def _map_account_type(plaid_type: str, plaid_subtype: str | None) -> str:
    """Maps Plaid's (type, subtype) onto our fixed ACCOUNT_TYPES set — a lossy mapping by
    necessity, since Plaid's subtype list (CD, HSA, money market, home equity, ...) is far
    finer-grained than the 7 types this app models."""
    if plaid_type == "credit":
        return "credit_card"
    if plaid_type in ("investment", "brokerage"):
        return "investment"
    if plaid_type == "loan":
        if plaid_subtype == "mortgage":
            return "mortgage"
        if plaid_subtype == "student":
            return "student_loan"
        return "loan"
    return "checking" if plaid_subtype == "checking" else "savings"


def _detail_for_account(account_type: str, plaid_account: AccountBase) -> dict[str, object]:
    """Best-effort `detail` from the basic Accounts product alone — credit limit/APR and
    loan terms need Plaid's Liabilities product, which this app doesn't integrate (not in
    SPEC.md's scope); omitted keys just mean an incomplete-but-valid `detail` for now."""
    if account_type == "credit_card" and plaid_account.balances.limit is not None:
        return {"credit_limit": plaid_account.balances.limit}
    if account_type == "investment":
        subtype = getattr(plaid_account.subtype, "value", None)
        if subtype is not None:
            return {"account_subtype": subtype}
    return {}


def _record_balance_history(db: DbSession, account: Account, balance_changed: bool) -> None:
    """Adds an account_balance Metric for a just-synced account if its balance changed, or if
    it has no history at all yet (newly linked, or linked before sync recorded history).
    Balances sync hourly, so an unchanged one is skipped rather than adding a row each time.

    Doesn't commit — the caller saves the entry together with the balance itself, so the two
    can never disagree."""
    if not balance_changed:
        has_history = db.scalar(
            select(Metric.id)
            .where(Metric.account_id == account.id, Metric.type == "account_balance")
            .limit(1)
        )
        if has_history is not None:
            return
    db.add(
        Metric(
            user_id=account.user_id,
            type="account_balance",
            value=account.balance,
            date=datetime.now(UTC).date(),
            account_id=account.id,
        )
    )


def pull_accounts_and_holdings(
    db: DbSession, user: User, bank: Bank, item: PlaidItem
) -> list[Account]:
    """Pulls the current account list (and, for any investment accounts, holdings) from
    Plaid and upserts them into the same Account/Holding tables Phase 4 built for manual
    entry — idempotent on Plaid's own account_id, so this is safe to call again on every
    later balance/transaction sync (7.4/7.5), not just once at link time.

    An account the user deactivated is left exactly as it was. Raises HoldingsSyncError if only
    the holdings failed: the accounts are saved by then, and the stored holdings are kept."""
    ensure_plaid_enabled(db, user)
    client = get_plaid_client()
    access_token = decrypt(item.access_token)
    plaid_accounts = call_plaid(
        db,
        user.id,
        "accounts_get",
        lambda: client.accounts_get(AccountsGetRequest(access_token=access_token)).accounts,
    )

    accounts: list[Account] = []
    for plaid_account in plaid_accounts:
        plaid_type = plaid_account.type.value
        plaid_subtype = getattr(plaid_account.subtype, "value", None)
        account_type = _map_account_type(plaid_type, plaid_subtype)
        current_balance = plaid_account.balances.current
        # Rounded to cents, as the column stores it — otherwise a balance Plaid reports with
        # more decimals would look changed on every sync.
        balance = Decimal(str(current_balance if current_balance is not None else 0)).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )

        existing = db.scalar(
            select(Account).where(Account.plaid_account_id == plaid_account.account_id)
        )
        if existing is not None and not existing.is_active and existing.bank_id == bank.id:
            continue  # deactivated by the user; unlinking a bank clears bank_id instead
        if existing is not None:
            balance_changed = existing.balance != balance
            existing.name = plaid_account.name
            existing.balance = balance
            existing.bank_id = bank.id
            existing.is_active = True
            existing.inactive_since = None
            _record_balance_history(db, existing, balance_changed)
            accounts.append(existing)
        else:
            account = Account(
                user_id=user.id,
                name=plaid_account.name,
                account_type=account_type,
                balance=balance,
                detail=_detail_for_account(account_type, plaid_account),
                is_plaid_linked=True,
                bank_id=bank.id,
                plaid_account_id=plaid_account.account_id,
                # Only asked before the first transaction import, when answering can still keep
                # the bank's history from being stored twice.
                awaiting_match=item.cursor is None
                and relink.has_previous_account(db, user.id, account_type),
            )
            db.add(account)
            db.flush()  # the history entry below needs the new account's id
            _record_balance_history(db, account, balance_changed=True)
            accounts.append(account)
    db.commit()
    for account in accounts:
        db.refresh(account)

    investment_accounts = {
        a.plaid_account_id: a for a in accounts if a.account_type == "investment"
    }
    if investment_accounts:
        try:
            _pull_holdings(db, user, client, access_token, investment_accounts)
        except AppError as exc:
            raise HoldingsSyncError(exc) from exc

    return accounts


def _pull_holdings(
    db: DbSession,
    user: User,
    client: PlaidApi,
    access_token: str,
    investment_accounts: dict[str | None, Account],
) -> None:
    """Replaces the `Holding` rows Plaid is the source of (source='plaid', read-only — see
    app.holdings.service's 403-on-Plaid-sourced checks) for every investment account just
    pulled above. Each Plaid response is the complete current set of positions, so anything
    stored that isn't in it has been sold. Manual holdings are never touched, and neither is
    an account the response doesn't mention."""
    response = call_plaid(
        db,
        user.id,
        "investments_holdings_get",
        lambda: client.investments_holdings_get(
            InvestmentsHoldingsGetRequest(access_token=access_token)
        ),
    )

    refreshed_accounts = {
        plaid_account.account_id: investment_accounts[plaid_account.account_id]
        for plaid_account in response.accounts
        if plaid_account.account_id in investment_accounts
    }
    securities = {security.security_id: security for security in response.securities}
    # Plaid can split one security into several entries for the same account (e.g. by vesting
    # schedule), so they're added up into a single holding per account and security.
    holdings: dict[tuple[uuid.UUID, str], Holding] = {}
    for plaid_holding in response.holdings:
        account = refreshed_accounts.get(plaid_holding.account_id)
        if account is None:
            continue
        quantity = Decimal(str(plaid_holding.quantity))
        current_value = Decimal(str(plaid_holding.institution_value))
        cost_basis = known_cost_basis(
            Decimal(str(plaid_holding.cost_basis))
            if plaid_holding.cost_basis is not None
            else None,
            current_value,
        )

        key = (account.id, plaid_holding.security_id)
        holding = holdings.get(key)
        if holding is not None:
            holding.quantity += quantity
            # One part with an unknown cost makes the total unknown too.
            holding.cost_basis = (
                holding.cost_basis + cost_basis
                if holding.cost_basis is not None and cost_basis is not None
                else None
            )
            holding.current_value = (holding.current_value or Decimal("0")) + current_value
            continue

        security = securities.get(plaid_holding.security_id)
        symbol = plaid_holding.security_id
        name = plaid_holding.security_id
        if security is not None:
            symbol = security.ticker_symbol or security.security_id
            name = security.name or symbol
        holdings[key] = Holding(
            account_id=account.id,
            security_id=plaid_holding.security_id,
            symbol=symbol,
            name=name,
            quantity=quantity,
            cost_basis=cost_basis,
            current_value=current_value,
            source="plaid",
        )

    refreshed_account_ids = [account.id for account in refreshed_accounts.values()]
    # Locks the accounts until commit, so two syncs of the same bank running at once can't
    # both insert a full set of holdings.
    db.execute(
        select(Account.id)
        .where(Account.id.in_(refreshed_account_ids))
        .order_by(Account.id)
        .with_for_update()
    )
    db.execute(
        delete(Holding).where(
            Holding.account_id.in_(refreshed_account_ids), Holding.source == "plaid"
        )
    )
    db.add_all(holdings.values())
    db.commit()


def remove_plaid_item(db: DbSession, user_id: uuid.UUID, item: PlaidItem) -> None:
    """Calls Plaid's item/remove and sets `removed_at`, if not already done.

    Shared by self-service unlink (below, gated on ensure_plaid_enabled) and an admin's
    hard-delete of a user (app.admin.service.delete_user, never gated on it — the cleanup
    must still run for a user whose Plaid access an admin already disabled).

    Idempotent on removed_at: calling Plaid's item/remove twice on the same access_token is
    a real error on Plaid's side (ITEM_NOT_FOUND), so the call is skipped once already removed.

    That error counts as success: the item can also be gone because the user revoked access at
    Plaid or their bank, or because an earlier attempt was cut off before its commit.
    """
    if item.removed_at is not None:
        return
    access_token = decrypt(item.access_token)
    client = get_plaid_client()
    try:
        call_plaid(
            db,
            user_id,
            "item_remove",
            lambda: client.item_remove(ItemRemoveRequest(access_token=access_token)),
        )
    except AppError as exc:
        if exc.code != "item_not_found":
            raise
    item.removed_at = datetime.now(UTC)
    db.commit()


def unlink_bank(db: DbSession, user: User, bank_id: uuid.UUID) -> None:
    """DELETE /banks/{bank_id} (API_SPEC.md §3). For a Plaid-linked bank: calls Plaid's
    item/remove, then hard-deletes the Bank row while retaining the PlaidItem (removed_at
    set), so the ghost-item check (7.11) has something to verify against. For a manual bank
    there's no Plaid side to clean up — it's just the Bank row. Either way the bank's own
    accounts never keep a dangling bank_id (ON DELETE SET NULL) and are explicitly
    deactivated rather than left looking like live manual accounts.
    """
    bank = get_bank(db, user, bank_id)
    if bank.plaid_item_id is not None:
        item = db.get(PlaidItem, bank.plaid_item_id)
        assert item is not None
        ensure_plaid_enabled(db, user)
        remove_plaid_item(db, user.id, item)
    db.execute(
        update(Account)
        .where(Account.bank_id == bank.id, Account.is_active.is_(True))
        .values(is_active=False, inactive_since=datetime.now(UTC).date(), awaiting_match=False)
    )
    db.delete(bank)
    db.commit()


def reconcile_removed_plaid_items(db: DbSession) -> dict[str, int]:
    """Scheduled sweep (ROADMAP 7.11) confirming Plaid's side agrees that every
    `removed_at`-set PlaidItem is actually gone — the other half of the ghost-item check
    alongside the webhook-side one in app.webhooks.service.handle_webhook, for an item that
    goes quiet (no more webhooks) instead of still sending them.

    Calls Plaid directly rather than through call_plaid/log_plaid_call: those both require a
    user_id to attribute the PlaidAPICall row to, but a removed item has no Bank anymore
    (unlink_bank hard-deletes it) and therefore no owner — there's nobody to bill this call
    to, so it isn't logged as one.
    """
    items = db.scalars(select(PlaidItem).where(PlaidItem.removed_at.is_not(None))).all()
    client = get_plaid_client()
    ghost_item_count = 0
    for item in items:
        try:
            client.item_get(ItemGetRequest(access_token=decrypt(item.access_token)))
        except ApiException as exc:
            if plaid_error_body(exc).get("error_code") == "ITEM_NOT_FOUND":
                continue  # Plaid agrees it's gone — expected, no alert.
        ghost_item_count += 1
        logger.error(
            "Plaid still reports removed item %s (db id %s) as active", item.item_id, item.id
        )
    return {"checked": len(items), "ghost_items": ghost_item_count}


def get_bank_any_owner(db: DbSession, bank_id: uuid.UUID) -> tuple[Bank, PlaidItem]:
    """Admin lookup with no ownership scoping (API_SPEC.md §18's `/admin/banks/{id}/*`
    routes check health regardless of owner) — never used by a per-user route."""
    bank = db.get(Bank, bank_id)
    if bank is None:
        raise AppError(404, "not_found", "Bank not found.")
    if bank.plaid_item_id is None:
        raise AppError(400, "not_plaid_linked", "This bank isn't linked to Plaid.")
    item = db.get(PlaidItem, bank.plaid_item_id)
    assert item is not None
    return bank, item


def set_bank_health(db: DbSession, bank_id: uuid.UUID, health: str) -> None:
    """The one place `Bank.health` changes, for webhooks, syncs and the admin check alike.
    Creates a notification only when the bank starts needing a new login or a new link, so a
    bank that keeps failing doesn't notify on every sync.

    `error` never replaces `needs_reauth` or `needs_relink`: that is still what has to be fixed,
    and losing the state would notify again on the next such failure."""
    stmt = update(Bank).where(Bank.id == bank_id, Bank.health != health)
    if health == "error":
        stmt = stmt.where(Bank.health.not_in(BANK_HEALTH_ACTIONS))
    # One conditional UPDATE rather than read-then-write: of two syncs failing at the same
    # moment, only one gets a row back, so only one notifies.
    changed = db.execute(
        stmt.values(health=health).returning(Bank.owner_id, Bank.plaid_item_id)
    ).one_or_none()
    if changed is not None and health in BANK_HEALTH_ACTIONS:
        item = db.get(PlaidItem, changed.plaid_item_id)
        assert item is not None  # only a Plaid-linked bank ever gets a health signal
        action, body = BANK_HEALTH_ACTIONS[health]
        notifications_service.create_notification(
            db,
            changed.owner_id,
            f"bank_{health}",
            title=f"{item.institution_name} needs {action}",
            body=body,
            related_type="bank",
            related_id=bank_id,
        )
    db.commit()


def check_bank_health(db: DbSession, bank: Bank, item: PlaidItem) -> str:
    """Asks Plaid for the item's own status: an admin's on-demand check
    (`POST /admin/banks/{bank_id}/health-check`, API_SPEC.md §18) and the owner's after logging
    in again (`POST /banks/{bank_id}/health-check`, §3). Same interpretation of `item.error` as
    the webhook ITEM/ERROR handler (app.webhooks.service.handle_webhook) uses, just pulled
    instead of pushed. Not gated on ensure_plaid_enabled/plaid_enabled here — an admin must be
    able to check a bank's health even for a user whose Plaid access they've already disabled."""
    client = get_plaid_client()
    access_token = decrypt(item.access_token)
    try:
        response = call_plaid(
            db,
            bank.owner_id,
            "item_get",
            lambda: client.item_get(ItemGetRequest(access_token=access_token)),
        )
    except AppError as exc:
        if exc.code != "item_not_found":
            raise
        set_bank_health(db, bank.id, "needs_relink")
        return bank.health
    error = response.item.error
    if error is None:
        set_bank_health(db, bank.id, "healthy")
    elif error.error_code == "ITEM_LOGIN_REQUIRED":
        set_bank_health(db, bank.id, "needs_reauth")
    else:
        set_bank_health(db, bank.id, "error")
    return bank.health
