import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './style.css';
import { bootstrapTheme } from '@/lib/theme';

// G3 (UAT.md): popup must apply theme too — its own React root, separate
// from Options. Two extension contexts share storage, not a React context,
// so each entrypoint calls bootstrapTheme independently. The chrome.storage
// .onChanged listener inside bootstrapTheme keeps both contexts in sync
// without a runtime React provider.
void bootstrapTheme();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
