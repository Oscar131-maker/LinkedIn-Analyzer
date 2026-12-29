"""Media download + video tooling for LinkedIn posts.

Directory layout: MEDIA_DIR/<safe_post_id>/<files>
  image.jpg      single image / article cover / document thumbnail
  video.mp4      LinkedIn native video
  audio.mp3      ffmpeg-extracted audio (for transcription)
  document.pdf   attached document (carrousel PDF)
  slide_N.jpg    multi-image post slides
  clip_N.jpg     detected scene-cut thumbnails
  annotation.png white-slate annotations
"""
import json
import re
import subprocess
from pathlib import Path

import requests

from . import db, media_store
from .config import MEDIA_DIR
from .logs import log

_UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                     "AppleWebKit/537.36 (KHTML, like Gecko) "
                     "Chrome/124.0 Safari/537.36"}
_TIMEOUT = 120


def safe_dirname(post_id: str) -> str:
    """URNs contain ':' which Windows forbids in filenames."""
    return re.sub(r"[^A-Za-z0-9_-]+", "_", post_id)


def post_dir(post_id: str) -> Path:
    return MEDIA_DIR / safe_dirname(post_id)


def _serve_url(post_id: str, name: str) -> str:
    return f"/media/{safe_dirname(post_id)}/{name}"


def _download(url: str, dest: Path) -> bool:
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        with requests.get(url, headers=_UA, stream=True, timeout=_TIMEOUT) as r:
            if r.status_code != 200:
                log("warn", "media", f"HTTP {r.status_code} descargando {url[:90]}")
                return False
            with open(dest, "wb") as fh:
                for chunk in r.iter_content(1 << 16):
                    fh.write(chunk)
    except requests.RequestException as e:
        log("warn", "media", f"descarga falló {url[:90]} ({e})")
        return False
    if not dest.exists() or dest.stat().st_size == 0:
        return False
    media_store.commit(dest)  # pushes to Drive when MEDIA_BACKEND=drive
    return True


def _ffprobe_duration(path: Path) -> float | None:
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
            capture_output=True, text=True, timeout=60)
        return float(out.stdout.strip()) if out.stdout.strip() else None
    except Exception:  # noqa: BLE001
        return None


def _raw(post: dict) -> dict:
    try:
        return json.loads(post.get("raw_json") or "{}")
    except (TypeError, json.JSONDecodeError):
        return {}


def _register(post: dict, kind: str, path: Path, remote_url: str | None) -> None:
    db.add_media_asset(post["id"], kind, _serve_url(post["id"], path.name),
                       remote_url, str(path))


def download_post_media(post: dict, job_id: str | None = None) -> int:
    """Download every media attachment for a post. Returns file count."""
    pid = post["id"]
    pdir = post_dir(pid)
    pdir.mkdir(parents=True, exist_ok=True)
    raw = _raw(post)
    ptype = post.get("type") or ""
    done = 0

    def grab(kind: str, name: str, url: str | None) -> bool:
        nonlocal done
        if not url:
            return False
        dest = pdir / name
        # media_store.exists covers Drive: the local staging copy is deleted
        # after upload, so a plain .exists() would re-download every run
        ok = media_store.exists(dest) or _download(url, dest)
        if ok:
            _register(post, kind, dest, url)
            done += 1
        return ok

    if ptype == "video":
        vpath = pdir / "video.mp4"
        if media_store.exists(vpath) or _download(post.get("video_url") or "", vpath):
            _register(post, "video", vpath, post.get("video_url"))
            done += 1
            # ffprobe needs real bytes — pull the file back from Drive if staged
            local_v = media_store.ensure_local(vpath)
            dur = post.get("video_duration") or (
                _ffprobe_duration(Path(local_v)) if local_v else None)
            if dur:
                db.set_post_duration(pid, dur)
        # video thumbnail doubles as the card cover
        grab("image", "image.jpg", post.get("display_url"))

    elif ptype == "carousel":
        media = raw.get("media") or {}
        images = [u for u in (media.get("images") or []) if u]
        slides = []
        for i, url in enumerate(images, 1):
            name = f"slide_{i}.jpg"
            dest = pdir / name
            if media_store.exists(dest) or _download(url, dest):
                done += 1
                slides.append({"n": i, "image_url": _serve_url(pid, name),
                               "local_path": str(dest)})
        if slides:
            db.replace_slides(pid, slides)
            # first slide doubles as the cover asset
            first = pdir / "slide_1.jpg"
            db.add_media_asset(pid, "image", slides[0]["image_url"],
                               images[0], str(first))

    elif ptype == "document":
        doc = raw.get("document") or {}
        url = doc.get("url")
        if url:
            ext = ".pdf" if ".pdf" in url.lower() else ".bin"
            grab("document", f"document{ext}", url)
        grab("image", "image.jpg", post.get("display_url"))

    elif ptype == "article":
        grab("image", "image.jpg", post.get("display_url"))

    else:  # image / text — image posts may still have a display url
        grab("image", "image.jpg", post.get("display_url"))

    log("info", "media", f"{pid}: {done} archivo(s) descargados", job_id)
    return done


