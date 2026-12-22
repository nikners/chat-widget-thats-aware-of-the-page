"""Focused checks for the Widget Studio (/dashboard/studio).

Covers: subscription gating, section switching, shared draft state,
iframe preview reload on draft change, save + reset, responsive overflow, axe.
Spawns its own isolated backend; no real API key.

Run: python test-studio.py
"""
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

from playwright.sync_api import sync_playwright

PORT = int(os.environ.get("TEST_STUDIO_PORT", "3721"))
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
        os.environ, PORT=str(PORT), HOST="127.0.0.1", ANALYTICS_MODE="demo",
        ANALYTICS_DIR=tmp, ACCOUNTS_DIR=tmp, TEMPLATES_DIR=tmp,
        ADMIN_TOKEN="studio-test-token", ALLOWED_ORIGINS="*", GEMINI_API_KEY="",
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
    tmp = tempfile.mkdtemp(prefix="studio-")
    proc = start_server(tmp)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = browser.new_context(viewport={"width": 1440, "height": 950}, base_url=BASE)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))

            anon = page.goto("/dashboard/studio", wait_until="domcontentloaded")
            check("studio gated when signed out", anon is not None and anon.status == 401)

            page.goto("/signup", wait_until="networkidle")
            page.fill("#email", "studio@example.com")
            page.fill("#password", "password123")
            page.click("#submit")
            page.wait_for_url("**/dashboard", timeout=10000)

            # No subscription yet: blocked state.
            page.goto("/dashboard/studio", wait_until="networkidle")
            page.wait_for_selector("#studio-blocked:not(.hidden)", timeout=8000)
            check("blocked state without subscription", "Subscription required" in page.inner_text("#studio-blocked"))
            check("blocked preview state", page.get_attribute("#preview-state", "data-state") == "blocked",
                  page.get_attribute("#preview-state", "data-state"))

            me = page.request.get("/api/me").json()
            page.request.post("/api/checkout", data={}, headers={"X-CSRF-Token": me["csrf"]})

            # No widget yet: the Studio shows an in-editor setup panel.
            page.goto("/dashboard/studio", wait_until="networkidle")
            page.wait_for_selector("#studio-no-widget:not(.hidden)", timeout=8000)
            check("setup panel shown with no widget",
                  page.is_visible("#new-widget-name") and page.is_visible("#new-widget-origins"))
            page.fill("#new-widget-name", "Created in studio")
            page.fill("#new-widget-origins", "https://example.com")
            page.click("#new-widget-submit")
            page.wait_for_function(
                "() => { const s = document.getElementById('studio-widget'); return s && s.options.length && "
                "s.options[s.selectedIndex].textContent.indexOf('Created in studio') !== -1; }", timeout=10000)
            check("created widget auto-selected", True)
            check("setup panel hidden after creation", page.is_hidden("#studio-no-widget"))
            snippet = page.inner_text("#studio-snippet")
            check("snippet updated after creation", 'data-widget-id="w_' in snippet and "ROTATE_TO_GET_KEY" not in snippet, snippet[:120])

            page.wait_for_selector("#studio-frame[src*='/dashboard/studio/preview']", timeout=10000)
            check("preview iframe loads the widget host", "/dashboard/studio/preview" in page.get_attribute("#studio-frame", "src"))
            frame = page.frame_locator("#studio-frame")
            frame.locator("#ai-chat-widget-root").wait_for(timeout=10000)
            check("real widget mounts in the preview", frame.locator("#ai-chat-widget-root").count() == 1)
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
            check("ready preview state reported by host", True)
            check("saved-config chrome at rest", page.get_attribute("#preview-mode", "data-mode") == "saved")

            # Section switching.
            sections = ["appearance", "position", "theme", "colours", "templates", "layouts", "library", "analytics", "settings", "text"]
            switched = True
            for name in sections:
                page.click(f"#tab-{name}")
                if page.get_attribute(f"#tab-{name}", "aria-selected") != "true":
                    switched = False
                if page.locator(f"#pane-{name}").is_hidden():
                    switched = False
            check("all sections switch in place", switched)

            # Shared draft persists across section switches.
            page.fill("#greeting", "Draft greeting 42")
            page.click("#tab-appearance")
            page.click("#tab-text")
            check("draft survives section switch", page.input_value("#greeting") == "Draft greeting 42")

            # Preview reloads (debounced) when the draft changes.
            before = page.get_attribute("#studio-frame", "src")
            page.fill("#greeting", "Preview reload check")
            check("draft chrome after edit", page.get_attribute("#preview-mode", "data-mode") == "draft")
            try:
                page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'loading'", timeout=3000)
                check("loading state while preview reloads", True)
            except Exception:
                check("loading state while preview reloads", False, "loading state not observed")
            page.wait_for_function(
                "(old) => { const src = document.getElementById('studio-frame').getAttribute('src') || ''; "
                "const decoded = decodeURIComponent(src.replace(/\\+/g, ' ')); "
                "return src !== old && decoded.indexOf('Preview reload check') !== -1; }",
                arg=before, timeout=5000,
            )
            check("preview reloads with the draft", True)

            # Save + reload persists.
            page.click("#studio-save")
            page.wait_for_function("() => document.getElementById('studio-status').getAttribute('data-state') === 'saved'", timeout=8000)
            check("saved-config chrome after save", page.get_attribute("#preview-mode", "data-mode") == "saved")
            page.reload(wait_until="networkidle")
            page.wait_for_selector("#studio-frame[src*='/dashboard/studio/preview']", timeout=10000)
            check("widget persists after reload", "Created in studio" in page.inner_text("#studio-widget"))
            check("saved draft persists after reload", page.input_value("#greeting") == "Preview reload check")
            check("snippet after reload uses the placeholder key", "ROTATE_TO_GET_KEY" in page.inner_text("#studio-snippet"))

            # Reset restores the saved value.
            page.fill("#greeting", "Unsaved change")
            page.click("#studio-reset")
            check("reset restores saved value", page.input_value("#greeting") == "Preview reload check")

            # Error state: the host reports failure via postMessage.
            preview_frame = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
            preview_frame.evaluate("() => window.parent.postMessage({ type: 'pw-preview', state: 'error', detail: 'forced' }, window.location.origin)")
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'error'", timeout=5000)
            check("error preview state handled", True)
            page.fill("#greeting", "Recovered preview")
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
            check("preview recovers to ready", True)

            # Device toggle.
            page.click("#preview-mobile")
            check("mobile toggle pressed", page.get_attribute("#preview-mobile", "aria-pressed") == "true")
            width = page.eval_on_selector("#studio-frame", "el => el.getBoundingClientRect().width")
            check("mobile preview width constrained", 300 <= width <= 400, f"width={width}")
            page.click("#preview-desktop")

            # Responsive + accessibility.
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(400)
            overflow = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            check("mobile no horizontal overflow", overflow <= 1, f"overflow={overflow}")
            page.set_viewport_size({"width": 1440, "height": 950})
            try:
                page.add_script_tag(url=AXE)
                axe = page.evaluate("async () => { const r = await axe.run(document, {resultTypes:['violations']}); return r.violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>v.id + ': ' + v.nodes.map(n => n.html.slice(0, 100)).join(' | ')); }")
                check("axe serious/critical", len(axe) == 0, str(axe))
            except Exception as e:
                skip("axe", f"axe-core unavailable: {e}")

            check("no page errors", not errors, "; ".join(errors)[:200])

            # The iframe is the only host-page addition; it is removed on unload.
            page.evaluate("() => window.dispatchEvent(new Event('pagehide'))")
            check("preview iframe removed on pagehide", page.locator("#studio-frame").count() == 0)
            browser.close()
    finally:
        proc.kill()

    print(f"\n{results['pass']} passed, {results['fail']} failed, {skipped} skipped")
    sys.exit(0 if results["fail"] == 0 else 1)


if __name__ == "__main__":
    main()
