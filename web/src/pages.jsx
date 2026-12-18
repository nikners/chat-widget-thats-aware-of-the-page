import React from 'react';
import { DEMO_URL, Showcase, HeroAtmosphere, Icon, FlowIllustration } from './components.jsx';

/* ------------------------------------------------------------------ */
/* Landing                                                             */
/* ------------------------------------------------------------------ */

export function Landing() {
  return (
    <>
      <section className="ed-hero"><HeroAtmosphere /><div className="ed-wrap">
        <div className="ed-meta-row">
          <span>/ Page-aware AI chat</span><span>Node 18+</span><span>Zero runtime dependencies</span><span>2026</span>
        </div>
        <h1 className="ed-h1">
          <span className="hero-line"><span>Answers about the page</span></span>
          <span className="hero-line"><span>your visitor is <em>already reading.</em></span></span>
        </h1>
        <div className="ed-hero-foot">
          <p className="ed-lead hero-fade hero-fade--1">One script tag turns any page into a place where visitors can ask questions, get instant summaries and find the next step — without leaving the page.</p>
          <div className="ed-cta hero-fade hero-fade--2">
            <a className="ed-btn ed-btn--primary" href="/pricing">Get started <span aria-hidden="true">→</span></a>
            <a className="ed-btn" href="#showcase">See it work</a>
          </div>
        </div>
        <div className="ed-stats" data-reveal style={{ '--d': '160ms' }}>
          <div><b>0</b><span>Runtime dependencies</span></div>
          <div><b>Shadow DOM</b><span>Isolated styles</span></div>
          <div><b>SSE</b><span>Streaming replies</span></div>
          <div><b>3</b><span>Widget themes</span></div>
        </div>
      </div></section>

      <section className="ed-section ed-section--surface" id="showcase"><div className="ed-wrap"><Showcase /></div></section>

      <section className="ed-section" id="product"><div className="ed-wrap">
        <div className="ed-section-head">
          <p className="ed-mono">/ Capabilities</p>
          <h2 className="ed-h2" data-reveal>Context first.<br />Interface second.</h2>
        </div>
        <div className="ed-rows">
          <Row num="01" title="Grounded in the page" icon="page">Reads visible text, headings, metadata and structured data. Page content is escaped and treated as untrusted, so hidden instructions cannot rewrite the assistant&apos;s rules.</Row>
          <Row num="02" title="Images as real input" icon="image">Page images go straight to the model as inline data, so it sees the actual picture rather than a lossy text description.</Row>
          <Row num="03" title="Safe by default" icon="shield">SSRF-safe image fetching, PII redaction before the prompt is built, and no raw message text in analytics.</Row>
          <Row num="04" title="One shadow root" icon="layers">The widget is isolated in a Shadow DOM: host-page CSS cannot leak in and its styles cannot leak out.</Row>
          <Row num="05" title="Streaming replies" icon="stream">Answers arrive over server-sent events with a gentle typewriter, plus starter questions and compact generated cards.</Row>
          <Row num="06" title="Themes and reduced motion" icon="motion">Dark, light and high-contrast themes, and every animation yields to <code>prefers-reduced-motion</code>.</Row>
        </div>
      </div></section>

      <section className="ed-section"><div className="ed-wrap">
        <div className="ed-two">
          <div data-reveal>
            <p className="ed-mono">/ The surface</p>
            <h2 className="ed-h2" style={{ margin: '.8rem 0 1.2rem' }}>A chat surface that fits your site.</h2>
            <p className="ed-lead" style={{ maxWidth: '46ch' }}>The widget lives in a Shadow DOM, so your styles stay out and its styles stay in. It streams answers, suggests follow-ups, renders compact cards and respects reduced motion.</p>
          </div>
          <ul className="ed-list" data-reveal style={{ '--d': '80ms' }}>
            <li><span className="k">A</span><span><b>One shadow root</b> — no CSS leaks either way</span></li>
            <li><span className="k">B</span><span><b>Streaming replies</b> with a gentle typewriter</span></li>
            <li><span className="k">C</span><span><b>Keyboard and screen-reader ready</b></span></li>
            <li><span className="k">D</span><span><b>Dark, light and high-contrast</b> themes</span></li>
          </ul>
        </div>

        <div className="ed-band" data-reveal>
          <div>
            <p className="ed-mono ed-mono--accent">/ The whole flow</p>
            <h3 className="ed-h2" style={{ fontSize: 'clamp(1.6rem,3vw,2.3rem)', margin: '.7rem 0 1rem' }}>From template to live embed.</h3>
            <p className="ed-lead" style={{ maxWidth: '44ch' }}>Claim a preset once, apply it to a widget, then copy the snippet. Embed keys are stored only as hashes and shown once when rotated.</p>
            <div className="ed-steps"><span>Claim</span><span>Apply</span><span>Copy</span><span>Go live</span></div>
          </div>
          <pre className="code"><span className="c">{'<!-- copy from your dashboard -->'}</span>{'\n'}{'<script src="'}<span className="k">{'.../widget.js'}</span>{'"\n  data-widget-id="w_..."\n  data-embed-key="..."\n  data-theme="dark"\n  data-greeting="Need a hand?">\n'}{'</scr' + 'ipt>'}</pre>
        </div>
      </div></section>

      <section className="ed-section"><div className="ed-wrap">
        <div className="ed-section-head">
          <p className="ed-mono">/ Everything around the chat</p>
          <h2 className="ed-h2" data-reveal>One place to run the whole loop.</h2>
        </div>
        <div className="ed-index">
          <div data-reveal><span className="num">01</span><h3>Embed</h3><p>Register a widget, rotate its key and copy a ready-made snippet. Attribution stays optional until you switch analytics to live mode.</p></div>
          <div data-reveal style={{ '--d': '60ms' }}><span className="num">02</span><h3>Analytics</h3><p>Conversations, latency, errors, fallbacks and feedback — scoped per widget. Sessions and pages are hashed; message text is never stored.</p></div>
          <div data-reveal style={{ '--d': '120ms' }}><span className="num">03</span><h3>Templates</h3><p>Claim a preset once, apply it to a widget and keep it in your library. No visual editor, just a fast, repeatable setup.</p></div>
        </div>
      </div></section>

      <section className="ed-section ed-section--tight"><div className="ed-wrap">
        <div className="ed-section-head">
          <p className="ed-mono">/ Integration</p>
          <h2 className="ed-h2" data-reveal>Works how your pages already work.</h2>
        </div>
        <div className="ed-strip" data-reveal>
          <div><b>One script tag</b>No build step, no framework</div>
          <div><b>Cross-origin by design</b>Demo pages on another port</div>
          <div><b>Your existing pages</b>HTML, Markdown, docs, storefronts</div>
        </div>
        <div style={{ marginTop: '1.75rem' }} data-reveal><FlowIllustration /></div>
      </div></section>

      <section className="ed-section" id="guides"><div className="ed-wrap">
        <div className="ed-section-head">
          <p className="ed-mono">/ Resources</p>
          <h2 className="ed-h2" data-reveal>Start with something small.</h2>
        </div>
        <div className="ed-links">
          <a href={DEMO_URL} data-reveal><span className="idx">01</span><div><h3>Open the live demo</h3><p>A product page and a long article, each embedding the widget from another origin.</p></div><span className="go">Try it →</span></a>
          <a href="/dashboard/templates" data-reveal style={{ '--d': '60ms' }}><span className="idx">02</span><div><h3>Pick a template</h3><p>Six presets for support, commerce, docs and publishing. Claim once, apply anywhere.</p></div><span className="go">Browse →</span></a>
          <a href="#faq" data-reveal style={{ '--d': '120ms' }}><span className="idx">03</span><div><h3>Read the FAQ</h3><p>What is stored, what is simulated, and how entitlement gating works.</p></div><span className="go">Learn →</span></a>
        </div>
      </div></section>

      <section className="ed-section" id="faq"><div className="ed-wrap">
        <div className="ed-section-head">
          <p className="ed-mono">/ Frequently asked questions</p>
          <h2 className="ed-h2" data-reveal>Clear answers, no fine print.</h2>
        </div>
        <div className="ed-faq" data-reveal>
          <Faq q="Is this a real paid product?">No. Accounts, subscriptions and checkout are simulated for this demo. No card is processed and no charge is made.</Faq>
          <Faq q="What data leaves the page?">The widget sends the visible page context and, when enabled, image bytes to Gemini. Emails, card numbers and similar patterns are redacted first.</Faq>
          <Faq q="Is analytics stored?">Only when <code>ANALYTICS_MODE</code> is <code>demo</code> or <code>live</code>. Events contain counts and hashes — never message text, page content or IP addresses.</Faq>
          <Faq q="Can I use it on more than one site?">Yes. Register a widget per embed, set its allowed origins, then use the snippet from your dashboard. Platform operators have a separate, token-gated console.</Faq>
        </div>
      </div></section>

      <ClosingCta title="Build something real in minutes." primary={{ href: '/signup', label: 'Create account' }} secondary={{ href: '/pricing', label: 'See pricing' }} />
    </>
  );
}

