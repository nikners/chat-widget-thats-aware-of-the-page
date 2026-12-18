import React from 'react';
import { Nav, Footer } from './components.jsx';
import { Landing, Pricing, AuthPage } from './pages.jsx';

const PRODUCT_TITLE = 'Page-aware chat widget — answers about the page your visitor is reading';

function route(pathname) {
  if (pathname === '/pricing') return { page: <Pricing />, active: '/pricing', title: 'Pricing — page-aware chat widget' };
  if (pathname === '/login') return { page: <AuthPage mode="login" />, active: '', title: 'Sign in' };
  if (pathname === '/signup') return { page: <AuthPage mode="signup" />, active: '', title: 'Create account' };
  return { page: <Landing />, active: '/marketing', title: PRODUCT_TITLE };
}

export default function App() {
  const path = typeof window !== 'undefined' ? window.location.pathname : '/';
  const current = route(path);

  React.useEffect(() => {
    document.title = current.title;
  }, [current.title]);

  React.useEffect(() => {
    // Editorial reveals, mirroring the vanilla behaviour and reduced-motion rule.
    let reduce = false;
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* ignore */ }
    const items = Array.from(document.querySelectorAll('[data-reveal]'));
    if (reduce || !('IntersectionObserver' in window)) {
      document.documentElement.classList.remove('js-reveal');
      items.forEach((el) => el.classList.add('is-visible'));
      return undefined;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        io.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach((el) => io.observe(el));
    const timer = setTimeout(() => items.forEach((el) => el.classList.add('is-visible')), 900);
    return () => { clearTimeout(timer); io.disconnect(); };
  }, [path]);

  React.useEffect(() => {
    // Very light parallax for the hero atmosphere only.
    let reduce = false;
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* ignore */ }
    if (reduce) return undefined;
    const hero = document.querySelector('.ed-hero');
    if (!hero) return undefined;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        hero.style.setProperty('--parallax', String(window.scrollY));
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => { window.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf); };
  }, [path]);

  return (
    <div className="ui-shell">
      <Nav active={current.active} />
      <main className="ui-main land-main">{current.page}</main>
      <Footer />
    </div>
  );
}
