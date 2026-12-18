import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import './experience.css';
import App from './App.jsx';

// Hide reveal targets before the first paint so they do not flash, but only
// when motion is allowed and the observer exists. App re-reveals them.
try {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('js-reveal');
  }
} catch (e) { /* ignore */ }

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
