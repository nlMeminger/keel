"""One-time import of real financial data from the legacy "finance" Postgres DB (an earlier
prototype of this same app) into keel_prod.

Read-only against the source DB; writes only to the database named by DATABASE_URL, which
this script refuses to run against unless its name ends in "_prod" (guards against an
accidental run against keel/keel_test).

Scope, decided against the source DB's actual contents (see conversation record, not
repeated here): imports the one real User, all 23 Accounts (closed/historical ones
included) with their type-specific fields folded into `detail`, the 9 PlaidItems/Banks
that real accounts still reference (7 live + 2 superseded-but-referenced, access tokens
encrypted at rest), all 4,324 Transactions, the 10 CategoryRules, the 34
RecurringTransactions, the 1 SavingsGoal, and investment Holdings. Plaid's fine-grained
Category taxonomy is remapped onto Keel's own seeded system categories rather than copied
wholesale. Skipped as noise/placeholder/empty: the source's own institution-directory
`bank` table (Keel reseeds this itself), `Expenses` (test placeholder rows), `webhooks`/
`plaid_api_calls` (operational logs), and every other table with zero rows.

Run once, inside the backend container:

    SOURCE_DB_HOST=... SOURCE_DB_PORT=5432 SOURCE_DB_NAME=finance \\
    SOURCE_DB_USER=... SOURCE_DB_PASSWORD=... \\
    DATABASE_URL=postgresql+psycopg://keel:keel@postgres:5432/keel_prod \\
    uv run python scripts/import_legacy_data.py --email you@example.com --name "Name" [--commit]

Without --commit, everything runs and is reported but rolled back (dry run).
"""

import argparse
import os
import secrets
import sys
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session as DbSession

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.accounts.models import Account  # noqa: E402
from app.auth.models import User  # noqa: E402
from app.banks.models import Bank, PlaidItem  # noqa: E402
from app.categories.models import Category  # noqa: E402,F401 - registers categories' table for FK resolution
from app.category_rules.models import CategoryRule  # noqa: E402
from app.config import settings  # noqa: E402
from app.core.encryption import encrypt  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.goals.models import GoalContribution, SavingsGoal  # noqa: E402
from app.holdings.models import Holding  # noqa: E402
from app.holdings.service import known_cost_basis  # noqa: E402
from app.merchants.models import Merchant  # noqa: E402
from app.recurring_transactions.models import RecurringTransaction  # noqa: E402
from app.transactions.models import Transaction  # noqa: E402

# Plaid's primary-category taxonomy (exactly the 16 the source's Category table enumerates)
# folded onto Keel's own coarser, seeded system categories (app/categories/seed.py).
PLAID_PRIMARY_TO_KEEL_BUCKET = {
    "INCOME": "Income",
    "TRANSFER_IN": "Transfer",
    "TRANSFER_OUT": "Transfer",
    "LOAN_PAYMENTS": "Bills & Utilities",
    "BANK_FEES": "Bills & Utilities",
    "ENTERTAINMENT": "Entertainment",
    "FOOD_AND_DRINK": "Food & Dining",
    "GENERAL_MERCHANDISE": "Shopping",
    "HOME_IMPROVEMENT": "Housing",
    "MEDICAL": "Health & Fitness",
    "PERSONAL_CARE": "Health & Fitness",
    "GENERAL_SERVICES": "Other",
    "GOVERNMENT_AND_NON_PROFIT": "Other",
    "TRANSPORTATION": "Transportation",
    "TRAVEL": "Travel",
    "RENT_AND_UTILITIES": "Bills & Utilities",
}

# Source Account(type, subtype) -> Keel's ACCOUNT_TYPES.
ACCOUNT_TYPE_MAP = {
    ("depository", "checking"): "checking",
    ("depository", "savings"): "savings",
    ("savings", None): "savings",
    ("credit", "credit card"): "credit_card",
    ("loan", None): "loan",
    ("investment", "brokerage"): "investment",
    ("investment", "roth"): "investment",
    ("investment", "401k"): "investment",
    ("investment", "stock plan"): "investment",
}

RECURRING_FREQUENCY_MAP = {
    "MONTHLY": "monthly",
    "ANNUALLY": "yearly",
    "SEMI_MONTHLY": "monthly",  # closest supported frequency; Keel has no twice-a-month option
}


