// entrypoints/edit/main.tsx
// React 19 root for the quick-260519-p8a full-tab edit page. Mirrors
// entrypoints/batch/main.tsx verbatim — same theme bootstrap, same
// StrictMode wrap, same style.css import path convention.

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './style.css';
import { bootstrapTheme } from '@/lib/theme';

// G3 (UAT.md) / Phase 3 plan-13/16 invariant: apply theme preference + listen
// for OS dark-mode flips BEFORE first React paint so the entire UI subtree
// (Tailwind v4 .dark cascade — see assets/style.css `@custom-variant dark`)
// renders in the correct mode immediately. Bootstrap returns a Promise; the
// synchronous 'system' apply inside the helper guarantees the OS preference
// is honored from frame 1, even before the storage refinement settles.
void bootstrapTheme();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
