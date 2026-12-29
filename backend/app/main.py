"""LinkedIn Analyzer — FastAPI backend.

Scrapes public LinkedIn profile/company posts via Apify, stores them in
SQLite, downloads media (images, carousels, videos, documents) and offers
the same analysis tooling as before: clip detection,
transcription, slide OCR + annotations, notes, categories, reports, costs.
"""
import json
import shutil
import threading
import uuid
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import apify_service, auth, db, downloader, media_store
from .config import (APP_CONTACT_EMAIL, BASE_DIR, CORS_ORIGINS, MEDIA_BACKEND,
                     MEDIA_DIR, PROJECT_DIR)
from .logs import log, log_exc
from .ocr import ocr_image
from .transcribe import transcribe_file

app = FastAPI(title="LinkedIn Analyzer")

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

OPEN_PATHS = {
    "/api/health", "/api/auth/check", "/api/auth/login",
    "/landing", "/privacy",
}


@app.middleware("http")
async def auth_gate(request: Request, call_next):
    path = request.url.path
    if (auth.auth_enabled()
            and path not in OPEN_PATHS
            and (path.startswith("/api/") or path.startswith("/media/"))
            and not auth.is_authenticated(request)):
        return JSONResponse({"detail": "unauthorized"}, status_code=401)
    return await call_next(request)


@app.on_event("startup")
def _startup() -> None:
    db.init_db()
    interrupted = db.mark_interrupted_jobs()
    if interrupted:
        log("warn", "api", f"{interrupted} job(s) interrumpidos por reinicio")
    log("info", "api", "LinkedIn Analyzer listo")


# ---------- helpers ----------

def _err(e: Exception, code: int = 500) -> HTTPException:
    return HTTPException(status_code=code, detail=str(e))


def _media_map(post_id: str) -> dict:
    assets = db.asset_map(post_id)
    out = {
        "image": assets.get("image", {}).get("url"),
        "video": assets.get("video", {}).get("url"),
        "document": assets.get("document", {}).get("url"),
        "audio": assets.get("audio", {}).get("url"),
        "slides": {},
    }
    return out


def _post_to_api(row: dict) -> dict:
    p = dict(row)
    for key, name in (("hashtags_json", "hashtags"),
                      ("mentions_json", "mentions"),
                      ("reactions_json", "reactions"),
                      ("article_json", "article"),
                      ("document_json", "document"),
                      ("reshared_json", "reshared_post")):
        raw = p.pop(key, None)
        try:
            p[name] = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            p[name] = None
    p.pop("raw_json", None)
    if not p["mentions"] and p.get("caption"):
        # posts scraped before mentions were persisted — derive from caption
        p["mentions"] = db._MENTION_RE.findall(p["caption"]) or None
    p["media"] = _media_map(p["id"])
    p["categories"] = db.post_categories(p["id"])
    return p


def _attach_categories(rows: list[dict]) -> list[dict]:
    ids = [r["id"] for r in rows]
    cmap = db.categories_for_posts(ids)
    out = []
    for r in rows:
        p = _post_to_api(r)
        p["categories"] = cmap.get(r["id"], [])
        out.append(p)
    return out


def _run_job(kind: str, username: str | None, fn, params: dict | None = None):
    """Spawn a background thread; returns {job_id}."""
    job_id = uuid.uuid4().hex[:12]
    db.create_job(job_id, kind, username, db.utcnow(),
                  json.dumps(params) if params else None)

    def runner():
        try:
            detail = fn(job_id)
            db.finish_job(job_id, "done", detail)
        except Exception as e:  # noqa: BLE001
            log_exc(kind, e, job_id)
            db.finish_job(job_id, "error", str(e))

    threading.Thread(target=runner, daemon=True).start()
    return {"job_id": job_id}


# ---------- health / auth ----------

@app.get("/api/health")
def health():
    return {"ok": True, "media_backend": MEDIA_BACKEND}


@app.get("/api/auth/check")
def auth_check(request: Request):
    return {"required": auth.auth_enabled(),
            "authenticated": auth.is_authenticated(request)}


class LoginBody(BaseModel):
    username: str
    password: str


