import uuid
from datetime import datetime

from pydantic import BaseModel, Field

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
    created_at: datetime

    @classmethod
    def from_bank(cls, bank: Bank, item: PlaidItem | None, account_count: int) -> "BankPublic":
        return cls(
            id=bank.id,
            is_plaid_linked=item is not None,
            name=bank.name,
            institution_id=item.institution_id if item is not None else None,
            institution_name=item.institution_name if item is not None else None,
            health=bank.health,
            last_synced_at=bank.last_synced_at,
            account_count=account_count,
            created_at=bank.created_at,
        )


class BankCreateRequest(BaseModel):
    """`POST /banks` — creates a manual (non-Plaid) bank. Linking a real bank still goes
    through Plaid Link + `POST /plaid/exchange-token` (API_SPEC.md §2)."""

    name: str = Field(min_length=1)


class BankSyncResponse(BaseModel):
    job_id: uuid.UUID
