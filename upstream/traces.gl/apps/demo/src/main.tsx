import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

import './styles.css';

const DEMO_APPLICATIONS = {
  'trace-explorer': lazy(() => import('./demo-apps/trace-explorer')),
  'embedded-viewer': lazy(() => import('./demo-apps/embedded-viewer')),
  'live-stream': lazy(() => import('./demo-apps/live-stream')),
};

const root = document.getElementById('root');
if (!root) {
  throw new Error('traces.gl demo root element is missing.');
}

const requestedApplication = new URLSearchParams(window.location.search).get('app');
const DemoApplication =
  requestedApplication !== null && requestedApplication in DEMO_APPLICATIONS
    ? DEMO_APPLICATIONS[requestedApplication as keyof typeof DEMO_APPLICATIONS]
    : DEMO_APPLICATIONS['trace-explorer'];

const demoApplication = (
  <main className="tracevis h-screen w-screen overflow-hidden bg-background text-foreground">
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
          Loading demo application…
        </div>
      }
    >
      <DemoApplication />
    </Suspense>
  </main>
);

// The existing live example owns a one-shot streaming controller and intentionally mounts outside
// StrictMode, matching live-main.tsx; replaying its cleanup permanently closes that controller.
createRoot(root).render(
  requestedApplication === 'live-stream' ? (
    demoApplication
  ) : (
    <StrictMode>{demoApplication}</StrictMode>
  ),
);
