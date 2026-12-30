"""Focused checks for the Widget Studio (/dashboard/studio).

Covers: subscription gating, section switching, shared draft state,
iframe preview reload on draft change, save + reset, responsive overflow, axe.
Spawns its own isolated backend; no real API key.

Run: python test-studio.py
"""
import json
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
        print(f"  FAIL {label}  {detail}".encode('ascii', 'replace').decode('ascii'))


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
            page.wait_for_function("() => window.location.pathname === '/dashboard/overview'", timeout=10000)

            # No subscription yet: blocked state.
            page.goto("/dashboard/studio", wait_until="networkidle")
            page.wait_for_selector("#studio-blocked:not(.hidden)", timeout=8000)
            check("blocked state without subscription", "Subscription required" in page.inner_text("#studio-blocked"))
            check("blocked preview state", page.get_attribute("#preview-state", "data-state") == "blocked",
                  page.get_attribute("#preview-state", "data-state"))
            page.goto("/dashboard/studio?section=pages", wait_until="networkidle")
            page.wait_for_selector("#ps-blocked:not(.hidden)", timeout=8000)
            check("page styles blocked without subscription", "Subscription required" in page.inner_text("#ps-blocked"))
            page.goto("/dashboard/studio", wait_until="networkidle")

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
            snippet = page.text_content("#studio-snippet")
            check("snippet updated after creation", '/widget/w_' in snippet and '/embed' in snippet, snippet[:120])
            wid1 = page.input_value("#studio-widget")
            mk = page.evaluate("""async () => {
              const me = await fetch('/api/me').then(function (r) { return r.json(); });
              const r = await fetch('/api/widgets', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrf }, body: JSON.stringify({ name: 'Studio second widget', allowedOrigins: [] }) });
              return r.json();
            }""")
            wid2 = mk["widget"]["id"]
            page.reload(wait_until="networkidle")
            page.wait_for_function("() => document.querySelectorAll('#studio-widget option').length >= 2", timeout=8000)
            page.select_option("#studio-widget", wid2)
            page.wait_for_function("(id) => (document.getElementById('studio-snippet').textContent||'').indexOf(id) !== -1", arg=wid2, timeout=8000)
            check("snippet follows selected widget", wid2 in (page.text_content("#studio-snippet") or ""))
            page.select_option("#studio-widget", wid1)
            page.wait_for_function("(id) => (document.getElementById('studio-snippet').textContent||'').indexOf(id) !== -1", arg=wid1, timeout=8000)

            page.wait_for_selector("#studio-frame[src*='/dashboard/studio/preview']", timeout=10000)
            check("preview iframe loads the widget host", "/dashboard/studio/preview" in page.get_attribute("#studio-frame", "src"))
            frame = page.frame_locator("#studio-frame")
            frame.locator("#ai-chat-widget-root").wait_for(timeout=10000)
            check("real widget mounts in the preview", frame.locator("#ai-chat-widget-root").count() == 1)
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
            check("ready preview state reported by host", True)
            check("saved-config chrome at rest", page.get_attribute("#preview-mode", "data-mode") == "saved")
            check("appearance defaults to system",
                  page.evaluate("() => { const r = document.querySelector('input[name=studio-theme]:checked'); return r && r.value; }") == "system")

            # Section switching.
            sections = ["appearance", "position", "templates", "layouts", "content"]
            switched = True
            for name in sections:
                page.click(f"a[href='/dashboard/studio?section={name}']")
                if page.get_attribute(f"a[href='/dashboard/studio?section={name}']", "aria-current") != "page":
                    switched = False
                if page.locator(f"#pane-{name}").is_hidden():
                    switched = False
            check("all sections switch in place", switched)

            # Settings is merged into the Studio as a section.
            page.click("a[href='/dashboard/studio?section=settings']")
            page.wait_for_selector("#widget-form", state="visible", timeout=8000)
            page.wait_for_function("() => (document.getElementById('sub-state')||{}).textContent && document.getElementById('sub-state').textContent.indexOf('Loading') === -1", timeout=8000)
            check("settings section renders inside the studio", page.is_visible("#widget-form") and page.is_visible("#sub-state"))
            page.click("a[href='/dashboard/studio?section=content']")

            # Deep links (the old routes redirect here with ?section=).
            page.goto("/dashboard/studio?section=library", wait_until="networkidle")
            page.wait_for_selector("a[href='/dashboard/studio?section=templates'][aria-current='page']", timeout=8000)
            check("library deep link opens colour templates", page.get_attribute("a[href='/dashboard/studio?section=templates']", "aria-current") == "page")
            page.goto("/dashboard/studio?section=layouts", wait_until="networkidle")
            page.wait_for_selector("#pane-layouts:not([hidden])", timeout=8000)
            check("layouts deep link opens layouts section", page.locator("#pane-layouts").is_visible())
            check("save bar hidden on layouts? editing sections show it", page.is_visible(".studio-bar"))
            page.click("a[href='/dashboard/studio?section=settings']")
            page.wait_for_timeout(300)
            check("save bar hidden on settings", page.locator(".studio-bar").is_hidden())
            check("preview hidden on settings", page.locator(".studio-preview").is_hidden())

            # In-app section switching is client-side and history-aware.
            page.goto("/dashboard/studio?section=content", wait_until="networkidle")
            page.click("a[href='/dashboard/studio?section=position']")
            page.wait_for_selector("#pane-position:not([hidden])", timeout=5000)
            check("sidebar switches sections without reload", page.url.endswith("section=position"), page.url)
            page.go_back()
            page.wait_for_timeout(300)
            check("browser back restores the previous section", page.locator("#pane-content").is_visible())
            page.goto("/dashboard/studio", wait_until="networkidle")
            page.wait_for_selector("#studio-frame[src*='/dashboard/studio/preview']", timeout=10000)

            # Installation tab is gone; embed copy actions live in the toolbar.
            check("installation nav removed", page.locator("a[href='/dashboard/studio?section=installation']").count() == 0)
            check("installation pane removed", page.locator("#pane-installation").count() == 0)
            check("copy buttons beside the widget dropdown", page.is_visible("#studio-widget") and page.is_visible("#copy-snippet") and page.is_visible("#copy-js-snippet"))

            # Shared draft persists across section switches.
            page.fill("#greeting", "Draft greeting 42")
            page.click("a[href='/dashboard/studio?section=appearance']")
            page.click("a[href='/dashboard/studio?section=content']")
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
            page.wait_for_function("() => (document.getElementById('studio-changed')||{}).textContent === ''", timeout=5000)
            check("unsaved indicator clears after save", (page.text_content("#studio-changed") or "") == "", page.text_content("#studio-changed"))
            page.reload(wait_until="networkidle")
            page.wait_for_selector("#studio-frame[src*='/dashboard/studio/preview']", timeout=10000)
            check("widget persists after reload", "Created in studio" in page.inner_text("#studio-widget"))
            check("saved draft persists after reload", page.input_value("#greeting") == "Preview reload check")
            check("snippet after reload uses the widget-specific embed URL", "/widget/" in (page.text_content("#studio-snippet") or "") and "/embed" in (page.text_content("#studio-snippet") or ""))

            # Reset restores the saved value.
            page.fill("#greeting", "Unsaved change")
            page.click("#studio-menu-btn")
            page.click("#studio-reset")
            check("reset restores built-in defaults", page.input_value("#greeting") == "", page.input_value("#greeting"))

            # Error state: the host reports failure via postMessage.
            preview_frame = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
            preview_frame.evaluate("() => window.parent.postMessage({ type: 'pw-preview', state: 'error', detail: 'forced' }, window.location.origin)")
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'error'", timeout=5000)
            check("error preview state handled", True)
            page.fill("#greeting", "Recovered preview")
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
            check("preview recovers to ready", True)

            # Position moves the actual widget in the preview.
            page.click("a[href='/dashboard/studio?section=position']")
            prev_src = page.get_attribute("#studio-frame", "src")
            page.click(".studio-corner .tl")
            page.wait_for_function("(old) => document.getElementById('studio-frame').getAttribute('src') !== old",
                                   arg=prev_src, timeout=5000)
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
            page.wait_for_timeout(300)
            pos_frame = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
            host_pos = pos_frame.evaluate("() => document.getElementById('ai-chat-widget-root').getAttribute('data-position')")
            check("position change moves the widget", host_pos == "top-left", host_pos)

            # Panel geometry for all four corners: correct side, below/above
            # the launcher without overlap, and inside the preview viewport.
            def panel_geom():
                fr = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
                fr.evaluate("() => { if (window.PageAwareWidget && window.PageAwareWidget.open) window.PageAwareWidget.open(); }")
                page.wait_for_timeout(400)
                return fr.evaluate("""() => {
                  const h = document.getElementById('ai-chat-widget-root');
                  const p = h.shadowRoot.querySelector('.pw-panel').getBoundingClientRect();
                  const l = h.shadowRoot.querySelector('.pw-launcher').getBoundingClientRect();
                  return { pos: h.getAttribute('data-position'),
                    pl: p.left, pr: p.right, pt: p.top, pb: p.bottom,
                    ll: l.left, lr: l.right, lt: l.top, lb: l.bottom,
                    iw: window.innerWidth, ih: window.innerHeight };
                }""")
            for label, posname in [(".studio-corner .br", "bottom-right"), (".studio-corner .bl", "bottom-left"),
                                   (".studio-corner .tl", "top-left"), (".studio-corner .tr", "top-right")]:
                prev_src = page.get_attribute("#studio-frame", "src")
                page.click(label)
                page.wait_for_function("(old) => document.getElementById('studio-frame').getAttribute('src') !== old",
                                       arg=prev_src, timeout=5000)
                page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
                g = panel_geom()
                inside = g["pl"] >= -1 and g["pr"] <= g["iw"] + 1 and g["pt"] >= -1 and g["pb"] <= g["ih"] + 1
                if posname == "bottom-right":
                    ok = g["pos"] == posname and abs(g["pr"] - g["lr"]) <= 2 and g["pb"] < g["lt"]
                elif posname == "bottom-left":
                    ok = g["pos"] == posname and abs(g["pl"] - g["ll"]) <= 2 and g["pb"] < g["lt"]
                elif posname == "top-left":
                    ok = g["pos"] == posname and abs(g["pl"] - g["ll"]) <= 2 and g["pt"] > g["lb"]
                else:
                    ok = g["pos"] == posname and abs(g["pr"] - g["lr"]) <= 2 and g["pt"] > g["lb"]
                check(f"panel geometry {posname}", bool(ok and inside), str(g))

            # Direct launcher dragging in the preview (no pad).
            check("custom-position pad removed", page.locator("#pos-pad").count() == 0)
            fr = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
            def launcher_centre(frame):
                return frame.evaluate("""() => {
                  const h = document.getElementById('ai-chat-widget-root');
                  const l = h.shadowRoot.querySelector('.pw-launcher').getBoundingClientRect();
                  const fr = window.frameElement.getBoundingClientRect();
                  const sx = fr.width / window.innerWidth, sy = fr.height / window.innerHeight;
                  return { x: fr.left + (l.left + l.width / 2) * sx, y: fr.top + (l.top + l.height / 2) * sy };
                }""")
            c0 = launcher_centre(fr)
            cx, cy = c0["x"], c0["y"]
            page.mouse.move(cx, cy)
            page.mouse.down()
            page.mouse.move(cx - 160, cy - 120, steps=12)
            page.mouse.up()
            page.wait_for_function("() => { const s = document.getElementById('studio-frame').getAttribute('src') || ''; return s.indexOf('position=custom') !== -1 && s.indexOf('ox=') !== -1; }", timeout=8000)
            check("dragging preview launcher sets custom draft position", True)
            drag_snippet = page.input_value("#offset-x") or ""
            # Esc during a second drag restores the pre-drag position and
            # leaves the saved draft offsets untouched, overlay removed.
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
            page.wait_for_timeout(300)
            fr = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
            c1 = launcher_centre(fr)
            cx, cy = c1["x"], c1["y"]
            page.mouse.move(cx, cy)
            page.mouse.down()
            page.mouse.move(cx + 90, cy + 60, steps=8)
            page.keyboard.press("Escape")
            page.mouse.up()
            page.wait_for_timeout(400)
            check("drag cancel removes overlay", fr.evaluate("() => !document.querySelector('[data-pw-drag-overlay]')"))
            check("drag cancel leaves draft unchanged", (page.input_value("#offset-x") or "") == drag_snippet)

            # Template apply updates the shared draft + snippet, and shows state.
            page.click("a[href='/dashboard/studio?section=templates']")
            page.wait_for_selector("#pane-templates-body .studio-asset", timeout=8000)
            first = page.locator("#pane-templates-body .studio-asset").first
            tid = first.get_attribute("data-id")
            check("no Claim button on template cards", first.locator("[data-claim]").count() == 0)
            first.click()
            page.wait_for_selector("#asset-preview-bar:not(.hidden)", timeout=8000)
            check("card click previews template", "Previewing" in (page.text_content("#asset-preview-text") or ""))
            page.click("#asset-preview-cancel")
            page.wait_for_selector("#asset-preview-bar.hidden", state="attached", timeout=8000)
            first.click()
            page.wait_for_selector("#asset-preview-bar:not(.hidden)", timeout=8000)
            layout_before = page.input_value("#layout-select")
            page.click("#asset-preview-apply")
            page.wait_for_function("() => (document.getElementById('studio-snippet')||{}).textContent.indexOf('/embed') !== -1", timeout=8000)
            tpl_snippet = (page.text_content("#studio-snippet") or "").lower()
            check("template apply keeps widget-specific embed snippet", "/embed" in tpl_snippet and "/widget/" in tpl_snippet, tpl_snippet[:120])
            check("colour template card has no description text", first.locator("p").count() == 0)
            page.wait_for_function(f"() => (document.querySelector(\".studio-asset[data-id='{tid}']\")||{{}}).innerText?.includes('Applied')", timeout=8000)
            check("template apply shows applied state", "Applied" in page.locator(f".studio-asset[data-id='{tid}']").inner_text())
            check("colour template does not change layout", page.input_value("#layout-select") == layout_before,
                  page.input_value("#layout-select") + " vs " + layout_before)
            check("colour template fills light, dark and contrast palettes",
                  page.input_value("#hex-light-accent").lower() == "#2f6f8f"
                  and page.input_value("#hex-dark-accent").lower() == "#6fcbe8"
                  and page.input_value("#hex-contrast-accent").lower() == "#6fe3ff",
                  page.input_value("#hex-light-accent") + "/" + page.input_value("#hex-dark-accent") + "/" + page.input_value("#hex-contrast-accent"))
            page.click("#studio-menu-btn")
            check("undo layout control shown in menu", page.is_visible("#studio-undo-layout"))
            page.click("#studio-undo-layout")
            check("undo layout restores previous layout", page.input_value("#layout-select") == layout_before,
                  page.input_value("#layout-select"))

            # My library filter (colour-scoped) + layout apply marks dirty.
            page.click("a[href='/dashboard/studio?section=templates']")
            page.wait_for_selector("#pane-templates-body .studio-asset", timeout=8000)
            page.check("#mine-templates")
            page.wait_for_timeout(300)
            mine_count = page.locator("#pane-templates-body .studio-asset").count()
            check("My library filter scoped to colour templates", mine_count >= 1, str(mine_count))
            page.uncheck("#mine-templates")
            page.click("a[href='/dashboard/studio?section=layouts']")
            page.wait_for_selector("#pane-layouts-body .studio-asset", timeout=8000)
            check("layouts page shows only layouts", page.locator("#pane-layouts-body .studio-asset").count() >= 1 and
                  page.locator("#pane-templates-body .studio-asset").first.is_visible() == False)
            page.locator("#pane-layouts-body .studio-asset").first.locator("[data-apply]").click()
            page.wait_for_function("() => document.getElementById('studio-status').textContent.indexOf('Applied') !== -1", timeout=8000)
            check("layout apply marks draft dirty", page.get_attribute("#preview-mode", "data-mode") == "draft")

            # --- page styles ---
            page.click("a[href='/dashboard/studio?section=pages']")
            page.wait_for_selector("#ps-seen li", timeout=8000)
            check("page styles pane loads", page.is_visible("#ps-url"))
            check("page styles empty state", "No changes yet" in page.inner_text("#ps-changes"))
            # website-scope rule
            page.fill("#ps-url", "https://example.com")
            page.select_option("#ps-scope", "website")
            page.click("#ps-add-change")
            page.select_option("#ps-field", "brand")
            page.fill("#ps-value", "Site brand")
            page.click("#ps-add")
            page.click("#ps-save")
            page.wait_for_function("() => [...document.querySelectorAll('#ps-rules li')].some(li => li.textContent.indexOf('website') !== -1)", timeout=8000)
            check("website-scope rule saved", True)
            # exact-scope rule with a different field -> conflict notice
            page.fill("#ps-url", "https://example.com/docs/a")
            page.select_option("#ps-scope", "exact")
            page.click("#ps-add-change")
            page.select_option("#ps-field", "theme")
            page.fill("#ps-value", "dark")
            page.click("#ps-add")
            page.click("#ps-save")
            page.wait_for_function("() => [...document.querySelectorAll('#ps-rules li')].some(li => li.textContent.indexOf('exact') !== -1)", timeout=8000)
            page.wait_for_function("() => !document.getElementById('ps-conflict').classList.contains('hidden')", timeout=8000)
            check("conflict notice shown", True)
            check("match count shown", "matching rule" in page.inner_text("#ps-match"))
            # colour change opens the colour picker
            page.click("#ps-add-change")
            page.select_option("#ps-field", "colors.accent")
            check("colour picker shown for colour field", page.is_visible("#ps-color"))
            page.fill("#ps-hex", "#123456")
            page.click("#ps-add")
            check("colour change row added", page.locator(".ps-row").filter(has_text="colors.accent").count() >= 1)
            # XSS-safe address
            page.fill("#ps-url", "<img src=x onerror=alert(1)>")
            page.select_option("#ps-scope", "exact")
            page.click("#ps-add-change")
            page.select_option("#ps-field", "tagline")
            page.fill("#ps-value", "Evil")
            page.click("#ps-add")
            page.click("#ps-save")
            page.wait_for_function("() => [...document.querySelectorAll('#ps-rules li')].some(li => li.textContent.indexOf('<img') !== -1)", timeout=8000)
            check("page address rendered as text", page.locator("#ps-rules img").count() == 0)
            # responsive fit
            page.set_viewport_size({"width": 360, "height": 740})
            page.wait_for_timeout(300)
            check("page styles fits 360px", page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 1)
            page.set_viewport_size({"width": 1440, "height": 950})

            # Both copy buttons, with a stubbed clipboard.
            page.click("a[href='/dashboard/studio?section=content']")
            page.evaluate("() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: function (t) { window.__copied.push(t); return Promise.resolve(); } } }); }")
            page.click("#copy-snippet")
            page.click("#copy-js-snippet")
            page.wait_for_timeout(200)
            copied = page.evaluate("() => window.__copied")
            check("HTML copy button copies snippet", len(copied) >= 1 and "/widget/" in copied[0] and "/embed" in copied[0], str(copied)[:90])
            check("JS copy button copies console snippet", len(copied) >= 2 and "createElement('script')" in copied[1] and "/embed" in copied[1], str(copied)[1][:90] if len(copied) > 1 else "")
            check("copy feedback announced", "copied" in page.inner_text("#copy-status").lower(), page.inner_text("#copy-status"))

            # Desktop preview is proportionally scaled (preview visible here).
            page.click("a[href='/dashboard/studio?section=content']")
            page.wait_for_timeout(300)
            scale_desktop = page.eval_on_selector(".studio-frame-scaler", "el => getComputedStyle(el).transform")
            a_desktop = float(scale_desktop.split("(")[1].split(",")[0]) if scale_desktop.startswith("matrix(") else 1
            check("desktop preview is scaled", 0 < a_desktop < 1, scale_desktop)

            # Layout, shape, theme lock, custom position, undo, search.
            page.click("a[href='/dashboard/studio?section=appearance']")
            page.click("#ap-tab-shape")
            page.wait_for_selector("#ap-pane-shape:not([hidden])", timeout=5000)
            check("shape & layout sub-tab shown", page.is_visible("#layout-select"))
            page.uncheck("#shape-custom")
            check("radius from theme note shown", page.is_visible("#radius-theme-note"))
            page.check("#shape-custom")
            check("custom radius controls shown", page.is_visible(".shape-preset[data-radius='12']"))
            page.select_option("#layout-select", "poster")
            page.wait_for_function("() => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf('layout=poster') !== -1", timeout=5000)
            check("layout updates preview", True)
            page.click(".shape-preset[data-radius='12']")
            page.wait_for_function("() => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf('radius=12') !== -1", timeout=5000)
            check("shape preset updates preview", True)

            lock_src = page.get_attribute("#studio-frame", "src")
            page.select_option("#theme-lock", "dark")
            page.wait_for_function("(old) => document.getElementById('studio-frame').getAttribute('src') !== old", arg=lock_src, timeout=5000)
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
            lock_frame = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
            lock_display = lock_frame.evaluate("() => { const h=document.getElementById('ai-chat-widget-root'); const t=h && h.shadowRoot.querySelector('.pw-theme'); return t ? getComputedStyle(t).display : 'missing'; }")
            check("theme lock hides the widget toggle", lock_display == "none", lock_display)

            # Per-theme palette groups render in light, dark and contrast previews.
            page.select_option("#theme-lock", "none")
            page.click("#ap-tab-colours")
            page.fill("#hex-light-accent", "#112233")
            page.click("#pal-btn-dark")
            page.fill("#hex-dark-accent", "#223344")
            page.click("#pal-btn-contrast")
            page.fill("#hex-contrast-accent", "#334455")
            page.click("#ap-tab-theme")
            def preview_accent_for(theme_value, expected_src):
                page.check(f"input[name='studio-theme'][value='{theme_value}']")
                page.wait_for_function(
                    "(needle) => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf(needle) !== -1",
                    arg=expected_src, timeout=5000)
                page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
                page.wait_for_timeout(150)
                fr = [f for f in page.frames if "/dashboard/studio/preview" in f.url][-1]
                return fr.evaluate("() => { const h=document.getElementById('ai-chat-widget-root'); return h ? (h.style.getPropertyValue('--pw-accent') || '').trim() : ''; }")
            light_accent = preview_accent_for("light", "&accent=%23112233")
            check("light theme renders light palette", light_accent.lower() == "#112233", light_accent)
            dark_accent = preview_accent_for("dark", "&accent=%23223344")
            check("dark theme renders dark palette", dark_accent.lower() == "#223344", dark_accent)
            contrast_accent = preview_accent_for("contrast", "&accent=%23334455")
            check("contrast theme renders contrast palette", contrast_accent.lower() == "#334455", contrast_accent)

            page.click("a[href='/dashboard/studio?section=position']")
            page.click("[data-nudge='right']")
            page.wait_for_function("() => { const s=document.getElementById('studio-frame').getAttribute('src')||''; return s.indexOf('position=custom') !== -1 && s.indexOf('ox=') !== -1; }", timeout=5000)
            check("nudge sets custom position in preview", True)

            page.click("a[href='/dashboard/studio?section=content']")
            page.fill("#brand", "Undo me")
            check("dirty badge after edit", page.get_attribute("#studio-status", "data-state") == "dirty")
            page.click("#studio-undo")
            check("undo restores the last saved config", page.input_value("#brand") != "Undo me", page.input_value("#brand"))
            check("undo clears the dirty badge", page.get_attribute("#studio-status", "data-state") == "saved")

            page.click("a[href='/dashboard/studio?section=templates']")
            page.wait_for_selector("#pane-templates-body .studio-asset", timeout=8000)
            total = page.locator("#pane-templates-body .studio-asset").count()
            page.fill("#filter-templates", "ocean")
            page.wait_for_timeout(200)
            filtered = page.locator("#pane-templates-body .studio-asset").count()
            check("search filters the marketplace", 1 <= filtered < total, f"{filtered}/{total}")
            page.fill("#filter-templates", "")

            # Device toggle.
            page.click("#preview-mobile")
            check("mobile toggle pressed", page.get_attribute("#preview-mobile", "aria-pressed") == "true")
            page.wait_for_timeout(400)  # let the width transition settle
            width = page.eval_on_selector("#studio-frame", "el => el.getBoundingClientRect().width")
            check("mobile preview width constrained", 300 <= width <= 400, f"width={width}")
            scale_mobile = page.eval_on_selector(".studio-frame-scaler", "el => getComputedStyle(el).transform")
            a_mobile = float(scale_mobile.split("(")[1].split(",")[0]) if scale_mobile.startswith("matrix(") else 1
            check("mobile preview is unscaled", abs(a_mobile - 1) < .01, scale_mobile)
            page.click("#preview-narrow")
            page.wait_for_timeout(400)
            narrow_w = page.eval_on_selector("#studio-frame", "el => el.getBoundingClientRect().width")
            check("360px viewport applied", 340 <= narrow_w <= 374, f"width={narrow_w}")
            page.click("#preview-desktop")

            page.emulate_media(reduced_motion="reduce")
            duration = page.eval_on_selector(".studio-frame-scaler", "el => getComputedStyle(el).transitionDuration")
            check("reduced motion disables preview transition",
                  all(float(x.strip().rstrip("s")) < 0.001 for x in duration.split(",")), duration)
            page.emulate_media(reduced_motion="no-preference")

            # Light-mode rendering for every colour template (computed widget vars).
            page.goto("/dashboard/studio?section=appearance", wait_until="networkidle")
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
            # Saved widget theme is deliberately dark; the templates section must
            # still default its independent preview theme to Light.
            page.check("input[name='studio-theme'][value='dark']")
            page.wait_for_function("() => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf('theme=dark') !== -1", timeout=5000)
            catalog = page.evaluate("async () => (await fetch('/dashboard/api/templates').then(r => r.json())).templates")
            page.click("a[href='/dashboard/studio?section=templates']")
            page.wait_for_selector("#pane-templates-body .studio-asset", timeout=8000)
            check("preview theme control visible", page.is_visible("#preview-theme-light") and page.is_visible("#preview-theme-dark") and page.is_visible("#preview-theme-contrast") and page.is_visible("#preview-theme-system"))
            page.wait_for_function("() => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf('theme=light') !== -1", timeout=5000)
            check("templates default preview theme to Light", page.get_attribute("#preview-theme-light", "aria-pressed") == "true" and "theme=light" in (page.get_attribute("#studio-frame", "src") or ""))
            for tpl in catalog:
                card = page.locator(f".studio-asset[data-id='{tpl['id']}']")
                card.scroll_into_view_if_needed()
                apply_btn = card.locator("[data-apply]")
                if apply_btn.count():
                    apply_btn.click()
                    page.wait_for_function(
                        "(id) => (document.querySelector(`.studio-asset[data-id='${id}']`)||{}).className.indexOf('is-applied') !== -1",
                        arg=tpl["id"], timeout=8000)
                page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
                fr = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
                actual = fr.evaluate("() => { const h=document.getElementById('ai-chat-widget-root'); if(!h) return null; const cs=getComputedStyle(h); return {background:cs.getPropertyValue('--pw-bg').trim().toLowerCase(), accent:cs.getPropertyValue('--pw-accent').trim().toLowerCase(), text:cs.getPropertyValue('--pw-text').trim().toLowerCase(), button:cs.getPropertyValue('--pw-user-bubble').trim().toLowerCase(), bubble:cs.getPropertyValue('--pw-bot-bubble').trim().toLowerCase()}; }")
                expected = {k: tpl["palettes"]["light"][k].lower() for k in ("background", "accent", "text", "button", "bubble")}
                expected_colors = lambda tpl_obj, order: [tpl_obj["palettes"]["light"][k].lower() for k in order]
                check(f"light palette computed for {tpl['id']}", actual == expected, f"{actual} != {expected}")
                swatches = page.evaluate("""(id) => {
                  const rgb = (s) => { const m=(s||'').match(/\\d+/g); return m ? '#' + m.slice(0,3).map(n => Number(n).toString(16).padStart(2,'0')).join('') : ''; };
                  const card = document.querySelector('.studio-asset[data-id="' + id + '"]');
                  if (!card) return null;
                  const sw = [...card.querySelectorAll('.asset-swatches i')].map(el => rgb(getComputedStyle(el).backgroundColor));
                  const mini = card.querySelector('.asset-mini');
                  const user = card.querySelector('.mini-user');
                  return { swatches: sw, miniBg: mini ? rgb(getComputedStyle(mini).backgroundColor) : '', miniInk: user ? rgb(getComputedStyle(user).color) : '' };
                }""", tpl["id"])
                sw_order = ["background", "accent", "text", "button", "bubble"]
                check(f"card swatches match live widget for {tpl['id']}",
                      swatches is not None and swatches["swatches"] == expected_colors(tpl, sw_order) and swatches["miniBg"] == tpl["palettes"]["light"]["background"].lower(),
                      str(swatches))
                # Supporting light tokens and actual rendered controls must be readable.
                light_checks = fr.evaluate("""() => {
                  function rgb(str) { const m = (str || '').match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/); return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : null; }
                  function lum(c) { return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
                  function lumNorm(rgbArr) { const v = rgbArr.slice(0,3).map(x => { x = x / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }
                  function ratio(fg, bg) { const a = lumNorm(rgb(fg) || [0,0,0]); const b = lumNorm(rgb(bg) || [255,255,255]); return (Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05); }
                  function bgOf(el) { while (el) { const bg = getComputedStyle(el).backgroundColor; const c = rgb(bg); if (c && c[3] > 0.5) return bg; el = el.parentElement; } return getComputedStyle(document.body).backgroundColor; }
                  const host = document.getElementById('ai-chat-widget-root');
                  const root = host && host.shadowRoot;
                  if (!root) return { error: 'no shadow root' };
                  const sels = ['.pw-context', '.pw-state', '.pw-clear', '.pw-close2', '.pw-theme', '.pw-askbtn', '.pw-note'];
                  const out = {};
                  sels.forEach(function (sel) { const el = root.querySelector(sel); if (!el) { out[sel] = null; return; } const cs = getComputedStyle(el); out[sel] = ratio(cs.color, bgOf(el)); });
                  const hs = getComputedStyle(host);
                  out.tokens = {
                    muted: hs.getPropertyValue('--pw-muted').trim(),
                    surface: hs.getPropertyValue('--pw-surface').trim(),
                    border: hs.getPropertyValue('--pw-border').trim(),
                    accentInk: hs.getPropertyValue('--pw-accent-ink').trim(),
                    focus: hs.getPropertyValue('--pw-focus').trim(),
                    focusHalo: hs.getPropertyValue('--pw-focus-halo').trim()
                  };
                  return out;
                }""")
                readable = [v for k, v in light_checks.items() if k != "tokens" and v is not None]
                check(f"light controls readable for {tpl['id']}",
                      len(readable) == 7 and all(v >= 4.5 for v in readable) and all(light_checks["tokens"][k] for k in ("muted","surface","border","accentInk","focus","focusHalo")),
                      str(light_checks))
                page.click("#preview-theme-dark")
                page.wait_for_function("() => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf('theme=dark') !== -1", timeout=5000)
                page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
                fr_dark = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
                js_palette = "() => { const h=document.getElementById('ai-chat-widget-root'); if(!h) return null; const cs=getComputedStyle(h); return {background:cs.getPropertyValue('--pw-bg').trim().toLowerCase(), accent:cs.getPropertyValue('--pw-accent').trim().toLowerCase(), text:cs.getPropertyValue('--pw-text').trim().toLowerCase(), button:cs.getPropertyValue('--pw-user-bubble').trim().toLowerCase(), bubble:cs.getPropertyValue('--pw-bot-bubble').trim().toLowerCase()}; }"
                dark_actual = fr_dark.evaluate(js_palette)
                dark_expected = {k: tpl["palettes"]["dark"][k].lower() for k in ("background", "accent", "text", "button", "bubble")}
                check(f"preview dark shows dark palette for {tpl['id']}", dark_actual == dark_expected, f"{dark_actual} != {dark_expected}")
                check(f"preview dark does not change saved widget theme for {tpl['id']}",
                      page.evaluate("() => (document.querySelector(\"input[name='studio-theme']:checked\")||{}).value") == "dark")
                page.click("#preview-theme-contrast")
                page.wait_for_function("() => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf('theme=contrast') !== -1", timeout=5000)
                page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
                fr_contrast = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
                contrast_actual = fr_contrast.evaluate(js_palette)
                contrast_expected = {k: tpl["palettes"]["contrast"][k].lower() for k in ("background", "accent", "text", "button", "bubble")}
                check(f"preview contrast shows contrast palette for {tpl['id']}", contrast_actual == contrast_expected, f"{contrast_actual} != {contrast_expected}")
                page.click("#preview-theme-light")
                page.wait_for_function("() => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf('theme=light') !== -1", timeout=5000)
                page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
            # A manual preview theme persists across section changes.
            page.click("#preview-theme-dark")
            page.wait_for_function("() => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf('theme=dark') !== -1", timeout=5000)
            page.click("a[href='/dashboard/studio?section=appearance']")
            page.click("a[href='/dashboard/studio?section=templates']")
            page.wait_for_function("() => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf('theme=dark') !== -1", timeout=5000)
            check("manual preview theme persists across sections",
                  page.get_attribute("#preview-theme-dark", "aria-pressed") == "true" and "theme=dark" in (page.get_attribute("#studio-frame", "src") or ""))
            page.click("#preview-theme-light")
            page.wait_for_function("() => (document.getElementById('studio-frame').getAttribute('src')||'').indexOf('theme=light') !== -1", timeout=5000)

            # The real embed route must render the same light tokens and readable controls.
            wid_now = page.input_value("#studio-widget")
            csrf = page.evaluate("async () => (await fetch('/api/me').then(r => r.json())).csrf")
            embed_page = page.context.new_page()
            for tpl in catalog:
                page.evaluate("""async ({wid, tpl, csrf}) => {
                  await fetch('/dashboard/api/widgets/' + encodeURIComponent(wid) + '/settings', {
                    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
                    body: JSON.stringify({ theme: 'light', colors: tpl.palettes.light, light: tpl.palettes.light, dark: tpl.palettes.dark, contrast: tpl.palettes.contrast })
                  });
                }""", {"wid": wid_now, "tpl": tpl, "csrf": csrf})
                embed_page.goto(BASE + "/health", wait_until="domcontentloaded")
                embed_page.set_content(f'<html><body><script src="{BASE}/widget/{wid_now}/embed"></script></body></html>')
                embed_page.wait_for_function("() => !!document.getElementById('ai-chat-widget-root')", timeout=8000)
                embed_page.evaluate("() => { const h=document.getElementById('ai-chat-widget-root'); const b=h && h.shadowRoot && h.shadowRoot.querySelector('.pw-launcher'); if (b) b.click(); }")
                embed_page.wait_for_timeout(500)
                emb = embed_page.evaluate("""() => {
                  function rgb(str) { const m = (str || '').match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/); return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : null; }
                  function lumNorm(c) { const v = c.slice(0,3).map(x => { x = x / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }
                  function ratio(fg, bg) { const a = lumNorm(rgb(fg) || [0,0,0]); const b = lumNorm(rgb(bg) || [255,255,255]); return (Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05); }
                  function bgOf(el) { while (el) { const bg = getComputedStyle(el).backgroundColor; const c = rgb(bg); if (c && c[3] > 0.5) return bg; el = el.parentElement; } return getComputedStyle(document.body).backgroundColor; }
                  const host = document.getElementById('ai-chat-widget-root'); const root = host && host.shadowRoot;
                  if (!root) return { error: 'no shadow root' };
                  const sels = ['.pw-context', '.pw-state', '.pw-clear', '.pw-close2', '.pw-theme', '.pw-askbtn', '.pw-note'];
                  const out = {};
                  sels.forEach(function (sel) { const el = root.querySelector(sel); if (!el) { out[sel] = null; return; } const cs = getComputedStyle(el); out[sel] = ratio(cs.color, bgOf(el)); });
                  const hs = getComputedStyle(host);
                  out.tokens = { muted: hs.getPropertyValue('--pw-muted').trim(), surface: hs.getPropertyValue('--pw-surface').trim(), border: hs.getPropertyValue('--pw-border').trim(), accentInk: hs.getPropertyValue('--pw-accent-ink').trim(), focus: hs.getPropertyValue('--pw-focus').trim(), focusHalo: hs.getPropertyValue('--pw-focus-halo').trim() };
                  out.accent = hs.getPropertyValue('--pw-accent').trim().toLowerCase();
                  return out;
                }""")
                vals = [v for k, v in emb.items() if k not in ("tokens", "accent", "error") and v is not None]
                check(f"embed light readable for {tpl['id']}",
                      len(vals) == 7 and all(v >= 4.5 for v in vals) and emb.get("accent") == tpl["palettes"]["light"]["accent"].lower(),
                      str(emb))
            embed_page.close()

            # System theme + OS light resolves to the template light palette.
            page.emulate_media(color_scheme="light")
            page.goto("/dashboard/studio?section=appearance", wait_until="networkidle")
            page.check("input[name='studio-theme'][value='system']")
            page.wait_for_function("() => document.getElementById('preview-state').getAttribute('data-state') === 'ready'", timeout=10000)
            fr = [f for f in page.frames if "/dashboard/studio/preview" in f.url][0]
            system_accent = fr.evaluate("() => { const h=document.getElementById('ai-chat-widget-root'); return h ? getComputedStyle(h).getPropertyValue('--pw-accent').trim().toLowerCase() : ''; }")
            check("system + OS light renders last template light accent", system_accent == catalog[-1]["palettes"]["light"]["accent"].lower(), system_accent)

            # Responsive + accessibility.
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(400)
            overflow = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
            check("mobile no horizontal overflow", overflow <= 1, f"overflow={overflow}")
            # Mobile Edit/Preview switcher: the preview is never permanently hidden.
            page.click("#view-preview")
            check("mobile preview switch shows preview", page.is_visible(".studio-preview"))
            page.click("#view-edit")
            check("mobile edit switch shows editor", page.is_visible("#studio-editor"))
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

            # Admin appearance (Overview shell): cycles and persists.
            page.goto("/dashboard", wait_until="networkidle")
            check("admin theme attribute present", page.get_attribute("html", "data-admin-theme") in ("light", "dark"))
            page.click(".ui-user-menu > summary")
            before_label = page.inner_text("#admin-theme")
            page.click("#admin-theme")
            after_label = page.inner_text("#admin-theme")
            check("admin theme toggle cycles", after_label != before_label, f"{before_label} -> {after_label}")
            page.reload(wait_until="networkidle")
            page.click(".ui-user-menu > summary")
            check("admin theme persists after reload", page.inner_text("#admin-theme") == after_label)
            browser.close()
    finally:
        proc.kill()

    print(f"\n{results['pass']} passed, {results['fail']} failed, {skipped} skipped")
    sys.exit(0 if results["fail"] == 0 else 1)


if __name__ == "__main__":
    main()









