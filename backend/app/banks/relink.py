"""Continuing an old account when its bank is linked again (SPEC.md §5).

Plaid gives a relinked bank new account and transaction ids, so nothing ties the new accounts to
the ones left from the earlier link. The user says which is which, and the old account then takes
over the new connection, keeping its history. Nothing is matched without the user's answer."""

import uuid
from collections import defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy import Select, delete, exists, func, select, update
from sqlalchemy.orm import Session as DbSession
from sqlalchemy.orm import aliased

from app.accounts.models import Account
from app.banks.models import Bank
from app.category_rules.models import CategoryRule
from app.core.errors import AppError
from app.holdings.models import Holding
from app.metrics.models import Metric
from app.recurring_transactions.models import RecurringTransaction
from app.transactions.models import Transaction
from app.transactions.transfer import detect_transfer_candidates, unpair

# How long a pending transaction can take to post, which changes its date.
MAX_DAYS_TO_POST = 14


@dataclass(frozen=True)
class Incoming:
    """A transaction from the current link, looking for its copy from the earlier one."""

    key: str
    amount: Decimal
    date: date
    description: str


def _previous_accounts_stmt(user_id: uuid.UUID) -> Select[Account]:
    """Accounts left behind by unlinking a Plaid bank. One the user deactivated while its bank
    stayed linked still has a bank_id, so it isn't included."""
    return select(Account).where(
        Account.user_id == user_id,
        Account.is_plaid_linked.is_(True),
        Account.is_active.is_(False),
        Account.bank_id.is_(None),
    )


def has_previous_account(db: DbSession, user_id: uuid.UUID, account_type: str) -> bool:
    stmt = _previous_accounts_stmt(user_id).where(Account.account_type == account_type)
    return db.scalar(select(stmt.exists())) or False


def is_awaiting_match(db: DbSession, bank_id: uuid.UUID) -> bool:
    """Whether the user still has to say if this bank's accounts are ones they had before.
    Its transactions aren't imported until then, since they might already be stored."""
    stmt = exists().where(Account.bank_id == bank_id, Account.awaiting_match.is_(True))
    return db.scalar(select(stmt)) or False


def list_matches(db: DbSession, bank: Bank) -> tuple[list[Account], list[tuple[Account, int]]]:
    """The bank's active Plaid accounts, and every previous account one of them could continue
    (most recently unlinked first) with its number of transactions."""
    accounts = list(
        db.scalars(
            select(Account)
            .where(
                Account.bank_id == bank.id,
                Account.is_plaid_linked.is_(True),
                Account.is_active.is_(True),
            )
            .order_by(Account.created_at, Account.name)
        )
    )
    transaction_count = (
        select(func.count())
        .where(Transaction.account_id == Account.id)
        .correlate(Account)
        .scalar_subquery()
    )
    previous = db.execute(
        _previous_accounts_stmt(bank.owner_id)
        .add_columns(transaction_count)
        .order_by(Account.inactive_since.desc(), Account.name)
    )
    return accounts, [(account, count) for account, count in previous]


