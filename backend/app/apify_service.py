"""Apify integration — LinkedIn profile posts.

Uses the LinkedIn posts actor (default `apimaestro/linkedin-profile-posts`,
overridable via LINKEDIN_ACTOR_ID). Input contract: a profile/company URL or
username plus the total number of posts to fetch; the actor paginates
internally (100 posts/page, `pagination_token` in its output).

Dataset items are tolerant to two shapes:
  * a wrapper object  {"success": true, "data": {"posts": [...]}}
  * a plain list of post objects (one dataset item per post)
"""
import os
import re
from urllib.parse import urlparse

import requests
from apify_client import ApifyClient

from . import db
from .config import APIFY_API_TOKEN, APIFY_CU_PRICE_USD
from .logs import log, log_exc

# Actor slug — keep it configurable so other LinkedIn posts actors can be
# dropped in without touching code.
ACTOR_ID = os.getenv("LINKEDIN_ACTOR_ID", "apimaestro/linkedin-profile-posts")
# Per-post actor (post_urls input) — saves individual posts by URL or id.
POST_ACTOR_ID = os.getenv("LINKEDIN_POST_ACTOR_ID",
                          "apimaestro/linkedin-post-detail")

_LINKEDIN_RE = re.compile(
    r"^(?:https?://)?(?:[a-z]{2,3}\.)?linkedin\.com/(in|company|school|showcase)/([^/?#]+)",
    re.IGNORECASE,
)
_SLUG_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9._-]{1,100})$")


def normalize_profile_url(raw: str) -> str:
    """Accept a LinkedIn /in/ or /company/ URL, or a bare slug/username."""
    raw = (raw or "").strip().strip("@")
    if not raw:
        raise ValueError("URL o usuario vacío")
    m = _LINKEDIN_RE.search(raw)
    if m:
        kind = m.group(1).lower()
        slug = m.group(2).strip().strip("/")
        return f"https://www.linkedin.com/{kind}/{slug}/"
    if _SLUG_RE.match(raw):
        return f"https://www.linkedin.com/in/{raw}/"
    raise ValueError(
        "No parece un perfil de LinkedIn — usa linkedin.com/in/usuario o el slug"
    )


def username_from_url(url: str) -> str:
    """Slug used as profile key (person or company)."""
    path = urlparse(url).path.strip("/")
    parts = path.split("/")
    if len(parts) >= 2 and parts[0].lower() in ("in", "company", "school", "showcase"):
        return parts[1].lower()
    return parts[-1].lower()


def _client() -> ApifyClient:
    if not APIFY_API_TOKEN:
        raise RuntimeError("APIFY_API_TOKEN no configurado en backend/.env")
    return ApifyClient(APIFY_API_TOKEN)


def _iter_post_items(dataset_items):
    """Yield individual post dicts regardless of the dataset item shape."""
    for item in dataset_items:
        if not isinstance(item, dict):
            continue
        data = item.get("data")
        if isinstance(data, dict) and isinstance(data.get("posts"), list):
            yield from (p for p in data["posts"] if isinstance(p, dict))
            continue
        if isinstance(item.get("posts"), list):
            yield from (p for p in item["posts"] if isinstance(p, dict))
            continue
        # a bare post object
        if item.get("urn") or item.get("full_urn") or item.get("text") or item.get("url"):
            yield item


def _field(obj, *names, default=None):
    """Read a field from a dict or an SDK model object.

    apify-client<2 returns plain dicts; >=2 returns pydantic models with
    snake_case attributes (e.g. ``default_dataset_id`` vs ``defaultDatasetId``).
    Try every name so both shapes work.
    """
    for n in names:
        if isinstance(obj, dict):
            if obj.get(n) is not None:
                return obj[n]
        else:
            v = getattr(obj, n, None)
            if v is not None:
                return v
    return default


