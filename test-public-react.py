"""Focused browser checks for the React public pages.

Spawns its own isolated backend (temp data dirs) and drives the public routes:
  /  /marketing  /pricing  /login  /signup
Covers: routes served from the committed React build, same-origin assets only,
auth redirects + inline errors, responsive overflow, axe contrast, reduced motion.

Run: python test-public-react.py
Requires: Playwright (python -m playwright install chromium).
"""
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get("TEST_PUBLIC_PORT", "3671"))
BASE = f"http://127.0.0.1:{PORT}"
AXE = "https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.10.2/axe.min.js"
ROOT = os.path.dirname(os.path.abspath(__file__))

results = {"pass": 0, "fail": 0}
skipped = 0


def check(label, ok, detail=""):
    if ok:
        results["pass"] += 1
        print(f"  ok   {label}")
    else:
        results["fail"] += 1
        print(f"  FAIL {label}  {detail}")


def skip(label, reason):
    global skipped
    skipped += 1
    print(f"  SKIP {label} ({reason})")


def start_server(tmp):
    env = dict(
        os.environ,
        PORT=str(PORT), HOST="127.0.0.1", ANALYTICS_MODE="demo",
        ANALYTICS_DIR=tmp, ACCOUNTS_DIR=tmp, TEMPLATES_DIR=tmp,
        ADMIN_TOKEN="public-test-token", ALLOWED_ORIGINS="*", GEMINI_API_KEY="",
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


def axe_serious(page):
    try:
        page.add_script_tag(url=AXE)
    except Exception:
        return None
    return page.evaluate(
        "async () => { const r = await axe.run(document, {resultTypes:['violations']});"
        " return r.violations.filter(v => ['serious','critical'].includes(v.impact)).map(v => v.id); }"
    )


def main():
    tmp = tempfile.mkdtemp(prefix="public-react-")
    proc = start_server(tmp)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            for label, width, height in [("desktop", 1440, 900), ("mobile", 390, 844)]:
                ctx = browser.new_context(viewport={"width": width, "height": height}, base_url=BASE)
                page = ctx.new_page()
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                for route in ["/", "/marketing", "/pricing", "/login", "/signup"]:
                    resp = page.goto(route, wait_until="networkidle")
                    check(f"{label} {route} returns 200", resp is not None and resp.status == 200,
                          str(resp.status if resp else None))
                    check(f"{label} {route} React mounted", page.locator("#root .ui-shell").count() == 1)
                    # Let entrance animations settle: axe flags text mid-fade as
                    # low contrast, which is a timing artifact, not a real issue.
                    page.wait_for_timeout(1200)
                    overflow = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
                    check(f"{label} {route} no horizontal overflow", overflow <= 1, f"overflow={overflow}")
                    same_origin = page.evaluate(
                        "() => [...document.querySelectorAll('script[src],link[rel=stylesheet]')]"
                        ".every(e => (e.src || e.href).startsWith(location.origin))"
                    )
                    check(f"{label} {route} assets same-origin only", same_origin)
                    violations = axe_serious(page)
                    if violations is None:
                        skip(f"{label} {route} axe", "axe-core unavailable")
                    else:
                        check(f"{label} {route} axe serious/critical", len(violations) == 0, str(violations))
                check(f"{label} no page errors", not errors, "; ".join(errors)[:200])
                if label == "desktop":
                    page.goto("/", wait_until="networkidle")
                    check("hero headline", "Answers about the page" in page.inner_text("h1"))
                    check("product showcase present", page.locator(".land-showcase").count() == 1)
                    page.locator("#faq details summary").first.click()
                    check("FAQ expands", page.locator("#faq details").first.get_attribute("open") is not None)
                    cfg = page.evaluate("() => window.__APP_CONFIG__")
                    check("demo URL injected by server", "product.html" in cfg["demoUrl"] and not cfg["demoUrl"].startswith("__"), str(cfg))
                ctx.close()

            # Auth redirects + error states.
            ctx = browser.new_context(viewport={"width": 1200, "height": 900}, base_url=BASE)
            page = ctx.new_page()
            page.goto("/signup", wait_until="networkidle")
            page.fill("#email", "public@example.com")
            page.fill("#password", "password123")
            page.click("#submit")
            page.wait_for_url("**/dashboard/overview", timeout=10000)
            check("signup redirects to the new overview", "/dashboard/overview" in page.url)
            page.goto("/login", wait_until="networkidle")
            page.fill("#email", "public@example.com")
            page.fill("#password", "wrongpassword")
            page.click("#submit")
            page.wait_for_selector("#error:not(.hidden)", timeout=8000)
            check("bad login shows inline error", "Invalid email or password" in page.inner_text("#error"))
            page.fill("#password", "password123")
            page.click("#submit")
            page.wait_for_url("**/dashboard/overview", timeout=10000)
            check("login redirects to the new overview", "/dashboard/overview" in page.url)
            ctx.close()

            # Reduced motion: content must not stay hidden.
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, base_url=BASE, reduced_motion="reduce")
            page = ctx.new_page()
            page.goto("/", wait_until="networkidle")
            hidden = page.evaluate("() => [...document.querySelectorAll('[data-reveal]')].filter(e => getComputedStyle(e).opacity === '0').length")
            check("reduced motion keeps content visible", hidden == 0, f"hidden={hidden}")
            ctx.close()
            browser.close()
    finally:
        proc.kill()

    print(f"\n{results['pass']} passed, {results['fail']} failed, {skipped} skipped")
    sys.exit(0 if results["fail"] == 0 else 1)


if __name__ == "__main__":
    main()
