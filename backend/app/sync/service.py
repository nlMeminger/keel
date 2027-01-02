import logging
import time
import uuid
from collections import defaultdict
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from plaid.model.transaction import Transaction as PlaidTransaction
from plaid.model.transactions_sync_request import TransactionsSyncRequest
from plaid.model.transactions_sync_response import TransactionsSyncResponse
from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from app.accounts.models import Account
from app.auth.models import User
from app.banks import relink
from app.banks import service as banks_service
from app.banks.models import Bank, PlaidItem
from app.core.encryption import decrypt
from app.core.errors import AppError
from app.core.plaid_client import ensure_plaid_enabled, get_plaid_client
from app.transactions.models import Transaction
from app.transactions.transfer import (
    detect_transfer_candidates,
    recheck_pairing,
    repair_orphaned_pairs,
    unpair,
)

logger = logging.getLogger("app.sync")

LinkedBank = tuple[Bank, PlaidItem, User]
# One kind of sync for one bank, returning its counts (e.g. {"added": 3}).
BankSync = Callable[[DbSession, User, Bank, PlaidItem], dict[str, int]]

TRANSACTION_COUNTS = ("added", "modified", "removed")
BALANCE_COUNTS = ("accounts_synced",)

# Plaid's transactions_update_status values that mean more of a new bank's history is coming.
HISTORY_PENDING = ("NOT_READY", "INITIAL_UPDATE_COMPLETE")
# Seconds between tries while a new bank's history is pending. Plaid usually has all of it within
# a minute, sometimes two or more; whatever is still missing then comes with a later sync.
HISTORY_WAITS = (5, 10, 15, 30, 60)


def _user_banks(db: DbSession, user: User) -> list[LinkedBank]:
    """Every Plaid-linked bank the user has. Manual banks have nothing to sync."""
    return [
        (bank, item, user)
        for bank, item in db.execute(
            select(Bank, PlaidItem)
            .join(PlaidItem, Bank.plaid_item_id == PlaidItem.id)
            .where(Bank.owner_id == user.id)
        )
    ]


def _fetch_transaction_updates(
    db: DbSession, user: User, item: PlaidItem
) -> tuple[list[PlaidTransaction], list[PlaidTransaction], list[str], str | None, bool]:
    """Calls Plaid's /transactions/sync in a cursor loop until has_more is false. Returns every
    page's added and modified transactions, the removed transactions' ids, the new cursor, and
    whether Plaid is still collecting the bank's history."""
    client = get_plaid_client()
    access_token = decrypt(item.access_token)
    added: list[PlaidTransaction] = []
    modified: list[PlaidTransaction] = []
    removed_ids: list[str] = []
    cursor = item.cursor
    while True:
        # The SDK rejects an explicit cursor=None — omit the kwarg entirely on the first
        # sync for this Item, per Plaid's "omit cursor to retrieve full history" guidance.
        cursor_kwargs: dict[str, str] = {"cursor": cursor} if cursor is not None else {}

        def _sync_page(kwargs: dict[str, str] = cursor_kwargs) -> TransactionsSyncResponse:
            return client.transactions_sync(
                TransactionsSyncRequest(access_token=access_token, **kwargs)
            )

        response = banks_service.call_plaid(db, user.id, "transactions_sync", _sync_page)
        added.extend(response.added)
        modified.extend(response.modified)
        removed_ids.extend(removed.transaction_id for removed in response.removed)
        cursor = response.next_cursor
        if not response.has_more:
            history_pending = response.transactions_update_status.value in HISTORY_PENDING
            # An empty cursor means Plaid has nothing yet, so the next sync is still the first.
            return added, modified, removed_ids, cursor or None, history_pending


def _find_by_plaid_id(db: DbSession, plaid_transaction_id: str) -> Transaction | None:
    return db.scalar(
        select(Transaction).where(Transaction.plaid_transaction_id == plaid_transaction_id)
    )


