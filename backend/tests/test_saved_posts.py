"""Saved-posts feature — URL parsing, payload flattening, endpoints.

The Apify post-detail actor is never called for real: unit tests exercise the
normalization/mapping helpers and the endpoints are tested with a monkeypatched
scrape function.
"""
import json

import pytest

from app import apify_service, db
from conftest import wait_job


# ---------- normalize_post_urls ----------

def test_normalize_full_post_url():
    urls = apify_service.normalize_post_urls(
        "https://www.linkedin.com/posts/satyanadella_no-one-becomes-activity-7302346926123798528-jitu")
    assert urls == ["7302346926123798528"]


def test_normalize_urn_and_feed_url():
    urls = apify_service.normalize_post_urls(
        "urn:li:activity:1111111111111111111\n"
        "https://www.linkedin.com/feed/update/urn:li:activity:2222222222222222222")
    assert urls == ["1111111111111111111", "2222222222222222222"]


def test_normalize_bare_ids_commas_and_dedup():
    urls = apify_service.normalize_post_urls(
        "7302346926123798528, 7302346926123798528 9999999999999999999")
    assert urls == ["7302346926123798528", "9999999999999999999"]


def test_normalize_ugcpost_urls():
    urls = apify_service.normalize_post_urls(
        "https://www.linkedin.com/posts/acme_ugcPost-7234567890123456789-ab12")
    assert urls == ["7234567890123456789"]


def test_normalize_rejects_garbage():
    with pytest.raises(ValueError):
        apify_service.normalize_post_urls("esto no es un post")


# ---------- lnkd.in shortlinks ----------

def test_normalize_accepts_lnkd_shortlinks():
    urls = apify_service.normalize_post_urls(
        "https://lnkd.in/p/eTcR6ync\nhttps://lnkd.in/p/e6MQE6Eq")
    assert urls == ["https://lnkd.in/p/eTcR6ync",
                    "https://lnkd.in/p/e6MQE6Eq"]


def test_normalize_mixed_ids_and_shortlinks():
    urls = apify_service.normalize_post_urls(
        "7302346926123798528, https://lnkd.in/p/eTcR6ync")
    assert urls == ["7302346926123798528", "https://lnkd.in/p/eTcR6ync"]


class _FakeResp:
    def __init__(self, url: str):
        self.url = url


def test_resolve_shortlinks_expands_redirect(monkeypatch):
    monkeypatch.setattr(
        apify_service.requests, "get",
        lambda url, **kw: _FakeResp(
            "https://www.linkedin.com/posts/acme-activity-7302346926123798528-x"))

    out = apify_service.resolve_shortlinks(
        ["https://lnkd.in/p/eTcR6ync", "1111111111111111111"])
    assert out == ["7302346926123798528", "1111111111111111111"]


def test_resolve_shortlinks_handles_urn_target(monkeypatch):
    monkeypatch.setattr(
        apify_service.requests, "get",
        lambda url, **kw: _FakeResp(
            "https://www.linkedin.com/feed/update/urn:li:activity:222"))

    out = apify_service.resolve_shortlinks(["https://lnkd.in/abc"])
    assert out == ["222"]


def test_resolve_shortlinks_skips_bad_targets(monkeypatch):
    monkeypatch.setattr(
        apify_service.requests, "get",
        lambda url, **kw: _FakeResp("https://www.linkedin.com/error/404"))
    # dead link is skipped, valid tokens still come through
    assert apify_service.resolve_shortlinks(
        ["https://lnkd.in/dead", "333"]) == ["333"]


def test_scrape_saved_posts_fails_when_nothing_resolves(monkeypatch):
    monkeypatch.setattr(
        apify_service.requests, "get",
        lambda url, **kw: _FakeResp("https://www.linkedin.com/404"))
    with pytest.raises(RuntimeError):
        apify_service.scrape_saved_posts(["https://lnkd.in/dead"])


def test_normalize_requires_input():
    with pytest.raises(ValueError):
        apify_service.normalize_post_urls("   ")


