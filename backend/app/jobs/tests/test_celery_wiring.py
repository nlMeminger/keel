import subprocess
import sys
from pathlib import Path

from app.celery_app import celery_app
from app.jobs.tasks import ping

BACKEND = Path(__file__).parents[3]


def test_ping_task_is_registered() -> None:
    assert "jobs.ping" in celery_app.tasks


def test_ping_task_executes_and_result_is_retrievable() -> None:
    result = ping.delay()
    assert result.get(timeout=10) == "pong"


# Loads what a Celery worker loads at startup, then looks up the target of every foreign key and
# prints the models modules that were imported.
LOAD_WORKER = """
import sys
from app.celery_app import celery_app

celery_app.loader.import_default_modules()

from app.database import Base

for table in Base.metadata.tables.values():
    for foreign_key in table.foreign_keys:
        foreign_key.column
print(*(name for name in sys.modules if name.startswith("app.") and name.endswith(".models")))
"""


def test_a_worker_process_knows_every_table() -> None:
    """Runs in a process of its own: this one has imported the web app, and with it every model,
    so a model the worker lacks would go unnoticed here."""
    worker = subprocess.run(
        [sys.executable, "-c", LOAD_WORKER], cwd=BACKEND, capture_output=True, text=True
    )

    assert worker.returncode == 0, worker.stderr
    domains = {f"app.{path.parent.name}.models" for path in BACKEND.glob("app/*/models.py")}
    assert set(worker.stdout.split()) == domains | {"app.models"}
