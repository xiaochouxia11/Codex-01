import { installChromeTraceWorkerHost } from 'traces.gl/trace-layers/trace';

import type { ChromeTraceWorkerHostScope } from 'traces.gl/trace-layers/trace';

installChromeTraceWorkerHost(self as unknown as ChromeTraceWorkerHostScope);
