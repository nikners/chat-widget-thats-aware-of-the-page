'use strict';

/**
 * Public product pages: / (alias /marketing) and /pricing.
 *
 * Editorial, technical presentation: Swiss grid, oversized display type,
 * monospace micro-labels, numbered figures, thin rules and interactive rows.
 * Inspired by the composition of modern developer publications, but with this
 * project's own dark grass-green palette and the real widget interface.
 *
 * Presentation only. Auth, billing and analytics live elsewhere; every CTA
 * keeps its existing destination (/pricing, /signup, /login).
 */

const ui = require('./ui');
const esc = ui.esc;

/* ------------------------------------------------------------------ */
/* Page stylesheet (shared tokens come from lib/ui.js)                  */
/* ------------------------------------------------------------------ */

const LAND_CSS = `
/* ---------- shell overrides for the public pages ---------- */
.ui-main.land-main { max-width: none; padding: 0; }
.ed-wrap { max-width: 1220px; margin: 0 auto; padding: 0 clamp(1.1rem, 4vw, 2.6rem); }
.ed-mono { font-family: var(--ui-mono); font-size: .71rem; letter-spacing: .12em; text-transform: uppercase; color: var(--ui-muted); margin: 0; }
.ed-mono--accent { color: var(--ui-accent); }

/* compact, technical navigation: no pill buttons */
.ui-nav {
  gap: 1.25rem; padding: .55rem clamp(1rem, 4vw, 2.6rem);
  background: var(--ui-bg); backdrop-filter: none;
  border-bottom: 1px solid var(--ui-border);
}
.ui-nav.is-scrolled { background: var(--ui-bg); box-shadow: none; border-bottom-color: var(--ui-border-strong); }
.ui-brand { font-family: var(--ui-mono); font-size: .74rem; letter-spacing: .14em; text-transform: uppercase; font-weight: 600; gap: .45rem; }
.ui-brand .ui-mark { width: auto; height: auto; background: none; color: var(--ui-accent); border-radius: 0; font-size: .74rem; font-weight: 700; padding: 0; display: inline; }
.ui-brand .ui-mark::before { content: "["; color: var(--ui-muted); }
.ui-brand .ui-mark::after { content: "]"; color: var(--ui-muted); }
.ui-nav-links { gap: 0; }
.ui-nav-links a { font-family: var(--ui-mono); font-size: .68rem; letter-spacing: .1em; text-transform: uppercase;
  border-radius: 0; padding: .5rem .7rem; color: var(--ui-text-2); transition: color .2s ease; }
.ui-nav-links a::before { content: "/ "; color: var(--ui-muted); }
.ui-nav-links a:hover { background: none; color: var(--ui-text); }
.ui-nav-links a:hover::before { color: var(--ui-accent); }
.ui-nav-links a[aria-current="page"] { background: none; color: var(--ui-accent); }
.ui-nav-links a[aria-current="page"]::before { color: var(--ui-accent); }
.ui-nav-actions { gap: .45rem; }
.ui-nav-actions .ui-btn { border-radius: 2px; font-family: var(--ui-mono); font-size: .68rem; letter-spacing: .1em;
  text-transform: uppercase; min-height: 34px; padding: 0 .85rem; }
.ui-nav-actions .ui-btn:hover { transform: none; }
@media (max-width: 760px) {
  .ui-nav { gap: .3rem .5rem; }
  .ui-nav-links { order: 3; width: 100%; justify-content: flex-start; overflow-x: auto; }
  .ui-nav-actions { margin-left: auto; }
}

/* ---------- shared editorial primitives ---------- */
.ed-section { padding: clamp(3.5rem, 8vw, 6.5rem) 0; border-bottom: 1px solid var(--ui-border); }
.ed-section--tight { padding-top: clamp(2.5rem, 5vw, 3.5rem); }
.ed-section-head { display: grid; grid-template-columns: minmax(0, 190px) minmax(0, 1fr); gap: 2rem;
  align-items: start; margin-bottom: clamp(2rem, 5vw, 3.5rem); }
.ed-section-head .ed-mono { padding-top: .55rem; }
.ed-h2 { font-size: clamp(2rem, 4.6vw, 3.4rem); line-height: 1.02; letter-spacing: -.04em; margin: 0; max-width: 20ch; }
.ed-h3 { font-size: clamp(1.1rem, 2vw, 1.45rem); letter-spacing: -.02em; margin: 0 0 .4rem; }
@media (max-width: 820px) { .ed-section-head { grid-template-columns: 1fr; gap: .7rem; } }

/* ---------- hero ---------- */
.ed-hero { padding: clamp(3rem, 8vw, 6.5rem) 0 clamp(2.5rem, 5vw, 4rem); border-bottom: 1px solid var(--ui-border); }
.ed-meta-row { display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; align-items: center;
  justify-content: space-between; padding-bottom: clamp(2rem, 5vw, 3.5rem); }
.ed-meta-row span { font-family: var(--ui-mono); font-size: .7rem; letter-spacing: .12em; text-transform: uppercase; color: var(--ui-muted); }
.ed-meta-row span:first-child { color: var(--ui-accent); }
.ed-h1 { font-size: clamp(3rem, 8.6vw, 6.4rem); line-height: .95; letter-spacing: -.045em; font-weight: 800;
  margin: 0 0 clamp(1.6rem, 4vw, 2.6rem); max-width: none; }
.ed-h1 em { font-style: normal; color: var(--ui-accent); }
@media (max-width: 640px) { .ed-h1 { max-width: 100%; } }
.ed-hero-foot { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2rem; align-items: end; }
.ed-lead { max-width: 54ch; color: var(--ui-text-2); font-size: clamp(1.05rem, 1.6vw, 1.2rem); line-height: 1.6; margin: 0; }
@media (max-width: 760px) { .ed-hero-foot { grid-template-columns: 1fr; align-items: start; } }
.ed-cta { display: flex; flex-wrap: wrap; gap: .7rem; }
.ed-btn { font-family: var(--ui-mono); font-size: .71rem; letter-spacing: .1em; text-transform: uppercase; text-decoration: none;
  display: inline-flex; align-items: center; gap: .6rem; min-height: 46px; padding: 0 1.35rem;
  border: 1px solid var(--ui-border-strong); color: var(--ui-text); border-radius: 2px; background: transparent;
  transition: background-color .25s ease, border-color .25s ease, color .25s ease; }
.ed-btn:hover { border-color: var(--ui-accent); color: var(--ui-accent); background: transparent; }
.ed-btn--primary { background: var(--ui-accent); border-color: var(--ui-accent); color: var(--ui-accent-ink); font-weight: 700; }
.ed-btn--primary:hover { background: var(--ui-accent-hover); border-color: var(--ui-accent-hover); color: var(--ui-accent-ink); }
.ed-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
  border-top: 1px solid var(--ui-border); margin-top: clamp(2.5rem, 6vw, 4rem); }
.ed-stats div { padding: 1.1rem 1.1rem 0 0; border-right: 1px solid var(--ui-border); }
.ed-stats div:last-child { border-right: 0; }
.ed-stats b { display: block; font-size: clamp(1.2rem, 2.2vw, 1.6rem); letter-spacing: -.03em; font-weight: 700; }
.ed-stats span { font-family: var(--ui-mono); font-size: .63rem; letter-spacing: .1em; text-transform: uppercase; color: var(--ui-muted); }
@media (max-width: 640px) { .ed-stats { grid-template-columns: 1fr 1fr; } .ed-stats div:nth-child(2) { border-right: 0; } .ed-stats div { padding-top: .9rem; } }

/* ---------- figure / product showcase ---------- */
.ed-figure { margin: 0; }
.ed-figure-head { display: flex; justify-content: space-between; gap: 1rem; padding-bottom: .75rem;
  font-family: var(--ui-mono); font-size: .68rem; letter-spacing: .12em; text-transform: uppercase; color: var(--ui-muted); }
.ed-figure-head b { color: var(--ui-accent); font-weight: 600; }
.ed-figure-box { position: relative; border: 1px solid var(--ui-border); background: var(--ui-surface-2);
  padding: clamp(.7rem, 2vw, 1.2rem); }
.ed-figure-box::before, .ed-figure-box::after { content: ""; position: absolute; width: 10px; height: 10px; border: 1px solid var(--ui-border-strong); }
.ed-figure-box::before { top: -1px; left: -1px; border-right: 0; border-bottom: 0; }
.ed-figure-box::after { bottom: -1px; right: -1px; border-left: 0; border-top: 0; }
.ed-figcaption { display: flex; flex-wrap: wrap; gap: .75rem 1.5rem; justify-content: space-between;
  padding-top: .75rem; color: var(--ui-muted); font-size: .82rem; }
.ed-figcaption a { color: var(--ui-accent); }
.ed-stage { display: grid; grid-template-columns: 1.1fr .9fr; background: var(--ui-bg); border: 1px solid var(--ui-border); min-height: 380px; }
.ed-host { padding: clamp(1.2rem, 3vw, 2rem); border-right: 1px solid var(--ui-border); }
.ed-host .ed-mono { color: var(--ui-accent); }
.ed-host h3 { font-size: clamp(1.4rem, 2.6vw, 2rem); margin: .8rem 0 .4rem; letter-spacing: -.03em; line-height: 1.05; }
.ed-host .price { font-size: 1.5rem; font-weight: 700; margin: 0 0 1.2rem; }
.ed-host .rule { height: 1px; background: var(--ui-border); margin: .6rem 0; }
.ed-host .rule.short { width: 60%; }
.ed-host .tags { display: flex; gap: .4rem; flex-wrap: wrap; margin-top: 1.3rem; }
.ed-host .tags span { font-family: var(--ui-mono); font-size: .6rem; letter-spacing: .1em; text-transform: uppercase;
  border: 1px solid var(--ui-border); padding: .2rem .45rem; color: var(--ui-muted); }
.ed-panel { display: flex; flex-direction: column; min-width: 0; background: var(--ui-surface); }
.ed-panel-head { display: flex; align-items: center; gap: .5rem; padding: .7rem .85rem;
  border-bottom: 1px solid var(--ui-border); font-family: var(--ui-mono); font-size: .64rem; letter-spacing: .08em; text-transform: uppercase; }
.ed-panel-head .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ui-accent); }
.ed-panel-head .tag { margin-left: auto; color: var(--ui-text-2); }
.ed-panel-ctx { padding: .5rem .85rem; border-bottom: 1px solid var(--ui-border);
  font-family: var(--ui-mono); font-size: .6rem; letter-spacing: .06em; color: var(--ui-text-2); }
.ed-log { padding: .9rem .85rem; display: grid; gap: .7rem; flex: 1; align-content: start; }
.ed-bubble { font-size: .8rem; line-height: 1.5; padding: .55rem .7rem; border: 1px solid var(--ui-border); max-width: 94%; }
.ed-bubble.user { align-self: flex-end; background: var(--ui-accent); color: var(--ui-accent-ink); border-color: var(--ui-accent); }
.ed-bubble.bot { background: var(--ui-surface-2); }
.ed-bubble.bot b { color: var(--ui-accent); }
.ed-src { margin-top: .45rem; font-family: var(--ui-mono); font-size: .58rem; letter-spacing: .06em; color: var(--ui-muted); }
.ed-composer { display: flex; gap: .4rem; padding: .7rem .85rem; border-top: 1px solid var(--ui-border); }
.ed-composer span { flex: 1; border: 1px solid var(--ui-border); padding: .4rem .55rem; font-size: .7rem; color: var(--ui-text-2); }
.ed-composer i { width: 30px; background: var(--ui-accent); display: grid; place-items: center; color: var(--ui-accent-ink); font-style: normal; }
.ed-composer i::after { content: "→"; font-size: .8rem; }
@media (max-width: 860px) {
  .ed-stage { grid-template-columns: 1fr; }
  .ed-host { border-right: 0; border-bottom: 1px solid var(--ui-border); }
}

/* ---------- numbered feature rows ---------- */
.ed-rows { border-top: 1px solid var(--ui-border); }
.ed-row { display: grid; grid-template-columns: 4rem minmax(0, 1fr) 2.5rem; gap: 1.5rem; align-items: start;
  padding: 1.6rem .5rem; border-bottom: 1px solid var(--ui-border);
  transition: background-color .2s ease; }
.ed-row:hover { background: var(--ui-surface-2); }
.ed-row .num { font-family: var(--ui-mono); font-size: .72rem; color: var(--ui-muted); padding-top: .35rem; transition: color .2s ease; }
.ed-row h3 { margin: 0 0 .35rem; font-size: clamp(1.1rem, 2vw, 1.4rem); letter-spacing: -.02em; }
.ed-row p { margin: 0; color: var(--ui-text-2); max-width: 66ch; font-size: .95rem; }
.ed-row .arrow { justify-self: end; color: var(--ui-muted); transition: transform .2s ease, color .2s ease; }
.ed-row:hover .arrow { transform: translateX(4px); color: var(--ui-accent); }
.ed-row:hover .num { color: var(--ui-accent); }
@media (max-width: 640px) { .ed-row { grid-template-columns: 2.5rem 1fr; gap: 1rem; } .ed-row .arrow { display: none; } }

/* ---------- two-column editorial block ---------- */
.ed-two { display: grid; grid-template-columns: 1fr 1fr; gap: clamp(2rem, 5vw, 4rem); align-items: start; }
@media (max-width: 820px) { .ed-two { grid-template-columns: 1fr; } }
.ed-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--ui-border); }
.ed-list li { display: flex; gap: 1rem; padding: .9rem 0; border-bottom: 1px solid var(--ui-border);
  color: var(--ui-text-2); font-size: .92rem; }
.ed-list li b { color: var(--ui-text); font-weight: 600; }
.ed-list li .k { font-family: var(--ui-mono); color: var(--ui-muted); font-size: .7rem; min-width: 2rem; }

/* ---------- highlighted band ---------- */
.ed-band { border: 1px solid var(--ui-border); background: var(--ui-surface-2); padding: clamp(1.5rem, 4vw, 2.75rem);
  display: grid; grid-template-columns: 1fr 1fr; gap: clamp(1.5rem, 4vw, 3rem); align-items: center;
  margin-top: clamp(2rem, 5vw, 3rem); }
.ed-band .code { margin: 0; font-family: var(--ui-mono); font-size: .78rem; line-height: 1.8; background: var(--ui-bg);
  border: 1px solid var(--ui-border); padding: 1rem 1.1rem; color: var(--ui-text-2); overflow-x: auto; }
.ed-band .code .k { color: var(--ui-accent); }
.ed-band .code .c { color: var(--ui-text-2); }
.ed-steps { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: 1rem; font-family: var(--ui-mono);
  font-size: .66rem; text-transform: uppercase; letter-spacing: .1em; }
.ed-steps span { border: 1px solid var(--ui-border); padding: .3rem .55rem; color: var(--ui-text-2); }
.ed-steps span:first-child { color: var(--ui-accent); border-color: var(--ui-accent); }
@media (max-width: 820px) { .ed-band { grid-template-columns: 1fr; } }

/* ---------- three-column index ---------- */
.ed-index { display: grid; grid-template-columns: repeat(3, 1fr); border-top: 1px solid var(--ui-border); }
.ed-index > div { padding: 1.5rem 1.5rem 1.5rem 0; border-right: 1px solid var(--ui-border); }
.ed-index > div:last-child { border-right: 0; padding-right: 0; }
.ed-index h3 { font-size: 1.15rem; margin: .6rem 0 .5rem; }
.ed-index p { color: var(--ui-text-2); font-size: .9rem; margin: 0; }
.ed-index .num { font-family: var(--ui-mono); font-size: .7rem; color: var(--ui-accent); }
@media (max-width: 760px) {
  .ed-index { grid-template-columns: 1fr; }
  .ed-index > div { border-right: 0; border-bottom: 1px solid var(--ui-border); padding: 1.25rem 0; }
  .ed-index > div:last-child { border-bottom: 0; }
}

/* ---------- integration strip ---------- */
.ed-strip { display: grid; grid-template-columns: repeat(3, 1fr); border-top: 1px solid var(--ui-border); border-bottom: 1px solid var(--ui-border); }
.ed-strip div { padding: 1.1rem 1.25rem; border-right: 1px solid var(--ui-border);
  font-family: var(--ui-mono); font-size: .68rem; text-transform: uppercase; letter-spacing: .08em; color: var(--ui-muted); }
.ed-strip div:last-child { border-right: 0; }
.ed-strip b { display: block; color: var(--ui-text); font-weight: 600; margin-bottom: .3rem; letter-spacing: .1em; }
@media (max-width: 760px) {
  .ed-strip { grid-template-columns: 1fr; }
  .ed-strip div { border-right: 0; border-bottom: 1px solid var(--ui-border); }
  .ed-strip div:last-child { border-bottom: 0; }
}

/* ---------- resource link rows ---------- */
.ed-links { border-top: 1px solid var(--ui-border); }
.ed-links a { display: grid; grid-template-columns: 3rem 1fr auto; gap: 1rem; padding: 1.15rem .5rem;
  border-bottom: 1px solid var(--ui-border); text-decoration: none; color: inherit; align-items: baseline;
  transition: background-color .2s ease; }
.ed-links a:hover { background: var(--ui-surface-2); }
.ed-links a .idx { font-family: var(--ui-mono); font-size: .7rem; color: var(--ui-muted); }
.ed-links a h3 { margin: 0; font-size: 1.05rem; }
.ed-links a p { margin: .2rem 0 0; color: var(--ui-text-2); font-size: .85rem; }
.ed-links a .go { font-family: var(--ui-mono); font-size: .66rem; text-transform: uppercase; letter-spacing: .1em; color: var(--ui-accent); white-space: nowrap; }

/* ---------- FAQ ---------- */
.ed-faq { border-top: 1px solid var(--ui-border); }
.ed-faq details { border-bottom: 1px solid var(--ui-border); }
.ed-faq summary { cursor: pointer; list-style: none; display: flex; justify-content: space-between; gap: 1rem;
  padding: 1.15rem .25rem; font-weight: 600; font-size: 1.02rem; transition: color .2s ease; }
.ed-faq summary::-webkit-details-marker { display: none; }
.ed-faq summary::after { content: "+"; font-family: var(--ui-mono); color: var(--ui-accent); }
.ed-faq details[open] summary::after { content: "−"; }
.ed-faq summary:hover { color: var(--ui-accent); }
.ed-faq details p { margin: 0; padding: 0 .25rem 1.2rem; color: var(--ui-text-2); max-width: 70ch; }
.ed-faq details[open] p { animation: ed-fade .25s ease; }
@keyframes ed-fade { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }

/* ---------- closing CTA ---------- */
.ed-cta-section { padding: clamp(4rem, 10vw, 8rem) 0; }
.ed-cta-section h2 { font-size: clamp(2.4rem, 6vw, 4.6rem); line-height: .98; letter-spacing: -.045em; margin: 1rem 0 1.6rem; max-width: 16ch; }
.ed-cta-row { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; }

/* ---------- pricing ---------- */
.ed-plan { display: grid; grid-template-columns: 1.15fr .85fr; gap: clamp(2rem, 5vw, 4rem); align-items: start; }
.ed-plan-features li { align-items: baseline; }
.ed-plan-features li b { display: block; margin-bottom: .15rem; }
.ed-note { font-family: var(--ui-mono); font-size: .66rem; letter-spacing: .06em; text-transform: uppercase; color: var(--ui-muted); margin-top: 1rem; }
@media (max-width: 820px) { .ed-plan { grid-template-columns: 1fr; } }

/* ---------- footer ---------- */
.land-footer { border-top: 1px solid var(--ui-border); padding: clamp(3rem, 7vw, 5rem) 0 2rem; color: var(--ui-muted); }
.ed-foot-mark { font-size: clamp(3rem, 13vw, 9rem); line-height: .82; font-weight: 800; letter-spacing: -.05em;
  color: transparent; -webkit-text-stroke: 1px var(--ui-border-strong); margin: 0 0 2.5rem; user-select: none; }
.ed-foot-mark span { color: var(--ui-accent); -webkit-text-stroke: 0; }
.ed-foot-cols { display: grid; grid-template-columns: 1.6fr repeat(3, 1fr); gap: 2rem;
  border-top: 1px solid var(--ui-border); padding-top: 2rem; }
.ed-foot-cols h4 { font-family: var(--ui-mono); font-size: .65rem; letter-spacing: .14em; text-transform: uppercase;
  color: var(--ui-text); margin: 0 0 .9rem; }
.ed-foot-cols p { color: var(--ui-text-2); font-size: .85rem; max-width: 34ch; margin: 0; }
.ed-foot-cols a { display: block; color: var(--ui-text-2); text-decoration: none; font-size: .85rem; padding: .2rem 0; }
.ed-foot-cols a:hover { color: var(--ui-accent); }
.ed-foot-bottom { margin-top: 2rem; padding-top: 1.25rem; border-top: 1px solid var(--ui-border);
  font-family: var(--ui-mono); font-size: .64rem; letter-spacing: .08em; text-transform: uppercase;
  color: var(--ui-muted); display: flex; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
@media (max-width: 760px) { .ed-foot-cols { grid-template-columns: 1fr 1fr; } }

/* ---------- restrained reveal ---------- */
.js-reveal [data-reveal] { opacity: 0; transform: translateY(10px); }
.js-reveal [data-reveal].is-visible { opacity: 1; transform: none;
  transition: opacity .3s ease, transform .3s ease; transition-delay: var(--d, 0ms); }
@media (prefers-reduced-motion: reduce) {
  .js-reveal [data-reveal] { opacity: 1 !important; transform: none !important; }
  .ed-faq details[open] p { animation: none; }
}
`;

