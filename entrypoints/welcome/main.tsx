// entrypoints/welcome/main.tsx
// Phase 5 plan-15 (REQ-ONBOARD-01 / D-24) — first-run welcome page.
// React 19 root. Mirrors entrypoints/edit/main.tsx — same bootstrapTheme +
// StrictMode wrap + style.css import convention.

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './style.css';
import { bootstrapTheme } from '@/lib/theme';

void bootstrapTheme();

// Localize the <title> after bootstrap — the index.html fallback covers
// the brief pre-React frame so non-en locales still get a sensible default
// tab title while React mounts.
document.title = chrome.i18n.getMessage('welcome_page_title');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