def _decimal(value: float | None) -> Decimal | None:
    return None if value is None else Decimal(str(value))


class LegacyImporter:
    def __init__(self, source: DbSession, target: DbSession, email: str, name: str) -> None:
        self.source = source
        self.target = target
        self.email = email
        self.name = name
        self.category_by_source_id: dict[uuid.UUID, uuid.UUID] = {}
        self.bank_by_item_id: dict[str, uuid.UUID] = {}
        self.account_base_by_investment_account_id: dict[uuid.UUID, uuid.UUID] = {}
        self.merchant_by_name: dict[str, uuid.UUID] = {}
        self.user_id: uuid.UUID | None = None
        self.temp_password: str | None = None
        self.report: dict[str, int] = {}

    def run(self) -> None:
        self._import_user()
        self._build_category_map()
        self._import_banks_and_plaid_items()
        self._import_accounts()
        self._import_holdings()
        self._import_transactions()
        self._import_category_rules()
        self._import_recurring_transactions()
        self._import_savings_goal()

    def _import_user(self) -> None:
        row = self.source.execute(text('SELECT id, timezone, created_at FROM "User"')).one()
        self.user_id = row.id
        self.temp_password = secrets.token_urlsafe(12)
        self.target.add(
            User(
                id=row.id,
                email=self.email,
                password_hash=hash_password(self.temp_password),
                name=self.name,
                timezone=row.timezone or "UTC",
                must_change_password=True,
                created_at=row.created_at or datetime.utcnow(),
            )
        )
        self.target.flush()
        self.report["users"] = 1

    def _build_category_map(self) -> None:
        keel_id_by_bucket = {
            name: cid
            for name, cid in self.target.execute(
                text("SELECT primary_category, id FROM categories WHERE owner_id IS NULL")
            ).all()
        }
        rows = self.source.execute(text('SELECT id, primary_category FROM "Category"')).all()
        for row in rows:
            bucket = PLAID_PRIMARY_TO_KEEL_BUCKET.get(row.primary_category)
            if bucket:
                self.category_by_source_id[row.id] = keel_id_by_bucket[bucket]

    def _import_banks_and_plaid_items(self) -> None:
        # Only the PlaidItems any surviving Account still references - the other ~80 rows
        # are dead test churn with no account pointing at them.
        rows = self.source.execute(
            text(
                """
                SELECT DISTINCT pi.id, pi.item_id, pi.institution_id, pi.access_token,
                       b.name AS institution_name, pi.last_cursor, pi.active, pi.healthy,
                       pi.datetime_created, pi.last_modified, pi.datetime_removed
                FROM plaid_item pi
                LEFT JOIN bank b ON b.institution_id = pi.institution_id
                WHERE pi.item_id IN (
                    SELECT DISTINCT plaid_item_id FROM "Account"
                    WHERE plaid_item_id IS NOT NULL AND plaid_item_id != ''
                )
                """
            )
        ).all()
        # Two passes, with a flush between: PlaidItem and Bank have a bare FK column (no ORM
        # relationship() between the two mappers), so unit-of-work can't infer insert order
        # on its own - without this, Bank inserts can be attempted before their PlaidItem.
        plaid_item_ids: dict[str, uuid.UUID] = {}
        for row in rows:
            plaid_item_id = uuid.uuid4()
            self.target.add(
                PlaidItem(
                    id=plaid_item_id,
                    access_token=encrypt(row.access_token),
                    item_id=row.item_id,
                    institution_id=row.institution_id,
                    institution_name=row.institution_name or row.institution_id,
                    cursor=row.last_cursor,
                    removed_at=row.datetime_removed,
                    created_at=row.datetime_created or datetime.utcnow(),
                    updated_at=row.last_modified or datetime.utcnow(),
                )
            )
            plaid_item_ids[row.item_id] = plaid_item_id
        self.target.flush()

        count = 0
        for row in rows:
            bank_id = uuid.uuid4()
            self.target.add(
                Bank(
                    id=bank_id,
                    owner_id=self.user_id,
                    plaid_item_id=plaid_item_ids[row.item_id],
                    name=None,
                    health="healthy" if row.healthy else "needs_reauth",
                    last_synced_at=row.last_modified,
                    created_at=row.datetime_created or datetime.utcnow(),
                    updated_at=row.last_modified or datetime.utcnow(),
                )
            )
            self.bank_by_item_id[row.item_id] = bank_id
            count += 1
        self.target.flush()
        self.report["plaid_items"] = count

        # The two manual (non-Plaid) accounts share an institution name inferred from their
        # own account names ("PPFCU loan" / "PPFCU Savings").
        self.manual_bank_id = uuid.uuid4()
        self.target.add(
            Bank(
                id=self.manual_bank_id,
                owner_id=self.user_id,
                plaid_item_id=None,
                name="PPFCU",
                health="healthy",
            )
        )
        self.target.flush()

    def _import_accounts(self) -> None:
        rows = (
            self.source.execute(
                text(
                    """
                SELECT a.*, cc.monthly_fee,
                       cr.interest_rate AS cc_interest_rate, cr."limit" AS cc_limit,
                       cr.annual_fee, cr.is_overdue,
                       cr.last_payment_amount AS cc_last_payment_amount,
                       cr.last_payment_date AS cc_last_payment_date,
                       cr.last_statement_balance, cr.last_statement_issue_date,
                       cr.minimum_payment_amount,
                       cr.next_payment_due_date AS cc_next_payment_due_date,
                       la.interest_rate AS loan_interest_rate, la."loanAmount" AS loan_amount,
                       la.monthly_payment, la.term_length, la.end_date, la.type AS loan_subtype,
                       sa.interest_rate AS sa_interest_rate, sa.savings_goal_account,
                       ia.margin_loan_amount, ia.total_vested_value, ia.total_unvested_value,
                       ia.total_vested_quantity, ia.total_unvested_quantity,
                       ia.id AS investment_account_id
                FROM "Account" a
                LEFT JOIN "Checking_Account" cc ON cc.account_id = a.id
                LEFT JOIN "Credit_Card_Account" cr ON cr.account_id = a.id
                LEFT JOIN "Loan_Account" la ON la.account_id = a.id
                LEFT JOIN "Savings_Account" sa ON sa.account_id = a.id
                LEFT JOIN "Investment_Account" ia ON ia.account_id = a.id
                """
                )
            )
            .mappings()
            .all()
        )

        count = 0
        for row in rows:
            account_type = ACCOUNT_TYPE_MAP.get((row["type"], row["subtype"]))
            if account_type is None:
                raise ValueError(
                    f"Unmapped account type/subtype: {row['type']!r}/{row['subtype']!r}"
                )

            detail: dict[str, object] = {}
            if row["plaid_mask"]:
                detail["mask"] = row["plaid_mask"]
            if row["plaid_name"]:
                detail["plaid_official_name"] = row["plaid_name"]
            if row["monthly_fee"] is not None:
                detail["monthly_fee"] = row["monthly_fee"]
            if row["cc_limit"] is not None:
                detail["credit_limit"] = row["cc_limit"]
            if row["cc_interest_rate"] is not None:
                detail["interest_rate"] = row["cc_interest_rate"]
            if row["annual_fee"] is not None:
                detail["annual_fee"] = row["annual_fee"]
            if row["is_overdue"] is not None:
                detail["is_overdue"] = row["is_overdue"]
            if row["cc_last_payment_amount"] is not None:
                detail["last_payment_amount"] = row["cc_last_payment_amount"]
            if row["cc_last_payment_date"] is not None:
                detail["last_payment_date"] = row["cc_last_payment_date"].isoformat()
            if row["last_statement_balance"] is not None:
                detail["last_statement_balance"] = row["last_statement_balance"]
            if row["last_statement_issue_date"] is not None:
                detail["last_statement_issue_date"] = row["last_statement_issue_date"].isoformat()
            if row["minimum_payment_amount"] is not None:
                detail["minimum_payment_amount"] = row["minimum_payment_amount"]
            if row["cc_next_payment_due_date"] is not None:
                detail["next_payment_due_date"] = row["cc_next_payment_due_date"].isoformat()
            if row["loan_interest_rate"] is not None:
                detail["interest_rate"] = row["loan_interest_rate"]
            if row["loan_amount"] is not None:
                detail["loan_amount"] = row["loan_amount"]
            if row["monthly_payment"] is not None:
                detail["monthly_payment"] = row["monthly_payment"]
            if row["term_length"] is not None:
                detail["term_length_months"] = row["term_length"]
            if row["end_date"] is not None:
                detail["end_date"] = row["end_date"].isoformat()
            if row["sa_interest_rate"] is not None:
                detail["interest_rate"] = row["sa_interest_rate"]
            if row["savings_goal_account"] is not None:
                detail["is_goal_account"] = row["savings_goal_account"]
            if row["margin_loan_amount"] is not None:
                detail["margin_loan_amount"] = row["margin_loan_amount"]
            if row["total_vested_value"] is not None:
                detail["total_vested_value"] = row["total_vested_value"]
            if row["total_unvested_value"] is not None:
                detail["total_unvested_value"] = row["total_unvested_value"]
            if row["total_vested_quantity"] is not None:
                detail["total_vested_quantity"] = row["total_vested_quantity"]
            if row["total_unvested_quantity"] is not None:
                detail["total_unvested_quantity"] = row["total_unvested_quantity"]

            bank_id = None
            if row["plaid_item_id"]:
                bank_id = self.bank_by_item_id.get(row["plaid_item_id"])
            elif not row["is_linked"]:
                bank_id = self.manual_bank_id

            self.target.add(
                Account(
                    id=row["id"],
                    user_id=self.user_id,
                    name=row["name"],
                    account_type=account_type,
                    balance=_decimal(row["current_balance"]) or Decimal("0"),
                    detail=detail,
                    is_active=bool(row["active"]),
                    inactive_since=(
                        None
                        if row["active"]
                        else (row["last_modified"] or datetime.utcnow()).date()
                    ),
                    is_plaid_linked=bool(row["is_linked"]),
                    bank_id=bank_id,
                    plaid_account_id=row["plaid_id"] or None,
                    created_at=row["datetime_created"] or datetime.utcnow(),
                    updated_at=row["last_modified"] or datetime.utcnow(),
                )
            )
            if row["investment_account_id"] is not None:
                self.account_base_by_investment_account_id[row["investment_account_id"]] = row["id"]
            count += 1
        self.target.flush()
        self.report["accounts"] = count

    def _import_holdings(self) -> None:
        rows = self.source.execute(
            text(
                """
                SELECT ist.account_id AS investment_account_id, s.symbol, s.cost_basis,
                       s.quantity, s.last_price
                FROM "Investment_Stock" ist
                JOIN "Stock" s ON s.id = ist.stock_id
                """
            )
        ).all()
        count = 0
        for row in rows:
            account_id = self.account_base_by_investment_account_id.get(row.investment_account_id)
            if account_id is None:
                continue
            quantity = _decimal(row.quantity) or Decimal("0")
            last_price = _decimal(row.last_price)
            current_value = last_price * quantity if last_price is not None else None
            self.target.add(
                Holding(
                    account_id=account_id,
                    symbol=row.symbol or "UNKNOWN",
                    name=row.symbol or "Unknown security",
                    quantity=quantity,
                    cost_basis=known_cost_basis(_decimal(row.cost_basis), current_value),
                    current_value=current_value,
                    source="plaid",
                )
            )
            count += 1
        self.target.flush()
        self.report["holdings"] = count

    def _get_or_create_merchant(self, name: str | None) -> uuid.UUID | None:
        if not name:
            return None
        if name not in self.merchant_by_name:
            merchant_id = uuid.uuid4()
            self.target.add(Merchant(id=merchant_id, user_id=self.user_id, name=name))
            self.merchant_by_name[name] = merchant_id
        return self.merchant_by_name[name]

    def _import_transactions(self) -> None:
        rows = self.source.execute(text('SELECT * FROM "Transaction"')).mappings().all()
        count = 0
        for row in rows:
            merchant_id = self._get_or_create_merchant(row["merchant_name"])
            self.target.add(
                Transaction(
                    id=row["id"],
                    user_id=self.user_id,
                    account_id=row["account_id"],
                    category_id=self.category_by_source_id.get(row["plaid_category_id"]),
                    merchant_id=merchant_id,
                    amount=_decimal(row["amount"]) or Decimal("0"),
                    description=row["description"] or "(no description)",
                    notes=row["notes"],
                    date=row["date"].date() if isinstance(row["date"], datetime) else row["date"],
                    pending=bool(row["pending"]) if row["pending"] is not None else False,
                    plaid_transaction_id=row["plaid_transaction_id"],
                )
            )
            count += 1
            if count % 500 == 0:
                self.target.flush()
        self.target.flush()
        self.report["transactions"] = count

    def _import_category_rules(self) -> None:
        rows = self.source.execute(text("SELECT * FROM category_rule")).mappings().all()
        count = 0
        for row in rows:
            category_id = self.category_by_source_id.get(row["category_id"])
            if category_id is None:
                continue
            pattern = row["pattern"]
            merchant_contains = pattern[:-1] if pattern.endswith("*") else pattern
            self.target.add(
                CategoryRule(
                    id=row["id"],
                    user_id=row["owner_id"],
                    category_id=category_id,
                    merchant_contains=merchant_contains,
                    amount_min=_decimal(row["min_amount"]),
                    amount_max=_decimal(row["max_amount"]),
                    active=bool(row["is_active"]) if row["is_active"] is not None else True,
                    created_at=row["created_at"] or datetime.utcnow(),
                    updated_at=row["last_modified"] or datetime.utcnow(),
                )
            )
            count += 1
        self.target.flush()
        self.report["category_rules"] = count

    def _import_recurring_transactions(self) -> None:
        rows = self.source.execute(text("SELECT * FROM recurring_transaction")).mappings().all()
        count = 0
        skipped_frequency = 0
        for row in rows:
            frequency = RECURRING_FREQUENCY_MAP.get(row["frequency"])
            if frequency is None:
                skipped_frequency += 1
                continue
            merchant_id = self._get_or_create_merchant(row["merchant_name"])
            self.target.add(
                RecurringTransaction(
                    id=row["id"],
                    user_id=row["owner_id"],
                    account_id=row["account_id"],
                    category_id=None,
                    merchant_id=merchant_id,
                    name=row["description"],
                    amount_expected=-(_decimal(row["amount"]) or Decimal("0")),
                    frequency=frequency,
                    next_due_date=row["next_date"].date() if row["next_date"] else None,
                    last_paid_date=row["last_date"].date() if row["last_date"] else None,
                    is_bill=False,
                    created_at=row["created_at"] or datetime.utcnow(),
                    updated_at=row["last_modified"] or datetime.utcnow(),
                )
            )
            count += 1
        self.target.flush()
        self.report["recurring_transactions"] = count
        self.report["recurring_transactions_skipped_frequency"] = skipped_frequency

    def _import_savings_goal(self) -> None:
        rows = self.source.execute(text("SELECT * FROM savings_goals")).mappings().all()
        count = 0
        for row in rows:
            self.target.add(
                SavingsGoal(
                    id=row["id"],
                    user_id=row["owner_id"],
                    name=row["name"],
                    target_amount=_decimal(row["goal_amount"]) or Decimal("0"),
                    target_date=row["goal_date"],
                )
            )
            progress = _decimal(row["goal_progress"])
            if progress and progress != 0:
                self.target.add(
                    GoalContribution(
                        goal_id=row["id"],
                        amount=progress,
                        date=date.today(),
                        note="Imported from legacy balance",
                    )
                )
            count += 1
        self.target.flush()
        self.report["savings_goals"] = count


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--email", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--commit", action="store_true", help="Actually commit (default: dry run)")
    args = parser.parse_args()

    if not str(settings.database_url).rsplit("/", 1)[-1].endswith("_prod"):
        raise SystemExit(f"Refusing to run against non-prod database: {settings.database_url}")

    source_url = (
        f"postgresql+psycopg://{os.environ['SOURCE_DB_USER']}:{os.environ['SOURCE_DB_PASSWORD']}"
        f"@{os.environ['SOURCE_DB_HOST']}:{os.environ['SOURCE_DB_PORT']}/{os.environ['SOURCE_DB_NAME']}"
    )
    source_engine = create_engine(source_url)

    with source_engine.connect() as source_conn, SessionLocal() as target:
        source_conn = source_conn.execution_options(postgresql_readonly=True)
        source = DbSession(bind=source_conn)
        importer = LegacyImporter(source, target, args.email, args.name)
        importer.run()

        if args.commit:
            target.commit()
            print("COMMITTED.")
        else:
            target.rollback()
            print("DRY RUN - rolled back, nothing written. Pass --commit to apply.")

        print("Report:", importer.report)
        if importer.temp_password:
            print(f"Temp password for {args.email}: {importer.temp_password}")
            print("must_change_password is set - they'll need to change it after first login.")


if __name__ == "__main__":
    main()
