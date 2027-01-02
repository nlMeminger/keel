import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import Select, select
from sqlalchemy.orm import Session as DbSession

from app.accounts.models import Account
from app.accounts.schemas import validate_detail_for_type
from app.auth.models import User
from app.banks.models import Bank
from app.core.errors import AppError
from app.metrics import service as metrics_service


def _get_owned_bank(db: DbSession, user: User, bank_id: uuid.UUID) -> Bank:
    bank = db.scalar(select(Bank).where(Bank.id == bank_id, Bank.owner_id == user.id))
    if bank is None:
        raise AppError(404, "not_found", "Bank not found.")
    return bank


def create_account(
    db: DbSession,
    user: User,
    name: str,
    account_type: str,
    balance: Decimal,
    detail: dict[str, object],
    bank_id: uuid.UUID | None = None,
) -> Account:
    if bank_id is not None:
        _get_owned_bank(db, user, bank_id)  # never trust a client-supplied id for authorization
    account = Account(
        user_id=user.id,
        name=name,
        account_type=account_type,
        balance=balance,
        detail=detail,
        bank_id=bank_id,
    )
    db.add(account)
    db.flush()  # the history entry needs the account's id
    # Starts the balance history, so net worth history counts the account from today. This
    # commits the account too, so neither is ever saved without the other.
    metrics_service.create_metric(
        db,
        user,
        metric_type="account_balance",
        value=account.balance,
        metric_date=datetime.now(UTC).date(),
        note=None,
        account_id=account.id,
        asset_id=None,
    )
    db.refresh(account)
    return account


def get_account(db: DbSession, user: User, account_id: uuid.UUID) -> Account:
    account = db.scalar(select(Account).where(Account.id == account_id, Account.user_id == user.id))
    if account is None:
        raise AppError(404, "not_found", "Account not found.")
    return account


def list_accounts_stmt(
    user: User,
    account_type: str | None,
    active: bool | None,
    bank_id: uuid.UUID | None = None,
) -> Select[Account]:
    stmt = select(Account).where(Account.user_id == user.id)
    if account_type is not None:
        stmt = stmt.where(Account.account_type == account_type)
    if bank_id is not None:
        stmt = stmt.where(Account.bank_id == bank_id)
    if active is not None:
        stmt = stmt.where(Account.is_active == active)
    else:
        stmt = stmt.where(Account.is_active.is_(True))
    return stmt.order_by(Account.created_at)


def update_account(
    db: DbSession,
    user: User,
    account_id: uuid.UUID,
    name: str | None,
    account_type: str | None,
    balance: Decimal | None,
    detail: dict[str, object] | None,
) -> Account:
    account = get_account(db, user, account_id)
    balance_changed = balance is not None and balance != account.balance
    if balance_changed and account.is_plaid_linked:
        raise AppError(
            403, "plaid_linked_account", "The balance of a linked account comes from your bank."
        )

    if name is not None:
        account.name = name
    if balance is not None:
        account.balance = balance
    type_changed = account_type is not None and account_type != account.account_type
    if account_type is not None:
        account.account_type = account_type
    # Checked only when this request affects it. Stored details can be incomplete (a linked card
    # whose bank reports no limit) or have extra fields (imported accounts), and checking those
    # again would refuse an unrelated change or drop the extra fields.
    if detail is not None or type_changed:
        try:
            account.detail = validate_detail_for_type(
                account.account_type, account.detail if detail is None else detail
            )
        except ValueError as exc:
            raise AppError(422, "invalid_account_detail", str(exc)) from exc

    db.commit()
    db.refresh(account)

    # Append-only value-history entry (4.9) — never a find-and-update, and only written
    # when the submitted balance actually differs from what was already stored.
    if balance_changed:
        metrics_service.create_metric(
            db,
            user,
            metric_type="account_balance",
            value=account.balance,
            metric_date=datetime.now(UTC).date(),
            note=None,
            account_id=account.id,
            asset_id=None,
        )

    return account


def deactivate_account(db: DbSession, user: User, account_id: uuid.UUID) -> None:
    account = get_account(db, user, account_id)
    if account.is_active:
        account.is_active = False
        account.inactive_since = datetime.now(UTC).date()
        # It is no longer offered for matching, so it must not keep its bank waiting for an answer.
        account.awaiting_match = False
    db.commit()


def reactivate_account(db: DbSession, user: User, account_id: uuid.UUID) -> Account:
    """Undoes deactivate_account. Does nothing to an account that is already active.

    A linked account left behind by unlinking its bank has no connection to update it any more, so
    it is refused. It comes back by linking the bank again and matching it (app.banks.relink)."""
    account = get_account(db, user, account_id)
    if account.is_active:
        return account
    if account.is_plaid_linked and account.bank_id is None:
        raise AppError(
            409, "bank_unlinked", "Link this account's bank again to turn the account back on."
        )
    account.is_active = True
    account.inactive_since = None
    db.commit()
    db.refresh(account)
    return account
