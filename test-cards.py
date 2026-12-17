"""Offline Playwright checks for generated widget cards.

No model calls: /api/chat is intercepted and answered per-question with a
fixed reply (card fences included), /api/suggest is stubbed empty.

Run: python test-cards.py   (servers: node server.js + node demo-server.js)
"""
import json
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

results = {"pass": 0, "fail": 0}


def check(label, ok, detail=""):
    if ok:
        results["pass"] += 1
        print(f"  ok   {label}")
    else:
        results["fail"] += 1
        print(f"  FAIL {label}  {detail}")


def fence(obj):
    return "```widget-card\n" + json.dumps(obj) + "\n```"


REPLIES = {
    "compare": "Here is how they stack up.\n\n" + fence({
        "type": "comparison", "title": "Pick one",
        "columns": ["Item", "Price", "Notes"],
        "rows": [["Aura Pro", "$249.99", "Flagship"], ["Buds Lite", "$79.99", "Basic"], ["Speaker Max", "$129.99", "Loud"]],
    }),
    "flashcards": "Key terms:\n\n" + fence({
        "type": "flashcards", "title": "Key terms",
        "cards": [{"front": "ANC", "back": "Active noise cancellation"},
                  {"front": "IPX4", "back": "Water resistant"}],
    }),
    "timeline": fence({
        "type": "timeline", "title": "History",
        "events": [{"date": "2024", "label": "Launch", "detail": "First shipped"},
                   {"date": "2025", "label": "Refresh", "detail": "New shell"}],
    }),
    "prices": fence({
        "type": "price", "title": "Prices",
        "items": [{"name": "Aura Pro", "price": "$249.99"},
                  {"name": "Buds Lite", "price": "$79.99", "note": "on sale"},
                  {"name": "Speaker Max", "price": "$129.99"}],
    }),
    "broken": fence({"type": "price", "items": [{"name": "Oops"}]}) .replace('"Oops"', '"Oops",}') ,
    "double": fence({"type": "price", "title": "One", "items": [{"name": "A", "price": "$1"}]})
              + "\n" + fence({"type": "price", "title": "Two", "items": [{"name": "B", "price": "$2"}]}),
}


def handle_chat(route):
    body = json.loads(route.request.post_data or "{}")
    msg = (body.get("message") or "").lower()
    key = next((k for k in REPLIES if k in msg), None)
    reply = REPLIES[key] if key else "No card here, just text."
    route.fulfill(status=200, content_type="application/json",
                  body=json.dumps({"reply": reply, "mode": "ai"}))


def ask(page, question):
    page.evaluate("""(q) => {
        const s = document.getElementById('ai-chat-widget-root').shadowRoot;
        s.querySelector('textarea').value = q;
        s.querySelector('.pw-send').click();
    }""", question)
    page.wait_for_function(
        "() => !document.querySelector('#ai-chat-widget-root').shadowRoot.querySelector('.pw-send').disabled",
        timeout=15000)
    page.wait_for_timeout(250)


