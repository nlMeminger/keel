"""Re-encrypts every saved bank access token with the current ENCRYPTION_KEY, in the database
named by DATABASE_URL. Tokens must be readable with ENCRYPTION_KEY or ENCRYPTION_KEY_PREVIOUS.

Normally run by scripts/switch_encryption_key.sh in the repo root, which also changes .env.

Usage:
    uv run python scripts/reencrypt_tokens.py --check   # only test that every token is readable
    uv run python scripts/reencrypt_tokens.py
"""

import argparse
import sys

from cryptography.fernet import InvalidToken
from sqlalchemy import select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session as DbSession

from app.banks.models import PlaidItem
from app.core.encryption import reencrypt
from app.database import SessionLocal


class UnreadableTokensError(Exception):
    pass


def reencrypt_tokens(db: DbSession, check_only: bool = False) -> int:
    """Re-encrypts all tokens in one database transaction and returns how many there are.

    Raises UnreadableTokensError, leaving every token as it was, if any of them can't be read.
    With check_only, tokens are only read.
    """
    # Only the two columns needed, so this also works on a database that is behind on
    # migrations. Rows are locked so that nothing changes them in between.
    rows = db.execute(select(PlaidItem.id, PlaidItem.access_token).with_for_update()).all()

    reencrypted = {}
    unreadable = 0
    for item_id, token in rows:
        try:
            reencrypted[item_id] = reencrypt(token)
        except InvalidToken:
            unreadable += 1
    if unreadable:
        db.rollback()
        raise UnreadableTokensError(
            f"{unreadable} of {len(rows)} bank connections can't be read with the configured key."
        )

    if check_only:
        db.rollback()
        return len(rows)

    for item_id, token in reencrypted.items():
        db.execute(update(PlaidItem).where(PlaidItem.id == item_id).values(access_token=token))
    db.commit()
    return len(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description="Re-encrypt saved bank access tokens.")
    parser.add_argument("--check", action="store_true", help="Only test that tokens are readable.")
    args = parser.parse_args()

    db = SessionLocal()
    try:
        count = reencrypt_tokens(db, check_only=args.check)
    except UnreadableTokensError as exc:
        print(f"No tokens were changed: {exc}", file=sys.stderr)
        sys.exit(1)
    except SQLAlchemyError as exc:
        # The full error would print the encrypted tokens it was saving.
        print(f"The database refused the change: {type(exc).__name__}", file=sys.stderr)
        sys.exit(1)
    finally:
        db.close()

    print(f"{count} bank connections {'readable' if args.check else 're-encrypted'}.")


if __name__ == "__main__":
    main()
