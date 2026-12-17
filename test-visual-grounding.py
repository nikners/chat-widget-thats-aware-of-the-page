"""Offline Playwright checks for visual grounding + the co-browsing pointer.

No model calls: /api/chat is intercepted and answered with a fixed reply that
quotes a sentence verbatim from the page, and /api/suggest is stubbed empty.

Run: python test-visual-grounding.py   (servers: node server.js + node demo-server.js)
"""
import json
import os
import re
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
captured = {}
SENTENCE = "Battery life: 40 hours with ANC on, 60 hours with ANC off"


def check(label, ok, detail=""):
    if ok:
        results["pass"] += 1
        print(f"  ok   {label}")
    else:
        results["fail"] += 1
        print(f"  FAIL {label}  {detail}")


def sr(page, expr):
    return page.evaluate(
        "() => { const s = document.getElementById('ai-chat-widget-root').shadowRoot; return (%s); }" % expr
    )


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))

        def handle_chat(route):
            captured["body"] = json.loads(route.request.post_data or "{}")
            route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"reply": f'The key detail is: "{SENTENCE}" That is what the page says.', "mode": "ai"}),
            )

        page.route("**/api/chat", handle_chat)
        page.route("**/api/suggest", lambda r: r.fulfill(status=200, content_type="application/json", body='{"suggestions":[]}'))
        page.goto(f"{DEMO}/product.html", wait_until="networkidle")
        page.wait_for_function("() => !!window.PageAwareWidget")
        page.evaluate("() => window.PageAwareWidget.open()")
        page.wait_for_timeout(400)

        # Toggle on: overlay appears, aria-pressed flips.
        check("toggle present, off", sr(page, "s.querySelector('.pw-askbtn').getAttribute('aria-pressed')") == "false")
        page.evaluate("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelector('.pw-askbtn').click()")
        page.wait_for_timeout(300)
        check("toggle on", sr(page, "s.querySelector('.pw-askbtn').getAttribute('aria-pressed')") == "true")
        check("overlay root added", page.evaluate("() => !!document.getElementById('ai-chat-widget-overlay')"))

        # Hover a paragraph: outline tracks it.
        box = page.evaluate("""() => {
            const ps = [...document.querySelectorAll('p,li')];
            const el = ps.find(e => e.textContent.includes('Battery life: 40 hours')) || ps[0];
            el.scrollIntoView({block:'center'});
            const r = el.getBoundingClientRect();
            return {x: r.left + Math.min(40, r.width/2), y: r.top + r.height/2, w: r.width};
        }""")
        page.mouse.move(box["x"], box["y"])
        page.wait_for_timeout(400)
        outline_w = page.evaluate("() => document.querySelector('#ai-chat-widget-overlay .pw-vg-inner').getBoundingClientRect().width")
        check("hover outline tracks paragraph", outline_w > box["w"] * 0.5, f"{outline_w} vs {box['w']}")

        # Click selects: chip appears, overlay removed, mode off.
        page.mouse.click(box["x"], box["y"])
        page.wait_for_timeout(300)
        chip = sr(page, "({hidden: s.querySelector('.pw-selected').hidden, text: s.querySelector('.pw-selected-text').textContent})")
        check("click selects, chip shows About:", not chip["hidden"] and chip["text"].startswith("About:"), str(chip))
        check("overlay removed after selection", page.evaluate("() => !document.getElementById('ai-chat-widget-overlay')"))
        check("mode off after selection", sr(page, "s.querySelector('.pw-askbtn').getAttribute('aria-pressed')") == "false")

        # Chip is removable.
        page.evaluate("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelector('.pw-selected-remove').click()")
        page.wait_for_timeout(150)
        check("chip removable", sr(page, "s.querySelector('.pw-selected').hidden") is True)

        # Esc cancels the mode and removes the overlay (panel stays open).
        page.evaluate("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelector('.pw-askbtn').click()")
        page.wait_for_timeout(200)
        page.keyboard.press("Escape")
        page.wait_for_timeout(200)
        check("Esc cancels highlight", sr(page, "s.querySelector('.pw-askbtn').getAttribute('aria-pressed')") == "false"
              and page.evaluate("() => !document.getElementById('ai-chat-widget-overlay')"))
        check("Esc kept panel open", sr(page, "s.querySelector('.pw-panel').classList.contains('open')") is True)

        # Keyboard path: toggle on, Tab to move, Enter to select.
        page.evaluate("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelector('.pw-askbtn').click()")
        page.wait_for_timeout(200)
        page.keyboard.press("Tab")
        page.wait_for_timeout(250)
        check("Tab outlines a candidate", page.evaluate("() => { const b = document.querySelector('#ai-chat-widget-overlay'); return b && getComputedStyle(b.querySelector('.pw-vg-inner')).borderTopWidth !== '0px'; }"))
        page.keyboard.press("Enter")
        page.wait_for_timeout(300)
        check("Enter selects via keyboard", sr(page, "!s.querySelector('.pw-selected').hidden") is True)

        # Send: selectedText rides along as pageContext.selectedText and clears.
        # (re-select the battery paragraph by mouse so the text is known)
        page.evaluate("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelector('.pw-selected-remove').click()")
        page.evaluate("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelector('.pw-askbtn').click()")
        page.wait_for_timeout(200)
        box2 = page.evaluate("""() => {
            const ps = [...document.querySelectorAll('p,li')];
            const el = ps.find(e => e.textContent.includes('Battery life: 40 hours'));
            el.scrollIntoView({block:'center'});
            const r = el.getBoundingClientRect();
            return {x: r.left + Math.min(40, r.width/2), y: r.top + r.height/2};
        }""")
        page.mouse.click(box2["x"], box2["y"])
        page.wait_for_timeout(200)
        page.evaluate("""() => {
            const s = document.getElementById('ai-chat-widget-root').shadowRoot;
            s.querySelector('textarea').value = 'How long does the battery last?';
            s.querySelector('.pw-send').click();
        }""")
        page.wait_for_function("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-showme').length > 0", timeout=10000)
        sent = captured.get("body", {}).get("pageContext", {}).get("selectedText", "")
        check("selectedText sent with message", SENTENCE.split('.')[0] in sent, sent[:120])
        check("chip cleared after send", sr(page, "s.querySelector('.pw-selected').hidden") is True)

        # Show me: scrolls, moves pointer there, pulses, fades+removes.
        page.evaluate("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelector('.pw-showme').click()")
        page.wait_for_timeout(1500)
        ptr = page.evaluate("""() => {
            const o = document.getElementById('ai-chat-widget-overlay');
            if (!o) return null;
            const label = o.querySelector('span');
            const el = [...document.querySelectorAll('p,li')].find(e => e.textContent.includes('Battery life: 40 hours'));
            const r = el.getBoundingClientRect();
            const b = o.querySelector('.pw-vg-inner').getBoundingClientRect();
            const cand = [...document.querySelectorAll('body *')].filter(e => { if (e.closest && e.closest('#ai-chat-widget-overlay')) return false; const q = e.getBoundingClientRect(); const bcx = b.left + b.width/2, bcy = b.top + b.height/2; return Math.abs((q.left+q.width/2)-bcx)<40 && Math.abs((q.top+q.height/2)-bcy)<40 && q.width > b.width*0.85 && q.width < b.width*1.18; }).map(e => e.tagName + '.' + (typeof e.className === 'string' ? e.className : '') + ' #' + (e.id || ''));
            return {cand, label: label.textContent, pe: getComputedStyle(o).pointerEvents,
                    aria: o.getAttribute('aria-hidden'),
                    overlap: Math.abs(b.top - r.top) < 60 && Math.abs(b.left - r.left) < 60,
                    inView: r.bottom > 0 && r.top < innerHeight, bTop: b.top, rTop: r.top, bLeft: b.left, rLeft: r.left, bW: b.width, rW: r.width};
        }""")
        check("Show me pointer at matched element", bool(ptr) and ptr["overlap"] and ptr["inView"], str(ptr))
        check("pointer labelled, inert, aria-hidden", bool(ptr) and ptr["label"] == "This part" and ptr["pe"] == "none" and ptr["aria"] == "true", str(ptr))
        page.wait_for_timeout(3200)
        check("pointer fades and overlay is cleaned up", page.evaluate("() => !document.getElementById('ai-chat-widget-overlay')"))

        # Panel close removes the overlay mid-highlight.
        page.evaluate("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelector('.pw-askbtn').click()")
        page.wait_for_timeout(200)
        page.evaluate("() => window.PageAwareWidget.close()")
        page.wait_for_timeout(200)
        check("panel close removes overlay", page.evaluate("() => !document.getElementById('ai-chat-widget-overlay')"))

        # Reduced motion: static pointer, no transition/pulse.
        page.emulate_media(reduced_motion="reduce")
        page.evaluate("() => window.PageAwareWidget.open()")
        page.wait_for_timeout(300)
        before = page.evaluate("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-showme').length")
        page.evaluate("""() => {
            const s = document.getElementById('ai-chat-widget-root').shadowRoot;
            s.querySelector('textarea').value = 'Battery again?';
            s.querySelector('.pw-send').click();
        }""")
        page.wait_for_function(f"() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-showme').length > {before}", timeout=10000)
        page.evaluate("() => document.getElementById('ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-showme')[document.getElementById('ai-chat-widget-root').shadowRoot.querySelectorAll('.pw-showme').length - 1].click()")
        page.wait_for_timeout(400)
        rm = page.evaluate("""() => {
            const o = document.getElementById('ai-chat-widget-overlay');
            if (!o) return null;
            const cs = getComputedStyle(o.querySelector('.pw-vg-inner').parentNode);
            return {dur: cs.transitionDuration, pulsing: o.querySelector('.pw-vg-inner').classList.contains('pw-vg-pulsing')};
        }""")
        check("reduced motion: static pointer (no transition/pulse)", bool(rm) and rm["dur"] in ("0s", "0s, 0s") and rm["pulsing"] is False, str(rm))
        page.wait_for_timeout(3000)
        check("reduced motion: overlay cleaned up", page.evaluate("() => !document.getElementById('ai-chat-widget-overlay')"))

        check("no console errors", not errors, "; ".join(errors[:4]))
        browser.close()

    print(f"\n{results['pass']} passed, {results['fail']} failed")
    sys.exit(1 if results["fail"] else 0)


if __name__ == "__main__":
    main()
