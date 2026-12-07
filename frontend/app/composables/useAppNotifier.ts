import { effectScope, watch, type EffectScope, type Ref } from 'vue';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastMessage {
  message: string;
  type: ToastType;
}

let toastTimeout: ReturnType<typeof setTimeout> | null = null;
let toastWatcherScope: EffectScope | null = null;
let boundToastRef: Ref<ToastMessage | null> | null = null;

export const useAppNotifier = () => {
  const toast = useState<ToastMessage | null>('clipperToast', () => null);

  function scheduleToastClear(newVal: ToastMessage | null) {
    if (newVal) {
      if (toastTimeout) clearTimeout(toastTimeout);
      toastTimeout = setTimeout(() => {
        toast.value = null;
      }, 3000);
    }
  }

  // Centralized reactive timeout mediator inside a detached client scope so singleton toast
  // auto-dismiss survives transient page unmounts and never registers duplicate watchers.
  if (import.meta.server) {
    watch(toast, scheduleToastClear, { flush: 'sync' });
  } else if (!toastWatcherScope || boundToastRef !== toast) {
    toastWatcherScope?.stop();
    boundToastRef = toast;
    const scope = effectScope(true);
    toastWatcherScope = scope;
    scope.run(() => {
      watch(toast, scheduleToastClear, { flush: 'sync' });
    });
  }

  function showToast(message: string, type: ToastType = 'success') {
    if (toastTimeout) {
      clearTimeout(toastTimeout);
      toastTimeout = null;
    }
    toast.value = { message, type };
  }

  function dismissToast() {
    if (toastTimeout) {
      clearTimeout(toastTimeout);
      toastTimeout = null;
    }
    toast.value = null;
  }

  return {
    toast,
    showToast,
    dismissToast
  };
};