const REVEAL_SCRIPT = `
(function () {
  'use strict';
  var reduce = false;
  try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
  var items = document.querySelectorAll('[data-reveal]');
  if (reduce || !('IntersectionObserver' in window)) {
    for (var i = 0; i < items.length; i++) items[i].classList.add('is-visible');
    return;
  }
  document.body.classList.add('js-reveal');
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      io.unobserve(entry.target);
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
  for (var j = 0; j < items.length; j++) io.observe(items[j]);
  // Safety net: never leave content hidden if an observer never fires.
  setTimeout(function () {
    for (var k = 0; k < items.length; k++) items[k].classList.add('is-visible');
  }, 900);
})();`;

/* ------------------------------------------------------------------ */
/* Shared chrome                                                       */
/* ------------------------------------------------------------------ */

function footer(demoUrl) {
  return `<footer class="land-footer">
  <div class="ed-wrap">
    <div class="ed-foot-mark" aria-hidden="true">PAGE<span>/</span>AWARE</div>
    <div class="ed-foot-cols">
      <div>
        <h4>Page-aware chat</h4>
        <p>A page-aware AI chat widget that helps visitors understand your site's content.</p>
      </div>
      <div><h4>Product</h4><a href="/marketing">Overview</a><a href="/pricing">Pricing</a><a href="/dashboard/templates">Templates</a><a href="#faq">FAQ</a></div>
      <div><h4>Account</h4><a href="/login">Sign in</a><a href="/signup">Create account</a><a href="/dashboard">Dashboard</a><a href="/dashboard/settings">Settings</a></div>
      <div><h4>Support</h4><a href="${esc(demoUrl)}">Live demo</a><a href="/marketing#guides">Guides</a><a href="/marketing#faq">FAQ</a><a href="/pricing">Pricing</a></div>
    </div>
    <div class="ed-foot-bottom"><span>Demo product · 30-day introductory offer</span><span>No payment collected</span></div>
  </div>
</footer>`;
}