@app.post("/api/auth/login")
def login(body: LoginBody, request: Request):
    ip = request.client.host if request.client else "?"
    if auth.login_throttled(ip):
        raise HTTPException(429, "Demasiados intentos — espera unos minutos")
    if not auth.verify_credentials(body.username, body.password):
        auth.record_login_failure(ip)
        raise HTTPException(401, "Credenciales incorrectas")
    auth.reset_login_failures(ip)
    resp = JSONResponse({"ok": True})
    # Secure only over TLS: Railway terminates SSL at the proxy and sends
    # X-Forwarded-Proto; plain-http dev/tests must still get the cookie
    secure = (request.url.scheme == "https"
              or request.headers.get("x-forwarded-proto") == "https")
    resp.set_cookie(auth.COOKIE_NAME, auth.issue_token(),
                    max_age=60 * 60 * 24 * 30, httponly=True, samesite="lax",
                    secure=secure)
    return resp


@app.post("/api/auth/logout")
def logout():
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(auth.COOKIE_NAME)
    return resp


# ---------- profiles ----------

@app.get("/api/profiles")
def profiles():
    return db.list_profiles()


@app.delete("/api/profiles/{username}")
def delete_profile(username: str):
    if not db.get_profile(username):
        raise HTTPException(404, "Perfil no encontrado")
    for p in db.profile_posts(username):
        shutil.rmtree(downloader.post_dir(p["id"]), ignore_errors=True)
        media_store.delete_post_files(downloader.safe_dirname(p["id"]))
    db.delete_profile(username)
    return {"ok": True}


@app.get("/api/profiles/{username}/posts")
def profile_posts(username: str):
    return _attach_categories(db.profile_posts(username))


@app.get("/api/profiles/{username}/notes")
def profile_notes(username: str):
    return db.profile_notes(username)


# ---------- scraping ----------

class ScrapeRequest(BaseModel):
    url: str
    language: str = "auto"
    results_limit: int = 50
    only_newer_than: str | None = None
    download_media: bool = True


def _download_media_for(username: str, post_ids: list[str], job_id: str) -> int:
    n = 0
    posts = {p["id"]: p for p in db.profile_posts(username)}
    for i, pid in enumerate(post_ids, 1):
        row = posts.get(pid)
        if not row:
            continue
        try:
            downloader.download_post_media(row, job_id)
            n += 1
        except Exception as e:  # noqa: BLE001
            log("warn", "media", f"{pid}: {e}", job_id)
        db.set_job_progress(job_id, int(i / max(1, len(post_ids)) * 100))
    return n


@app.post("/api/scrape")
def scrape(body: ScrapeRequest):
    try:
        profile_url = apify_service.normalize_profile_url(body.url)
    except ValueError as e:
        raise _err(e, 400)
    username = apify_service.username_from_url(profile_url)

    def work(job_id: str) -> str:
        db.set_job_progress(job_id, 5, "scrapeando LinkedIn…")
        saved = apify_service.scrape_profile_posts(
            profile_url, body.language, body.results_limit,
            only_newer_than=body.only_newer_than, job_id=job_id)
        n_media = (_download_media_for(username, saved, job_id)
                   if body.download_media else 0)
        return f"{len(saved)} posts saved, media for {n_media} posts"

    return {**_run_job("scrape", username, work,
                       {"mode": "profile", "language": body.language}),
            "username": username}


class RefreshBody(BaseModel):
    mode: str = "new"            # new | window | full
    results_limit: int = 100


@app.post("/api/profiles/{username}/refresh")
def refresh_profile(username: str, body: RefreshBody):
    prof = db.get_profile(username)
    if not prof:
        raise HTTPException(404, "Perfil no encontrado")
    url = prof.get("url") or f"https://www.linkedin.com/in/{username}/"

    if body.mode == "new":
        cutoff, limit = db.max_post_ts(username), min(body.results_limit, 100)
    elif body.mode == "window":
        from datetime import datetime, timedelta, timezone
        cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
        limit = body.results_limit
    else:  # full
        cutoff = None
        limit = max(db.post_count(username), body.results_limit)

    def work(job_id: str) -> str:
        saved = apify_service.scrape_profile_posts(
            url, prof.get("language"), limit,
            only_newer_than=cutoff, job_id=job_id)
        n_media = _download_media_for(username, saved, job_id)
        return f"{len(saved)} posts actualizados, media for {n_media}"

    return _run_job("scrape", username, work,
                    {"mode": f"refresh-{body.mode}",
                     "language": prof.get("language")})


# ---------- saved posts ----------

class SavePostsBody(BaseModel):
    urls: str                    # pasted block — URLs or ids, any separator
    download_media: bool = True


