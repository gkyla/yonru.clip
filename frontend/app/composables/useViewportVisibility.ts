import {
  computed,
  onScopeDispose,
  readonly,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type InjectionKey,
  type MaybeRefOrGetter,
  type Ref
} from 'vue';

export const VIEWPORT_SCROLL_ROOT_KEY: InjectionKey<Ref<HTMLElement | null>> =
  Symbol('viewport-scroll-root');

export interface UseViewportVisibilityOptions {
  root?: MaybeRefOrGetter<Element | null | undefined>;
  rootMargin?: string;
  threshold?: number | number[];
  enabled?: MaybeRefOrGetter<boolean>;
  pauseWhenDocumentHidden?: boolean;
  initialVisible?: boolean;
}

export interface UseViewportVisibilityResult {
  isIntersecting: Readonly<Ref<boolean>>;
  isDocumentVisible: Readonly<Ref<boolean>>;
  isVisible: ComputedRef<boolean>;
}

interface PooledObserverEntry {
  observer: IntersectionObserver;
  callbacks: Map<Element, (isIntersecting: boolean) => void>;
}

const documentVisibleState = ref(true);
let visibilitySubscribers = 0;

function syncDocumentVisibility(): void {
  if (typeof document === 'undefined') {
    documentVisibleState.value = true;
    return;
  }
  documentVisibleState.value = document.visibilityState !== 'hidden';
}

export function useDocumentVisibility(): Readonly<Ref<boolean>> {
  if (typeof document === 'undefined') {
    return readonly(ref(true));
  }

  syncDocumentVisibility();
  if (visibilitySubscribers === 0) {
    document.addEventListener('visibilitychange', syncDocumentVisibility);
  }
  visibilitySubscribers += 1;

  let disposed = false;
  onScopeDispose(() => {
    if (disposed) return;
    disposed = true;
    visibilitySubscribers = Math.max(0, visibilitySubscribers - 1);
    if (visibilitySubscribers === 0 && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', syncDocumentVisibility);
    }
  });

  return readonly(documentVisibleState);
}

const observerPoolByCtor = new WeakMap<
  typeof IntersectionObserver,
  Map<Element | null, Map<string, PooledObserverEntry>>
>();

function getIntersectionObserverCtor(): typeof IntersectionObserver | null {
  if (
    typeof window === 'undefined' ||
    typeof IntersectionObserver !== 'function'
  ) {
    return null;
  }
  return IntersectionObserver;
}

function formatThresholdKey(threshold: number | number[]): string {
  return Array.isArray(threshold) ? threshold.join(',') : String(threshold);
}

function observePooledElement(
  ctor: typeof IntersectionObserver,
  target: Element,
  root: Element | null,
  rootMargin: string,
  threshold: number | number[],
  onIntersection: (isIntersecting: boolean) => void
): () => void {
  let byRoot = observerPoolByCtor.get(ctor);
  if (!byRoot) {
    byRoot = new Map();
    observerPoolByCtor.set(ctor, byRoot);
  }

  let byConfig = byRoot.get(root);
  if (!byConfig) {
    byConfig = new Map();
    byRoot.set(root, byConfig);
  }

  const configKey = `${rootMargin}|${formatThresholdKey(threshold)}`;
  let entry = byConfig.get(configKey);
  if (!entry) {
    const callbacks = new Map<Element, (isIntersecting: boolean) => void>();
    const observer = new ctor(
      entries => {
        const latestByTarget = new Map<Element, boolean>();
        for (const item of entries) {
          if (item.target) {
            latestByTarget.set(item.target, item.isIntersecting);
          } else {
            for (const cb of callbacks.values()) {
              cb(item.isIntersecting);
            }
          }
        }
        for (const [el, visible] of latestByTarget) {
          callbacks.get(el)?.(visible);
        }
      },
      { root, rootMargin, threshold }
    );
    entry = { observer, callbacks };
    byConfig.set(configKey, entry);
  }

  entry.callbacks.set(target, onIntersection);
  entry.observer.observe(target);

  const activeEntry = entry;
  const activeByConfig = byConfig;
  const activeByRoot = byRoot;

  return () => {
    if (!activeEntry.callbacks.has(target)) return;
    activeEntry.callbacks.delete(target);
    try {
      activeEntry.observer.unobserve(target);
    } catch {
      // Ignore unobserve errors on torn-down elements
    }
    if (activeEntry.callbacks.size === 0) {
      try {
        activeEntry.observer.disconnect();
      } catch {
        // Ignore disconnect errors in test mocks
      }
      activeByConfig.delete(configKey);
      if (activeByConfig.size === 0) {
        activeByRoot.delete(root);
      }
    }
  };
}

/**
 * Shares pooled IntersectionObservers per (root, rootMargin, threshold) and optionally gates
 * visibility on document.visibilityState. Fails open when IntersectionObserver is unavailable.
 */
export function useViewportVisibility(
  target: Ref<Element | null>,
  options: UseViewportVisibilityOptions = {}
): UseViewportVisibilityResult {
  const rootMargin = options.rootMargin ?? '0px';
  const threshold = options.threshold ?? 0;
  const pauseWhenDocumentHidden = options.pauseWhenDocumentHidden ?? false;

  const isDocumentVisible = pauseWhenDocumentHidden
    ? useDocumentVisibility()
    : readonly(ref(true));

  const initialCtor = getIntersectionObserverCtor();
  const isIntersecting = ref(
    options.initialVisible ?? (initialCtor === null ? true : false)
  );

  let cleanupObservation: (() => void) | null = null;
  function releaseObservation(): void {
    if (cleanupObservation) {
      cleanupObservation();
      cleanupObservation = null;
    }
  }

  watch(
    [
      target,
      () => toValue(options.root) ?? null,
      () => toValue(options.enabled ?? true)
    ],
    ([targetEl, rootEl, isEnabled], _prev, onCleanup) => {
      releaseObservation();
      onCleanup(releaseObservation);

      const ctor = getIntersectionObserverCtor();
      if (!ctor) {
        isIntersecting.value = options.initialVisible ?? true;
        return;
      }

      if (!isEnabled || !targetEl) {
        isIntersecting.value = options.initialVisible ?? false;
        return;
      }

      isIntersecting.value = options.initialVisible ?? false;
      cleanupObservation = observePooledElement(
        ctor,
        targetEl,
        rootEl,
        rootMargin,
        threshold,
        visible => {
          isIntersecting.value = visible;
        }
      );
    },
    { immediate: true, flush: 'post' }
  );

  onScopeDispose(releaseObservation);

  const isVisible = computed(
    () =>
      isIntersecting.value &&
      (!pauseWhenDocumentHidden || isDocumentVisible.value)
  );

  return {
    isIntersecting: readonly(isIntersecting),
    isDocumentVisible,
    isVisible
  };
}
