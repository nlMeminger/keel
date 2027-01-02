import uuid
from datetime import datetime

from pydantic import BaseModel

from app.banks.schemas import BankPublic


class LinkTokenResponse(BaseModel):
    link_token: str
    expiration: datetime


class LinkTokenUpdateRequest(BaseModel):
    bank_id: uuid.UUID


class ExchangeTokenRequest(BaseModel):
    public_token: str


class ExchangeTokenResponse(BankPublic):
    # The job importing the bank's transactions, to poll (API_SPEC.md §16). Null while they wait
    # for the user to match accounts, or if it could not be started.
    sync_job_id: uuid.UUID | None
