"""SQLite persistence layer — LinkedIn Analyzer.

Schema models LinkedIn posts (from the Apify LinkedIn posts actor):
  post.id          = LinkedIn URN (urn:li:activity:…)
  post.short_code  = numeric activity id, for display
  post.type        = image | carousel | video | article | document | text
  post.product_type= actor's post_type (regular | quote | …)
  post.likes_count = stats.total_reactions
  plus reposts, reaction breakdown, article/document/reshared payloads.
"""
import json
import re
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path

from .config import DB_PATH

_LOCK = threading.RLock()
_DB_DIR: Path = DB_PATH.parent

SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS profile (
    username TEXT PRIMARY KEY,
    full_name TEXT,
    biography TEXT,            -- LinkedIn headline
    profile_pic_url TEXT,
    profile_pic_path TEXT,
    url TEXT,
    followers_count INTEGER,   -- not provided by the posts actor (kept for future)
    follows_count INTEGER,
    posts_count INTEGER,
    language TEXT,
    scraped_at TEXT,
    is_stub INTEGER DEFAULT 0  -- 1 = only authored saved posts, never scraped
);

CREATE TABLE IF NOT EXISTS post (
    id TEXT PRIMARY KEY,       -- LinkedIn URN
    short_code TEXT,           -- activity id tail
    type TEXT,                 -- image|carousel|video|article|document|text
    product_type TEXT,         -- post_type from actor: regular|quote|…
    profile_username TEXT,
    caption TEXT,              -- post text
    hashtags_json TEXT,
    mentions_json TEXT,
    url TEXT,
    timestamp TEXT,
    likes_count INTEGER,       -- stats.total_reactions
    comments_count INTEGER,
    reposts_count INTEGER,
    video_duration REAL,       -- filled after media download (ffprobe)
    is_pinned INTEGER DEFAULT 0,
    display_url TEXT,          -- remote cover image
    video_url TEXT,            -- remote mp4
    reactions_json TEXT,       -- full stats breakdown {like,support,love,…}
    article_json TEXT,
    document_json TEXT,
    reshared_json TEXT,
    raw_json TEXT,
    source TEXT DEFAULT 'profile',
    scraped_at TEXT,
    FOREIGN KEY (profile_username) REFERENCES profile(username) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_post_user ON post(profile_username, timestamp DESC);

CREATE TABLE IF NOT EXISTS media_asset (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id TEXT,
    kind TEXT,                 -- image|video|document|audio|profile_pic
    url TEXT,                  -- /media/… local serve url
    remote_url TEXT,           -- original remote url
    local_path TEXT,
    created_at TEXT,
    UNIQUE(post_id, kind),
    FOREIGN KEY (post_id) REFERENCES post(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS slide (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id TEXT,
    n INTEGER,
    image_url TEXT,
    local_path TEXT,
    ocr_text TEXT,
    ocr_status TEXT,
    annotation_url TEXT,
    UNIQUE(post_id, n),
    FOREIGN KEY (post_id) REFERENCES post(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS slide_annotation (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slide_id INTEGER,
    image_path TEXT,
    created_at TEXT,
    FOREIGN KEY (slide_id) REFERENCES slide(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS transcript (
    post_id TEXT PRIMARY KEY,
    engine TEXT,
    language TEXT,
    text TEXT,
    segments_json TEXT,
    duration_s REAL,
    created_at TEXT,
    FOREIGN KEY (post_id) REFERENCES post(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS comment (
    id TEXT PRIMARY KEY,
    post_id TEXT,
    owner_username TEXT,
    text TEXT,
    timestamp TEXT,
    likes_count INTEGER,
    raw_json TEXT,
    FOREIGN KEY (post_id) REFERENCES post(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS post_note (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id TEXT,
    kind TEXT DEFAULT 'general',
    text TEXT,
    created_at TEXT,
    FOREIGN KEY (post_id) REFERENCES post(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS job (
    id TEXT PRIMARY KEY,
    kind TEXT,                 -- scrape|media|transcribe|clips|ocr|recover
    status TEXT,               -- running|done|error
    username TEXT,
    detail TEXT,
    progress REAL,
    run_id TEXT,
    dataset_id TEXT,
    params TEXT,
    created_at TEXT,
    finished_at TEXT
);

CREATE TABLE IF NOT EXISTS cost_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT,             -- apify|openai
    service TEXT,              -- actor id / model
    operation TEXT,            -- scrape-profile|refresh-posts|transcribe|…
    profile_username TEXT,
    post_id TEXT,
    post_profile TEXT,
    short_code TEXT,
    items INTEGER,
    units REAL,
    unit_kind TEXT,            -- compute_units|minutes|…
    cost_usd REAL,
    estimated INTEGER DEFAULT 0,
    run_id TEXT,
    job_id TEXT,
    detail TEXT,
    created_at TEXT
);

CREATE TABLE IF NOT EXISTS category (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    color TEXT,
    created_at TEXT
);

CREATE TABLE IF NOT EXISTS post_category (
    post_id TEXT,
    category_id INTEGER,
    PRIMARY KEY (post_id, category_id),
    FOREIGN KEY (post_id) REFERENCES post(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES category(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS clip (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id TEXT,
    n INTEGER,
    start_s REAL,
    end_s REAL,
    thumb_url TEXT,
    thumb_path TEXT,
    FOREIGN KEY (post_id) REFERENCES post(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS remote_file (
    rel_path TEXT PRIMARY KEY,
    file_id TEXT,
    size INTEGER,
    public INTEGER DEFAULT 0,
    uploaded_at TEXT
);

"""


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat()


def conn() -> sqlite3.Connection:
    _DB_DIR.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB_PATH, timeout=30)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    return c


def init_db() -> None:
    with _LOCK, conn() as c:
        c.executescript(SCHEMA)
        # migrations for pre-existing DBs
        cols = {r[1] for r in c.execute("PRAGMA table_info(profile)")}
        if "is_stub" not in cols:
            c.execute(
                "ALTER TABLE profile ADD COLUMN is_stub INTEGER DEFAULT 0")
            # authors created by saved posts predate the flag — mark them
            c.execute(
                "UPDATE profile SET is_stub=1 WHERE username NOT IN "
                "(SELECT DISTINCT profile_username FROM post "
                "WHERE source='profile')")
        # app_log table is owned by logs.py (lazy import avoids a cycle)
        from . import logs
        logs.init_log_table(c.executescript)


def q(sql: str, params: tuple = ()) -> list[dict]:
    with _LOCK, conn() as c:
        return [dict(r) for r in c.execute(sql, params).fetchall()]


def qone(sql: str, params: tuple = ()) -> dict | None:
    rows = q(sql, params)
    return rows[0] if rows else None


def execute(sql: str, params: tuple = ()) -> None:
    with _LOCK, conn() as c:
        c.execute(sql, params)


def executemany(sql: str, seq: list[tuple]) -> None:
    with _LOCK, conn() as c:
        c.executemany(sql, seq)


# ---------- profiles ----------

def upsert_profile(username: str, author: dict | None, url: str,
                   language: str | None, scraped_at: str,
                   stub: bool = False) -> None:
    """stub=True marks the row as 'saved-post author only' — a later real
    profile scrape (stub=False) graduates it back to visible via MIN."""
    author = author or {}
    full_name = " ".join(
        p for p in (author.get("first_name"), author.get("last_name")) if p
    ).strip() or None
    execute(
        """INSERT INTO profile
           (username, full_name, biography, profile_pic_url, url, language,
            scraped_at, is_stub)
           VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT(username) DO UPDATE SET
             full_name=COALESCE(excluded.full_name, profile.full_name),
             biography=COALESCE(excluded.biography, profile.biography),
             profile_pic_url=COALESCE(excluded.profile_pic_url, profile.profile_pic_url),
             url=COALESCE(excluded.url, profile.url),
             language=COALESCE(excluded.language, profile.language),
             scraped_at=excluded.scraped_at,
             is_stub=MIN(profile.is_stub, excluded.is_stub)""",
        (username, full_name, author.get("headline"),
         author.get("profile_picture"), author.get("profile_url") or url,
         language, scraped_at, int(stub)),
    )


def ensure_stub_profile(username: str, url: str | None = None) -> None:
    execute(
        "INSERT OR IGNORE INTO profile (username, url, is_stub) "
        "VALUES (?,?,1)",
        (username, url),
    )


def list_profiles() -> list[dict]:
    return q(
        """SELECT p.*,
                  (SELECT COUNT(*) FROM post WHERE profile_username=p.username) AS stored_posts,
                  (SELECT MAX(timestamp) FROM post WHERE profile_username=p.username) AS newest_post_ts
           FROM profile p
           WHERE p.is_stub=0
           ORDER BY p.scraped_at DESC NULLS LAST"""
    )


def get_profile(username: str) -> dict | None:
    return qone("SELECT * FROM profile WHERE username=?", (username,))


def delete_profile(username: str) -> None:
    execute("DELETE FROM profile WHERE username=?", (username,))


# ---------- posts ----------

_HASHTAG_RE = re.compile(r"#([\wáéíóúüñÁÉÍÓÚÜÑ]+)")
_MENTION_RE = re.compile(r"@([A-Za-z0-9][A-Za-z0-9._-]{1,60})")


def post_ts(item: dict) -> str | None:
    """ISO timestamp from posted_at (epoch ms preferred, else date string)."""
    pa = item.get("posted_at") or {}
    ts = pa.get("timestamp")
    if isinstance(ts, (int, float)) and ts > 0:
        dt = datetime.fromtimestamp(ts / 1000, tz=timezone.utc)
        return dt.isoformat().replace("+00:00", "Z")
    date = pa.get("date")
    if isinstance(date, str) and date:
        return date[:19]
    return None


def _media_kind(item: dict) -> str:
    """Canonical post type from the actor payload."""
    if item.get("article"):
        return "article"
    if item.get("document"):
        return "document"
    m = item.get("media")
    if isinstance(m, dict):
        t = str(m.get("type") or "").lower()
        if t == "video" or m.get("stream") or (
            m.get("url") and str(m.get("url")).endswith(".mp4")
        ):
            return "video"
        if t == "images" or (isinstance(m.get("images"), list) and len(m["images"]) > 1):
            return "carousel"
        if t == "image" or m.get("url") or m.get("thumbnail"):
            return "image"
    return "text"


def _media_url(v) -> str | None:
    """Media fields may be a plain url string or a {url, width, height} object."""
    if isinstance(v, dict):
        return v.get("url")
    return v if isinstance(v, str) else None


def _media_image(item: dict) -> str | None:
    """Best remote cover image url for the post."""
    if item.get("article"):
        a = item["article"]
        return _media_url(a.get("url")) or _media_url(a.get("thumbnail"))
    if item.get("document"):
        d = item["document"]
        return _media_url(d.get("thumbnail")) or _media_url(d.get("cover"))
    m = item.get("media") or {}
    t = str(m.get("type") or "").lower()
    if t == "video":
        return _media_url(m.get("thumbnail"))
    if t == "images" or isinstance(m.get("images"), list):
        imgs = m.get("images") or []
        if imgs:
            return _media_url(imgs[0])
        return _media_url(m.get("thumbnail"))
    return _media_url(m.get("url")) or _media_url(m.get("thumbnail"))


def _media_video(item: dict) -> str | None:
    m = item.get("media") or {}
    t = str(m.get("type") or "").lower()
    if t == "video":
        if isinstance(m.get("stream"), list) and m["stream"]:
            # pick the highest-quality stream entry that has a url
            urls = [u for s in m["stream"] if (u := _media_url(s))]
            if urls:
                return urls[0]
        return _media_url(m.get("url"))
    return None


def upsert_post(item: dict, username: str, scraped_at: str,
                source: str = "profile") -> str | None:
    """Persist one LinkedIn post item from the actor dataset."""
    # `full_urn` is a string; `urn` is a dict of urns in the real output.
    urn = item.get("urn")
    if isinstance(urn, dict):
        pid = (item.get("full_urn") or urn.get("activity_urn")
               or urn.get("ugcPost_urn") or urn.get("share_urn"))
    else:
        pid = item.get("full_urn") or urn
    if not pid and item.get("url"):
        m = re.search(r"activity[:-](\d+)", item["url"])
        pid = f"urn:li:activity:{m.group(1)}" if m else item["url"]
    if not pid:
        return None
    short = str(pid).rsplit(":", 1)[-1]
    text = item.get("text") or ""
    hashtags = _HASHTAG_RE.findall(text)
    mentions = _MENTION_RE.findall(text)
    stats = item.get("stats") or {}
    total_reactions = stats.get("total_reactions")
    if total_reactions is None:
        # actor reports reactions per kind (like, love, celebrate, ...)
        total_reactions = sum(
            int(stats.get(k) or 0) for k in
            ("like", "love", "celebrate", "insight", "curious",
             "funny", "support"))
    # ON CONFLICT DO UPDATE (not INSERT OR REPLACE): REPLACE is DELETE+INSERT,
    # and the DELETE cascades through FKs — wiping media_asset, post_note,
    # post_category, transcript, comment, slide and clip rows on every
    # re-scrape of an already-stored post.
    execute(
        """INSERT INTO post
           (id, short_code, type, product_type, profile_username, caption,
            hashtags_json, mentions_json, url, timestamp, likes_count,
            comments_count, reposts_count, video_duration, is_pinned,
            display_url, video_url, reactions_json, article_json,
            document_json, reshared_json, raw_json, source, scraped_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET
             short_code=excluded.short_code,
             type=excluded.type,
             product_type=excluded.product_type,
             profile_username=excluded.profile_username,
             caption=excluded.caption,
             hashtags_json=excluded.hashtags_json,
             mentions_json=excluded.mentions_json,
             url=excluded.url,
             timestamp=excluded.timestamp,
             likes_count=excluded.likes_count,
             comments_count=excluded.comments_count,
             reposts_count=excluded.reposts_count,
             display_url=excluded.display_url,
             video_url=excluded.video_url,
             reactions_json=excluded.reactions_json,
             article_json=excluded.article_json,
             document_json=excluded.document_json,
             reshared_json=excluded.reshared_json,
             raw_json=excluded.raw_json,
             source=excluded.source,
             scraped_at=excluded.scraped_at,
             video_duration=COALESCE(post.video_duration,
                                     excluded.video_duration)""",
        (
            pid, short, _media_kind(item), item.get("post_type"), username,
            text or None,
            json.dumps(hashtags) if hashtags else None,
            json.dumps(mentions) if mentions else None,
            item.get("url"), post_ts(item),
            total_reactions, stats.get("comments"),
            stats.get("reposts"),
            item.get("video_duration_hint"),
            _media_image(item), _media_video(item),
            json.dumps(stats) if stats else None,
            json.dumps(item["article"]) if item.get("article") else None,
            json.dumps(item["document"]) if item.get("document") else None,
            json.dumps(item["reshared_post"]) if item.get("reshared_post") else None,
            json.dumps(item), source, scraped_at,
        ),
    )
    return pid


def profile_posts(username: str) -> list[dict]:
    return q(
        "SELECT * FROM post WHERE profile_username=? ORDER BY timestamp DESC",
        (username,),
    )


def saved_posts() -> list[dict]:
    """Posts saved individually (source='saved'), regardless of author."""
    return q(
        "SELECT * FROM post WHERE source='saved' ORDER BY timestamp DESC",
    )


def get_post(post_id: str) -> dict | None:
    return qone("SELECT * FROM post WHERE id=?", (post_id,))


def delete_post(post_id: str) -> None:
    execute("DELETE FROM post WHERE id=?", (post_id,))


def max_post_ts(username: str) -> str | None:
    row = qone(
        "SELECT MAX(timestamp) AS ts FROM post WHERE profile_username=?",
        (username,),
    )
    return row["ts"] if row else None


def post_categories(post_id: str) -> list[dict]:
    return q(
        """SELECT c.* FROM category c
           JOIN post_category pc ON pc.category_id=c.id
           WHERE pc.post_id=? ORDER BY c.name""",
        (post_id,),
    )


def categories_for_posts(post_ids: list[str]) -> dict[str, list[dict]]:
    if not post_ids:
        return {}
    marks = ",".join("?" for _ in post_ids)
    rows = q(
        f"""SELECT pc.post_id, c.* FROM post_category pc
            JOIN category c ON c.id=pc.category_id
            WHERE pc.post_id IN ({marks})""",
        tuple(post_ids),
    )
    out: dict[str, list[dict]] = {}
    for r in rows:
        pid = r.pop("post_id")
        out.setdefault(pid, []).append(r)
    return out


# ---------- media assets ----------

def add_media_asset(post_id: str, kind: str, url: str | None,
                    remote_url: str | None, local_path: str | None) -> None:
    execute(
        """INSERT OR REPLACE INTO media_asset (post_id, kind, url, remote_url, local_path, created_at)
           VALUES (?,?,?,?,?,?)""",
        (post_id, kind, url, remote_url, local_path, utcnow()),
    )


def media_assets(post_id: str) -> list[dict]:
    return q("SELECT * FROM media_asset WHERE post_id=?", (post_id,))


def asset_map(post_id: str) -> dict[str, dict]:
    return {a["kind"]: a for a in media_assets(post_id)}


def set_post_duration(post_id: str, seconds: float | None) -> None:
    execute("UPDATE post SET video_duration=? WHERE id=?", (seconds, post_id))


# ---------- slides ----------

def replace_slides(post_id: str, slides: list[dict]) -> None:
    with _LOCK, conn() as c:
        c.execute("DELETE FROM slide WHERE post_id=?", (post_id,))
        c.executemany(
            "INSERT INTO slide (post_id, n, image_url, local_path) VALUES (?,?,?,?)",
            [(post_id, s["n"], s.get("image_url"), s.get("local_path")) for s in slides],
        )


def list_slides(post_id: str) -> list[dict]:
    return q("SELECT * FROM slide WHERE post_id=? ORDER BY n", (post_id,))


def get_slide(slide_id: int) -> dict | None:
    return qone("SELECT * FROM slide WHERE id=?", (slide_id,))


def update_slide_ocr(slide_id: int, text: str, status: str = "done") -> None:
    execute("UPDATE slide SET ocr_text=?, ocr_status=? WHERE id=?",
            (text, status, slide_id))


def set_slide_annotation(slide_id: int, url: str) -> None:
    execute("UPDATE slide SET annotation_url=? WHERE id=?", (url, slide_id))
    execute(
        "INSERT INTO slide_annotation (slide_id, image_path, created_at) VALUES (?,?,?)",
        (slide_id, url, utcnow()),
    )


# ---------- transcripts ----------

def save_transcript(post_id: str, engine: str, language: str | None,
                    text: str, segments: list | None,
                    duration_s: float | None) -> None:
    execute(
        """INSERT OR REPLACE INTO transcript
           (post_id, engine, language, text, segments_json, duration_s, created_at)
           VALUES (?,?,?,?,?,?,?)""",
        (post_id, engine, language, text,
         json.dumps(segments) if segments else None, duration_s, utcnow()),
    )


def get_transcript(post_id: str) -> dict | None:
    return qone("SELECT * FROM transcript WHERE post_id=?", (post_id,))


# ---------- comments ----------

def list_comments(post_id: str) -> list[dict]:
    return q("SELECT * FROM comment WHERE post_id=? ORDER BY timestamp DESC",
             (post_id,))


# ---------- notes ----------

def add_note(post_id: str, kind: str, text: str) -> dict:
    with _LOCK, conn() as c:
        cur = c.execute(
            "INSERT INTO post_note (post_id, kind, text, created_at) VALUES (?,?,?,?)",
            (post_id, kind, text, utcnow()),
        )
        nid = cur.lastrowid
    return qone("SELECT * FROM post_note WHERE id=?", (nid,)) or {}


def list_notes(post_id: str) -> list[dict]:
    return q("SELECT * FROM post_note WHERE post_id=? ORDER BY created_at DESC",
             (post_id,))


def delete_note(note_id: int) -> None:
    execute("DELETE FROM post_note WHERE id=?", (note_id,))


def profile_notes(username: str) -> list[dict]:
    return q(
        """SELECT n.*, p.type AS post_type, p.short_code, p.timestamp AS post_timestamp
           FROM post_note n JOIN post p ON p.id=n.post_id
           WHERE p.profile_username=? ORDER BY n.created_at DESC""",
        (username,),
    )


# ---------- categories ----------

_CAT_COLORS = ["#e1306c", "#22c55e", "#60a5fa", "#f59e0b", "#a78bfa",
               "#14b8a6", "#f472b6", "#84cc16", "#fb923c", "#38bdf8"]


def list_categories() -> list[dict]:
    return q(
        """SELECT c.*, (SELECT COUNT(*) FROM post_category pc WHERE pc.category_id=c.id) AS post_count
           FROM category c ORDER BY c.name"""
    )


def create_category(name: str) -> dict:
    row = qone("SELECT * FROM category WHERE name=?", (name,))
    if row:
        return row
    n = qone("SELECT COUNT(*) AS n FROM category")["n"]
    with _LOCK, conn() as c:
        cur = c.execute(
            "INSERT INTO category (name, color, created_at) VALUES (?,?,?)",
            (name, _CAT_COLORS[n % len(_CAT_COLORS)], utcnow()),
        )
        cid = cur.lastrowid
    return qone("SELECT * FROM category WHERE id=?", (cid,)) or {}


def delete_category(cat_id: int) -> None:
    execute("DELETE FROM category WHERE id=?", (cat_id,))


def set_post_categories(post_id: str, cat_ids: list[int]) -> None:
    with _LOCK, conn() as c:
        c.execute("DELETE FROM post_category WHERE post_id=?", (post_id,))
        c.executemany(
            "INSERT OR IGNORE INTO post_category (post_id, category_id) VALUES (?,?)",
            [(post_id, cid) for cid in cat_ids],
        )


# ---------- clips ----------

def replace_clips(post_id: str, clips: list[dict]) -> None:
    with _LOCK, conn() as c:
        c.execute("DELETE FROM clip WHERE post_id=?", (post_id,))
        c.executemany(
            "INSERT INTO clip (post_id, n, start_s, end_s, thumb_url, thumb_path) VALUES (?,?,?,?,?,?)",
            [(post_id, c["n"], c["start_s"], c["end_s"],
              c.get("thumb_url"), c.get("thumb_path")) for c in clips],
        )


def list_clips(post_id: str) -> list[dict]:
    return q("SELECT * FROM clip WHERE post_id=? ORDER BY n", (post_id,))


# ---------- jobs ----------

def create_job(job_id: str, kind: str, username: str | None,
               created_at: str | None = None, params: str | None = None) -> None:
    execute(
        "INSERT INTO job (id, kind, status, username, created_at, params) VALUES (?,?,?,?,?,?)",
        (job_id, kind, "running", username, created_at or utcnow(), params),
    )


def set_job_run(job_id: str, run_id: str | None, dataset_id: str | None) -> None:
    execute("UPDATE job SET run_id=?, dataset_id=? WHERE id=?",
            (run_id, dataset_id, job_id))


def set_job_progress(job_id: str, progress: float | None,
                     detail: str | None = None) -> None:
    if detail is None:
        execute("UPDATE job SET progress=? WHERE id=?", (progress, job_id))
    else:
        execute("UPDATE job SET progress=?, detail=? WHERE id=?",
                (progress, detail, job_id))


def finish_job(job_id: str, status: str, detail: str | None,
               finished_at: str | None = None) -> None:
    execute(
        "UPDATE job SET status=?, detail=?, progress=100, finished_at=? WHERE id=?",
        (status, detail, finished_at or utcnow(), job_id),
    )


def get_job(job_id: str) -> dict | None:
    return qone("SELECT * FROM job WHERE id=?", (job_id,))


def list_jobs(limit: int = 30) -> list[dict]:
    return q("SELECT * FROM job ORDER BY created_at DESC LIMIT ?", (limit,))


def mark_interrupted_jobs() -> int:
    """On boot: jobs still 'running' are leftovers from a previous process."""
    with _LOCK, conn() as c:
        cur = c.execute(
            "UPDATE job SET status='error', detail='interrupted by restart', "
            "finished_at=? WHERE status='running'",
            (utcnow(),),
        )
        return cur.rowcount


# ---------- costs ----------

def record_cost(provider: str, service: str, operation: str,
                profile_username: str | None = None, post_id: str | None = None,
                post_profile: str | None = None, short_code: str | None = None,
                items: int | None = None, units: float | None = None,
                unit_kind: str | None = None, cost_usd: float | None = None,
                estimated: bool = False, run_id: str | None = None,
                job_id: str | None = None, detail: str | None = None,
                created_at: str | None = None) -> None:
    execute(
        """INSERT INTO cost_event
           (provider, service, operation, profile_username, post_id, post_profile,
            short_code, items, units, unit_kind, cost_usd, estimated, run_id,
            job_id, detail, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (provider, service, operation, profile_username, post_id, post_profile,
         short_code, items, units, unit_kind, cost_usd, 1 if estimated else 0,
         run_id, job_id, detail, created_at or utcnow()),
    )


def list_costs(frm: str | None = None, to: str | None = None,
               provider: str | None = None, scope: str = "all") -> list[dict]:
    sql = """SELECT c.*, p.url AS post_url
             FROM cost_event c LEFT JOIN post p ON p.id=c.post_id WHERE 1=1"""
    params: list = []
    if frm:
        sql += " AND c.created_at>=?"
        params.append(frm)
    if to:
        sql += " AND c.created_at<=?"
        params.append(to)
    if provider:
        sql += " AND c.provider=?"
        params.append(provider)
    return q(sql, params)
    if scope == "accounts":
        sql += " AND c.post_id IS NULL"
    elif scope == "posts":
        sql += " AND c.post_id IS NOT NULL"
    sql += " ORDER BY c.created_at DESC"
    return q(sql, tuple(params))


def post_count(username: str) -> int:
    row = qone("SELECT COUNT(*) AS n FROM post WHERE profile_username=?",
               (username,))
    return row["n"] if row else 0


def posts_missing_media(username: str | None = None) -> list[dict]:
    """Posts whose remote media hasn't been downloaded yet (recovery helper)."""
    sql = """SELECT p.* FROM post p
             WHERE (p.display_url IS NOT NULL OR p.video_url IS NOT NULL
                    OR p.document_json IS NOT NULL)
               AND NOT EXISTS (
                   SELECT 1 FROM media_asset m WHERE m.post_id=p.id)"""
    params: tuple = ()
    if username:
        sql += " AND p.profile_username=?"
        params = (username,)
    return q(sql, params)
