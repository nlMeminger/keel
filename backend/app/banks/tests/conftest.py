"""An in-memory stand-in for Plaid's API, so the pull/sync logic is tested on every run —
the real-sandbox suites are skipped wherever Plaid credentials aren't configured."""

import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy.orm import Session as OrmSession

from app.auth.models import User
from app.banks import service as banks_service
from app.banks.models import Bank, PlaidItem
from app.core.encryption import encrypt


class FakePlaid:
    """Holds what "Plaid" currently reports; a test changes it between pulls to simulate
    balances and positions moving. Only implements the two endpoints the pull calls."""

    def __init__(self) -> None:
        self._accounts: dict[str, SimpleNamespace] = {}

    def set_account(
        self, account_id: str, balance: float | None, type_: str = "depository"
    ) -> None:
        self._accounts[account_id] = SimpleNamespace(
            account_id=account_id,
            name=account_id,
            type=SimpleNamespace(value=type_),
            subtype=None,
            balances=SimpleNamespace(current=balance, limit=None),
        )

    def accounts_get(self, _request: object) -> SimpleNamespace:
        return SimpleNamespace(accounts=list(self._accounts.values()))


@pytest.fixture
def fake_plaid(monkeypatch: pytest.MonkeyPatch) -> FakePlaid:
    fake = FakePlaid()
    monkeypatch.setattr(banks_service, "get_plaid_client", lambda: fake)
    return fake


def link_bank(db: OrmSession, user_id: uuid.UUID) -> tuple[User, Bank, PlaidItem]:
    """A Plaid-linked bank with no accounts pulled yet."""
    user = db.get(User, user_id)
    assert user is not None
    item = PlaidItem(
        access_token=encrypt("fake-access-token"),
        item_id=f"item-{uuid.uuid4()}",
        institution_id="ins_1",
        institution_name="Sandbox Bank",
    )
    db.add(item)
    db.flush()
    bank = Bank(owner_id=user.id, plaid_item_id=item.id)
    db.add(bank)
    db.commit()
    return user, bank, item
