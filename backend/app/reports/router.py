from datetime import date
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session as DbSession

from app.accounts.models import Account
from app.auth.models import User
from app.core.envelope import Page, single_page
from app.database import get_db
from app.dependencies import get_current_user
from app.reports import service
from app.reports.schemas import (
    CashFlowPoint,
    CreditCardUtilization,
    CreditHealthResponse,
    CreditScoreHistoryPoint,
    HoldingPerformance,
    NetWorthHistoryPoint,
    SpendingByCategoryRow,
)

router = APIRouter(prefix="/reports", tags=["reports"])

GranularityParam = Literal["day", "week", "month"]


def _this_month_start() -> date:
    return date.today().replace(day=1)


@router.get("/net-worth-history", response_model=Page[NetWorthHistoryPoint])
def net_worth_history(
    granularity: GranularityParam = Query(default="day"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    db: DbSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    resolved_to = date_to or date.today()
    first_entry = service.first_metric_date(db, user, ("account_balance", "asset_value"))
    if first_entry is None:
        return single_page([])
    # Never earlier than the first entry, so the time before it isn't reported as a net worth of 0.
    resolved_from = max(date_from or first_entry, first_entry)
    points = service.net_worth_history(db, user, granularity, resolved_from, resolved_to)
    return single_page(
        [NetWorthHistoryPoint(date=point_date, net_worth=value) for point_date, value in points]
    )


@router.get("/cash-flow", response_model=Page[CashFlowPoint])
def cash_flow(
    granularity: GranularityParam = Query(default="day"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    db: DbSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    resolved_to = date_to or date.today()
    first_transaction = service.first_transaction_date(db, user)
    if first_transaction is None:
        return single_page([])
    # Never earlier than the first transaction, so a long range doesn't open with empty periods.
    resolved_from = max(date_from or _this_month_start(), first_transaction)
    rows = service.cash_flow(db, user, granularity, resolved_from, resolved_to)
    return single_page(
        [
            CashFlowPoint(period_start=start, period_end=end, inflow=inflow, outflow=outflow)
            for start, end, inflow, outflow in rows
        ]
    )


@router.get("/spending-by-category", response_model=Page[SpendingByCategoryRow])
def spending_by_category(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    db: DbSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    resolved_to = date_to or date.today()
    resolved_from = date_from or _this_month_start()
    rows = service.spending_by_category(db, user, resolved_from, resolved_to)
    return single_page(
        [
            SpendingByCategoryRow(category_id=category_id, category_name=category_name, total=total)
            for category_id, category_name, total in rows
        ]
    )


def _credit_limit(account: Account) -> Decimal | None:
    """The card's credit limit, or None when there isn't one to measure utilization against.

    Plaid doesn't report a limit for every card, and the API accepts a limit of 0.
    """
    raw_limit = account.detail.get("credit_limit")
    limit = Decimal(str(raw_limit)) if raw_limit is not None else Decimal("0")
    return limit if limit > 0 else None


@router.get("/credit-health")
def credit_health(
    granularity: GranularityParam = Query(default="day"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    db: DbSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, CreditHealthResponse]:
    resolved_to = date_to or date.today()
    first_score = service.first_metric_date(db, user, ("credit_score",))

    accounts = service.credit_card_utilization(db, user)
    utilizations: list[CreditCardUtilization] = []
    # A card without a limit is listed, but counts toward neither total: its balance alone
    # would overstate the overall figure.
    total_balance = Decimal("0")
    total_limit = Decimal("0")
    for account in accounts:
        limit = _credit_limit(account)
        if limit is not None:
            total_balance += account.balance
            total_limit += limit
        utilizations.append(
            CreditCardUtilization(
                account_id=account.id,
                name=account.name,
                balance=account.balance,
                credit_limit=limit,
                utilization=account.balance / limit if limit is not None else None,
            )
        )
    overall = total_balance / total_limit if total_limit > 0 else None
    score_history = (
        service.credit_score_history(
            db, user, granularity, max(date_from or first_score, first_score), resolved_to
        )
        if first_score is not None
        else []
    )
    return {
        "data": CreditHealthResponse(
            accounts=utilizations,
            overall_utilization=overall,
            credit_score_history=[
                CreditScoreHistoryPoint(date=point_date, value=value)
                for point_date, value in score_history
            ],
        )
    }


@router.get("/investments", response_model=Page[HoldingPerformance])
def investments(
    db: DbSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, object]:
    holdings = service.investment_holdings(db, user)
    return single_page(
        [
            HoldingPerformance(
                id=holding.id,
                account_id=holding.account_id,
                symbol=holding.symbol,
                name=holding.name,
                quantity=holding.quantity,
                cost_basis=holding.cost_basis,
                current_value=holding.current_value,
                gain_loss=(
                    holding.current_value - holding.cost_basis
                    if holding.current_value is not None and holding.cost_basis is not None
                    else None
                ),
                source=holding.source,
            )
            for holding in holdings
        ]
    )
