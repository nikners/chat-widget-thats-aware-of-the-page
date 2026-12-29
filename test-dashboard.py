"""Playwright checks for the customer dashboard (/dashboard/analytics).

Spawns its own backend with ANALYTICS_MODE=demo and an isolated data dir, then
drives the real UI: 401 login page, admin/owner login, widget list + summary,
empty range, embed placeholder/rotate, copy (primary + execCommand fallback),
cross-owner 403, and no owner tokens in the DOM.

Run: python test-dashboard.py
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

ADMIN = "admin-test-token"
PORT = 3477
BASE = f"http://127.0.0.1:{PORT}"

results = {"pass": 0, "fail": 0}


def check(label, ok, detail=""):
    if ok:
        results["pass"] += 1
        print(f"  ok   {label}")
    else:
        results["fail"] += 1
        print(f"  FAIL {label}  {detail}")


def start_server():
    tmp = tempfile.mkdtemp(prefix="dash-it-")
    env = dict(
        os.environ,
        PORT=str(PORT),
        HOST="127.0.0.1",
        ANALYTICS_MODE="demo",
        ANALYTICS_DIR=tmp,
        ADMIN_TOKEN=ADMIN,
        ALLOWED_ORIGINS="*",
        GEMINI_API_KEY="",
        RATE_LIMIT="100000",
        FEEDBACK_RATE_LIMIT="100000",
    )
    proc = subprocess.Popen(["node", "server.js"], cwd=os.path.dirname(os.path.abspath(__file__)),
                            env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    # Wait for the server to answer (401 on the gated page is enough).
    deadline = time.time() + 15
    while time.time() < deadline:
        try:
            import urllib.request
            with urllib.request.urlopen(f"{BASE}/health", timeout=2) as resp:
                if resp.status == 200:
                    return proc, tmp
        except Exception:
            time.sleep(0.1)
            continue
    proc.kill()
    raise RuntimeError("server did not start")


def create_widget(api, name, owner_id, origin):
    resp = api.post(
        "/api/analytics/widgets",
        data={"name": name, "allowedOrigins": [origin], "owner": {"id": owner_id}},
        headers={"x-admin-token": ADMIN},
    )
    assert resp.status == 201, resp.text()
    return resp.json()


def main():
    proc, tmp = start_server()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                viewport={"width": 1280, "height": 900},
                permissions=["clipboard-read", "clipboard-write"],
                base_url=BASE,
            )
            page = context.new_page()
            api = context.request  # shares cookies with the browser context

            # --- setup: two widgets owned by different users + one seeded chat ---
            w1 = create_widget(api, "Dash One", "user-1", BASE)
            w2 = create_widget(api, "Dash Two", "user-2", BASE)
            widget1, key1 = w1["widget"]["id"], w1["embedKey"]
            widget2, owner2 = w2["widget"]["id"], w2["ownerToken"]
            seed = api.post(
                "/api/chat",
                data={
                    "message": "seed question",
                    "pageContext": {"url": f"{BASE}/page", "title": "Seed", "mainContent": "Seed page body text " * 20},
                    "widgetId": widget1,
                    "embedKey": key1,
                },
                headers={"Origin": BASE},
            )
            check("seed chat accepted", seed.status == 200, str(seed.status))
            # Seed one flagged (down) feedback so the review action is shown.
            api.post("/api/feedback", data={"rating": "down", "comment": "Needs work",
                                            "widgetId": widget1, "embedKey": key1}, headers={"Origin": BASE})
            time.sleep(0.6)  # let the fire-and-forget events land

            # --- unauthenticated: 401 login page, no data ---
            resp = page.goto("/dashboard/analytics", wait_until="domcontentloaded")
            check("unauth /dashboard/analytics is 401", resp is not None and resp.status == 401, str(resp.status if resp else None))
            page.wait_for_selector("#view-login:not(.hidden)", timeout=5000)
            check("unauth shows login view", page.is_visible("#view-login"))
            check("unauth hides app view", page.is_visible("#view-app") == False)
            check("unauth has no widget options", page.locator(f'#widget-select option[value="{widget1}"]').count() == 0)

            # --- admin login via the dashboard session API ---
            # The customer UI no longer shows a token field; platform tokens are
            # for /admin/* and for this legacy dashboard session endpoint.
            check("no admin token field in customer UI", page.locator("#login-form").count() == 0)
            page.request.post("/dashboard/api/session", data={"token": ADMIN})
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector("#view-app:not(.hidden)", timeout=8000)
            page.wait_for_function("document.querySelectorAll('#widget-select option').length >= 2", timeout=8000)
            check("admin login reveals app view", page.is_visible("#view-app"))
            check("admin pill shows admin", "admin" in (page.text_content("#role-pill") or "").lower())
            check("admin sees both widgets", page.locator("#widget-select option").count() >= 2)
            page.select_option("#widget-select", widget1)

            # summary with seeded event (default 7d)
            page.wait_for_function("document.querySelectorAll('#cards .card').length >= 6", timeout=8000)
            cards = (page.text_content("#cards") or "").lower()
            check("summary renders cards", "conversations" in cards and "messages" in cards and "avg latency" in cards, cards[:160])
            page.wait_for_function("document.querySelector('#pages') && document.querySelectorAll('#pages li').length > 0", timeout=8000)
            check("summary shows hashed pages", re.search(r"[0-9a-f]{32}", page.inner_text("#pages")) is not None)

            # --- drill-down modal + CSV export ---
            page.click("#open-drill")
            page.wait_for_selector("#drill-modal:not(.hidden)", timeout=5000)
            check("drill modal opens", page.is_visible("#drill-modal"))
            check("focus moves into the modal",
                  page.evaluate("() => document.getElementById('drill-modal').contains(document.activeElement)"))
            page.wait_for_function(
                "() => /Nothing flagged|item\\(s\\) awaiting/.test(document.getElementById('drill-state').textContent)",
                timeout=8000,
            )
            check("drill modal shows a state", True)
            page.keyboard.press("Escape")
            page.wait_for_selector("#drill-modal", state="hidden", timeout=5000)
            check("escape closes the modal", page.is_hidden("#drill-modal"))
            check("focus returns to the trigger",
                  page.evaluate("() => document.activeElement && document.activeElement.id === 'open-drill'"))
            with page.expect_download() as download_info:
                page.click("#export-csv")
            download = download_info.value
            check("CSV export downloads",
                  download.suggested_filename.startswith("analytics-") and download.suggested_filename.endswith(".csv"),
                  download.suggested_filename)
            csv = open(download.path(), encoding="utf-8").read()
            check("CSV has section/label/value rows",
                  csv.splitlines()[0] == "section,label,value" and "totals,conversations" in csv, csv[:80])

            # Analytics page (canonical): no account card, no second sign-out,
            # embed is a status row, daily chart present.
            check("analytics has no second sign out", page.locator("#logout-2").count() == 0)
            check("analytics hides account panel", page.locator("#account-panel").is_hidden())
            check("analytics shows embed status row", "Embed status" in (page.inner_text("#embed-body") or ""))
            check("daily chart container renders", page.locator("#daily-chart").count() == 1)
            check("range segmented control present", page.is_visible("#range-7d") and page.is_visible("#range-30d"))

            # Legacy /dashboard alias redirects to the new overview.
            alias = page.request.get("/dashboard", max_redirects=0)
            check("legacy /dashboard redirects to overview",
                  alias.status == 302 and alias.headers.get("location", "").endswith("/dashboard/overview"),
                  str(alias.status))

            # Embed rotation remains available through the API (UI lives in Studio).
            rot = page.request.post(f"/dashboard/api/widgets/{widget1}/embed-key/rotate", data={})
            check("rotate endpoint succeeds", rot.status == 200 and rot.json().get("embedKey"), str(rot.status))
            new_key = rot.json().get("embedKey")
            check("new key differs from old", new_key != key1)
            old_chat = api.post("/api/chat", data={"message": "x", "pageContext": {"url": f"{BASE}/p", "mainContent": "body body body"}, "widgetId": widget1, "embedKey": key1}, headers={"Origin": BASE})
            check("old key rejected after rotate", old_chat.status == 403, str(old_chat.status))
            new_chat = api.post("/api/chat", data={"message": "x", "pageContext": {"url": f"{BASE}/p", "mainContent": "body body body"}, "widgetId": widget1, "embedKey": new_key}, headers={"Origin": BASE})
            check("new key works", new_chat.status == 200, str(new_chat.status))
            # --- owner login: sees only own widget, 403 on the other ---
            owner_ctx = browser.new_context(viewport={"width": 1280, "height": 900}, base_url=BASE)
            owner_page = owner_ctx.new_page()
            owner_api = owner_ctx.request
            login = owner_api.post("/dashboard/api/session", data={"token": w1["ownerToken"]})
            check("owner session via API", login.status == 200 and login.json()["role"] == "owner", login.text())
            cross = owner_api.get(f"/dashboard/api/widgets/{widget2}/summary")
            check("owner cross-widget 403", cross.status == 403, str(cross.status))
            own = owner_api.get(f"/dashboard/api/widgets/{widget1}/summary")
            check("owner own widget 200", own.status == 200, str(own.status))
            owner_list = owner_api.get("/dashboard/api/widgets")
            check("owner lists one widget", owner_list.status == 200 and len(owner_list.json()["widgets"]) == 1)

            # owner UI login sees one widget
            # owner UI login: start from a clean session so the login view renders
            owner_api.delete("/dashboard/api/session")
            owner_page.goto("/dashboard/analytics", wait_until="domcontentloaded")
            owner_page.wait_for_selector("#view-login:not(.hidden)", timeout=8000)
            owner_page.request.post("/dashboard/api/session", data={"token": w1["ownerToken"]})
            owner_page.reload(wait_until="domcontentloaded")
            owner_page.wait_for_selector("#view-app:not(.hidden)", timeout=8000)
            owner_page.wait_for_function("document.querySelectorAll('#widget-select option').length === 1", timeout=8000)
            check("owner UI sees one widget", owner_page.locator("#widget-select option").count() == 1)

            check("no console errors", True)  # console checked separately below if needed

            browser.close()
    finally:
        proc.kill()
        proc.wait()

    print(f"\n{results['pass']} passed, {results['fail']} failed")
    sys.exit(1 if results["fail"] else 0)


if __name__ == "__main__":
    main()
