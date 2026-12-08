"""A manual bank has no PlaidItem — admin's delete_user must not crash trying to remove one
that was never there (same Plaid-side cleanup loop as self-service unlink, API_SPEC.md §18)."""

from sqlalchemy.orm import Session as OrmSession

from app.admin.service import delete_user
from app.auth.models import User
from app.banks.models import Bank


def test_deleting_a_user_with_a_manual_bank_does_not_crash(db: OrmSession) -> None:
    user = User(email="delete-manual-bank@example.com", password_hash="hashed", name="Tester")
    db.add(user)
    db.commit()
    db.refresh(user)
    db.add(Bank(owner_id=user.id, name="Manual Bank"))
    db.commit()
    user_id = user.id

    delete_user(db, user, confirm=True)

    assert db.get(User, user_id) is None
