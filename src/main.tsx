import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { i18nReady } from './i18n';
import { initPrefs } from './app/prefs';
import { App } from './app/App';
import { stylesReady } from './lib/stylesReady';

initPrefs();

// The CSS no longer blocks the first paint (the boot screen is styled inline), so wait for it here instead: no
// unstyled flash. Immediate for Thai; for English, the first render also waits for its strings (no flash of Thai labels).
void Promise.all([i18nReady, stylesReady()]).then(() => {
  // The page loaded: let public/recover.js heal a later broken load in this tab again.
  try {
    sessionStorage.removeItem('emidnote.recover');
  } catch {
    // no storage: nothing to clear
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