def _call_actor(run_input: dict, job_id: str | None = None,
                actor_id: str = ACTOR_ID) -> tuple[dict, list]:
    """Start the actor, persist run/dataset ids for recovery, wait, fetch items."""
    client = _client()
    run = client.actor(actor_id).start(run_input=run_input)
    run_id = _field(run, "id")
    dataset_id = _field(run, "defaultDatasetId", "default_dataset_id")
    if job_id:
        db.set_job_run(job_id, run_id, dataset_id)
    log("step", "apify", f"actor {actor_id} lanzado (run {run_id})", job_id)

    meta = client.run(run_id).wait_for_finish() or {}
    status = _field(meta, "status")
    if status not in ("SUCCEEDED", None):
        raise RuntimeError(f"El actor terminó con estado {status}")

    items = list(client.dataset(dataset_id).iterate_items())
    return meta, items


def _record_apify_cost(meta: dict, n_items: int, username: str | None,
                       operation: str, job_id: str | None,
                       service: str = ACTOR_ID) -> None:
    usage = _field(meta, "usage") or {}
    cu = _field(usage, "TOTAL_COMPUTE_UNITS", "total_compute_units",
                "COMPUTE_UNITS", "compute_units")
    usd = _field(usage, "TOTAL_COST_USD", "total_cost_usd")
    try:
        db.record_cost(
            "apify", service, operation,
            profile_username=username, items=n_items,
            units=float(cu) if cu is not None else None,
            unit_kind="compute_units",
            cost_usd=float(usd) if usd is not None else (
                float(cu) * APIFY_CU_PRICE_USD if cu is not None else None),
            estimated=usd is None,
            run_id=_field(meta, "id"), job_id=job_id,
        )
    except Exception:  # noqa: BLE001 — cost logging must never break a scrape
        pass


def _harvest(items: list, username: str, language: str | None,
             source: str = "profile",
             only_newer_than: str | None = None) -> list[str]:
    """Upsert every post item; returns saved post ids."""
    scraped_at = db.utcnow()
    cutoff = (only_newer_than or "").strip() or None
    saved: list[str] = []
    author_seen: dict | None = None
    if source == "profile":
        # post.profile_username FKs to profile.username — create the row
        # up front; upsert_profile below fills in the real details.
        db.ensure_stub_profile(
            username, f"https://www.linkedin.com/in/{username}/")
    for post in _iter_post_items(items):
        if cutoff:
            ts = db.post_ts(post)
            if not ts or ts[:19] <= cutoff[:19]:
                continue  # actor has no date filter — drop client-side
        author = post.get("author")
        if isinstance(author, dict) and author.get("profile_url"):
            author_seen = author
        pid = db.upsert_post(post, username, scraped_at, source=source)
        if pid:
            saved.append(pid)
    if source == "profile":
        db.upsert_profile(username, author_seen,
                          f"https://www.linkedin.com/in/{username}/",
                          language, scraped_at)
    return saved


def scrape_profile_posts(profile_url: str, language: str | None = "auto",
                         results_limit: int = 50,
                         only_newer_than: str | None = None,
                         job_id: str | None = None) -> list[str]:
    """Run the LinkedIn actor over a profile and persist the posts."""
    username = username_from_url(profile_url)
    run_input = {
        "username": username,
        "profile_url": profile_url,
        "total_posts": max(1, int(results_limit)),
    }
    meta, items = _call_actor(run_input, job_id)
    log("info", "apify", f"dataset con {len(items)} items", job_id)

    saved = _harvest(items, username, language,
                     only_newer_than=only_newer_than)
    _record_apify_cost(meta, len(items), username, "scrape-profile", job_id)
    log("ok", "apify", f"{len(saved)} posts guardados para @{username}", job_id)
    return saved


def recover_profile_posts(dataset_id: str, username: str,
                          language: str | None = "auto",
                          run_id: str | None = None,
                          job_id: str | None = None) -> list[str]:
    """Re-read an already-paid dataset from an interrupted run. Free."""
    client = _client()
    items = list(client.dataset(dataset_id).iterate_items())
    saved = _harvest(items, username, language)
    log("ok", "apify",
        f"dataset {dataset_id} recuperado: {len(saved)} posts", job_id)
    return saved


# ---------- saved posts (per-post detail actor) ----------

