// entrypoints/options/main.tsx
// React 19 root for the Options page (UI-02). Mirrors the popup main.tsx
// structure but mounts the Options App shell instead.

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './style.css';
import { bootstrapTheme } from '@/lib/theme';

// G3 (UAT.md): apply theme preference + listen for OS dark-mode flips
// BEFORE first React paint so the entire UI subtree (Tailwind v4 .dark
// cascade — see assets/style.css `@custom-variant dark`) renders in the
// correct mode immediately. Bootstrap returns a Promise; the synchronous
// 'system' apply inside the helper guarantees the OS preference is honored
// from frame 1, even before the storage refinement settles.
void bootstrapTheme();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
