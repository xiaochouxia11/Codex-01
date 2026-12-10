import { createRoot } from 'react-dom/client';

import { LiveTraceApp } from './live-trace-app';

import './styles.css';

const root = document.getElementById('root');
if (!root) {
  throw new Error('traces.gl live example root element is missing.');
}

createRoot(root).render(
  <main className="tracevis h-screen w-screen overflow-hidden bg-background text-foreground">
    <LiveTraceApp />
  </main>,
);