_ACTIVITY_RE = re.compile(r"(?:activity|ugcPost|share)[:-](\d+)", re.IGNORECASE)
_POST_ID_RE = re.compile(r"^\d{6,25}$")
_URN_RE = re.compile(r"urn:li:(?:activity|ugcPost|share):\d+", re.IGNORECASE)
_LNKD_RE = re.compile(r"^https?://(?:www\.)?lnkd\.in/\S+$", re.IGNORECASE)


def normalize_post_urls(raw: str) -> list[str]:
    """Parse pasted LinkedIn post URLs/ids (newline, comma or space separated).

    Returns the deduped activity ids — the post-detail actor accepts them
    directly and they're the most compact input.
    """
    out: list[str] = []
    for tok in re.split(r"[\s,]+", raw or ""):
        tok = tok.strip().strip('"\'')
        if not tok:
            continue
        m = _ACTIVITY_RE.search(tok)
        if m:
            ident = m.group(1)
        elif _POST_ID_RE.match(tok):
            ident = tok
        elif _LNKD_RE.match(tok):
            ident = tok  # shortlink — resolved to the real post id inside the job
        else:
            raise ValueError(f"No parece un post de LinkedIn: {tok}")
        if ident not in out:
            out.append(ident)
    if not out:
        raise ValueError("Pega al menos una URL o id de post")
    return out


def resolve_shortlinks(tokens: list[str],
                       job_id: str | None = None) -> list[str]:
    """Expand lnkd.in shortlinks to activity ids via their redirect target.

    lnkd.in/p/<code> 301s to the canonical post URL; the activity id lives
    in that URL. Unresolvable links are logged and skipped.
    """
    out: list[str] = []
    for tok in tokens:
        if not _LNKD_RE.match(tok):
            if tok not in out:
                out.append(tok)
            continue
        try:
            resp = requests.get(tok, timeout=15, allow_redirects=True)
            target = resp.url
        except requests.RequestException as e:
            log("warn", "apify", f"no se pudo resolver {tok}: {e}", job_id)
            continue
        m = _ACTIVITY_RE.search(target)
        if not m:
            log("warn", "apify",
                f"{tok} resuelve a {target} — sin id de post", job_id)
            continue
        ident = m.group(1)
        if ident not in out:
            out.append(ident)
    return out


def _author_slug(author: dict | None) -> str:
    """Profile slug for the post author — used as profile_username key."""
    author = author or {}
    url = str(author.get("profile_url") or "")
    m = re.search(r"linkedin\.com/(in|company|school|showcase)/([^/?#]+)",
                  url, re.IGNORECASE)
    if m:
        return m.group(2).lower()
    u = str(author.get("username") or "").strip().lower()
    return u or "saved"


