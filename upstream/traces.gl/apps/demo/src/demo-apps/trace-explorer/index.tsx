import { MainView } from '../../components/tracevis-main-view';
import { initStore } from '../../tracevis-store';

/** Mounts the complete source-backed traces.gl investigation application. */
export default function TraceExplorerDemoApp() {
  initStore();

  return <MainView />;
}
