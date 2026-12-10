import useBaseUrl from '@docusaurus/useBaseUrl';
import Layout from '@theme/Layout';
import { useEffect, useRef, useState } from 'react';

type TracevisDemoApplication = {
  /** Stable application identifier shared with the standalone Vite entrypoint. */
  readonly id: string;
  /** Short navigation label and embedded frame title. */
  readonly name: string;
  /** Compact explanation shown below the sidebar navigation label. */
  readonly description: string;
};

const TRACEVIS_DEMO_APPLICATIONS: readonly TracevisDemoApplication[] = [
  {
    id: 'trace-explorer',
    name: 'Trace explorer',
    description: 'Full investigation workspace with uploads, comparisons, and SQL.',
  },
  {
    id: 'embedded-viewer',
    name: 'Embedded viewer',
    description: 'Minimal application composed from the public React and engine APIs.',
  },
  {
    id: 'live-stream',
    name: 'Live streaming',
    description: 'Incrementally ingest Chrome Trace events without replacing the engine.',
  },
];

/** Embeds independently authored traces.gl demo applications in a navigable gallery. */
export default function DemoRoute() {
  const viewerBaseUrl = useBaseUrl('/demo/viewer');
  const [runtimeBaseUrl, setRuntimeBaseUrl] = useState(viewerBaseUrl);
  const [selectedApplication, setSelectedApplication] = useState(TRACEVIS_DEMO_APPLICATIONS[0]);
  const [shareSearch, setShareSearch] = useState('');
  // Mount the iframe after hydration so its first request includes the browser's real query string.
  const [viewerSearch, setViewerSearch] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const viewerUrl = `${runtimeBaseUrl}${shareSearch}`;
  const iframeUrl = viewerSearch === null ? undefined : `${runtimeBaseUrl}${viewerSearch}`;

  // Hydration discovers the selected application and local Vite server, then keeps bounded viewer
  // URL updates synchronized with the documentation shell until this gallery is unmounted.
  useEffect(() => {
    const shellParams = new URLSearchParams(window.location.search);
    const requestedApplicationId = shellParams.get('demo');
    const initialApplication =
      TRACEVIS_DEMO_APPLICATIONS.find((application) => application.id === requestedApplicationId) ??
      TRACEVIS_DEMO_APPLICATIONS[0];
    shellParams.delete('demo');
    shellParams.set('app', initialApplication.id);
    const initialSearch = `?${shellParams.toString()}`;

    if (process.env.NODE_ENV === 'development') {
      const viteUrl = new URL(window.location.href);
      viteUrl.port = '5173';
      viteUrl.pathname = '/';
      viteUrl.search = '';
      viteUrl.hash = '';
      setRuntimeBaseUrl(viteUrl.toString());
    }

    setSelectedApplication(initialApplication);
    setShareSearch(initialSearch);
    setViewerSearch(initialSearch);

    /** Mirrors bounded viewer URL state into the shareable documentation-shell URL. */
    const handleViewerUrlState = (event: MessageEvent<unknown>) => {
      const iframe = iframeRef.current;
      if (
        !iframe ||
        event.origin !== new URL(iframe.src, window.location.href).origin ||
        event.source !== iframe.contentWindow
      ) {
        return;
      }
      const message = event.data;
      if (
        typeof message === 'object' &&
        message !== null &&
        'type' in message &&
        message.type === 'tracevis-demo-select-application' &&
        'applicationId' in message &&
        typeof message.applicationId === 'string'
      ) {
        const requestedApplication = TRACEVIS_DEMO_APPLICATIONS.find(
          (application) => application.id === message.applicationId,
        );
        if (!requestedApplication) {
          return;
        }
        const nextViewerSearch = `?app=${encodeURIComponent(requestedApplication.id)}`;
        const nextShellSearch =
          requestedApplication.id === TRACEVIS_DEMO_APPLICATIONS[0].id
            ? ''
            : `?demo=${encodeURIComponent(requestedApplication.id)}`;
        setSelectedApplication(requestedApplication);
        setShareSearch(nextViewerSearch);
        setViewerSearch(nextViewerSearch);
        window.history.replaceState(
          window.history.state,
          '',
          `${window.location.pathname}${nextShellSearch}${window.location.hash}`,
        );
        return;
      }
      if (
        typeof message !== 'object' ||
        message === null ||
        !('type' in message) ||
        message.type !== 'tracevis-demo-url-state' ||
        !('search' in message) ||
        typeof message.search !== 'string' ||
        message.search.length > 16_384 ||
        (message.search !== '' && !message.search.startsWith('?'))
      ) {
        return;
      }
      setShareSearch(message.search);
      const synchronizedParams = new URLSearchParams(message.search);
      const activeApplicationId = synchronizedParams.get('app');
      synchronizedParams.delete('app');
      if (activeApplicationId && activeApplicationId !== TRACEVIS_DEMO_APPLICATIONS[0].id) {
        synchronizedParams.set('demo', activeApplicationId);
      }
      const synchronizedSearch = synchronizedParams.toString();
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${synchronizedSearch ? `?${synchronizedSearch}` : ''}${window.location.hash}`,
      );
    };

    window.addEventListener('message', handleViewerUrlState);
    return () => window.removeEventListener('message', handleViewerUrlState);
  }, []);

  const selectApplication = (application: TracevisDemoApplication): void => {
    if (application.id === selectedApplication.id) {
      return;
    }

    const nextViewerSearch = `?app=${encodeURIComponent(application.id)}`;
    const nextShellSearch =
      application.id === TRACEVIS_DEMO_APPLICATIONS[0].id
        ? ''
        : `?demo=${encodeURIComponent(application.id)}`;
    setSelectedApplication(application);
    setShareSearch(nextViewerSearch);
    setViewerSearch(nextViewerSearch);
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${nextShellSearch}${window.location.hash}`,
    );
  };

  return (
    <Layout
      title="Interactive demos"
      description="Explore standalone applications built with the traces.gl library."
      noFooter
    >
      <main
        className="tracevis-demo-page"
        data-gallery-visible={selectedApplication.id !== 'trace-explorer'}
      >
        {selectedApplication.id !== 'trace-explorer' ? (
          <aside className="tracevis-demo-sidebar" aria-label="Demo applications">
            <div className="tracevis-demo-sidebar-heading">
              <span className="tracevis-demo-eyebrow">Application gallery</span>
              <h1>traces.gl demos</h1>
              <p>Explore focused applications built from the same traces.gl source library.</p>
            </div>
            <nav className="tracevis-demo-navigation" aria-label="Choose a demo application">
              {TRACEVIS_DEMO_APPLICATIONS.map((application) => (
                <div
                  key={application.id}
                  className="tracevis-demo-navigation-item"
                  data-active={application.id === selectedApplication.id}
                >
                  <button
                    type="button"
                    className="tracevis-demo-navigation-select"
                    aria-current={application.id === selectedApplication.id ? 'page' : undefined}
                    onClick={() => selectApplication(application)}
                  >
                    <span className="tracevis-demo-navigation-title">{application.name}</span>
                    <span className="tracevis-demo-navigation-description">
                      {application.description}
                    </span>
                  </button>
                  <a
                    className="tracevis-demo-fullscreen-link"
                    href={
                      application.id === selectedApplication.id
                        ? viewerUrl
                        : `${runtimeBaseUrl}?app=${encodeURIComponent(application.id)}`
                    }
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open ${application.name} in full screen`}
                    title={`Open ${application.name} in full screen`}
                  >
                    <svg
                      aria-hidden="true"
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M15 3h6v6" />
                      <path d="M10 14 21 3" />
                      <path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5" />
                    </svg>
                  </a>
                </div>
              ))}
            </nav>
          </aside>
        ) : null}
        <section className="tracevis-demo-content" aria-label={selectedApplication.name}>
          <iframe
            ref={iframeRef}
            className="tracevis-demo-frame"
            src={iframeUrl}
            title={`traces.gl ${selectedApplication.name}`}
            allow="clipboard-read; clipboard-write"
          />
        </section>
      </main>
    </Layout>
  );
}
