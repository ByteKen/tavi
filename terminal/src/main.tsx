import 'twemoji-colr-font/twemoji.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PopoutChartScreen } from '@/components/features/chart/popout-chart-screen';
import { AppErrorBoundary } from '@/components/shared/app-error-boundary';
import { parsePopoutWindowParams } from '@/lib/bridge/popout-window-client';
import { ensureTwemojiFontLoaded } from '@/lib/drawings/emoji-geometry-utils';
import { RootLayout } from './root-layout';
import '@/styles/globals.css';

ensureTwemojiFontLoaded();

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found in document.');
}

const popoutParams = parsePopoutWindowParams(window.location.search);

createRoot(rootEl).render(
  <StrictMode>
    <AppErrorBoundary>
      {popoutParams ? <PopoutChartScreen initial={popoutParams} /> : <RootLayout />}
    </AppErrorBoundary>
  </StrictMode>,
);