def _apply_plaid_fields(txn: Transaction, plaid_txn: PlaidTransaction) -> None:
    """Copies what Plaid is the source of, leaving everything the user can set (category,
    merchant, notes, transfer status) alone. Plaid signs positive=outflow, the opposite of this
    app's convention (SPEC.md §5), so the amount is flipped."""
    txn.plaid_transaction_id = plaid_txn.transaction_id
    txn.carried_over = False
    txn.amount = -Decimal(str(plaid_txn.amount))
    txn.description = plaid_txn.merchant_name or plaid_txn.name
    txn.date = plaid_txn.date
    txn.pending = plaid_txn.pending


def _unseen_by_account(
    db: DbSession, plaid_added: list[PlaidTransaction], account_map: dict[str | None, Account]
) -> dict[uuid.UUID, list[relink.Incoming]]:
    """The added transactions that aren't stored yet, per account, in the form the matching with
    an earlier link works on."""
    known_ids = set(
        db.scalars(
            select(Transaction.plaid_transaction_id).where(
                Transaction.plaid_transaction_id.in_([txn.transaction_id for txn in plaid_added])
            )
        )
    )
    unseen: dict[uuid.UUID, list[relink.Incoming]] = defaultdict(list)
    for txn in plaid_added:
        account = account_map.get(txn.account_id)
        if account is not None and txn.transaction_id not in known_ids:
            unseen[account.id].append(
                relink.Incoming(
                    key=txn.transaction_id,
                    amount=-Decimal(str(txn.amount)),
                    date=txn.date,
                    description=txn.merchant_name or txn.name,
                )
            )
    return unseen


def _sync_transactions(
    db: DbSession, user: User, bank: Bank, item: PlaidItem
) -> tuple[dict[str, int], bool]:
    """Applies everything Plaid reports as changed since the last sync to the shared Transaction
    table. All pages are fetched first and saved in one commit with the new cursor: a pending
    transaction's removal can arrive on an earlier page than the posted one replacing it.

    Does nothing while the user still has to say whether the bank's accounts are ones they had
    before: the whole history is then imported by the first sync after that.

    Returns the counts, and whether Plaid is still collecting the bank's history."""
    ensure_plaid_enabled(db, user)
    if relink.is_awaiting_match(db, bank.id):
        return dict.fromkeys(TRANSACTION_COUNTS, 0), False
    previous_cursor = item.cursor
    plaid_added, plaid_modified, removed_ids, cursor, history_pending = _fetch_transaction_updates(
        db, user, item
    )
    # Two syncs of one bank can overlap, e.g. a webhook's while a new bank's history is imported.
    # The lock, held until the commit, lets one save at a time; the other finds the cursor moved
    # and drops what it fetched, which is already stored.
    db.refresh(item, with_for_update=True)
    if item.cursor != previous_cursor:
        db.commit()
        return dict.fromkeys(TRANSACTION_COUNTS, 0), history_pending
    account_map = {
        account.plaid_account_id: account
        for account in db.scalars(select(Account).where(Account.bank_id == bank.id))
    }

    incoming = _unseen_by_account(db, plaid_added, account_map)
    # Transactions the earlier link of a relinked bank already stored, by their new Plaid id.
    carried_over: dict[str, Transaction] = {}
    for account_id, new_txns in incoming.items():
        carried_over |= relink.find_carried_over(db, account_id, new_txns)

    added = modified = removed = 0
    for plaid_txn in plaid_added:
        account = account_map.get(plaid_txn.account_id)
        if account is None or _find_by_plaid_id(db, plaid_txn.transaction_id) is not None:
            continue
        # A posted transaction comes as a new one pointing at the pending one it replaces.
        # Updating the pending row, rather than adding another, keeps the user's changes to it.
        # The same goes for one carried over from an earlier link.
        stored_txn = (
            _find_by_plaid_id(db, plaid_txn.pending_transaction_id)
            if plaid_txn.pending_transaction_id is not None
            else None
        ) or carried_over.get(plaid_txn.transaction_id)
        if stored_txn is not None:
            _apply_plaid_fields(stored_txn, plaid_txn)
            recheck_pairing(db, stored_txn)
            modified += 1
        else:
            txn = Transaction(user_id=bank.owner_id, account_id=account.id)
            _apply_plaid_fields(txn, plaid_txn)
            db.add(txn)
            detect_transfer_candidates(db, txn)
            added += 1

    for account_id, new_txns in incoming.items():
        removed += relink.drop_unposted(db, account_id, new_txns)

    for plaid_txn in plaid_modified:
        existing = _find_by_plaid_id(db, plaid_txn.transaction_id)
        if existing is None:
            continue
        _apply_plaid_fields(existing, plaid_txn)
        recheck_pairing(db, existing)
        modified += 1

    # A pending transaction updated above now has its posted id, so its removal finds nothing.
    for removed_id in removed_ids:
        existing = _find_by_plaid_id(db, removed_id)
        if existing is None:
            continue
        paired = unpair(db, existing)
        db.delete(existing)
        if paired is not None:
            detect_transfer_candidates(db, paired)
        removed += 1

    repair_orphaned_pairs(db, bank.owner_id)
    item.cursor = cursor
    bank.last_synced_at = datetime.now(UTC)
    db.commit()
    return {"added": added, "modified": modified, "removed": removed}, history_pending


