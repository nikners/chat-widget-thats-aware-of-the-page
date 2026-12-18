import React from 'react';

const cfg = (typeof window !== 'undefined' && window.__APP_CONFIG__) || {};
const isPlaceholder = (v) => !v || String(v).indexOf('__') === 0;

/** Demo page URL, injected by the server or a dev default. */
export const DEMO_URL = isPlaceholder(cfg.demoUrl)
  ? 'http://127.0.0.1:8080/product.html'
  : cfg.demoUrl;

/** Shared top navigation. Same markup/classes as the vanilla design system. */
export function Nav({ active }) {
  const [scrolled, setScrolled] = React.useState(false);
  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const current = (href) => (href === active ? 'page' : undefined);
  return (
    <nav className={'ui-nav' + (scrolled ? ' is-scrolled' : '')} aria-label="Primary">
      <a className="ui-brand" href="/marketing">
        <span className="ui-mark" aria-hidden="true">W</span>Chat Widget
      </a>
      <div className="ui-nav-links">
        <a href="/marketing" aria-current={current('/marketing')}>Product</a>
        <a href="/pricing" aria-current={current('/pricing')}>Pricing</a>
        <a href={DEMO_URL}>Live demo</a>
      </div>
      <div className="ui-nav-actions">
        <a className="ui-btn" href="/login">Sign in</a>
        <a className="ui-btn ui-btn--primary" href="/signup">Get started</a>
      </div>
    </nav>
  );
}

export function Footer() {
  return (
    <footer className="land-footer">
      <div className="ed-wrap">
        <div className="ed-foot-mark" aria-hidden="true">PAGE<span>/</span>AWARE</div>
        <div className="ed-foot-cols">
          <div>
            <h4>Page-aware chat</h4>
            <p>A small widget that reads the page your visitor is on and answers questions about it. Zero runtime dependencies.</p>
          </div>
          <div><h4>Product</h4><a href="/marketing">Overview</a><a href="/pricing">Pricing</a><a href="/dashboard/templates">Templates</a><a href="#faq">FAQ</a></div>
          <div><h4>Account</h4><a href="/login">Sign in</a><a href="/signup">Create account</a><a href="/dashboard">Dashboard</a><a href="/dashboard/settings">Settings</a></div>
          <div><h4>Platform</h4><a href="/health">Health</a><a href="/metrics">Metrics</a><a href="/admin/analytics">Operator console</a><a href="/widget.js">widget.js</a></div>
        </div>
        <div className="ed-foot-bottom"><span>Demo product · accounts, checkout and payments are simulated</span><span>No card is processed</span></div>
      </div>
    </footer>
  );
}

/* ------------------------------------------------------------------ */
/* Ambient hero background                                             */
/* ------------------------------------------------------------------ */