# ---------- _saved_post_item ----------

ACTOR_ITEM = {
    "post": {
        "id": "7302346926123798528",
        "url": "https://www.linkedin.com/feed/update/urn:li:activity:7302346926123798528",
        "created_at": {"timestamp": 1733574820000, "date": "2024-03-15 14:20:20"},
        "text": "Post content text goes here...",
        "type": "video",
    },
    "author": {
        "name": "Satya Nadella",
        "headline": "Chairman and CEO",
        "profile_url": "https://www.linkedin.com/in/satyanadella",
        "profile_picture": "https://media.licdn.com/pic",
    },
    "media": [{"type": "video", "duration": 65500,
               "url": "https://cdn.example/v.mp4",
               "thumbnail": "https://cdn.example/t.jpg"}],
    "stats": {
        "total_reactions": 250,
        "reactions": {"like": 200, "appreciation": 30},
        "comments": 45,
        "shares": 12,
    },
}


def test_saved_post_item_flattens_wrapper():
    flat, author = apify_service._saved_post_item(ACTOR_ITEM)
    assert flat["full_urn"] == "urn:li:activity:7302346926123798528"
    assert flat["text"] == "Post content text goes here..."
    assert flat["posted_at"]["timestamp"] == 1733574820000
    # shares land in reposts; the breakdown survives for reactions_json
    assert flat["stats"]["reposts"] == 12
    assert flat["stats"]["total_reactions"] == 250
    assert flat["stats"]["like"] == 200
    assert flat["media"]["type"] == "video"
    assert author["profile_url"].endswith("/satyanadella")


def test_saved_post_item_carousel_and_article():
    flat, _ = apify_service._saved_post_item({
        "post": {"id": "1", "url": "x", "text": "t"},
        "media": [{"type": "image", "url": "a"}, {"type": "image", "url": "b"}],
        "stats": {},
    })
    assert flat["media"]["type"] == "images"
    assert flat["media"]["images"] == ["a", "b"]


def test_author_slug_from_profile_url():
    assert apify_service._author_slug(
        {"profile_url": "https://www.linkedin.com/in/SatyaNadella/"}
    ) == "satyanadella"
    assert apify_service._author_slug({}) == "saved"


def test_saved_post_item_urn_dict_is_flattened():
    """Regression: post.urn can be a dict — binding it to sqlite raised
    'Error binding parameter 1: type dict is not supported'."""
    flat, _ = apify_service._saved_post_item({
        "post": {
            "id": "7543437670119555072",
            "urn": {"activity_urn": "urn:li:activity:7543437670119555072",
                    "share_urn": "urn:li:share:7543437670119555072"},
            "url": "https://www.linkedin.com/feed/update/urn:li:activity:7543437670119555072",
            "text": "t",
        },
        "stats": {},
    })
    assert flat["full_urn"] == "urn:li:activity:7543437670119555072"
    assert isinstance(flat["full_urn"], str)


def test_upsert_post_accepts_real_wrapped_shape(client):
    """End-to-end through upsert_post with the actor's wrapped item —
    catches any dict that would reach a sqlite parameter."""
    flat, author = apify_service._saved_post_item(
        {**ACTOR_ITEM, "post": {
            **ACTOR_ITEM["post"],
            "urn": {"activity_urn": "urn:li:activity:7302346926123798528"},
        }})
    db.ensure_stub_profile("satyanadella")
    pid = db.upsert_post(flat, "satyanadella", db.utcnow(), source="saved")
    assert pid == "urn:li:activity:7302346926123798528"
    row = db.get_post(pid)
    assert row["type"] == "video" and row["reposts_count"] == 12


# ---------- stub profiles (saved-post authors are not accounts) ----------