def _download_media_for_ids(post_ids: list[str], job_id: str) -> int:
    n = 0
    for i, pid in enumerate(post_ids, 1):
        row = db.get_post(pid)
        if not row:
            continue
        try:
            downloader.download_post_media(row, job_id)
            n += 1
        except Exception as e:  # noqa: BLE001
            log("warn", "media", f"{pid}: {e}", job_id)
        db.set_job_progress(job_id, int(i / max(1, len(post_ids)) * 100))
    return n


@app.post("/api/saved-posts")
def save_posts(body: SavePostsBody):
    try:
        ids = apify_service.normalize_post_urls(body.urls)
    except ValueError as e:
        raise _err(e, 400)

    def work(job_id: str) -> str:
        db.set_job_progress(job_id, 5, "extrayendo posts…")
        saved = apify_service.scrape_saved_posts(ids, job_id=job_id)
        n_media = (_download_media_for_ids(saved, job_id)
                   if body.download_media else 0)
        return f"{len(saved)} posts guardados, media for {n_media}"

    return _run_job("saved", None, work,
                    {"mode": "saved-posts", "count": len(ids)})


@app.get("/api/saved-posts")
def saved_posts():
    return _attach_categories(db.saved_posts())


# ---------- jobs ----------

@app.get("/api/jobs")
def jobs():
    return db.list_jobs()


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str):
    j = db.get_job(job_id)
    if not j:
        raise HTTPException(404, "Job no encontrado")
    return j


@app.post("/api/jobs/{job_id}/recover")
def recover_job(job_id: str):
    src = db.get_job(job_id)
    if not src:
        raise HTTPException(404, "Job no encontrado")
    if src["status"] == "running":
        raise HTTPException(409, "El job sigue en ejecución")
    if src["kind"] not in ("scrape", "recover", "saved"):
        raise HTTPException(400, "Este job not recoverable")
    if not src.get("dataset_id"):
        raise HTTPException(400, "Sin dataset de Apify registrado")
    params = json.loads(src.get("params") or "{}")
    username = src.get("username")
    language = params.get("language") or "auto"

    def work(new_job: str) -> str:
        if params.get("mode") == "saved-posts":
            saved = apify_service.recover_saved_posts(
                src["dataset_id"], job_id=new_job)
            n_media = _download_media_for_ids(saved, new_job)
        else:
            saved = apify_service.recover_profile_posts(
                src["dataset_id"], username, language,
                run_id=src.get("run_id"), job_id=new_job)
            n_media = (_download_media_for(username, saved, new_job)
                       if username else 0)
        return f"{len(saved)} posts recuperados, media for {n_media}"

    return {**_run_job("recover", username, work, params),
            "recovered_from": job_id}


# ---------- posts ----------

def _post_or_404(post_id: str) -> dict:
    p = db.get_post(post_id)
    if not p:
        raise HTTPException(404, "Post no encontrado")
    return p


@app.get("/api/posts/{post_id}")
def post_detail(post_id: str):
    row = _post_or_404(post_id)
    p = _post_to_api(row)
    p["slides"] = db.list_slides(post_id)
    p["clips"] = db.list_clips(post_id)
    tr = db.get_transcript(post_id)
    p["transcript"] = None
    if tr:
        p["transcript"] = {
            "engine": tr["engine"], "language": tr["language"],
            "text": tr["text"], "duration_s": tr["duration_s"],
            "segments": json.loads(tr["segments_json"] or "[]"),
        }
    p["comments"] = db.list_comments(post_id)
    p["notes"] = db.list_notes(post_id)
    p["audio_url"] = p["media"].get("audio")
    return p


@app.delete("/api/posts/{post_id}")
def delete_post(post_id: str):
    _post_or_404(post_id)
    shutil.rmtree(downloader.post_dir(post_id), ignore_errors=True)
    media_store.delete_post_files(downloader.safe_dirname(post_id))
    db.delete_post(post_id)
    return {"ok": True}


@app.post("/api/posts/{post_id}/download-media")
def download_media(post_id: str):
    row = _post_or_404(post_id)

    def work(job_id: str) -> str:
        n = downloader.download_post_media(row, job_id)
        return f"{n} archivos descargados"

    return _run_job("media", row.get("profile_username"), work)


