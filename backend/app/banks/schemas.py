import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field

from app.banks.models import Bank, PlaidItem


class BankPublic(BaseModel):
    """Bank + the subset of its PlaidItem fields safe to expose — access_token/cursor/item_id
    never leave the backend (API_SPEC.md §3). `institution_id`/`institution_name` are unset
    for a manual bank; `name` is unset for a Plaid-linked one."""

    id: uuid.UUID
    is_plaid_linked: bool
    name: str | None
    institution_id: str | None
    institution_name: str | None
    health: str
    last_synced_at: datetime | None
    account_count: int
    # The user still has to say whether its accounts are ones they had before, and no
    # transactions are imported until they do (`/banks/{bank_id}/account-matches`).
    needs_account_match: bool
    created_at: datetime

    @classmethod
    def from_bank(
        cls,
        bank: Bank,
        item: PlaidItem | None,
        account_count: int,
        needs_account_match: bool = False,
    ) -> "BankPublic":
        return cls(
            id=bank.id,
            is_plaid_linked=item is not None,
            name=bank.name,
            institution_id=item.institution_id if item is not None else None,
            institution_name=item.institution_name if item is not None else None,
            health=bank.health,
            last_synced_at=bank.last_synced_at,
            account_count=account_count,
            needs_account_match=needs_account_match,
            created_at=bank.created_at,
        )


class BankCreateRequest(BaseModel):
    """`POST /banks` — creates a manual (non-Plaid) bank. Linking a real bank still goes
    through Plaid Link + `POST /plaid/exchange-token` (API_SPEC.md §2)."""

    name: str = Field(min_length=1)


class LinkedAccount(BaseModel):
    """One of the bank's accounts. Only a previous account of the same `account_type` fits it."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    account_type: str
    balance: Decimal


class PreviousAccount(LinkedAccount):
    """An account left from a bank that was unlinked, which a newly linked one can continue."""

    inactive_since: date | None
    transaction_count: int


class AccountMatchOptions(BaseModel):
    accounts: list[LinkedAccount]
    previous_accounts: list[PreviousAccount]


class AccountMatch(BaseModel):
    account_id: uuid.UUID
    # Required, so leaving it out by mistake can't count as "not one I had before".
    previous_account_id: uuid.UUID | None


class AccountMatchRequest(BaseModel):
    matches: list[AccountMatch] = Field(min_length=1)


class BankSyncResponse(BaseModel):
    job_id: uuid.UUID