function publicNav(demoUrl) {
  return [
    { href: '/marketing', label: 'Product' },
    { href: '/pricing', label: 'Pricing' },
    { href: demoUrl, label: 'Live demo' },
  ];
}

function publicActions() {
  return [{ href: '/login', label: 'Sign in' }, { href: '/signup', label: 'Get started' }];
}

/* ------------------------------------------------------------------ */
/* Landing                                                             */
/* ------------------------------------------------------------------ */

/** Public product page. No authentication is required. */
function renderLanding({ demoUrl = 'http://127.0.0.1:8080/product.html', apiBase = '' } = {}) {
  const body = `
<section class="ed-hero"><div class="ed-wrap">
  <div class="ed-meta-row">
    <span>/ Page-aware AI chat</span><span>Contextual answers</span><span>Embed on any site</span><span>2026</span>
  </div>
  <h1 class="ed-h1" data-reveal>Answers about the page<br> your visitor is <em>already reading.</em></h1>
  <div class="ed-hero-foot">
    <p class="ed-lead" data-reveal style="--d:60ms">One script tag turns any page into a place where visitors can ask questions, get instant summaries and find the next step — without leaving the page.</p>
    <div class="ed-cta" data-reveal style="--d:120ms">
      <a class="ed-btn ed-btn--primary" href="/pricing">Get started <span aria-hidden="true">→</span></a>
      <a class="ed-btn" href="#showcase">See it work</a>
    </div>
  </div>
  <div class="ed-stats" data-reveal style="--d:160ms">
    <div><b>Any page</b><span>Context-aware answers</span></div>
    <div><b>Images</b><span>Visual understanding</span></div>
    <div><b>Streaming</b><span>Live replies</span></div>
    <div><b>3</b><span>Widget themes</span></div>
  </div>
</div></section>

<section class="ed-section" id="showcase"><div class="ed-wrap">
  <figure class="ed-figure land-showcase" data-reveal>
    <div class="ed-figure-head"><b>FIG. 01</b><span>Page-aware widget / interface</span></div>
    <div class="ed-figure-box">
      <div class="ed-stage">
        <div class="ed-host">
          <p class="ed-mono">Host page</p>
          <h3>Aura Pro Noise-Canceling Headphones</h3>
          <p class="price">$249.99</p>
          <div class="rule"></div><div class="rule short"></div><div class="rule"></div>
          <div class="tags"><span>IPX4</span><span>40h battery</span><span>2-year warranty</span></div>
        </div>
        <div class="ed-panel">
          <div class="ed-panel-head"><span class="dot" aria-hidden="true"></span>Page Assistant<span class="tag">READY</span></div>
          <div class="ed-panel-ctx">AURA PRO · PAGE CONTEXT READY</div>
          <div class="ed-log">
            <div class="ed-bubble user">Is this good for workouts in the rain?</div>
            <div class="ed-bubble bot">Yes for sweat and light rain. The page lists <b>IPX4</b>, a 40-hour battery and a 2-year warranty.<div class="ed-src">↳ SOURCE / PRODUCT SPECIFICATIONS</div></div>
          </div>
          <div class="ed-composer"><span>Ask about this page…</span><i aria-hidden="true"></i></div>
        </div>
      </div>
    </div>
    <figcaption class="ed-figcaption">
      <span>↳ The widget answering a question about the page it is embedded on.</span>
      <a href="${esc(demoUrl)}">Open the live demo →</a>
    </figcaption>
  </figure>
</div></section>

<section class="ed-section" id="product"><div class="ed-wrap">
  <div class="ed-section-head">
    <p class="ed-mono">/ Capabilities</p>
    <h2 class="ed-h2" data-reveal>Context first.<br>Interface second.</h2>
  </div>
  <div class="ed-rows">
    <div class="ed-row" data-reveal><span class="num">01</span><div><h3>Grounded in the page</h3><p>Reads visible text, headings, metadata and structured data. Page content is escaped and treated as untrusted, so hidden instructions cannot rewrite the assistant's rules.</p></div><span class="arrow" aria-hidden="true">→</span></div>
    <div class="ed-row" data-reveal><span class="num">02</span><div><h3>Visual understanding</h3><p>Images, structured content and relevant page details are brought into the conversation.</p></div><span class="arrow" aria-hidden="true">→</span></div>
    <div class="ed-row" data-reveal><span class="num">03</span><div><h3>Privacy-minded</h3><p>Sensitive details are handled carefully, and analytics never store message text.</p></div><span class="arrow" aria-hidden="true">→</span></div>
    <div class="ed-row" data-reveal><span class="num">04</span><div><h3>Works with your site</h3><p>Designed to sit alongside your existing styles without conflicts.</p></div><span class="arrow" aria-hidden="true">→</span></div>
    <div class="ed-row" data-reveal><span class="num">05</span><div><h3>Streaming replies</h3><p>Answers arrive over server-sent events with a gentle typewriter, plus starter questions and compact generated cards.</p></div><span class="arrow" aria-hidden="true">→</span></div>
    <div class="ed-row" data-reveal><span class="num">06</span><div><h3>Fits every visitor</h3><p>Dark, light and high-contrast themes, with motion that respects reduced-motion preferences.</p></div><span class="arrow" aria-hidden="true">→</span></div>
  </div>
</div></section>

<section class="ed-section"><div class="ed-wrap">
  <div class="ed-two">
    <div data-reveal>
      <p class="ed-mono">/ The surface</p>
      <h2 class="ed-h2" style="margin:.8rem 0 1.2rem">A chat surface that fits your site.</h2>
      <p class="ed-lead" style="max-width:46ch">The widget is designed to sit inside your site: it streams answers, suggests follow-ups, renders compact cards and respects reduced motion.</p>
    </div>
    <ul class="ed-list" data-reveal style="--d:80ms">
      <li><span class="k">A</span><span><b>Styles stay separate</b> — no conflicts with your site</span></li>
      <li><span class="k">B</span><span><b>Streaming replies</b> with a gentle typewriter</span></li>
      <li><span class="k">C</span><span><b>Keyboard and screen-reader ready</b></span></li>
      <li><span class="k">D</span><span><b>Dark, light and high-contrast</b> themes</span></li>
    </ul>
  </div>

  <div class="ed-band" data-reveal>
    <div>
      <p class="ed-mono ed-mono--accent">/ The whole flow</p>
      <h3 class="ed-h2" style="font-size:clamp(1.6rem,3vw,2.3rem);margin:.7rem 0 1rem">From template to live embed.</h3>
      <p class="ed-lead" style="max-width:44ch">Claim a preset once, apply it to a widget, then copy the snippet. Your embed key is shown once when you create or rotate it.</p>
      <div class="ed-steps"><span>Claim</span><span>Apply</span><span>Copy</span><span>Go live</span></div>
    </div>
    <pre class="code"><span class="c">&lt;!-- copy from your dashboard --&gt;</span>
&lt;script src="<span class="k">.../widget.js</span>"
  data-widget-id="w_..."
  data-embed-key="..."
  data-theme="dark"
  data-greeting="Need a hand?"&gt;
&lt;/script&gt;</pre>
  </div>
</div></section>

<section class="ed-section"><div class="ed-wrap">
  <div class="ed-section-head">
    <p class="ed-mono">/ Everything around the chat</p>
    <h2 class="ed-h2" data-reveal>One place to run the whole loop.</h2>
  </div>
  <div class="ed-index">
    <div data-reveal><span class="num">01</span><h3>Embed</h3><p>Set up a widget for each site and copy a ready-made snippet.</p></div>
    <div data-reveal style="--d:60ms"><span class="num">02</span><h3>Analytics</h3><p>Conversations, response times, errors and feedback for each widget.</p></div>
    <div data-reveal style="--d:120ms"><span class="num">03</span><h3>Templates</h3><p>Save reusable widget configurations and apply them to any widget.</p></div>
  </div>
</div></section>

<section class="ed-section ed-section--tight"><div class="ed-wrap">
  <div class="ed-section-head">
    <p class="ed-mono">/ Integration</p>
    <h2 class="ed-h2" data-reveal>Works how your pages already work.</h2>
  </div>
  <div class="ed-strip" data-reveal>
    <div><b>One snippet</b>Add the widget to your site</div>
    <div><b>Works on any origin</b>Embed across your pages</div>
    <div><b>Your existing pages</b>HTML, Markdown, docs, storefronts</div>
  </div>
</div></section>

<section class="ed-section" id="guides"><div class="ed-wrap">
  <div class="ed-section-head">
    <p class="ed-mono">/ Resources</p>
    <h2 class="ed-h2" data-reveal>Start with something small.</h2>
  </div>
  <div class="ed-links">
    <a href="${esc(demoUrl)}" data-reveal><span class="idx">01</span><div><h3>Open the live demo</h3><p>See the widget in action on a product page and a long article.</p></div><span class="go">Try it →</span></a>
    <a href="/dashboard/templates" data-reveal style="--d:60ms"><span class="idx">02</span><div><h3>Pick a template</h3><p>Six presets for support, commerce, docs and publishing. Claim once, apply anywhere.</p></div><span class="go">Browse →</span></a>
    <a href="#faq" data-reveal style="--d:120ms"><span class="idx">03</span><div><h3>Read the FAQ</h3><p>How access, templates and the introductory offer work.</p></div><span class="go">Learn →</span></a>
  </div>
</div></section>

<section class="ed-section" id="faq"><div class="ed-wrap">
  <div class="ed-section-head">
    <p class="ed-mono">/ Frequently asked questions</p>
    <h2 class="ed-h2" data-reveal>Clear answers, no fine print.</h2>
  </div>
  <div class="ed-faq" data-reveal>
    <details><summary>Is there a cost?</summary><p>Start with the 30-day introductory offer at $0. No payment is collected during this period.</p></details>
    <details><summary>What data leaves the page?</summary><p>The widget sends the visible page context and, when images are enabled, image data to the AI service. Sensitive patterns such as emails and card numbers are redacted first.</p></details>
    <details><summary>Is analytics stored?</summary><p>Analytics record counts and hashed session and page identifiers. They never store message text, page content or IP addresses.</p></details>
    <details><summary>Can I use it on more than one site?</summary><p>Yes. Create a widget per site, set its allowed origins and use the snippet from your dashboard.</p></details>
  </div>
</div></section>

<section class="ed-cta-section"><div class="ed-wrap">
  <p class="ed-mono ed-mono--accent">/ Get started</p>
  <h2 data-reveal>Build something real in minutes.</h2>
  <div class="ed-cta-row" data-reveal style="--d:80ms">
    <a class="ed-btn ed-btn--primary" href="/signup">Create account <span aria-hidden="true">→</span></a>
    <a class="ed-btn" href="/pricing">See pricing</a>
  </div>
</div></section>`;

  return ui.shell({
    title: 'Page-aware chat widget — answers about the page your visitor is reading',
    active: '/marketing',
    body,
    css: LAND_CSS,
    script: REVEAL_SCRIPT,
    nav: publicNav(demoUrl),
    navActions: publicActions(),
    mainClass: 'land-main',
    footer: footer(demoUrl),
  });
}

