"""An in-memory stand-in for Plaid's API, so the pull/sync logic is tested on every run —
the real-sandbox suites are skipped wherever Plaid credentials aren't configured."""

import uuid
from types import SimpleNamespace

import pytest
from plaid.exceptions import ApiException
from sqlalchemy.orm import Session as OrmSession

from app.auth.models import User
from app.banks import service as banks_service
from app.banks.models import Bank, PlaidItem
from app.core.encryption import encrypt


class FakePlaid:
    """Holds what "Plaid" currently reports; a test changes it between pulls to simulate
    balances and positions moving. Only implements the endpoints the pull calls."""

    def __init__(self) -> None:
        self._accounts: dict[str, SimpleNamespace] = {}
        # (account_id, security_id) entries, in a list because Plaid can repeat a pair.
        self.holdings: list[SimpleNamespace] = []
        # Set to make the holdings call fail the way a real Plaid error would.
        self.holdings_error: ApiException | None = None
        # Accounts Plaid leaves out of the holdings response entirely.
        self.omitted_from_holdings: set[str] = set()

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

    def add_holding(
        self,
        account_id: str,
        security_id: str,
        quantity: float,
        value: float,
        cost: float | None,
    ) -> None:
        self.holdings.append(
            SimpleNamespace(
                account_id=account_id,
                security_id=security_id,
                quantity=quantity,
                institution_value=value,
                cost_basis=cost,
            )
        )

    def investments_holdings_get(self, _request: object) -> SimpleNamespace:
        if self.holdings_error is not None:
            raise self.holdings_error
        return SimpleNamespace(
            accounts=[
                account
                for account_id, account in self._accounts.items()
                if account.type.value == "investment"
                and account_id not in self.omitted_from_holdings
            ],
            holdings=[h for h in self.holdings if h.account_id not in self.omitted_from_holdings],
            securities=[
                SimpleNamespace(security_id=s, ticker_symbol=s.upper(), name=s)
                for s in {h.security_id for h in self.holdings}
            ],
        )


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