def extract_audio(post: dict, job_id: str | None = None) -> Path:
    """ffmpeg video.mp4 → audio.mp3; registers the 'audio' asset."""
    vpath = post_dir(post["id"]) / "video.mp4"
    local_v = media_store.ensure_local(vpath)
    if not local_v:
        raise RuntimeError("El video aún no está descargado")
    vpath = Path(local_v)
    apath = post_dir(post["id"]) / "audio.mp3"
    subprocess.run(
        ["ffmpeg", "-y", "-i", str(vpath), "-vn", "-acodec", "libmp3lame",
         "-q:a", "4", str(apath)],
        capture_output=True, timeout=600, check=True)
    media_store.commit(apath)
    _register(post, "audio", apath, None)
    log("ok", "media", f"{post['id']}: audio extraído", job_id)
    return apath


def audio_or_extract(post: dict, job_id: str | None = None) -> Path:
    apath = post_dir(post["id"]) / "audio.mp3"
    local = media_store.ensure_local(apath)
    if local:
        return Path(local)
    return extract_audio(post, job_id)


def detect_clips(post: dict, on_progress=None,
                 job_id: str | None = None) -> int:
    """Scene-cut detection with ffmpeg's scdet; one thumbnail per clip."""
    vpath = post_dir(post["id"]) / "video.mp4"
    local_v = media_store.ensure_local(vpath)
    if not local_v:
        raise RuntimeError("Descarga el video primero")
    vpath = Path(local_v)

    dur = post.get("video_duration") or _ffprobe_duration(vpath) or 0

    # 1) find scene boundaries via ffmpeg showinfo
    proc = subprocess.run(
        ["ffmpeg", "-i", str(vpath), "-vf",
         "select='gt(scene,0.35)',showinfo", "-f", "null", "-"],
        capture_output=True, text=True, timeout=900)
    times = [0.0]
    for m in re.finditer(r"pts_time:([0-9.]+)", proc.stderr):
        times.append(float(m.group(1)))
    if dur:
        times = [t for t in times if t < dur - 0.5] + [dur]
    else:
        times.append(times[-1] + 5 if times else 5)

    # merge cuts closer than 1.5s → sane clips
    cuts: list[float] = [times[0]]
    for t in times[1:]:
        if t - cuts[-1] >= 1.5:
            cuts.append(t)
    if len(cuts) < 2:
        cuts = [0.0, dur or 5.0]

    clips = []
    n = len(cuts) - 1
    for i in range(n):
        start, end = cuts[i], cuts[i + 1]
        if end - start < 0.4:
            continue
        clips.append({"n": len(clips) + 1, "start_s": start, "end_s": end})
        if on_progress:
            on_progress(int((i + 1) / n * 80))

    # 2) one thumbnail per clip (frame at midpoint)
    pdir = post_dir(post["id"])
    for c in clips:
        name = f"clip_{c['n']}.jpg"
        tpath = pdir / name
        if not tpath.exists():
            mid = (c["start_s"] + c["end_s"]) / 2
            subprocess.run(
                ["ffmpeg", "-y", "-ss", f"{mid:.2f}", "-i", str(vpath),
                 "-frames:v", "1", "-q:v", "4", str(tpath)],
                capture_output=True, timeout=120)
        if tpath.exists():
            media_store.commit(tpath)
            c["thumb_url"] = _serve_url(post["id"], name)
            c["thumb_path"] = str(tpath)
        if on_progress:
            on_progress(80 + int(c["n"] / len(clips) * 20))

    db.replace_clips(post["id"], clips)
    log("ok", "media", f"{post['id']}: {len(clips)} clips detectados", job_id)
    return len(clips)
