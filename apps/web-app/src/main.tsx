import './index.css';

import * as React from 'react';
import { createRoot } from 'react-dom/client';

import { App } from '@/App';
import { installChunkLoadAutoRecovery } from '@/lib/app-version-sync';
import { trackBrowserViewport } from '@/lib/browser-viewport';
import { installBreadcrumbCollectors } from '@/lib/error-breadcrumbs';
import { installGlobalErrorTelemetry } from '@/lib/error-telemetry';

const rootElement = document.getElementById('root');
if (rootElement) {
  trackBrowserViewport();
  installChunkLoadAutoRecovery();
  installBreadcrumbCollectors();
  installGlobalErrorTelemetry();
  createRoot(rootElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
