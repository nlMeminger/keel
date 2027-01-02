import uuid
from datetime import date, timedelta

from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.orm import Session as DbSession

from app.categories.models import TRANSFER_CATEGORY_NAME, Category
from app.transactions.models import Transaction

MAX_BUSINESS_DAY_OFFSET = 2


def not_a_transfer() -> ColumnElement[bool]:
    """Query filter for every total of spending or income: leaves out confirmed pairs and
    anything in the Transfer category, whoever put it there (the user, a category rule or the
    legacy import). The category alone is enough, so a transfer to an account the app doesn't
    know about, which has no other side to pair with, can be left out too."""
    transfer_category = select(Category.id).where(
        Category.owner_id.is_(None), Category.primary_category == TRANSFER_CATEGORY_NAME
    )
    return Transaction.is_transfer.is_(False) & or_(
        # Needed because NULL NOT IN (...) isn't true, which would drop uncategorized rows.
        Transaction.category_id.is_(None),
        Transaction.category_id.not_in(transfer_category),
    )


def _business_day_window_dates(
    center: date, max_offset: int = MAX_BUSINESS_DAY_OFFSET
) -> list[date]:
    """Every calendar date within ±max_offset business days of center, stepping over
    weekends (no holiday calendar — a deliberate simplification)."""
    dates = [center]
    forward = center
    steps = 0
    while steps < max_offset:
        forward += timedelta(days=1)
        if forward.weekday() < 5:
            steps += 1
            dates.append(forward)
    backward = center
    steps = 0
    while steps < max_offset:
        backward -= timedelta(days=1)
        if backward.weekday() < 5:
            steps += 1
            dates.append(backward)
    return dates


def detect_transfer_candidates(db: DbSession, new_txn: Transaction) -> None:
    """Inline on POST /transactions (API_SPEC.md §5) — one bounded, indexed query against
    the user's OTHER accounts. Scoped by new_txn.user_id, so a different user's accounts
    are never candidates even when amount/date coincidentally match. Doesn't commit — the
    caller saves the suggestion together with the write that led to it."""
    db.flush()  # the query below must see the caller's unsaved changes
    window_dates = _business_day_window_dates(new_txn.date)
    candidates = db.scalars(
        select(Transaction).where(
            Transaction.user_id == new_txn.user_id,
            Transaction.account_id != new_txn.account_id,
            Transaction.amount == -new_txn.amount,
            Transaction.date.in_(window_dates),
            Transaction.transfer_status == "none",
            Transaction.is_transfer.is_(False),
        )
    ).all()
    if not candidates:
        return

    # Tie-break on multiple candidates: closest date, then most-recently-created.
    best = min(
        candidates, key=lambda c: (abs((c.date - new_txn.date).days), -c.created_at.timestamp())
    )
    new_txn.paired_transaction_id = best.id
    new_txn.transfer_status = "suggested"
    best.paired_transaction_id = new_txn.id
    best.transfer_status = "suggested"
    # Only matters for a confirmed transfer whose other side disappeared: it's a suggestion
    # again, so it counts in reports until the user confirms it.
    _clear_confirmation(db, new_txn)
    db.flush()


def _clear_confirmation(db: DbSession, txn: Transaction) -> None:
    """Takes back what confirm_transfer set on one side, including the Transfer category."""
    if not txn.is_transfer:
        return
    txn.is_transfer = False
    if txn.category_id == _transfer_category_id(db):
        txn.category_id = None


def unpair(db: DbSession, txn: Transaction) -> Transaction | None:
    """Undoes a suggested or confirmed pairing on both sides, for when the two no longer belong
    together. Returns the other side, or None if there was no pairing. Doesn't commit."""
    if txn.paired_transaction_id is None:
        return None
    paired = db.get(Transaction, txn.paired_transaction_id)
    assert paired is not None  # the FK clears paired_transaction_id when the other side goes
    for side in (txn, paired):
        side.paired_transaction_id = None
        side.transfer_status = "none"
        _clear_confirmation(db, side)
    return paired


def recheck_pairing(db: DbSession, txn: Transaction) -> None:
    """After a sync changed `txn`: keeps its pairing if the amounts still cancel out, otherwise
    undoes it and looks for a new match for each side. Doesn't commit."""
    db.flush()
    paired = None
    if txn.paired_transaction_id is not None:
        paired = db.get(Transaction, txn.paired_transaction_id)
        assert paired is not None  # as in unpair
        if txn.amount == -paired.amount:
            return
        unpair(db, txn)
    for side in (txn, paired):
        # Checked per side: the second may have been matched while handling the first.
        if side is not None and side.transfer_status == "none":
            detect_transfer_candidates(db, side)


def repair_orphaned_pairs(db: DbSession, user_id: uuid.UUID) -> None:
    """Fixes transactions still marked suggested/confirmed after the other side was deleted
    (the FK clears the link but not the status). A suggestion is reset; either kind is then
    matched again if its other side came back as a new transaction. A confirmed one without a
    match is left alone, so it stays out of spending as the user asked. Doesn't commit."""
    db.flush()
    orphans = db.scalars(
        select(Transaction).where(
            Transaction.user_id == user_id,
            Transaction.transfer_status.in_(("suggested", "confirmed")),
            Transaction.paired_transaction_id.is_(None),
        )
    ).all()
    for orphan in orphans:
        if orphan.transfer_status == "suggested":
            orphan.transfer_status = "none"
    for orphan in orphans:
        if orphan.paired_transaction_id is None:  # not matched to an earlier orphan
            detect_transfer_candidates(db, orphan)


def _transfer_category_id(db: DbSession) -> uuid.UUID:
    category = db.scalar(
        select(Category).where(
            Category.owner_id.is_(None), Category.primary_category == TRANSFER_CATEGORY_NAME
        )
    )
    assert category is not None, "the Transfer system category is always seeded"
    return category.id


def confirm_transfer(db: DbSession, txn: Transaction, paired: Transaction) -> None:
    transfer_category_id = _transfer_category_id(db)
    for side in (txn, paired):
        side.is_transfer = True
        side.transfer_status = "confirmed"
        side.category_id = transfer_category_id
    db.commit()


def reject_transfer(db: DbSession, txn: Transaction, paired: Transaction | None) -> None:
    """Turns down a suggestion, or undoes a transfer confirmed by mistake. Clears both sides so
    the same pair is never re-suggested (detection's transfer_status == 'none' guard excludes
    anything already rejected). `paired` is None if the other side has been deleted since."""
    for side in (txn, paired):
        if side is None:
            continue
        side.paired_transaction_id = None
        side.transfer_status = "rejected"
        _clear_confirmation(db, side)
    db.commit()
