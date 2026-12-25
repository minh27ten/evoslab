import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './fonts.ts';
import './index.css';
import { App } from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { APP_VERSION } from './core/appMeta.ts';
import { formatSplashBadge, initBootSplash } from './core/splashScreen.ts';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

initBootSplash({
  badgeText: formatSplashBadge(APP_VERSION),
});
