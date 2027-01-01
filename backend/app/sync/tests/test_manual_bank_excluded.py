"""A manual bank has no PlaidItem for the scheduled sync to call Plaid with — it must be
excluded from the scheduled-sync scope entirely rather than crashing the whole run."""

from sqlalchemy.orm import Session as OrmSession

from app.auth.models import User
from app.banks.models import Bank
from app.sync.service import sync_all_banks_balances, sync_all_banks_transactions


def _make_user(db: OrmSession) -> User:
    user = User(email="manual-bank-sync@example.com", password_hash="hashed", name="Tester")
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def test_scheduled_transaction_sync_skips_a_manual_bank(db: OrmSession) -> None:
    user = _make_user(db)
    db.add(Bank(owner_id=user.id, name="Manual Bank"))
    db.commit()

    result = sync_all_banks_transactions(db)

    assert result == {
        "added": 0,
        "modified": 0,
        "removed": 0,
        "failed_banks": [],
        "skipped_disabled": 0,
    }


def test_scheduled_balance_sync_skips_a_manual_bank(db: OrmSession) -> None:
    user = _make_user(db)
    db.add(Bank(owner_id=user.id, name="Manual Bank"))
    db.commit()

    result = sync_all_banks_balances(db)

    assert result == {"accounts_synced": 0, "failed_banks": [], "skipped_disabled": 0}
