import './index.css';

import * as React from 'react';
import { createRoot } from 'react-dom/client';

import { App } from '@/App';
import { trackBrowserViewport } from '@/lib/browser-viewport';

const rootElement = document.getElementById('root');
if (rootElement) {
  trackBrowserViewport();
  createRoot(rootElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
