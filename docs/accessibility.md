# Accessibility walkthrough

Screen-reader walkthrough for the page-aware chat widget: what a non-visual
visitor hears, in order, from page load to closing the panel. It complements the
automated checks in `test-widget.py` (axe-core in section 3c, the semantics and
focus assertions in 3b, and the screen-reader walkthrough in 3d) and the summary
in the README.

Everything below lives inside an **open shadow root** (`#ai-chat-widget-root`).
Shadow DOM contains the CSS but does not hide content from assistive technology,
so the widget's focus rings and contrast tokens cannot be overridden by the host
page and cannot leak out of it.

---

## 1. Roles and accessible names

| Element | Role / semantics | Accessible name |
| --- | --- | --- |
| Launcher button | `button`, `aria-haspopup="dialog"`, `aria-controls="pw-panel"`, `aria-expanded` | `Open BOLD Page Assistant` / `Close BOLD Page Assistant` |
| Panel | `role="dialog"`, `aria-modal="true"`, `aria-labelledby="pw-title"`, `aria-describedby="pw-note"` | `BOLD Page Assistant` (from `#pw-title`) |
| Message log | `role="log"`, `aria-live="polite"`, `aria-relevant="additions text"`, `aria-busy` while streaming | `Chat messages` |
| Composer | `textarea` | `Message` (described by `#pw-note`) |
| Send | `button` | `Send message` |
| Theme | `button` | `Theme: dark. Switch to light theme` (varies) |
| Clear | `button` | `Clear conversation` |
| Close | `button` | `Close chat` |
| Feedback | `div role="group"` with two `button`s | `Rate this response` → `Thanks for your feedback`; buttons `Good response` / `Bad response`, `aria-pressed` |
| Tip | `div role="status"`, `aria-live="polite"` | dismiss button `Dismiss tip` |
| Announcer | `div role="status"`, `aria-live="polite"`, offscreen | (text set on demand) |

The status square next to the wordmark is `aria-hidden`: the word `READY`,
`BUSY`, `ERROR` or `NO KEY` carries the state, so nothing is announced twice.

---

## 2. Full walkthrough

### Step 0 — Page load, panel closed

1. The host page's reading order is unchanged. The widget adds **one** stop at
   the end of the document: the launcher.
2. Focus lands on the launcher, which announces:
   > `Open BOLD Page Assistant, button, has popup dialog, collapsed`
3. Nothing is announced automatically: the widget does not steal focus, does not
   fire a live region on load, and does not read the page.

### Step 1 — Opening

1. `Enter` or `Space` on the launcher.
2. The panel becomes visible and focus moves to the composer:
   > `BOLD Page Assistant, dialog`
   > `Message, edit text`
   The dialog description is the note `Page content is sent to the AI service for
   context. Not stored server-side.`
3. The log is `role="log"`. When history is rebuilt from `sessionStorage`,
   `aria-live` is switched **off** for the rebuild and back on immediately after,
   so the whole conversation is not replayed.
4. On first open only, starter chips appear in a group labelled `Suggested
   questions`. Each chip is a real `button`, announced as e.g. `> What is the
   price?, button`.

### Step 2 — Asking

1. Type a question. `Enter` sends; `Shift+Enter` inserts a newline.
2. `ArrowUp` / `ArrowDown` recall earlier questions without leaving the input.
3. On send: the log gets `aria-busy="true"`, the status word becomes `BUSY`, and
   a skeleton bubble announces `AI is thinking...` (text, not dots).
4. The user's message is added to the log and announced once.

### Step 3 — Streaming answer

1. Text arrives as SSE chunks and is revealed by the typewriter.
2. `aria-busy` stays set and the log is **not** re-announced per character: the
   answer is heard once, when the reveal finishes and `aria-busy` clears.
3. The caret is `aria-hidden`; fade-in spans are plain text.
4. If the panel was closed mid-stream, the tab title becomes `AI is typing...`
   and the favicon gains a dot. Both are visual only and are restored on focus.

### Step 4 — The finished answer

