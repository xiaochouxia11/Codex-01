import { Log } from '@probe.gl/log';

/** A log object for more sophisticated logging and profiling */
export const log = new Log({ id: 'tracevis' });

// @ts-expect-error Assigning to globalThis which is not aware of this property
globalThis.tracevis ||= { log }; // Make it available globally for debugging
