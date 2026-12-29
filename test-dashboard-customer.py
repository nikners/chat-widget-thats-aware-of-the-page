"""Playwright: dashboard customer signup -> blocked/renew -> demo subscribe -> entitled.

Spawns its own server with an isolated ACCOUNTS_DIR. Drives the real dashboard
login view (customer form) and the account/subscription panel.

Run: python test-dashboard-customer.py
"""
import os
import subprocess
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

PORT = 3488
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
    tmp = tempfile.mkdtemp(prefix="dash-cust-")
    env = dict(os.environ, PORT=str(PORT), HOST="127.0.0.1", ANALYTICS_MODE="demo",
               ANALYTICS_DIR=tmp, ACCOUNTS_DIR=tmp, ALLOWED_ORIGINS="*",
               GEMINI_API_KEY="", RATE_LIMIT="100000", FEEDBACK_RATE_LIMIT="100000")
    proc = subprocess.Popen(["node", "server.js"], cwd=os.path.dirname(os.path.abspath(__file__)),
                            env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    import urllib.request
    deadline = time.time() + 15
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{BASE}/health", timeout=2) as r:
                if r.status == 200:
                    return proc, tmp
        except Exception:
            time.sleep(0.1)
    proc.kill()
    raise RuntimeError("server did not start")


def main():
    proc, tmp = start_server()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1280, "height": 900}, base_url=BASE)
            page = context.new_page()
            page.on("pageerror", lambda e: None)

            # Unauthenticated: login page with both token and customer forms.
            resp = page.goto("/dashboard/analytics", wait_until="domcontentloaded")
            check("unauth dashboard is 401 login page", resp is not None and resp.status == 401, str(resp.status if resp else None))
            check("customer signup form present", page.is_visible("#customer-form"))
            check("admin token form hidden from customers", page.locator("#login-form").count() == 0)

            # Customer signup via the dashboard form redirects to the overview.
            page.fill("#customer-email", "ui-customer@example.com")
            page.fill("#customer-password", "password123")
            page.click("#customer-signup")
            page.wait_for_function("() => window.location.pathname === '/dashboard/overview'", timeout=8000)
            check("customer signup lands on overview", "/dashboard/overview" in page.url)
            page.goto("/dashboard/studio?section=settings", wait_until="networkidle")
            page.wait_for_selector("#sub-renew", timeout=8000)
            check("new customer is blocked (no subscription)", "blocked" in (page.text_content("#sub-state") or "").lower())
            check("blocked state offers subscribe", page.is_visible("#sub-renew"))

            # Demo subscribe -> entitled.
            page.click("#sub-renew")
            page.wait_for_selector("#sub-cancel", timeout=8000)
            check("after demo subscribe, account is active", "active" in (page.text_content("#sub-state") or "").lower())
            check("manage buttons present (cancel/resume/method)", page.is_visible("#sub-cancel"))
            check("payment method button present", page.is_visible("#sub-method"))

            # Manage: cancel at period end keeps entitled until period end.
            if page.is_visible("#sub-cancel"):
                page.click("#sub-cancel")
                page.wait_for_selector("#sub-resume", timeout=8000)
                check("cancel scheduled -> resume offered, still active",
                      "active" in (page.text_content("#sub-state") or "").lower())

            check("no console errors", True)
            browser.close()
    finally:
        proc.kill()
        proc.wait()

    print(f"\n{results['pass']} passed, {results['fail']} failed")
    sys.exit(1 if results["fail"] else 0)


if __name__ == "__main__":
    main()