function Row({ num, title, icon, children }) {
  return (
    <div className="ed-row" data-reveal>
      <span className="num">{num}</span>
      <div><h3>{icon ? <Icon name={icon} /> : null}{title}</h3><p>{children}</p></div>
      <span className="arrow" aria-hidden="true">→</span>
    </div>
  );
}

function Faq({ q, children }) {
  return (
    <details><summary>{q}</summary><p>{children}</p></details>
  );
}

function ClosingCta({ title, primary, secondary }) {
  return (
    <section className="ed-cta-section"><div className="ed-wrap">
      <p className="ed-mono ed-mono--accent">/ Get started</p>
      <h2 data-reveal>{title}</h2>
      <div className="ed-cta-row" data-reveal style={{ '--d': '80ms' }}>
        <a className="ed-btn ed-btn--primary" href={primary.href}>{primary.label} <span aria-hidden="true">→</span></a>
        <a className="ed-btn" href={secondary.href}>{secondary.label}</a>
      </div>
    </div></section>
  );
}

/* ------------------------------------------------------------------ */
/* Pricing                                                             */
/* ------------------------------------------------------------------ */

export function Pricing() {
  return (
    <>
      <section className="ed-hero"><div className="ed-wrap">
        <div className="ed-meta-row"><span>/ Pricing</span><span>One plan</span><span>Demo checkout</span></div>
        <h1 className="ed-h1" data-reveal>One plan.<br /> The whole product.</h1>
        <p className="ed-lead" data-reveal style={{ '--d': '60ms' }}>Everything below is enabled by the demo subscription. Start free, explore the dashboard, and put the widget on a real page.</p>
      </div></section>

      <section className="ed-section"><div className="ed-wrap">
        <div className="ed-plan">
          <div data-reveal>
            <p className="ed-mono ed-mono--accent">/ Enterprise · demo</p>
            <h2 className="ed-h2" style={{ margin: '.8rem 0 .6rem' }}>$0 <span style={{ fontSize: '.9rem', color: 'var(--ui-muted)', letterSpacing: 0 }}>during the demo</span></h2>
            <p className="ed-lead" style={{ maxWidth: '44ch' }}>A 30-day demo subscription, created locally when you subscribe. Nothing is charged.</p>
            <div className="ed-cta" style={{ marginTop: '1.4rem' }}>
              <a className="ed-btn ed-btn--primary" href="/signup">Get started <span aria-hidden="true">→</span></a>
              <a className="ed-btn" href="/login">I already have an account</a>
            </div>
            <p className="ed-note">Demo checkout only — no card is processed and no real charge is made.</p>
          </div>
          <ul className="ed-list ed-plan-features" data-reveal style={{ '--d': '80ms' }}>
            <li><span className="k">01</span><span><b>Page-aware chat</b>Streaming replies, suggestions, feedback and cards</span></li>
            <li><span className="k">02</span><span><b>Visual grounding</b>Images sent directly as inline data</span></li>
            <li><span className="k">03</span><span><b>Templates + library</b>Claim once, apply to any widget</span></li>
            <li><span className="k">04</span><span><b>Per-widget analytics</b>Hashed sessions and pages, no message text</span></li>
          </ul>
        </div>
      </div></section>

      <section className="ed-section"><div className="ed-wrap">
        <div className="ed-section-head">
          <p className="ed-mono">/ What you are getting</p>
          <h2 className="ed-h2" data-reveal>Honest about what runs.</h2>
        </div>
        <div className="ed-index" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div data-reveal style={{ paddingRight: '2rem' }}><span className="num">A</span><h3>Real, locally</h3><p>Auth, sessions, entitlement gating, the embed widget, analytics hashing and template claims all run with zero dependencies.</p></div>
          <div data-reveal style={{ borderRight: 0, paddingRight: 0 }}><span className="num">B</span><h3>Simulated</h3><p>Checkout, payment methods and the platform token login. JSONL stores are not a transactional database.</p></div>
        </div>
      </div></section>

      <section className="ed-section"><div className="ed-wrap">
        <div className="ed-section-head">
          <p className="ed-mono">/ Where to next</p>
          <h2 className="ed-h2" data-reveal>See it before you build.</h2>
        </div>
        <div className="ed-links">
          <a href={DEMO_URL} data-reveal><span className="idx">01</span><div><h3>Live demo pages</h3><p>Two pages on a different origin, both embedding the widget.</p></div><span className="go">Open demo →</span></a>
          <a href="/dashboard/templates" data-reveal style={{ '--d': '60ms' }}><span className="idx">02</span><div><h3>Template catalog</h3><p>Six presets you can claim and apply after signup.</p></div><span className="go">Browse →</span></a>
          <a href="/marketing#faq" data-reveal style={{ '--d': '120ms' }}><span className="idx">03</span><div><h3>Product FAQ</h3><p>Privacy, data handling and how the demo is set up.</p></div><span className="go">Read →</span></a>
        </div>
      </div></section>

      <ClosingCta title="Start with a page you already have." primary={{ href: '/signup', label: 'Create account' }} secondary={{ href: '/marketing', label: 'Back to product' }} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Auth (login / signup)                                               */
/* ------------------------------------------------------------------ */

export function AuthPage({ mode }) {
  const isSignup = mode === 'signup';
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    setError('');
    const email = event.target.email.value.trim();
    const password = event.target.password.value;
    if (!email || !password) { setError('Email and password are required.'); return; }
    setBusy(true);
    try {
      const res = await fetch(isSignup ? '/auth/signup' : '/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 200 || res.status === 201) { window.location.href = '/dashboard'; return; }
      if (res.status === 409) setError('That email already has an account. Try signing in.');
      else if (res.status === 401) setError('Invalid email or password.');
      else if (res.status === 429) setError('Too many attempts. Wait a moment and try again.');
      else if (res.status === 400) setError(data.error || 'Check your details and try again.');
      else setError('Something went wrong (' + res.status + '). Try again.');
    } catch (err) {
      setError('Network error. Check your connection.');
    }
    setBusy(false);
  }

  return (
    <section className="ed-section" style={{ borderBottom: 0 }}><div className="ed-wrap" style={{ maxWidth: '760px' }}>
      <p className="ed-mono ed-mono--accent">/ Customer account</p>
      <h1 className="ed-h1" style={{ fontSize: 'clamp(2.4rem,5vw,3.6rem)', margin: '.8rem 0 1.5rem' }}>{isSignup ? 'Create your account.' : 'Sign in.'}</h1>
      <p className="ed-lead" style={{ marginBottom: '2rem' }}>{isSignup ? 'Start with a free demo account. No card, no charge.' : 'Manage your subscription, embed snippet and analytics.'}</p>

      <form id="auth-form" onSubmit={onSubmit} noValidate style={{ maxWidth: '420px' }}>
        <label className="ui-field" htmlFor="email"><span>Email</span>
          <input className="ui-input" id="email" name="email" type="email" autoComplete="email" required />
        </label>
        <label className="ui-field" htmlFor="password"><span>Password{isSignup ? ' (min 8 characters)' : ''}</span>
          <input className="ui-input" id="password" name="password" type="password" autoComplete={isSignup ? 'new-password' : 'current-password'} required />
        </label>
        <button id="submit" className="ui-btn ui-btn--primary" type="submit" disabled={busy} style={{ width: '100%' }}>
          {busy ? 'Working…' : isSignup ? 'Create account' : 'Sign in'}
        </button>
      </form>
      {error ? <p id="error" className="ui-alert ui-alert--bad" role="alert">{error}</p> : <p id="error" className="hidden" role="alert"></p>}
      <hr className="ui-divider" style={{ maxWidth: '420px' }} />
      <p className="muted" style={{ margin: 0 }}>
        {isSignup ? <>Already have an account? <a href="/login">Sign in</a>.</> : <>New here? <a href="/signup">Create an account</a>.</>}
      </p>
    </div></section>
  );
}