1. `aria-busy` clears and the status word returns to `READY` (or `NO KEY` in
   offline fallback mode).
2. The feedback group appears **after** the reveal, so the thumbs are never
   announced under a half-typed answer:
   > `Rate this response, group`
   > `Good response, toggle button, not pressed`
   > `Bad response, toggle button, not pressed`
3. If the answer used page content it ends with a `Sources:` line; if the model
   was unsure, a `Confidence:` line. Both are ordinary log text, so they are read
   as part of the answer.

### Step 5 — Voting

1. `Tab` to `Good response`, press `Enter`.
2. The buttons disable, `aria-pressed` becomes `true` on the chosen one, and the
   group label changes to `Thanks for your feedback`.
3. The offscreen announcer says `Thanks for your feedback.` once.
4. A second click is ignored: the group is already voted.

### Step 6 — Theme

1. `Tab` to the theme button: `Theme: dark. Switch to light theme, button`.
2. `Enter` updates the label (`Theme: light. Switch to high contrast theme`) and
   the announcer repeats it, so the change is not purely visual.
3. The high-contrast theme is also selected automatically when the OS reports
   `prefers-contrast: more`.

### Step 7 — Closing

1. `Escape` closes the panel. If the feedback tip is visible, the first `Escape`
   dismisses the tip and the panel stays open; a second `Escape` closes.
2. Focus returns to whatever opened the widget (the launcher when the widget was
   opened by its own button).
3. The launcher announces `Open BOLD Page Assistant, button, has popup dialog,
   collapsed`.

---

## 3. Focus order

While the panel is open, `Tab` and `Shift+Tab` cycle inside the dialog only:

1. Theme button
2. Clear button
3. Close button
4. Starter chips (first open only)
5. Feedback thumbs (on the newest reply)
6. Composer
7. Send button

`Tab` on the last control wraps to the first; `Shift+Tab` on the first wraps to
the last. If no control is visible, focus stays on the panel itself.

---

## 4. Focus indicators

Every interactive control has a **two-tone** focus ring:

- a 2px `outline` in `--pw-focus`,
- plus a 3–4px `box-shadow` halo in `--pw-focus-halo`.

The two colours are inverses per theme (white ring + black halo in dark, black
ring + white halo in light, yellow ring + black halo in high contrast), so the
ring stays visible on both the panel background and inverted fills such as the
yellow user bubble or the send button. The composer uses an inset halo so the
ring never covers the text.

`prefers-reduced-motion: reduce` removes the transitions but keeps the ring.

---

## 5. High-contrast theme

- Pure `#000` background with `#fff` text and borders (no grey), yellow `#ffff00`
  accent with black ink.
- Panel, bot bubbles, composer and launcher use 2px borders, so boundaries do not
  depend on a single 1px line.
- Muted text is full white, not grey, so secondary text still passes contrast.
- The focus ring is yellow with a black halo (see above).

---

## 6. Automated checks

```bash
node server.js        # port 3000
node demo-server.js   # port 8080
python test-widget.py --offline
```

- Section 3b asserts dialog/launcher/log semantics, the focus trap and focus
  restoration.
- Section 3c injects axe-core and fails on serious/critical violations in the
  default, light and high-contrast themes, plus the closed (launcher-only) state.
- Section 3d walks the flow as a screen reader would and asserts the accessible
  name/role sequence.

If the axe CDN is unreachable the axe checks are **skipped, not failed**; the
rest of the suite still runs.

---

## 7. Manual checklist

- [ ] Launcher announces `has popup dialog, collapsed`.
- [ ] Opening announces the dialog name and lands focus in `Message`.
- [ ] History is not replayed on open.
- [ ] A streaming answer is announced once, after `aria-busy` clears.
- [ ] Thumbs are reachable, announce `not pressed`, and lock after voting.
- [ ] `Escape` dismisses the tip first, then closes; focus returns to the launcher.
- [ ] The theme button announces the current and next theme.
- [ ] The focus ring is visible on the panel, the yellow user bubble and the send button.
- [ ] `prefers-reduced-motion: reduce` shows the answer instantly.