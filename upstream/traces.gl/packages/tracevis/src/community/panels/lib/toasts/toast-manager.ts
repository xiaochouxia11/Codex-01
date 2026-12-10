import { ToastManager } from '@deck.gl-community/panels';

export {
  ToastManager,
  type ToastEntry,
  type ToastKind,
  type ToastRequest,
} from '@deck.gl-community/panels';

/** Shared traces.gl toast queue, independent of the upstream panels singleton. */
export const toastManager = new ToastManager();