def sync_transactions_for_bank(
    db: DbSession, user: User, bank: Bank, item: PlaidItem
) -> dict[str, int]:
    counts, _history_pending = _sync_transactions(db, user, bank, item)
    return counts


def _import_history(db: DbSession, user: User, bank: Bank, item: PlaidItem) -> dict[str, int]:
    """A bank's first transaction sync. Plaid starts collecting the history when the bank is
    linked, so right after that it has none or only part of it: syncs again until it has it all,
    or the waits run out. Each try saves what there is."""
    totals, history_pending = _sync_transactions(db, user, bank, item)
    for seconds in HISTORY_WAITS:
        if not history_pending:
            break
        time.sleep(seconds)
        counts, history_pending = _sync_transactions(db, user, bank, item)
        totals = {key: totals[key] + counts[key] for key in totals}
    return totals


def sync_balances_for_bank(
    db: DbSession, user: User, bank: Bank, item: PlaidItem
) -> dict[str, int]:
    accounts = banks_service.pull_accounts_and_holdings(db, user, bank, item)
    bank.last_synced_at = datetime.now(UTC)
    db.commit()
    return {"accounts_synced": len(accounts)}


def _full_sync(db: DbSession, user: User, bank: Bank, item: PlaidItem) -> dict[str, int]:
    """Accounts, holdings and transactions. A holdings failure is raised only once the
    transactions are in, so it is reported without costing anything else."""
    accounts_synced = 0
    holdings_error: banks_service.HoldingsSyncError | None = None
    try:
        accounts_synced = len(banks_service.pull_accounts_and_holdings(db, user, bank, item))
    except banks_service.HoldingsSyncError as exc:
        holdings_error = exc
    sync_transactions = _import_history if item.cursor is None else sync_transactions_for_bank
    transaction_result = sync_transactions(db, user, bank, item)
    if holdings_error is not None:
        raise holdings_error
    return {"accounts_synced": accounts_synced, **transaction_result}


def _sync_and_record_health(
    db: DbSession, user: User, bank: Bank, item: PlaidItem, sync: BankSync
) -> dict[str, int]:
    """Runs one bank's sync and keeps `Bank.health` in step with how Plaid answered. Every sync
    goes through here; a failure still raises.

    A success clears `error` and `needs_relink` but not `needs_reauth`: Plaid can warn that a
    login is about to expire while syncs still work, and some calls succeed while others need
    the login."""
    bank_id = bank.id
    try:
        result = sync(db, user, bank, item)
    except AppError as exc:
        db.rollback()
        if exc.code == "item_login_required":
            banks_service.set_bank_health(db, bank_id, "needs_reauth")
        elif exc.code == "item_not_found":
            banks_service.set_bank_health(db, bank_id, "needs_relink")
        elif exc.code == "plaid_error":
            banks_service.set_bank_health(db, bank_id, "error")
        raise  # anything else (disabled, over the call limit) says nothing about the bank
    if bank.health in ("error", "needs_relink"):
        banks_service.set_bank_health(db, bank_id, "healthy")
    return result