@app.post("/api/posts/{post_id}/transcribe")
def transcribe(post_id: str, language: str | None = None):
    row = _post_or_404(post_id)
    if row.get("type") != "video":
        raise HTTPException(400, "Solo los posts de video tienen audio")

    def work(job_id: str) -> str:
        if not media_store.exists(downloader.post_dir(post_id) / "video.mp4"):
            downloader.download_post_media(row, job_id)
        audio = downloader.audio_or_extract(row, job_id)
        res = transcribe_file(str(audio), language, post_id=post_id,
                              job_id=job_id, duration_hint=row.get("video_duration"))
        db.save_transcript(post_id, res["engine"], res.get("language"),
                           res["text"], res.get("segments"),
                           row.get("video_duration"))
        return "transcripción guardada"

    return _run_job("transcribe", row.get("profile_username"), work)


@app.post("/api/posts/{post_id}/extract-audio")
def extract_audio(post_id: str):
    row = _post_or_404(post_id)
    if row.get("type") != "video":
        raise HTTPException(400, "Solo los posts de video tienen audio")

    def work(job_id: str) -> str:
        downloader.audio_or_extract(row, job_id)
        return "audio extraído"

    return _run_job("media", row.get("profile_username"), work)


@app.post("/api/posts/{post_id}/clips")
def detect_clips(post_id: str):
    row = _post_or_404(post_id)
    if row.get("type") != "video":
        raise HTTPException(400, "Solo los videos tienen clips")

    def work(job_id: str) -> str:
        n = downloader.detect_clips(
            row, lambda p: db.set_job_progress(job_id, p), job_id)
        return f"{n} clips detectados"

    return _run_job("clips", row.get("profile_username"), work)


@app.get("/api/posts/{post_id}/clips")
def list_clips(post_id: str):
    _post_or_404(post_id)
    return db.list_clips(post_id)


@app.post("/api/posts/{post_id}/ocr")
def ocr(post_id: str):
    row = _post_or_404(post_id)

    def work(job_id: str) -> str:
        slides = db.list_slides(post_id)
        if not slides:
            downloader.download_post_media(row, job_id)
            slides = db.list_slides(post_id)
        n = 0
        for i, s in enumerate(slides, 1):
            path = s.get("local_path")
            # slides may live only in Drive — pull them back before OCR
            local = media_store.ensure_local(path) if path else None
            if local:
                try:
                    db.update_slide_ocr(s["id"], ocr_image(local))
                    n += 1
                except Exception as e:  # noqa: BLE001
                    db.update_slide_ocr(s["id"], "", "error")
                    log("warn", "ocr", f"slide {s['n']}: {e}", job_id)
            db.set_job_progress(job_id, int(i / max(1, len(slides)) * 100))
        return f"OCR en {n} slides"

    return _run_job("ocr", row.get("profile_username"), work)


class SlideOcrBody(BaseModel):
    ocr_text: str


@app.put("/api/slides/{slide_id}/ocr")
def update_ocr(slide_id: int, body: SlideOcrBody):
    if not db.get_slide(slide_id):
        raise HTTPException(404, "Slide no encontrado")
    db.update_slide_ocr(slide_id, body.ocr_text)
    return {"ok": True}


@app.post("/api/posts/{post_id}/annotations/{n}")
async def save_annotation(post_id: str, n: int, file: UploadFile):
    _post_or_404(post_id)
    slide = next((s for s in db.list_slides(post_id) if s["n"] == n), None)
    if not slide:
        raise HTTPException(404, "Slide no encontrado")
    dest = downloader.post_dir(post_id) / f"annotation_{n}.png"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(await file.read())
    media_store.commit(dest)
    url = f"/media/{downloader.safe_dirname(post_id)}/{dest.name}"
    db.set_slide_annotation(slide["id"], url)
    return {"ok": True, "url": url}


# ---------- notes ----------

class NoteBody(BaseModel):
    kind: str = "general"
    text: str


@app.post("/api/posts/{post_id}/notes")
def add_note(post_id: str, body: NoteBody):
    _post_or_404(post_id)
    return db.add_note(post_id, body.kind, body.text)


@app.delete("/api/notes/{note_id}")
def delete_note(note_id: int):
    db.delete_note(note_id)
    return {"ok": True}


# ---------- categories ----------

@app.get("/api/categories")
def categories():
    return db.list_categories()


class CategoryBody(BaseModel):
    name: str


@app.post("/api/categories")
def create_category(body: CategoryBody):
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Nombre requerido")
    return db.create_category(name)


@app.delete("/api/categories/{cat_id}")
def delete_category(cat_id: int):
    db.delete_category(cat_id)
    return {"ok": True}


class AssignBody(BaseModel):
    category_ids: list[int]