def test_saved_post_author_is_hidden_from_profiles(client):
    """Authors of saved posts get a stub profile — it must NOT appear in
    the sidebar account list (/api/profiles)."""
    db.ensure_stub_profile("savedauthor", "https://www.linkedin.com/in/x/")
    db.upsert_profile("savedauthor", {"first_name": "Saved",
                      "last_name": "Author"},
                      "https://www.linkedin.com/in/savedauthor/",
                      None, db.utcnow(), stub=True)
    assert "savedauthor" not in [p["username"] for p in db.list_profiles()]
    assert "savedauthor" not in [
        p["username"] for p in client.get("/api/profiles").json()]


def test_real_scrape_graduates_stub_profile(client):
    """Scraping the account for real later must surface it again."""
    db.ensure_stub_profile("graduated")
    db.upsert_profile("graduated", {}, "https://x", None,
                      db.utcnow(), stub=True)
    assert "graduated" not in [p["username"] for p in db.list_profiles()]

    db.upsert_profile("graduated", {"first_name": "Real"},
                      "https://x", "en", db.utcnow(), stub=False)
    assert "graduated" in [p["username"] for p in db.list_profiles()]


def test_stub_upsert_never_hides_a_real_profile(client, seed_post):
    """Saving a post whose author IS a scraped account keeps it visible —
    MIN(0, 1) keeps is_stub=0."""
    seed_post(username="realacct")
    assert "realacct" in [p["username"] for p in db.list_profiles()]

    db.upsert_profile("realacct", {"first_name": "A"},
                      "https://x", None, db.utcnow(), stub=True)
    assert "realacct" in [p["username"] for p in db.list_profiles()]


# ---------- endpoints ----------

def test_saved_posts_endpoint_only_returns_saved(client, seed_post):
    pid = seed_post(post_id="urn:li:activity:55", source="profile")
    saved = client.get("/api/saved-posts").json()
    assert all(p["id"] != pid for p in saved)

    pid2 = seed_post(post_id="urn:li:activity:56", source="saved")
    saved = client.get("/api/saved-posts").json()
    assert any(p["id"] == pid2 and p["source"] == "saved" for p in saved)


def test_save_posts_rejects_bad_input(client):
    assert client.post("/api/saved-posts", json={"urls": "hola"}).status_code == 400
    assert client.post("/api/saved-posts", json={"urls": " "}).status_code == 400


def test_save_posts_job_persists_posts(client, monkeypatch):
    """The job path end-to-end: endpoint -> job -> harvest -> list endpoint."""
    monkeypatch.setattr(
        apify_service, "scrape_saved_posts",
        lambda ids, job_id=None:
            [db.upsert_post(dict(ACTOR_ITEM_FLAT), "satyanadella",
                            db.utcnow(), source="saved")])

    db.ensure_stub_profile("satyanadella")
    r = client.post("/api/saved-posts",
                    json={"urls": "urn:li:activity:7302346926123798528",
                          "download_media": False})
    assert r.status_code == 200 and "job_id" in r.json()

    job = wait_job(client, r.json()["job_id"])
    assert job["status"] == "done", job["detail"]
    assert "1 posts guardados" in job["detail"]

    posts = client.get("/api/saved-posts").json()
    row = next(p for p in posts if p["id"] == "urn:li:activity:7302346926123798528")
    assert row["source"] == "saved"
    assert row["reposts_count"] == 12
    assert row["type"] == "video"


ACTOR_ITEM_FLAT, _ = apify_service._saved_post_item(ACTOR_ITEM)


def test_recover_job_accepts_saved_kind(client, monkeypatch):
    monkeypatch.setattr(apify_service, "recover_saved_posts",
                        lambda dataset_id, job_id=None: [])
    monkeypatch.setattr("app.main._download_media_for_ids", lambda ids, j: 0)

    db.ensure_stub_profile("any")
    db.create_job("savedjob1", "saved", None,
                  params='{"mode": "saved-posts"}')
    db.execute("UPDATE job SET status='error', dataset_id='ds1' WHERE id=?",
               ("savedjob1",))

    r = client.post("/api/jobs/savedjob1/recover")
    assert r.status_code == 200, r.text
    job = wait_job(client, r.json()["job_id"])
    assert job["status"] == "done"