/* ------------------------------------------------------------------ */
/* Pricing                                                             */
/* ------------------------------------------------------------------ */

/** Public pricing page with one clear CTA into signup/login. */
function renderPricing({ demoUrl = 'http://127.0.0.1:8080/product.html' } = {}) {
  const body = `
<section class="ed-hero"><div class="ed-wrap">
  <div class="ed-meta-row"><span>/ Pricing</span><span>One plan</span><span>30-day offer</span></div>
  <h1 class="ed-h1" data-reveal>One plan.<br> Everything included.</h1>
  <p class="ed-lead" data-reveal style="--d:60ms">Start with the introductory offer, explore your dashboard and put the widget on your own website.</p>
</div></section>

<section class="ed-section"><div class="ed-wrap">
  <div class="ed-plan">
    <div data-reveal>
      <p class="ed-mono ed-mono--accent">/ Get started</p>
      <h2 class="ed-h2" style="margin:.8rem 0 .6rem">$0 <span style="font-size:.9rem;color:var(--ui-muted);letter-spacing:0">30 days of access</span></h2>
      <p class="ed-lead" style="max-width:44ch">Explore the full PAGE/AWARE experience, configure your widget and try it on your own website.</p>
      <div class="ed-cta" style="margin-top:1.4rem">
        <a class="ed-btn ed-btn--primary" href="/signup">Get started <span aria-hidden="true">→</span></a>
        <a class="ed-btn" href="/login">Already have an account?</a>
      </div>
      <p class="ed-note">Start with the introductory offer. No payment is collected during this period.</p>
    </div>
    <ul class="ed-list ed-plan-features" data-reveal style="--d:80ms">
      <li><span class="k">01</span><span><b>Page-aware chat</b>Contextual answers from the page</span></li>
      <li><span class="k">02</span><span><b>Visual understanding</b>Images and structured content</span></li>
      <li><span class="k">03</span><span><b>Ready to embed</b>One snippet per site</span></li>
      <li><span class="k">04</span><span><b>Templates and analytics</b>Reusable configs and visitor insights</span></li>
    </ul>
  </div>
</div></section>

<section class="ed-section"><div class="ed-wrap">
  <div class="ed-section-head">
    <p class="ed-mono">/ What you get</p>
    <h2 class="ed-h2" data-reveal>Everything you need to get started.</h2>
  </div>
  <div class="ed-rows">
    <div class="ed-row" data-reveal><span class="num">01</span><div><h3>Page-aware chat</h3><p>Give visitors contextual answers based on the webpage they are currently exploring.</p></div><span class="arrow" aria-hidden="true">→</span></div>
    <div class="ed-row" data-reveal><span class="num">02</span><div><h3>Visual understanding</h3><p>Bring images, structured content and relevant page information into conversations.</p></div><span class="arrow" aria-hidden="true">→</span></div>
    <div class="ed-row" data-reveal><span class="num">03</span><div><h3>Ready to embed</h3><p>Configure the chat experience and integrate the widget into your website.</p></div><span class="arrow" aria-hidden="true">→</span></div>
    <div class="ed-row" data-reveal><span class="num">04</span><div><h3>Templates and analytics</h3><p>Manage reusable widget configurations and understand how visitors interact with them.</p></div><span class="arrow" aria-hidden="true">→</span></div>
  </div>
</div></section>

<section class="ed-section"><div class="ed-wrap">
  <div class="ed-section-head">
    <p class="ed-mono">/ Where to next</p>
    <h2 class="ed-h2" data-reveal>See it before you build.</h2>
  </div>
  <div class="ed-links">
    <a href="${esc(demoUrl)}" data-reveal><span class="idx">01</span><div><h3>Live demo pages</h3><p>Two pages on a different origin, both embedding the widget.</p></div><span class="go">Open demo →</span></a>
    <a href="/dashboard/templates" data-reveal style="--d:60ms"><span class="idx">02</span><div><h3>Template catalog</h3><p>Six presets you can claim and apply after signup.</p></div><span class="go">Browse →</span></a>
    <a href="/marketing#faq" data-reveal style="--d:120ms"><span class="idx">03</span><div><h3>Product FAQ</h3><p>Privacy, data handling and how the demo is set up.</p></div><span class="go">Read →</span></a>
  </div>
</div></section>

<section class="ed-cta-section"><div class="ed-wrap">
  <p class="ed-mono ed-mono--accent">/ Get started</p>
  <h2 data-reveal>Start with a page you already have.</h2>
  <div class="ed-cta-row" data-reveal style="--d:80ms">
    <a class="ed-btn ed-btn--primary" href="/signup">Create account <span aria-hidden="true">→</span></a>
    <a class="ed-btn" href="/marketing">Back to product</a>
  </div>
</div></section>`;

  return ui.shell({
    title: 'Pricing — page-aware chat widget',
    active: '/pricing',
    body,
    css: LAND_CSS,
    script: REVEAL_SCRIPT,
    nav: publicNav(demoUrl),
    navActions: publicActions(),
    mainClass: 'land-main',
    footer: footer(demoUrl),
  });
}

module.exports = { renderLanding, renderPricing, LAND_CSS, REVEAL_SCRIPT };
