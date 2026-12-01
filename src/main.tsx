import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { loadState } from './lib/store';
import '@fontsource-variable/instrument-sans/wdth.css';
import './styles.css';

loadState();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  // The first visit loads everything before the worker exists, so cache the app shell now;
  // otherwise the phone can't open the journal while the Mac is off.
  navigator.serviceWorker.ready.then(async () => {
    const files = performance
      .getEntriesByType('resource')
      .map((e) => new URL(e.name))
      .filter((u) => u.origin === location.origin && !u.pathname.startsWith('/api/'))
      .map((u) => u.pathname);
    const cache = await caches.open('nifty-journal-v2');
    await cache.addAll(['/', ...new Set(files)]).catch(() => {});
  });
}