def last_card(page, sel):
    return page.locator(f"#ai-chat-widget-root >> .pw-msg.bot >> {sel}").last


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        page.route("**/api/chat", handle_chat)
        page.route("**/api/suggest", lambda r: r.fulfill(status=200, content_type="application/json", body='{"suggestions":[]}'))
        page.goto(f"{DEMO}/product.html", wait_until="networkidle")
        page.wait_for_function("() => !!window.PageAwareWidget")
        page.evaluate("() => window.PageAwareWidget.open()")
        page.wait_for_timeout(400)

        # Comparison: renders as a table; header button sorts numerically.
        ask(page, "compare the products")
        table = last_card(page, ".pw-card-comparison tbody")
        check("comparison card rendered", table.count() == 1 and table.is_visible())
        first_row = page.evaluate("""() => {
            const s = document.getElementById('ai-chat-widget-root').shadowRoot;
            const rows = s.querySelectorAll('.pw-card-comparison tbody tr');
            return rows.length ? rows[0].textContent : '';
        }""")
        check("comparison keeps model order initially", "Aura Pro" in first_row, first_row)
        page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelector('.pw-card-sort[data-col=\"1\"]').click()")
        page.wait_for_timeout(200)
        first_row = page.evaluate("""() => {
            const rows = document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-card-comparison tbody tr');
            return rows.length ? rows[0].textContent : '';
        }""")
        check("comparison sorts by price ascending", "$79.99" in first_row, first_row)

        # Flashcards: flip + keyboard + prev/next counter.
        ask(page, "flashcards please")
        card = last_card(page, ".pw-flashcard")
        check("flashcard deck rendered", card.count() >= 1)
        back_hidden = page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-flashcard')[0].querySelector('.pw-flash-back').hidden")
        check("flashcard back hidden initially", back_hidden is True)
        page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-flashcard')[0].click()")
        page.wait_for_timeout(200)
        flipped = page.evaluate("""() => {
            const b = document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-flashcard')[0];
            return {pressed: b.getAttribute('aria-pressed'), backHidden: b.querySelector('.pw-flash-back').hidden,
                    frontHidden: b.querySelector('.pw-flash-front').hidden};
        }""")
        check("flashcard flips on click", flipped["pressed"] == "true" and flipped["backHidden"] is False and flipped["frontHidden"] is True, str(flipped))
        page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelector('.pw-flash-next').click()")
        page.wait_for_timeout(200)
        counter = page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-flash-count')[0].textContent")
        check("flashcard next advances counter", counter.strip() == "2 / 2", counter)
        page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-flashcard')[1].focus()")
        page.keyboard.press("Enter")
        page.wait_for_timeout(200)
        kb_flip = page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-flashcard')[1].getAttribute('aria-pressed')")
        check("flashcard flips via keyboard", kb_flip == "true", kb_flip)

        # Timeline: expand one, opening another closes the first.
        ask(page, "show me the timeline")
        page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-tl-btn')[0].click()")
        page.wait_for_timeout(200)
        tl = page.evaluate("""() => {
            const s = document.querySelector('#ai-chat-widget-root').shadowRoot;
            const btns = s.querySelectorAll('.pw-tl-btn');
            return {exp: btns[0].getAttribute('aria-expanded'), hidden: btns[0].querySelector('.pw-tl-detail').hidden};
        }""")
        check("timeline event expands", tl["exp"] == "true" and tl["hidden"] is False, str(tl))
        page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-tl-btn')[1].click()")
        page.wait_for_timeout(200)
        tl2 = page.evaluate("""() => {
            const btns = document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-tl-btn');
            return {first: btns[0].getAttribute('aria-expanded'), second: btns[1].getAttribute('aria-expanded')};
        }""")
        check("timeline keeps one event open", tl2["first"] == "false" and tl2["second"] == "true", str(tl2))

        # Price tracker: sort lowest first; Lowest badge rides its row.
        ask(page, "show me prices")
        page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelector('.pw-price-sort').click()")
        page.wait_for_timeout(200)
        first_price = page.evaluate("""() => {
            const rows = document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-price-row');
            return rows.length ? rows[0].textContent : '';
        }""")
        check("price sorts lowest first", "Buds Lite" in first_price and "Lowest" in first_price, first_price)

        # Malformed card JSON degrades to visible code text, no card.
        ask(page, "broken please")
        broken = page.evaluate("""() => {
            const s = document.querySelector('#ai-chat-widget-root').shadowRoot;
            const bots = s.querySelectorAll('.pw-msg.bot');
            const last = bots[bots.length - 1];
            return {cards: last.querySelectorAll('.pw-card').length, text: last.textContent};
        }""")
        check("malformed card degrades without a card", broken["cards"] == 0 and "Oops" in broken["text"], str(broken)[:160])

        # Two card blocks in one reply: only the first becomes a card.
        ask(page, "double please")
        doubles = page.evaluate("""() => {
            const s = document.querySelector('#ai-chat-widget-root').shadowRoot;
            const bots = s.querySelectorAll('.pw-msg.bot');
            return bots[bots.length - 1].querySelectorAll('.pw-card').length;
        }""")
        check("only one card per reply renders", doubles == 1, str(doubles))

        # History restore: cards re-render and stay interactive after reload.
        page.reload(wait_until="networkidle")
        page.wait_for_function("() => !!window.PageAwareWidget")
        page.evaluate("() => window.PageAwareWidget.open()")
        page.wait_for_timeout(500)
        restored = page.evaluate("""() => {
            const s = document.querySelector('#ai-chat-widget-root').shadowRoot;
            const sort = s.querySelector('.pw-price-sort');
            return {cards: s.querySelectorAll('.pw-card').length, hasSort: !!sort};
        }""")
        check("cards restored from history", restored["cards"] >= 1 and restored["hasSort"], str(restored))
        page.evaluate("() => document.querySelector('#ai-chat-widget-root').shadowRoot.querySelector('.pw-price-sort').click()")
        page.wait_for_timeout(200)
        restored_first = page.evaluate("""() => {
            const rows = document.querySelector('#ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-price-row');
            return rows.length ? rows[0].textContent : '';
        }""")
        check("restored card still interactive", "Buds Lite" in restored_first, restored_first)

        check("no console errors", not errors, "; ".join(errors[:4]))
        browser.close()

    print(f"\n{results['pass']} passed, {results['fail']} failed")
    sys.exit(1 if results["fail"] else 0)


if __name__ == "__main__":
    main()