def _sync_each(
    db: DbSession, banks: list[LinkedBank], sync: BankSync, counts: tuple[str, ...]
) -> dict[str, Any]:
    """Syncs every bank in turn, adding up each of `counts` from their results. A bank
    that fails is listed under `failed_banks` and the rest still run."""
    totals = dict.fromkeys(counts, 0)
    failed_banks: list[dict[str, str]] = []
    # Ids are read up front: after a failure, a bank deleted mid-run can't be read any more.
    for bank_id, (bank, item, owner) in [(row[0].id, row) for row in banks]:
        try:
            result = _sync_and_record_health(db, owner, bank, item, sync)
        except AppError as exc:
            failed_banks.append({"bank_id": str(bank_id), "code": exc.code})
        except Exception:
            db.rollback()
            logger.exception("Unexpected error syncing bank %s", bank_id)
            failed_banks.append({"bank_id": str(bank_id), "code": "internal_error"})
        else:
            for key in counts:
                totals[key] += result[key]
    return {**totals, "failed_banks": failed_banks}


def _sync_for_user(
    db: DbSession,
    user: User,
    bank_id: uuid.UUID | None,
    sync: BankSync,
    counts: tuple[str, ...],
) -> dict[str, Any]:
    """With a `bank_id`, that bank's failure fails the job; without one, the other banks still
    sync and failures are listed in the result."""
    if bank_id is not None:
        bank, item = banks_service.get_bank_with_item(db, user, bank_id)
        return _sync_and_record_health(db, user, bank, item, sync)
    return _sync_each(db, _user_banks(db, user), sync, counts)


def sync_transactions_for_user(
    db: DbSession, user: User, bank_id: uuid.UUID | None
) -> dict[str, Any]:
    return _sync_for_user(db, user, bank_id, sync_transactions_for_bank, TRANSACTION_COUNTS)


def sync_balances_for_user(db: DbSession, user: User, bank_id: uuid.UUID | None) -> dict[str, Any]:
    return _sync_for_user(db, user, bank_id, sync_balances_for_bank, BALANCE_COUNTS)


def full_bank_sync(db: DbSession, user: User, bank: Bank, item: PlaidItem) -> dict[str, int]:
    """POST /banks/{bank_id}/sync (API_SPEC.md §3) — the per-bank "Sync now" action refreshes
    both balances/holdings and transactions in one job, rather than making the user trigger
    two separate syncs for one button."""
    return _sync_and_record_health(db, user, bank, item, _full_sync)


def _active_banks_with_owners(db: DbSession) -> list[LinkedBank]:
    """Every non-removed, Plaid-linked bank in the system, across every user — the scope
    Celery beat's scheduled sync runs over (API_SPEC.md §16), as opposed to one user's own
    banks. A manual bank has nothing for Plaid to sync, so it's excluded up front rather
    than skipped per-row."""
    rows = []
    for bank in db.scalars(select(Bank).where(Bank.plaid_item_id.is_not(None))):
        item = db.get(PlaidItem, bank.plaid_item_id)
        assert item is not None
        if item.removed_at is not None:
            continue
        owner = db.get(User, bank.owner_id)
        assert owner is not None
        rows.append((bank, item, owner))
    return rows


def _sync_all_banks(db: DbSession, sync: BankSync, counts: tuple[str, ...]) -> dict[str, Any]:
    """One scheduled run over every bank in the system, skipping (not erroring on) any owner
    with Plaid access disabled, so neither a disabled user nor a failing bank blocks the run
    for everyone else."""
    banks = _active_banks_with_owners(db)
    enabled = [row for row in banks if row[2].plaid_enabled]
    return {
        **_sync_each(db, enabled, sync, counts),
        "skipped_disabled": len(banks) - len(enabled),
    }


def sync_all_banks_transactions(db: DbSession) -> dict[str, Any]:
    """Celery beat's scheduled `sync_transactions` run (API_SPEC.md §16)."""
    return _sync_all_banks(db, sync_transactions_for_bank, TRANSACTION_COUNTS)


def sync_all_banks_balances(db: DbSession) -> dict[str, Any]:
    """Celery beat's scheduled `update_balances` run (API_SPEC.md §16)."""
    return _sync_all_banks(db, sync_balances_for_bank, BALANCE_COUNTS)
