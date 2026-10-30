import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { i18nReady } from './i18n';
import { initPrefs } from './app/prefs';
import { App } from './app/App';

initPrefs();

// Immediate for Thai; for English, the first render waits for its strings (no flash of Thai labels).
void i18nReady.then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