export function HeroAtmosphere() {
  return (
    <div className="hero-atmo" aria-hidden="true">
      <div className="hero-glow hero-glow--a" />
      <div className="hero-glow hero-glow--b" />
      <div className="hero-grid" />
      <svg className="hero-mesh" viewBox="0 0 600 400" preserveAspectRatio="xMidYMid slice">
        <g className="mesh-lines">
          <path d="M30 330 L170 210 L310 260 L440 120 L580 180" />
          <path d="M60 110 L210 160 L330 70 L480 150 L590 80" />
          <path d="M110 380 L230 300 L370 345 L510 280" />
        </g>
        <g className="mesh-nodes">
          <circle cx="170" cy="210" r="2.5" /><circle cx="310" cy="260" r="2.5" />
          <circle cx="440" cy="120" r="2.5" /><circle cx="210" cy="160" r="2.5" />
          <circle cx="330" cy="70" r="2.5" /><circle cx="480" cy="150" r="2.5" />
          <circle cx="230" cy="300" r="2.5" /><circle cx="370" cy="345" r="2.5" />
        </g>
      </svg>
      <span className="hero-tag hero-tag--a"><i />Page context</span>
      <span className="hero-tag hero-tag--b"><i />SSE stream</span>
      <span className="hero-tag hero-tag--c"><i />Shadow DOM</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Custom inline icons (no icon library is installed)                  */
/* ------------------------------------------------------------------ */

const ICON_PATHS = {
  page: <><rect x="5" y="3" width="14" height="18" rx="1.5" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="1.5" /><circle cx="8.5" cy="9" r="1.5" /><path d="m4 17 5-5 4 4 2-2 5 5" /><line className="scan-bar" x1="4" y1="12" x2="20" y2="12" /></>,
  shield: <><path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" /><path d="m9 12 2 2 4-4" /></>,
  layers: <><rect x="8" y="5" width="8" height="4" rx="1" /><rect x="4" y="9" width="16" height="4" rx="1" /><rect x="6" y="13" width="12" height="4" rx="1" /></>,
  stream: <polyline points="3 12 8 12 10 7 13 17 15 12 21 12" />,
  motion: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" /></>,
};

export function Icon({ name }) {
  return (
    <svg className={'ed-icon ed-icon--' + name} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {ICON_PATHS[name] || null}
    </svg>
  );
}

/** Small animated node/flow illustration used as section ambience. */
export function FlowIllustration({ label }) {
  return (
    <svg className="flow-svg" viewBox="0 0 320 90" role="img" aria-label={label || 'Page context flows through the widget to analytics events'}>
      <path className="flow-line" d="M40 45 H130" />
      <path className="flow-line flow-line--accent" d="M210 45 H280" />
      <path className="flow-line" d="M130 45 H210" />
      <rect className="flow-node" x="10" y="34" width="30" height="22" rx="4" />
      <rect className="flow-node flow-node--accent" x="130" y="30" width="80" height="30" rx="6" />
      <rect className="flow-node" x="280" y="34" width="30" height="22" rx="4" />
      <circle className="flow-dot" cx="130" cy="45" r="2.5" />
      <circle className="flow-dot" cx="210" cy="45" r="2.5" />
      <text className="flow-label" x="18" y="72">page</text>
      <text className="flow-label" x="152" y="72">widget</text>
      <text className="flow-label" x="286" y="72">events</text>
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Product showcase (animated demo loop)                                */
/* ------------------------------------------------------------------ */

const CURSOR = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 3l14 7-6 1.5L10 18z" fill="currentColor" stroke="none" />
  </svg>
);

export function Showcase() {
  return (
    <figure className="ed-figure land-showcase" data-reveal>
      <div className="ed-figure-head"><b>FIG. 01</b><span>Page-aware widget / interface</span></div>
      <div className="ed-figure-box">
        <div className="ed-stage demo-stage">
          <div className="ed-host demo-host">
            <p className="ed-mono">Host page</p>
            <h3>Aura Pro Noise-Canceling Headphones</h3>
            <p className="price">$249.99</p>
            <ul className="demo-specs">
              <li className="demo-spec demo-spec--target"><span>IPX4 water resistance</span><i>sweat &amp; rain</i></li>
              <li className="demo-spec"><span>40-hour battery</span><i>ANC on</i></li>
              <li className="demo-spec"><span>2-year warranty</span><i>limited</i></li>
            </ul>
            <span className="demo-cursor">{CURSOR}</span>
            <span className="demo-scan" aria-hidden="true"></span>
          </div>
          <svg className="demo-connect" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path pathLength="100" d="M44 54 C 56 54, 54 34, 64 34" />
          </svg>
          <div className="ed-panel demo-panel">
            <div className="ed-panel-head"><span className="dot" aria-hidden="true"></span>Page Assistant<span className="tag">READY</span></div>
            <div className="ed-panel-ctx">AURA PRO · 4,034 CHARS EXTRACTED</div>
            <div className="ed-log">
              <div className="ed-bubble user demo-msg demo-msg-user">Is this good for workouts in the rain?</div>
              <div className="ed-bubble bot demo-msg demo-msg-bot">Yes for sweat and light rain. The page lists <b>IPX4</b>, a 40-hour battery and a 2-year warranty.<div className="ed-src">↳ SOURCE / PRODUCT SPECIFICATIONS</div></div>
            </div>
            <div className="ed-composer"><span>Ask about this page…</span><i aria-hidden="true"></i></div>
          </div>
        </div>
      </div>
      <figcaption className="ed-figcaption">
        <span>↳ Illustrative view of the real widget. Functionality unchanged.</span>
        <a href={DEMO_URL}>Open the live demo →</a>
      </figcaption>
    </figure>
  );
}
