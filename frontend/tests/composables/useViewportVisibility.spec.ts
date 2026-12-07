import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, ref } from 'vue';
import {
  useDocumentVisibility,
  useViewportVisibility
} from '../../app/composables/useViewportVisibility';

interface MockObserverRecord {
  root: Element | Document | null | undefined;
  rootMargin: string | undefined;
  threshold: number | number[] | undefined;
  targets: Element[];
  callback: IntersectionObserverCallback;
  unobserve: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

function installMockIntersectionObserver(): MockObserverRecord[] {
  const records: MockObserverRecord[] = [];

  class MockIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null;
    readonly rootMargin: string;
    readonly scrollMargin = '0px';
    readonly thresholds: ReadonlyArray<number>;
    private readonly record: MockObserverRecord;

    constructor(
      callback: IntersectionObserverCallback,
      options?: IntersectionObserverInit
    ) {
      this.root = options?.root ?? null;
      this.rootMargin = options?.rootMargin ?? '0px';
      const rawThreshold = options?.threshold ?? 0;
      this.thresholds = Array.isArray(rawThreshold)
        ? rawThreshold
        : [rawThreshold];

      const record: MockObserverRecord = {
        root: options?.root,
        rootMargin: options?.rootMargin,
        threshold: options?.threshold,
        targets: [],
        callback,
        unobserve: vi.fn((el: Element) => {
          record.targets = record.targets.filter(t => t !== el);
        }),
        disconnect: vi.fn(() => {
          record.targets = [];
        })
      };
      this.record = record;
      records.push(record);
    }

    observe(target: Element): void {
      if (!this.record.targets.includes(target)) {
        this.record.targets.push(target);
      }
    }

    unobserve(target: Element): void {
      this.record.unobserve(target);
    }

    disconnect(): void {
      this.record.disconnect();
    }

    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }

  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  return records;
}

function setDocumentVisibilityState(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('useViewportVisibility Composable', () => {
  afterEach(() => {
    setDocumentVisibilityState('visible');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('pools one IntersectionObserver across targets with matching options and disconnects on last unmount', async () => {
    const records = installMockIntersectionObserver();
    const sharedRoot = document.createElement('div');

    const TestConsumer = defineComponent({
      props: { rootEl: { type: Object as () => HTMLElement, required: true } },
      setup(props) {
        const elRef = ref<Element | null>(null);
        const { isVisible, isIntersecting } = useViewportVisibility(elRef, {
          root: () => props.rootEl,
          rootMargin: '100px 0px',
          threshold: 0.1
        });
        return { elRef, isVisible, isIntersecting };
      },
      template: '<div ref="elRef" />'
    });

    const w1 = mount(TestConsumer, { props: { rootEl: sharedRoot } });
    const w2 = mount(TestConsumer, { props: { rootEl: sharedRoot } });
    await nextTick();

    expect(records).toHaveLength(1);
    const observer = records[0]!;
    expect(observer.targets).toHaveLength(2);
    expect(w1.vm.isVisible).toBe(false);
    expect(w2.vm.isVisible).toBe(false);

    // Emit visibility for target 1 only
    observer.callback(
      [
        {
          target: w1.vm.elRef as Element,
          isIntersecting: true
        } as IntersectionObserverEntry
      ],
      {} as IntersectionObserver
    );
    expect(w1.vm.isVisible).toBe(true);
    expect(w2.vm.isVisible).toBe(false);

    // Unmounting first target unobserves it but does not disconnect shared observer
    w1.unmount();
    expect(observer.unobserve).toHaveBeenCalledTimes(1);
    expect(observer.disconnect).not.toHaveBeenCalled();

    // Unmounting last target disconnects shared observer cleanly
    w2.unmount();
    expect(observer.unobserve).toHaveBeenCalledTimes(2);
    expect(observer.disconnect).toHaveBeenCalledTimes(1);
  });

  it('fails open when IntersectionObserver is unavailable', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);

    const TestConsumer = defineComponent({
      setup() {
        const elRef = ref<Element | null>(null);
        const { isVisible } = useViewportVisibility(elRef);
        return { elRef, isVisible };
      },
      template: '<div ref="elRef" />'
    });

    const wrapper = mount(TestConsumer);
    await nextTick();
    expect(wrapper.vm.isVisible).toBe(true);
    wrapper.unmount();
  });

  it('pauses visibility when document.visibilityState is hidden using a single shared listener', async () => {
    const records = installMockIntersectionObserver();
    const addListenerSpy = vi.spyOn(document, 'addEventListener');
    const removeListenerSpy = vi.spyOn(document, 'removeEventListener');

    const TestConsumer = defineComponent({
      setup() {
        const elRef = ref<Element | null>(null);
        const docVisible = useDocumentVisibility();
        const { isVisible, isIntersecting } = useViewportVisibility(elRef, {
          pauseWhenDocumentHidden: true
        });
        return { elRef, isVisible, isIntersecting, docVisible };
      },
      template: '<div ref="elRef" />'
    });

    const w1 = mount(TestConsumer);
    const w2 = mount(TestConsumer);
    await nextTick();

    const visibilityAdds = addListenerSpy.mock.calls.filter(
      c => c[0] === 'visibilitychange'
    );
    expect(visibilityAdds).toHaveLength(1);

    const observer = records[0]!;
    observer.callback(
      [
        {
          target: w1.vm.elRef as Element,
          isIntersecting: true
        } as IntersectionObserverEntry
      ],
      {} as IntersectionObserver
    );
    expect(w1.vm.isVisible).toBe(true);

    setDocumentVisibilityState('hidden');
    expect(w1.vm.docVisible).toBe(false);
    expect(w1.vm.isIntersecting).toBe(true);
    expect(w1.vm.isVisible).toBe(false);

    setDocumentVisibilityState('visible');
    expect(w1.vm.docVisible).toBe(true);
    expect(w1.vm.isVisible).toBe(true);

    w1.unmount();
    expect(
      removeListenerSpy.mock.calls.filter(c => c[0] === 'visibilitychange')
    ).toHaveLength(0);

    w2.unmount();
    expect(
      removeListenerSpy.mock.calls.filter(c => c[0] === 'visibilitychange')
    ).toHaveLength(1);
  });

  it('defers creating or subscribing to IntersectionObserver while enabled is false', async () => {
    const records = installMockIntersectionObserver();
    const enabled = ref(false);

    const TestConsumer = defineComponent({
      setup() {
        const elRef = ref<Element | null>(null);
        const { isVisible } = useViewportVisibility(elRef, {
          enabled
        });
        return { elRef, isVisible };
      },
      template: '<div ref="elRef" />'
    });

    const wrapper = mount(TestConsumer);
    await nextTick();
    expect(records).toHaveLength(0);

    enabled.value = true;
    await nextTick();
    expect(records).toHaveLength(1);
    expect(records[0]!.targets).toHaveLength(1);

    enabled.value = false;
    await nextTick();
    expect(records[0]!.disconnect).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
});
