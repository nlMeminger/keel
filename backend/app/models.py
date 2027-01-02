"""Every domain's tables, registered on `Base` by importing each models module.

A foreign key names its target table as text, so writing a row fails with "could not find table"
if nothing in the process has imported the target's model. The web app gets them all through its
routers; the Celery worker and Alembic don't, so they load this module instead. A new domain's
models module must be added here."""

from app.accounts import models as accounts_models  # noqa: F401
from app.admin import models as admin_models  # noqa: F401
from app.assets import models as assets_models  # noqa: F401
from app.auth import models as auth_models  # noqa: F401
from app.banks import models as banks_models  # noqa: F401
from app.budgets import models as budgets_models  # noqa: F401
from app.categories import models as categories_models  # noqa: F401
from app.category_rules import models as category_rules_models  # noqa: F401
from app.database import Base
from app.goals import models as goals_models  # noqa: F401
from app.holdings import models as holdings_models  # noqa: F401
from app.jobs import models as jobs_models  # noqa: F401
from app.merchants import models as merchants_models  # noqa: F401
from app.metrics import models as metrics_models  # noqa: F401
from app.notifications import models as notifications_models  # noqa: F401
from app.recurring_transactions import models as recurring_transactions_models  # noqa: F401
from app.transactions import models as transactions_models  # noqa: F401

__all__ = ["Base"]
