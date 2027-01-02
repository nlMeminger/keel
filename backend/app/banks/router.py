import uuid

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from app.auth.models import User
from app.banks import relink, service
from app.banks.models import Bank, PlaidItem
from app.banks.schemas import (
    AccountMatchOptions,
    AccountMatchRequest,
    BankCreateRequest,
    BankPublic,
    BankSyncResponse,
    LinkedAccount,
    PreviousAccount,
)
from app.core.envelope import Envelope, paginate
from app.core.errors import AppError
from app.core.plaid_client import ensure_plaid_enabled
from app.database import get_db
from app.dependencies import PaginationParams, get_current_user, pagination_params
from app.jobs.service import create_job
from app.sync.tasks import full_bank_sync_task

router = APIRouter(prefix="/banks", tags=["banks"])


def _bank_public(db: DbSession, bank: Bank) -> BankPublic:
    item = db.get(PlaidItem, bank.plaid_item_id) if bank.plaid_item_id is not None else None
    return BankPublic.from_bank(
        bank,
        item,
        service.count_active_accounts(db, bank.id),
        relink.is_awaiting_match(db, bank.id),
    )


@router.get("")
def list_banks(
    pagination: PaginationParams = Depends(pagination_params),
    db: DbSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    stmt = select(Bank).where(Bank.owner_id == user.id).order_by(Bank.created_at)
    rows, meta = paginate(db, stmt, pagination.page, pagination.page_size)
    data = [_bank_public(db, bank) for bank in rows]
    return {"data": data, "pagination": meta.model_dump()}


@router.post("", response_model=Envelope[BankPublic], status_code=status.HTTP_201_CREATED)
def create_bank(
    body: BankCreateRequest,
    db: DbSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, BankPublic]:
    bank = service.create_manual_bank(db, user, body.name)
    return {"data": BankPublic.from_bank(bank, None, account_count=0)}


@router.get("/{bank_id}", response_model=Envelope[BankPublic])
def get_bank(
    bank_id: uuid.UUID, db: DbSession = Depends(get_db), user: User = Depends(get_current_user)
) -> dict[str, BankPublic]:
    bank = service.get_bank(db, user, bank_id)
    return {"data": _bank_public(db, bank)}


@router.post(
    "/{bank_id}/sync",
    response_model=Envelope[BankSyncResponse],
    status_code=status.HTTP_202_ACCEPTED,
)
def sync_bank(
    bank_id: uuid.UUID, db: DbSession = Depends(get_db), user: User = Depends(get_current_user)
) -> dict[str, BankSyncResponse]:
    bank = service.get_bank(db, user, bank_id)  # 404s before enqueueing for another user's id
    if bank.plaid_item_id is None:
        raise AppError(400, "not_plaid_linked", "This bank isn't linked to Plaid.")
    ensure_plaid_enabled(db, user)  # likewise: 403/429 here, not a 500 from inside the task
    job = create_job(db, "transaction_sync", owner_id=user.id)
    full_bank_sync_task.delay(str(job.id), str(user.id), str(bank_id))
    return {"data": BankSyncResponse(job_id=job.id)}


@router.post("/{bank_id}/health-check", response_model=Envelope[BankPublic])
def check_bank_health(
    bank_id: uuid.UUID, db: DbSession = Depends(get_db), user: User = Depends(get_current_user)
) -> dict[str, BankPublic]:
    """Updates the bank's health from Plaid, for right after the user logs in to it again. Asks
    Plaid rather than taking the browser's word for it, and needs no webhook."""
    bank, item = service.get_bank_with_item(db, user, bank_id)
    ensure_plaid_enabled(db, user)
    service.check_bank_health(db, bank, item)
    return {"data": _bank_public(db, bank)}


@router.get("/{bank_id}/account-matches", response_model=Envelope[AccountMatchOptions])
def get_account_matches(
    bank_id: uuid.UUID, db: DbSession = Depends(get_db), user: User = Depends(get_current_user)
) -> dict[str, AccountMatchOptions]:
    bank = service.get_bank(db, user, bank_id)
    accounts, previous = relink.list_matches(db, bank)
    options = AccountMatchOptions(
        accounts=[LinkedAccount.model_validate(account) for account in accounts],
        previous_accounts=[
            PreviousAccount(
                **LinkedAccount.model_validate(account).model_dump(),
                inactive_since=account.inactive_since,
                transaction_count=count,
            )
            for account, count in previous
        ],
    )
    return {"data": options}


@router.post("/{bank_id}/account-matches", response_model=Envelope[BankPublic])
def match_accounts(
    bank_id: uuid.UUID,
    body: AccountMatchRequest,
    db: DbSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, BankPublic]:
    bank = service.get_bank(db, user, bank_id)
    relink.match_accounts(
        db, bank, [(match.account_id, match.previous_account_id) for match in body.matches]
    )
    return {"data": _bank_public(db, bank)}


@router.delete("/{bank_id}", status_code=status.HTTP_204_NO_CONTENT)
def unlink_bank(
    bank_id: uuid.UUID, db: DbSession = Depends(get_db), user: User = Depends(get_current_user)
) -> None:
    service.unlink_bank(db, user, bank_id)
