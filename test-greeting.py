"""Offline Playwright checks for greeting rotation.

No model calls: /api/suggest is stubbed empty, so the rotation can be observed
through the first assistant bubble of a fresh conversation.

Run: python test-greeting.py   (servers: node server.js + node demo-server.js)
"""
import os
import sys

from playwright.sync_api import sync_playwright

env = {}
env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
if os.path.exists(env_path):
    for line in open(env_path):
        if "=" in line and not line.startswith("#"):
            k, v = line.strip().split("=", 1)
            env[k] = v
DEMO = os.environ.get("TEST_DEMO", f"http://127.0.0.1:{env.get('DEMO_PORT', '8180')}")

POOL = "Alpha greeting|Beta greeting|Gamma greeting|Delta greeting"
OVERRIDE = "Custom greeting for this host"
FALLBACK = "Hi! I can see this page, so ask me anything about it."

results = {"pass": 0, "fail": 0}


def check(label, ok, detail=""):
    if ok:
        results["pass"] += 1
        print(f"  ok   {label}")
    else:
        results["fail"] += 1
        print(f"  FAIL {label}  {detail}")


def first_bot_text(page):
    return page.evaluate(
        "() => { const sr = document.getElementById('ai-chat-widget-root').shadowRoot;"
        " const b = sr.querySelectorAll('.pw-msg.bot');"
        " return b.length ? b[0].textContent : null; }"
    )


def open_fresh(page, greeting=None, greetings=None):
    """Reload with an empty session and return the greeting actually shown."""
    page.goto(f"{DEMO}/product.html", wait_until="networkidle")
    page.wait_for_function("() => !!window.PageAwareWidget")
    if greeting is not None or greetings is not None:
        page.evaluate(
            """([g, gr] ) => {
                const w = window.PageAwareWidget;
                if (gr !== null) w.config.greetings = gr.split('|');
                if (g !== null) w.config.greeting = g;
            }""",
            [greeting, greetings],
        )
    page.evaluate("() => { try { sessionStorage.clear(); } catch (e) {} window.PageAwareWidget.open(); }")
    page.wait_for_timeout(500)
    return first_bot_text(page)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        page.route("**/api/suggest", lambda r: r.fulfill(status=200, content_type="application/json", body='{"suggestions":[]}'))
        page.route("**/api/chat", lambda r: r.fulfill(status=200, content_type="application/json",
                                                      body='{"reply":"ok","mode":"ai"}'))

        page.goto(f"{DEMO}/product.html", wait_until="networkidle")
        page.wait_for_function("() => !!window.PageAwareWidget")

        # Default config: no data-greetings, so the historical single greeting.
        shown = open_fresh(page)
        check("default greeting unchanged", shown == FALLBACK, repr(shown))

        # Pool set: opens rotate through it.
        seen = set()
        for _ in range(12):
            text = open_fresh(page, greetings=POOL)
            seen.add(text)
        check("rotation draws from the pool", seen and seen.issubset(set(POOL.split("|"))), str(seen))
        check("rotation produces more than one greeting", len(seen) > 1, f"saw {len(seen)}: {seen}")

        # Consecutive opens within one page lifetime never immediately repeat.
        page.goto(f"{DEMO}/product.html", wait_until="networkidle")
        page.wait_for_function("() => !!window.PageAwareWidget")
        page.evaluate("""(g) => { window.PageAwareWidget.config.greetings = g.split('|'); }""", POOL)
        page.evaluate("() => { try { sessionStorage.clear(); } catch (e) {} }")
        seen_session = []
        for _ in range(4):
            page.evaluate("() => { try { sessionStorage.clear(); } catch (e) {} window.PageAwareWidget.open(); }")
            page.wait_for_timeout(350)
            shown = first_bot_text(page)
            seen_session.append(shown)
            page.evaluate("() => window.PageAwareWidget.close()")
            page.wait_for_timeout(150)
        check("in-session opens never immediately repeat",
              all(a != b for a, b in zip(seen_session, seen_session[1:])), str(seen_session))
        check("in-session opens draw from the pool", set(seen_session).issubset(set(POOL.split("|"))), str(seen_session))

        # Single greeting (no pool) still wins: the data-greeting override.
        shown = open_fresh(page, greeting=OVERRIDE, greetings="")
        check("data-greeting override respected", OVERRIDE in shown, repr(shown))

        # History present: the opener stays whatever was already in the log.
        page.goto(f"{DEMO}/product.html", wait_until="networkidle")
        page.wait_for_function("() => !!window.PageAwareWidget")
        page.evaluate("""(g) => {
            const w = window.PageAwareWidget;
            w.config.greetings = null;
            w.config.greeting = g;
        }""", FALLBACK)
        page.evaluate("() => { try { sessionStorage.clear(); } catch (e) {} window.PageAwareWidget.open(); }")
        page.wait_for_timeout(400)
        page.evaluate("""() => {
            const sr = document.getElementById('ai-chat-widget-root').shadowRoot;
            sr.querySelector('textarea').value = 'What is the price?';
            sr.querySelector('.pw-send').click();
        }""")
        page.wait_for_function(
            "() => !document.querySelector('#ai-chat-widget-root').shadowRoot.querySelector('.pw-send').disabled",
            timeout=15000)
        # History exists: reopening must not inject a new greeting.
        # (The greeting is not persisted into history, so the log is exactly
        # the user question and the reply; a pool greeting must never appear.)
        page.evaluate("""(g) => { const w = window.PageAwareWidget; w.config.greetings = g.split('|'); }""", POOL)
        page.evaluate("() => window.PageAwareWidget.close()")
        page.wait_for_timeout(200)
        page.evaluate("() => window.PageAwareWidget.open()")
        page.wait_for_timeout(400)
        after = page.evaluate(
            "() => [...document.getElementById('ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-msg')].map(b => b.textContent)")
        check("reopen with history adds no greeting",
              not [t for t in after if t in set(POOL.split('|'))] and after[0] == 'What is the price?',
              str(after))

        check("no console errors", not errors, "; ".join(errors[:4]))
        browser.close()

    print(f"\n{results['pass']} passed, {results['fail']} failed")
    sys.exit(1 if results["fail"] else 0)


if __name__ == "__main__":
    main()