def match_accounts(
    db: DbSession, bank: Bank, answers: list[tuple[uuid.UUID, uuid.UUID | None]]
) -> None:
    """Applies the user's answers, each a (new account, previous account or None) pair, all or
    nothing. None means the account wasn't here before."""
    account_ids = [account_id for account_id, _ in answers]
    previous_ids = [previous_id for _, previous_id in answers if previous_id is not None]
    if len(set(account_ids)) != len(account_ids) or len(set(previous_ids)) != len(previous_ids):
        raise AppError(422, "duplicate_match", "Each account can only be matched once.")

    # Locked until the commit, so a sync can't add to an account while it is being merged away.
    # The ownership and state checks run on the locked rows, which also makes a repeated request
    # fail instead of merging twice.
    locked = {
        account.id: account
        for account in db.scalars(
            select(Account)
            .where(Account.id.in_([*account_ids, *previous_ids]), Account.user_id == bank.owner_id)
            .order_by(Account.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    }
    for account_id, previous_id in answers:
        account = locked.get(account_id)
        if (
            account is None
            or account.bank_id != bank.id
            or not (account.is_plaid_linked and account.is_active)
        ):
            raise AppError(404, "not_found", "Account not found.")
        account.awaiting_match = False
        if previous_id is None:
            continue
        previous = locked.get(previous_id)
        if (
            previous is None
            or previous.is_active
            or not previous.is_plaid_linked
            or previous.bank_id is not None
        ):
            raise AppError(404, "not_found", "Previous account not found.")
        if previous.account_type != account.account_type:
            raise AppError(422, "account_type_mismatch", "The two accounts are of different types.")
        _continue_account(db, previous, account)
    db.commit()


def _continue_account(db: DbSession, previous: Account, account: Account) -> None:
    """Moves everything of the newly linked `account` into `previous` and deletes `account`.
    Doesn't commit."""
    _merge_transactions(db, previous, account)

    # The new link has the current holdings, so the earlier link's are out of date.
    db.execute(delete(Holding).where(Holding.account_id == previous.id, Holding.source == "plaid"))
    for model in (Holding, Metric, CategoryRule, RecurringTransaction):
        db.execute(
            update(model).where(model.account_id == account.id).values(account_id=previous.id)
        )

    plaid_account_id = account.plaid_account_id
    previous.name = account.name
    previous.balance = account.balance
    previous.detail = {**previous.detail, **account.detail}
    previous.bank_id = account.bank_id
    previous.is_active = True
    previous.inactive_since = None
    db.flush()
    db.delete(account)
    db.flush()  # plaid_account_id is unique, so the new account has to be gone first
    previous.plaid_account_id = plaid_account_id


def _merge_transactions(db: DbSession, previous: Account, account: Account) -> None:
    """Flags the earlier link's transactions as carried over, so later syncs recognise them, and
    merges in whatever the new link has imported already. That is nothing for a bank matched
    right after linking, and a full second copy for one relinked before matching existed."""
    db.execute(
        update(Transaction)
        .where(Transaction.account_id == previous.id, Transaction.plaid_transaction_id.is_not(None))
        .values(carried_over=True)
    )
    current = list(db.scalars(select(Transaction).where(Transaction.account_id == account.id)))
    incoming = [
        Incoming(str(txn.id), txn.amount, txn.date, txn.description)
        for txn in current
        if txn.plaid_transaction_id is not None
    ]
    copies = find_carried_over(db, previous.id, incoming)

    plaid_fields: list[tuple[Transaction, dict[str, object]]] = []
    freed: list[Transaction] = []
    for txn in current:
        copy = copies.get(str(txn.id))
        if copy is None:
            txn.account_id = previous.id
            continue
        plaid_fields.append(
            (
                copy,
                {
                    "plaid_transaction_id": txn.plaid_transaction_id,
                    "amount": txn.amount,
                    "description": txn.description,
                    "date": txn.date,
                    "pending": txn.pending,
                    "carried_over": False,
                },
            )
        )
        # The older one's own category, merchant, notes and transfer win; the newer one only
        # fills in what it doesn't have.
        if copy.transfer_status == "none" and txn.transfer_status != "none":
            _take_over_pairing(db, copy, txn)
        else:
            other_side = unpair(db, txn)
            if other_side is not None:
                freed.append(other_side)
        copy.category_id = copy.category_id or txn.category_id
        copy.merchant_id = copy.merchant_id or txn.merchant_id
        copy.notes = copy.notes or txn.notes
        db.flush()
        db.delete(txn)
    db.flush()  # plaid_transaction_id is unique, so the newer ones have to be gone first
    for copy, fields in plaid_fields:
        for name, value in fields.items():
            setattr(copy, name, value)
    drop_unposted(db, previous.id, incoming)
    _unpair_within_account(db, previous.id)

    still_there = set(
        db.scalars(select(Transaction.id).where(Transaction.id.in_([txn.id for txn in freed])))
    )
    for txn in freed:
        if txn.id in still_there and txn.transfer_status == "none":
            detect_transfer_candidates(db, txn)


def _take_over_pairing(db: DbSession, copy: Transaction, txn: Transaction) -> None:
    """Gives `copy` the transfer status `txn` has, and points the other side at it."""
    copy.transfer_status = txn.transfer_status
    copy.is_transfer = txn.is_transfer
    if txn.is_transfer:
        copy.category_id = txn.category_id  # the Transfer category
    if txn.paired_transaction_id is not None:
        other_side = db.get(Transaction, txn.paired_transaction_id)
        assert other_side is not None  # the FK clears the link when the other side goes
        copy.paired_transaction_id = other_side.id
        other_side.paired_transaction_id = copy.id


def _unpair_within_account(db: DbSession, account_id: uuid.UUID) -> None:
    """A transfer is between two accounts, so one suggested between the old and the new copy of
    the same account makes no sense once they are merged."""
    db.flush()
    other = aliased(Transaction)
    for txn in db.scalars(
        select(Transaction)
        .join(other, Transaction.paired_transaction_id == other.id)
        .where(Transaction.account_id == account_id, other.account_id == account_id)
    ).all():
        unpair(db, txn)
    db.flush()


def find_carried_over(
    db: DbSession, account_id: uuid.UUID, incoming: Iterable[Incoming]
) -> dict[str, Transaction]:
    """Finds which of an account's carried-over transactions each incoming one is a copy of, by
    `Incoming.key`. Both sides are used at most once, so two equal purchases on one day stay two.

    The date has to be the same, which can't hide a real transaction by matching it to another
    day's. Only one that was pending may have a later date, because posting moves it."""
    carried_over = db.scalars(
        select(Transaction)
        .where(Transaction.account_id == account_id, Transaction.carried_over.is_(True))
        .order_by(Transaction.date, Transaction.created_at)
    ).all()
    by_amount: dict[Decimal, list[Transaction]] = defaultdict(list)
    for txn in carried_over:
        by_amount[txn.amount].append(txn)

    # Closest kind of match first, over every transaction, before trying the next kind.
    rules: tuple[Callable[[Incoming, Transaction], bool], ...] = (
        lambda new, old: new.date == old.date and new.description == old.description,
        lambda new, old: new.date == old.date,
        lambda new, old: old.pending and 0 <= (new.date - old.date).days <= MAX_DAYS_TO_POST,
    )
    found: dict[str, Transaction] = {}
    remaining = sorted(incoming, key=lambda new: new.date)
    for is_copy in rules:
        unmatched = []
        for new in remaining:
            options = by_amount.get(new.amount, [])
            old = next((txn for txn in options if is_copy(new, txn)), None)
            if old is None:
                unmatched.append(new)
            else:
                options.remove(old)
                found[new.key] = old
        remaining = unmatched
    return found


def drop_unposted(db: DbSession, account_id: uuid.UUID, incoming: list[Incoming]) -> int:
    """Deletes carried-over transactions that were still pending and that the new link, which
    reports everything from its oldest transaction on, doesn't have: they were cancelled, or
    posted with another amount. A normal sync removes those the same way. Returns how many."""
    if not incoming:
        return 0
    db.flush()
    gone = db.scalars(
        select(Transaction).where(
            Transaction.account_id == account_id,
            Transaction.carried_over.is_(True),
            Transaction.pending.is_(True),
            Transaction.date >= min(new.date for new in incoming),
        )
    ).all()
    for txn in gone:
        other_side = unpair(db, txn)
        db.delete(txn)
        if other_side is not None:
            detect_transfer_candidates(db, other_side)
    return len(gone)
