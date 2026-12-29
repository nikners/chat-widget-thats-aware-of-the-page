"""End-to-end primary customer flow across the whole product.

  marketing -> pricing -> signup -> dashboard -> demo subscribe ->
  create widget -> Widget Studio customize + save -> analytics render

Spawns its own isolated backend. No real API key or payment.

Run: python test-primary-flow.py
"""
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get("TEST_FLOW_PORT", "3751"))
BASE = f"http://127.0.0.1:{PORT}"
ROOT = os.path.dirname(os.path.abspath(__file__))

results = {"pass": 0, "fail": 0}


def check(label, ok, detail=""):
    if ok:
        results["pass"] += 1
        print(f"  ok   {label}")
    else:
        results["fail"] += 1
        print(f"  FAIL {label}  {detail}")


def start_server(tmp):
    env = dict(
        os.environ, PORT=str(PORT), HOST="127.0.0.1", ANALYTICS_MODE="demo",
        ANALYTICS_DIR=tmp, ACCOUNTS_DIR=tmp, TEMPLATES_DIR=tmp,
        ADMIN_TOKEN="flow-admin-token", ALLOWED_ORIGINS="*", GEMINI_API_KEY="",
        RATE_LIMIT="100000", FEEDBACK_RATE_LIMIT="100000", AUTH_RATE_LIMIT="1000",
    )
    proc = subprocess.Popen(["node", "server.js"], cwd=ROOT, env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.time() + 15
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{BASE}/health", timeout=2) as r:
                if r.status == 200:
                    return proc
        except Exception:
            time.sleep(0.1)
    proc.kill()
    raise RuntimeError("server did not start")


def main():
    tmp = tempfile.mkdtemp(prefix="flow-")
    proc = start_server(tmp)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": 1280, "height": 900}, base_url=BASE)
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))

            # 1. Public marketing page.
            page.goto("/", wait_until="networkidle")
            check("marketing hero renders", page.locator("h1").first.is_visible())

            # 2. Marketing -> pricing.
            page.click('main a[href="/pricing"]')
            page.wait_for_url("**/pricing", timeout=8000)
            check("pricing reached from marketing", "/pricing" in page.url)

            # 3. Pricing -> signup.
            page.click('main a[href="/signup"]')
            page.wait_for_url("**/signup", timeout=8000)
            check("signup reached from pricing", "/signup" in page.url)

            # 4. Signup -> new overview.
            page.fill("#email", "flow@example.com")
            page.fill("#password", "password123")
            page.click("#submit")
            page.wait_for_url("**/dashboard/overview", timeout=10000)
            check("signup lands on the new overview", "/dashboard/overview" in page.url)
            cta = page.locator('a.ui-btn--primary[href="/dashboard/studio"]').first
            cta_color = cta.evaluate("el => getComputedStyle(el).color")
            cta_bg = cta.evaluate("el => getComputedStyle(el).backgroundColor")
            check("primary anchor button is visible at rest",
                  cta_color in ("rgb(255, 255, 255)", "rgb(255, 255, 255)") and cta_bg not in ("rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"),
                  f"{cta_color} on {cta_bg}")

            # 5. Blocked until subscribed, then demo-subscribe (settings section).
            page.goto("/dashboard/studio?section=settings", wait_until="networkidle")
            page.wait_for_selector("#sub-renew", timeout=10000)
            check("dashboard blocked before subscription", "blocked" in page.inner_text("#sub-state").lower())
            page.click("#sub-renew")
            page.wait_for_selector("#sub-cancel", timeout=10000)
            check("demo subscribe activates access", "active" in page.inner_text("#sub-state").lower())

            # 6. Create a widget in settings.
            page.goto("/dashboard/settings", wait_until="networkidle")
            page.fill("#w-name", "Primary flow widget")
            page.click("#widget-form button[type=submit]")
            page.wait_for_selector("#widget-result:not(.hidden)", timeout=10000)
            check("widget created", "Widget id:" in page.inner_text("#widget-result"))

            # 7. Customize + save in the Studio.
            page.goto("/dashboard/studio", wait_until="networkidle")
            page.wait_for_function("() => document.getElementById('studio-frame').getAttribute('src') && document.getElementById('studio-frame').getAttribute('src').indexOf('preview') !== -1", timeout=10000)
            page.fill("#greeting", "Flow greeting")
            page.click("#studio-save")
            page.wait_for_function("() => document.getElementById('studio-status').getAttribute('data-state') === 'saved'", timeout=10000)
            check("studio saves customization", True)

            # 8. Analytics page renders real (empty) data, never an endless spinner.
            page.goto("/dashboard/analytics", wait_until="networkidle")
            page.wait_for_selector("#cards .card", timeout=10000)
            check("analytics cards render", page.locator("#cards .card").count() >= 8)
            page.wait_for_selector("#pages li", timeout=10000)
            check("active pages panel resolves", page.locator("#pages li").count() >= 1)

            check("no page errors across the flow", not errors, "; ".join(errors)[:200])
            browser.close()
    finally:
        proc.kill()

    print(f"\n{results['pass']} passed, {results['fail']} failed")
    sys.exit(0 if results["fail"] == 0 else 1)


if __name__ == "__main__":
    main()
