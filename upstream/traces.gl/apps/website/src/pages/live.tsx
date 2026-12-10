import React from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';

import styles from './live.module.css';

/** Renders the documentation shell around the Vite-built live traces.gl viewer. */
export default function LiveTracePage(): React.ReactElement {
  const liveExampleUrl = useBaseUrl('/demo/live.html');
  return (
    <Layout
      title="Live trace streaming"
      description="Watch traces.gl append Chrome Trace events into one persistent interactive engine."
    >
      <main className={styles.page}>
        <header className={styles.header}>
          <div>
            <span className={styles.eyebrow}>Incremental ingestion</span>
            <h1>Watch a trace grow without replacing the viewer.</h1>
            <p>
              This browser-only example emits Chrome Trace events in small batches, publishes
              immutable graph generations, and keeps one interactive TraceEngine mounted across
              every update.
            </p>
          </div>
          <Link className="button button--secondary" to="/docs/examples">
            Back to examples
          </Link>
        </header>
        <section className={styles.example}>
          <iframe
            className={styles.viewerFrame}
            src={liveExampleUrl}
            title="Live incremental traces.gl viewer"
          />
          <p className={styles.note}>
            Select a span, reorder or hide a process, then let more batches arrive. Stable span
            refs, selection, and engine-owned interaction state survive each graph generation.
          </p>
        </section>
      </main>
    </Layout>
  );
}
