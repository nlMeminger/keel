import pytest
from cryptography.fernet import InvalidToken
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.banks.models import PlaidItem
from app.config import settings
from app.core.encryption import decrypt, encrypt
from scripts.reencrypt_tokens import UnreadableTokensError, reencrypt_tokens


def _add_item(db: Session, name: str) -> None:
    """Saves a bank connection whose token is encrypted with the currently configured key."""
    db.add(
        PlaidItem(
            access_token=encrypt(f"access-{name}"),
            item_id=name,
            institution_id="ins_1",
            institution_name="Test Bank",
        )
    )
    db.commit()


def _tokens(db: Session) -> dict[str, str]:
    db.expire_all()
    return {item.item_id: item.access_token for item in db.scalars(select(PlaidItem))}


def _use_keys(monkeypatch: pytest.MonkeyPatch, current: str, previous: str = "") -> None:
    monkeypatch.setattr(settings, "encryption_key", current)
    monkeypatch.setattr(settings, "encryption_key_previous", previous)


def test_tokens_move_to_the_new_key(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    _use_keys(monkeypatch, "old")
    _add_item(db, "a")
    # Linked during the switch, so already on the new key.
    _use_keys(monkeypatch, "new", "old")
    _add_item(db, "b")

    assert reencrypt_tokens(db) == 2

    _use_keys(monkeypatch, "new")
    assert {k: decrypt(v) for k, v in _tokens(db).items()} == {"a": "access-a", "b": "access-b"}
    _use_keys(monkeypatch, "old")
    for token in _tokens(db).values():
        with pytest.raises(InvalidToken):
            decrypt(token)


def test_both_keys_work_before_tokens_move(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    _use_keys(monkeypatch, "old")
    _add_item(db, "a")
    _use_keys(monkeypatch, "new", "old")
    assert decrypt(_tokens(db)["a"]) == "access-a"


def test_one_unreadable_token_changes_nothing(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    _use_keys(monkeypatch, "old")
    _add_item(db, "a")
    _use_keys(monkeypatch, "lost")
    _add_item(db, "b")
    before = _tokens(db)

    _use_keys(monkeypatch, "new", "old")
    with pytest.raises(UnreadableTokensError, match="1 of 2"):
        reencrypt_tokens(db)
    assert _tokens(db) == before


def test_check_changes_nothing(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    _use_keys(monkeypatch, "old")
    _add_item(db, "a")
    before = _tokens(db)
    _use_keys(monkeypatch, "new", "old")
    assert reencrypt_tokens(db, check_only=True) == 1
    assert _tokens(db) == before