@app.put("/api/posts/{post_id}/categories")
def assign_categories(post_id: str, body: AssignBody):
    _post_or_404(post_id)
    db.set_post_categories(post_id, body.category_ids)
    return {"categories": db.post_categories(post_id)}


# ---------- costs ----------

@app.get("/api/costs")
def costs(frm: str | None = None, to: str | None = None,
          provider: str | None = None, scope: str = "all"):
    rows = db.list_costs(frm, to, provider, scope)
    by_profile: dict[str, dict] = {}
    by_post: dict[str, dict] = {}
    total = 0.0
    by_provider: dict[str, float] = {}
    for r in rows:
        total += r.get("cost_usd") or 0
        by_provider[r["provider"]] = by_provider.get(r["provider"], 0) + (r.get("cost_usd") or 0)
        u = r.get("profile_username") or r.get("post_profile")
        if u:
            e = by_profile.setdefault(u, {"username": u, "runs": 0, "cost_usd": 0.0})
            e["runs"] += 1
            e["cost_usd"] += r.get("cost_usd") or 0
        if r.get("post_id"):
            e = by_post.setdefault(r["post_id"], {
                "post_id": r["post_id"], "short_code": r.get("short_code"),
                "url": r.get("post_url"), "runs": 0, "cost_usd": 0.0})
            e["runs"] += 1
            e["cost_usd"] += r.get("cost_usd") or 0
    return {
        "rows": rows,
        "by_profile": sorted(by_profile.values(), key=lambda x: -x["cost_usd"]),
        "by_post": sorted(by_post.values(), key=lambda x: -x["cost_usd"]),
        "summary": {"total_usd": total, "by_provider": by_provider,
                    "count": len(rows)},
    }


# ---------- logs ----------

@app.get("/api/logs")
def get_logs(after_id: int = 0, limit: int = 300):
    return db.q(
        "SELECT * FROM log WHERE id>? ORDER BY id LIMIT ?",
        (after_id, min(limit, 1000)))


@app.delete("/api/logs")
def clear_logs():
    db.execute("DELETE FROM log")
    return {"ok": True}


# ---------- media serving ----------

@app.get("/media/{path:path}")
def serve_media(path: str, request: Request):
    base = MEDIA_DIR.resolve()
    local = (base / path).resolve()
    # is_relative_to, not str.startswith — a sibling dir like 'media_evil'
    # would pass a plain prefix check
    if local != base and not local.is_relative_to(base):
        raise HTTPException(400, "ruta inválida")
    if local.exists() and local.is_file():
        return FileResponse(local)
    # Drive backend: may need to fetch it back
    if MEDIA_BACKEND == "drive":
        try:
            resp = media_store.serve_response(path, request.headers.get("range"))
        except HTTPException:
            resp = None
        if resp is not None:
            return resp
    # Self-heal: the container disk is ephemeral, so redeploys wipe MEDIA_DIR
    # while media_asset rows survive. Re-fetch from the recorded remote_url —
    # LinkedIn CDN links expire, but recent assets recover transparently.
    row = db.qone("SELECT remote_url FROM media_asset WHERE url=?",
                  (f"/media/{path}",))
    if row and row["remote_url"]:
        if downloader._download(row["remote_url"], local):
            media_store.commit(local)  # re-upload to Drive (drops local copy)
            if local.is_file():
                return FileResponse(local)
            if MEDIA_BACKEND == "drive":
                try:
                    return media_store.serve_response(
                        path, request.headers.get("range"))
                except HTTPException:
                    pass
    raise HTTPException(404, "media no encontrada")


# ---------- public info pages + static frontend ----------

STATIC_DIR = BASE_DIR / "app" / "static"


@app.get("/landing")
def landing():
    html = (STATIC_DIR / "landing.html").read_text(encoding="utf-8")
    contact = (f'<p class="links">Contacto: '
               f'<a href="mailto:{APP_CONTACT_EMAIL}">{APP_CONTACT_EMAIL}</a></p>'
               if APP_CONTACT_EMAIL else "")
    from fastapi.responses import HTMLResponse
    return HTMLResponse(html.replace("{{CONTACT}}", contact))


@app.get("/privacy")
def privacy():
    return FileResponse(STATIC_DIR / "privacy.html")


_DIST = PROJECT_DIR / "frontend" / "dist"
if _DIST.exists():
    app.mount("/", StaticFiles(directory=_DIST, html=True), name="frontend")