def _saved_post_item(item: dict) -> tuple[dict, dict]:
    """Flatten the post-detail actor's wrapped {post, author, media, stats}
    item into the shape db.upsert_post expects; returns (post_item, author)."""
    post = item.get("post") if isinstance(item.get("post"), dict) else item
    author = item.get("author") if isinstance(item.get("author"), dict) else {}
    stats = item.get("stats") if isinstance(item.get("stats"), dict) else {}
    media_list = item.get("media") if isinstance(item.get("media"), list) else []

    # urn may be a dict of urns (same shape as the profile actor output)
    urn = post.get("urn")
    if isinstance(urn, dict):
        full_urn = (post.get("full_urn") or urn.get("activity_urn")
                    or urn.get("ugcPost_urn") or urn.get("share_urn"))
    else:
        full_urn = post.get("full_urn") or urn
    url = post.get("url")
    if isinstance(url, dict):  # defensive — some fields arrive as {url,…}
        url = url.get("url")

    flat: dict = {
        "full_urn": full_urn,
        "url": url,
        "text": post.get("text"),
        "posted_at": post.get("created_at") or post.get("posted_at"),
        "post_type": post.get("post_type"),
        "author": author,
    }
    if not flat["full_urn"] and flat["url"]:
        m = _URN_RE.search(str(flat["url"]))
        if m:
            flat["full_urn"] = m.group(0)
    if not flat["full_urn"] and post.get("id"):
        flat["full_urn"] = f"urn:li:activity:{post['id']}"
    if not isinstance(flat["full_urn"], str):  # never hand a dict to sqlite
        flat["full_urn"] = (str(flat["full_urn"])
                            if flat["full_urn"] is not None else None)

    # merge stats + per-kind reaction breakdown (shares -> reposts for our schema)
    merged = dict(stats.get("reactions") or {})
    if stats.get("total_reactions") is not None:
        merged["total_reactions"] = stats["total_reactions"]
    if stats.get("comments") is not None:
        merged["comments"] = stats["comments"]
    if stats.get("shares") is not None:
        merged["reposts"] = stats["shares"]
    flat["stats"] = merged

    # normalize the media list -> media/document dict _media_kind understands
    def _mtype(m: dict) -> str:
        return str(m.get("type") or "").lower()

    videos = [m for m in media_list if _mtype(m) == "video"]
    images = [m for m in media_list if _mtype(m) in ("image", "photo")]
    docs = [m for m in media_list if _mtype(m) in ("document", "pdf", "slides")]
    if videos:
        v = videos[0]
        flat["media"] = {
            "type": "video",
            "url": v.get("url") or v.get("stream"),
            "thumbnail": v.get("thumbnail"),
        }
        if v.get("duration"):
            d = v["duration"]
            # actor reports milliseconds; post.video_duration stores seconds —
            # a LinkedIn video can't exceed ~1h, so anything above that is ms
            flat["video_duration_hint"] = d / 1000 if d > 3600 else d
    elif docs:
        flat["document"] = docs[0]
    elif len(images) > 1:
        flat["media"] = {
            "type": "images",
            "images": [m.get("url") or m.get("thumbnail") for m in images],
        }
    elif images:
        flat["media"] = {
            "type": "image",
            "url": images[0].get("url") or images[0].get("thumbnail"),
            "thumbnail": images[0].get("thumbnail"),
        }
    elif media_list:
        m0 = media_list[0]
        flat["media"] = {"type": m0.get("type"), "url": m0.get("url"),
                         "thumbnail": m0.get("thumbnail")}

    for key in ("article", "document", "reshared_post"):
        if post.get(key) and key not in flat:
            flat[key] = post[key]
    return flat, author


def _saved_harvest(items: list) -> list[str]:
    """Persist post-detail items as saved posts; returns saved post ids."""
    scraped_at = db.utcnow()
    saved: list[str] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        flat, author = _saved_post_item(item)
        slug = _author_slug(author)
        db.ensure_stub_profile(slug, author.get("profile_url"))
        pid = db.upsert_post(flat, slug, scraped_at, source="saved")
        if pid:
            saved.append(pid)
        if author:
            parts = str(author.get("name") or "").split(" ", 1)
            db.upsert_profile(
                slug,
                {"first_name": parts[0] if parts and parts[0] else None,
                 "last_name": parts[1] if len(parts) > 1 else None,
                 "headline": author.get("headline"),
                 "profile_picture": author.get("profile_picture"),
                 "profile_url": author.get("profile_url")},
                author.get("profile_url")
                or f"https://www.linkedin.com/in/{slug}/",
                None, scraped_at, stub=True)
    return saved


def scrape_saved_posts(post_ids: list[str],
                       job_id: str | None = None) -> list[str]:
    """Run the post-detail actor over post urls/ids; persist as saved posts."""
    post_ids = resolve_shortlinks(post_ids, job_id)
    if not post_ids:
        raise RuntimeError("No se pudo resolver ningún enlace de post")
    meta, items = _call_actor({"post_urls": post_ids}, job_id, POST_ACTOR_ID)
    log("info", "apify", f"dataset con {len(items)} items", job_id)

    saved = _saved_harvest(items)
    _record_apify_cost(meta, len(items), None, "scrape-saved-posts",
                       job_id, service=POST_ACTOR_ID)
    log("ok", "apify", f"{len(saved)} posts guardados", job_id)
    return saved


def recover_saved_posts(dataset_id: str,
                        job_id: str | None = None) -> list[str]:
    """Re-read a paid post-detail dataset after an interrupted run. Free."""
    client = _client()
    items = list(client.dataset(dataset_id).iterate_items())
    saved = _saved_harvest(items)
    log("ok", "apify",
        f"dataset {dataset_id} recuperado: {len(saved)} posts guardados", job_id)
    return saved
