import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import Layout from '@theme/Layout';
import clsx from 'clsx';

import styles from './index.module.css';

import type { CSSProperties } from 'react';

const FEATURES = [
  {
    eyebrow: 'Ingest',
    title: 'Trace formats in, stable runtime out',
    description:
      'Load Chrome Trace JSON and Perfetto data into normalized, Arrow-backed structures built for interactive exploration.',
  },
  {
    eyebrow: 'Render',
    title: 'Millions of events stay navigable',
    description:
      'Prepared scenes and deck.gl layers keep rendering work bounded while you pan, zoom, filter, and compare traces.',
  },
  {
    eyebrow: 'Compose',
    title: 'Use a viewer or build your own',
    description:
      'Start with a complete React surface, then replace controls, layers, layouts, and application state as your product grows.',
  },
];

const TRACE_ROWS = [
  {
    label: 'Browser',
    bars: [
      [2, 16],
      [22, 11],
      [38, 29],
      [73, 18],
    ],
  },
  {
    label: 'Renderer',
    bars: [
      [8, 11],
      [27, 27],
      [58, 12],
      [76, 10],
    ],
  },
  {
    label: 'GPU',
    bars: [
      [17, 8],
      [40, 16],
      [62, 21],
    ],
  },
  {
    label: 'Network',
    bars: [
      [4, 24],
      [34, 9],
      [50, 34],
    ],
  },
];

/** traces.gl documentation-site landing page. */
export default function Home() {
  const traceTimelineMark = useBaseUrl('/img/trace-timeline-mark.svg');
  const webGpuLogo = useBaseUrl('/img/standards/webgpu.svg');
  const webGlLogo = useBaseUrl('/img/standards/webgl.svg');

  return (
    <Layout
      title="High-performance trace visualization"
      description="Build fast, customizable Chrome Trace and Perfetto viewers with traces.gl."
    >
      <main>
        <section className={styles.hero}>
          <div className={styles.heroGrid}>
            <div className={styles.heroCopy}>
              <div className={styles.kicker}>Open-source trace visualization</div>
              <h1>Make enormous traces understandable.</h1>
              <p>
                traces.gl is a GPU-accelerated, WebGL2-powered toolkit for turning massive trace
                data into fast, purpose-built, LLM-connected viewers. Powered by deck.gl.
              </p>
            </div>

            <div className={styles.traceShell} aria-label="Illustrative trace timeline">
              <div className={styles.traceToolbar}>
                <span className={styles.windowDot} />
                <span className={styles.windowDot} />
                <span className={styles.windowDot} />
                <span className={styles.traceFilename}>large-browser-trace.json</span>
                <span className={styles.traceScale}>128.5 MiB</span>
              </div>
              <div className={styles.traceRuler}>
                <span>0 ms</span>
                <span>250 ms</span>
                <span>500 ms</span>
                <span>750 ms</span>
              </div>
              <div className={styles.traceBody}>
                {TRACE_ROWS.map((row, rowIndex) => (
                  <div className={styles.traceRow} key={row.label}>
                    <span className={styles.traceLabel}>{row.label}</span>
                    <span className={styles.traceTrack}>
                      {row.bars.map(([left, width], index) => (
                        <span
                          className={styles.traceBar}
                          key={`${left}-${width}`}
                          style={
                            {
                              '--bar-left': `${left}%`,
                              '--bar-width': `${width}%`,
                              '--bar-color': `var(--trace-${(rowIndex + index) % 4})`,
                            } as CSSProperties
                          }
                        />
                      ))}
                    </span>
                  </div>
                ))}
              </div>
              <div className={styles.traceStatus}>
                <span>4 processes</span>
                <span>1,284,392 events</span>
                <span className={styles.readyStatus}>Interactive</span>
              </div>
            </div>
          </div>
          <div className={styles.heroCallToActionRow}>
            <div className={styles.actions}>
              <Link
                className={clsx('button button--primary button--lg', styles.primaryAction)}
                to="/docs/getting-started"
              >
                Get started
              </Link>
              <Link className={clsx('button button--lg', styles.secondaryAction)} to="/demo">
                Open the demo
              </Link>
            </div>
            <div className={styles.technologyLogos} aria-label="traces.gl web technologies">
              <Link className={styles.technologyLogoLink} to="/docs/webmcp">
                <span className={styles.webMcpWordmark} aria-label="WebMCP">
                  <span>Web</span>MCP
                </span>
              </Link>
              <span className={styles.technologyDivider} aria-hidden="true" />
              <span className={styles.webGpuLogoGroup}>
                <img className={styles.standardLogo} src={webGpuLogo} alt="WebGPU" />
                <span className={styles.comingPill}>coming</span>
              </span>
              <span className={styles.technologyDivider} aria-hidden="true" />
              <span className={styles.webGlLogoGroup}>
                <img className={styles.standardLogo} src={webGlLogo} alt="WebGL" />
                <span className={styles.versionPill}>2</span>
              </span>
              <span className={styles.technologyDivider} aria-hidden="true" />
              <img
                className={clsx(styles.standardLogo, styles.projectMark)}
                src={traceTimelineMark}
                alt="traces.gl timeline mark"
              />
            </div>
          </div>
        </section>

        <section className={styles.featureSection}>
          <div className={styles.sectionIntro}>
            <span>One rendering foundation</span>
            <h2>From raw records to a viewer that fits your application.</h2>
          </div>
          <div className={styles.featureGrid}>
            {FEATURES.map((feature) => (
              <article className={styles.featureCard} key={feature.title}>
                <span>{feature.eyebrow}</span>
                <h3>{feature.title}</h3>
                <p>{feature.description}</p>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.codeSection}>
          <div className={styles.codeCopy}>
            <span>Composable by default</span>
            <h2>Use the complete viewer or build your own surface.</h2>
            <p>
              traces.gl separates ingestion, runtime state, prepared rendering data, and React UI.
              Start with the embedded viewer and replace layers or controls as your product grows.
            </p>
            <Link to="/reference/modules/trace-layers/react/getting-started">
              Explore the React integration →
            </Link>
          </div>
          <pre className={styles.codeBlock}>
            <code>{`import { EmbeddedTraceViewer } from 'traces.gl/trace-layers/react';

export function Viewer({ engine }) {
  return (
    <EmbeddedTraceViewer
      engine={engine}
      host={{ displayMode: 'inline' }}
      sourceKind="chrome-trace"
      title="Trace"
    />
  );
}`}</code>
          </pre>
        </section>

        <section className={styles.finalCta}>
          <div>
            <span>Inspect locally. Integrate deeply.</span>
            <h2>Build the trace viewer your workload needs.</h2>
          </div>
          <div className={styles.actions}>
            <Link className="button button--primary button--lg" to="/docs/getting-started">
              Read the docs
            </Link>
            <Link className="button button--secondary button--lg" to="/demo">
              Try traces.gl
            </Link>
          </div>
        </section>
      </main>
    </Layout>
  );
}
