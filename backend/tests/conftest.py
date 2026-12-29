"""Isolated test setup.

Points DATA_DIR at a temp directory BEFORE importing the app package, so
config.py computes DB_PATH/MEDIA_DIR inside the temp dir and no production
data is touched. Also makes `app` importable when pytest runs from repo root.
"""
import os
import sys
import tempfile
import time
from pathlib import Path

_TMP = tempfile.mkdtemp(prefix="la-test-")
os.environ["DATA_DIR"] = _TMP
# Isolate media too — a real .env MEDIA_DIR must never redirect test writes.
os.environ["MEDIA_DIR"] = str(Path(_TMP) / "media")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # backend/

# Neutralize credentials/feature flags from backend/.env: config's
# load_dotenv() won't override vars already set here, so blanking them
# keeps the auth gate off and prevents tests from hitting real services.
os.environ["MEDIA_BACKEND"] = "local"
for var in ("APP_USER", "APP_PASSWORD", "APP_PASSWORD_HASH", "AUTH_SECRET",
            "GDRIVE_CLIENT_ID", "GDRIVE_CLIENT_SECRET", "GDRIVE_REFRESH_TOKEN",
            "GDRIVE_FOLDER_ID", "GDRIVE_PUBLIC_SERVE",
            "APIFY_API_TOKEN", "OPENAI_API_KEY"):
    os.environ[var] = ""

import pytest
from fastapi.testclient import TestClient

from app import db, main

# TestClient(app) without a context manager never fires the startup event,
# and fixtures write to the db directly — create the schema up front.
db.init_db()


@pytest.fixture(scope="session")
def client() -> TestClient:
    return TestClient(main.app)


@pytest.fixture()
def seed_post():
    """Seed a profile + post row; returns the post id."""
    def _seed(post_id: str = "urn:li:activity:1", ptype: str = "video",
              username: str = "acct1", url: str | None = None,
              source: str = "profile") -> str:
        db.execute(
            "INSERT OR IGNORE INTO profile (username, url) VALUES (?,?)",
            (username, f"https://www.linkedin.com/in/{username}/"))
        db.execute(
            """INSERT OR REPLACE INTO post
               (id, type, profile_username, timestamp, likes_count,
                comments_count, url, source)
               VALUES (?,?,?,?,?,?,?,?)""",
            (post_id, ptype, username, "2026-01-01T00:00:00Z", 100, 5,
             url, source))
        return post_id
    return _seed


def wait_job(client: TestClient, job_id: str, timeout: float = 10.0) -> dict:
    """Poll a background job until it leaves 'running'."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] != "running":
            return job
        time.sleep(0.05)
    raise TimeoutError(f"job {job_id} still running after {timeout}s")
