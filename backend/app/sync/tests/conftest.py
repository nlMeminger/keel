"""An in-memory stand-in for Plaid that serves several banks at once, told apart by access
token, so one bank can fail while the others answer."""

import json
import uuid
from datetime import date
from types import SimpleNamespace

import pytest
from plaid.exceptions import ApiException
from sqlalchemy.orm import Session as OrmSession

from app.accounts.models import Account
from app.banks import service as banks_service
from app.banks.models import Bank, PlaidItem
from app.core.encryption import encrypt
from app.sync import service as sync_service


def plaid_error(code: str) -> ApiException:
    error = ApiException(status=400, reason="Bad Request")
    error.body = json.dumps({"error_code": code, "error_message": code})
    return error


def plaid_txn(
    account_id: str,
    transaction_id: str,
    amount: float,
    *,
    pending: bool = False,
    pending_transaction_id: str | None = None,
    day: date = date(2026, 3, 4),
) -> SimpleNamespace:
    """A transaction as Plaid reports it, so `amount` is positive for money going out."""
    return SimpleNamespace(
        account_id=account_id,
        transaction_id=transaction_id,
        amount=amount,
        merchant_name=None,
        name=transaction_id,
        date=day,
        pending=pending,
        pending_transaction_id=pending_transaction_id,
    )


def txn_page(
    added: list[SimpleNamespace] | None = None,
    modified: list[SimpleNamespace] | None = None,
    removed: list[str] | None = None,
    status: str = "HISTORICAL_UPDATE_COMPLETE",
) -> SimpleNamespace:
    return SimpleNamespace(
        added=added or [],
        modified=modified or [],
        removed=[SimpleNamespace(transaction_id=id_) for id_ in removed or []],
        transactions_update_status=SimpleNamespace(value=status),
    )


class FakePlaid:
    def __init__(self) -> None:
        # Access token -> what every call for that bank raises.
        self.errors: dict[str, Exception] = {}
        # Access token -> the pages its next transaction sync returns; empty means no news.
        self.pages: dict[str, list[SimpleNamespace]] = {}

    def _raise_if_failing(self, token: str) -> None:
        if token in self.errors:
            raise self.errors[token]

    def accounts_get(self, request: SimpleNamespace) -> SimpleNamespace:
        self._raise_if_failing(request.access_token)
        return SimpleNamespace(accounts=[])

    def transactions_sync(self, request: SimpleNamespace) -> SimpleNamespace:
        self._raise_if_failing(request.access_token)
        pages = self.pages.get(request.access_token, [])
        page = pages.pop(0) if pages else txn_page()
        return SimpleNamespace(
            **vars(page), has_more=bool(pages), next_cursor=f"cursor-{uuid.uuid4()}"
        )


@pytest.fixture
def fake_plaid(monkeypatch: pytest.MonkeyPatch) -> FakePlaid:
    fake = FakePlaid()
    monkeypatch.setattr(banks_service, "get_plaid_client", lambda: fake)
    monkeypatch.setattr(sync_service, "get_plaid_client", lambda: fake)
    return fake


def link_bank(db: OrmSession, user_id: uuid.UUID, name: str) -> Bank:
    """A Plaid-linked bank with one account. `name` is its institution name, its access token
    and its account's Plaid id."""
    item = PlaidItem(
        access_token=encrypt(name),
        item_id=f"item-{uuid.uuid4()}",
        institution_id="ins_1",
        institution_name=name,
    )
    db.add(item)
    db.flush()
    bank = Bank(owner_id=user_id, plaid_item_id=item.id)
    db.add(bank)
    db.flush()
    db.add(
        Account(
            user_id=user_id,
            name=name,
            account_type="checking",
            balance=0,
            detail={},
            is_plaid_linked=True,
            bank_id=bank.id,
            plaid_account_id=name,
        )
    )
    db.commit()
    return bank
