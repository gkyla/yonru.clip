import { describe, it, expect, vi, afterEach } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { mount } from '@vue/test-utils';
import { useChangelogNavigation } from '../../app/composables/useChangelogNavigation';
import type { ChangelogItem } from '../../app/composables/useChangelog';

function makeRelease(
  overrides: Partial<ChangelogItem> & { version: string }
): ChangelogItem {
  return {
    date: '2026-12-01',
    title: `Release ${overrides.version}`,
    source: 'local',
    isInstalled: false,
    isAvailableUpdate: false,
    ...overrides
  };
}

describe('useChangelogNavigation Composable', () => {
  it('expands newest release and available updates by default while collapsing older releases, and toggles individually', () => {
    const releases = ref<ChangelogItem[]>([
      makeRelease({
        version: '0.6.0',
        source: 'remote',
        isAvailableUpdate: true
      }),
      makeRelease({
        version: '0.5.0',
        isInstalled: true
      }),
      makeRelease({
        version: '0.4.0'
      })
    ]);

    const { isExpanded, toggleRelease } = useChangelogNavigation(releases);

    expect(isExpanded(releases.value[0]!, 0)).toBe(true);
    expect(isExpanded(releases.value[1]!, 1)).toBe(false);
    expect(isExpanded(releases.value[2]!, 2)).toBe(false);

    // Toggle older release open, then closed
    toggleRelease(releases.value[2]!, 2);
    expect(isExpanded(releases.value[2]!, 2)).toBe(true);

    toggleRelease(releases.value[2]!, 2);
    expect(isExpanded(releases.value[2]!, 2)).toBe(false);

    // Toggle newest release closed
    toggleRelease(releases.value[0]!, 0);
    expect(isExpanded(releases.value[0]!, 0)).toBe(false);
  });

  it('derives navItems and toggles all releases uniformly in mixed vs all-expanded state', () => {
    const releases = ref<ChangelogItem[]>([
      makeRelease({ version: '0.5.0', isInstalled: true }),
      makeRelease({ version: '0.4.0' }),
      makeRelease({ version: '0.1.0' })
    ]);

    const { navItems, allExpanded, isExpanded, toggleAll } =
      useChangelogNavigation(releases);

    expect(navItems.value).toEqual([
      {
        key: 'local-0.5.0',
        anchorId: 'release-0-5-0',
        version: '0.5.0',
        isInstalled: true,
        isAvailableUpdate: false
      },
      {
        key: 'local-0.4.0',
        anchorId: 'release-0-4-0',
        version: '0.4.0',
        isInstalled: false,
        isAvailableUpdate: false
      },
      {
        key: 'local-0.1.0',
        anchorId: 'release-0-1-0',
        version: '0.1.0',
        isInstalled: false,
        isAvailableUpdate: false
      }
    ]);

    // Mixed initial state (0.5.0 open, older collapsed) -> allExpanded is false
    expect(allExpanded.value).toBe(false);

    // Clicking toggleAll in mixed state expands every release
    toggleAll();
    expect(allExpanded.value).toBe(true);
    expect(isExpanded(releases.value[0]!, 0)).toBe(true);
    expect(isExpanded(releases.value[1]!, 1)).toBe(true);
    expect(isExpanded(releases.value[2]!, 2)).toBe(true);

    // Clicking toggleAll when all expanded collapses every release
    toggleAll();
    expect(allExpanded.value).toBe(false);
    expect(isExpanded(releases.value[0]!, 0)).toBe(false);
    expect(isExpanded(releases.value[1]!, 1)).toBe(false);
    expect(isExpanded(releases.value[2]!, 2)).toBe(false);
  });

  it('jumpToRelease auto-expands target release, updates activeReleaseKey, focuses target, and respects prefers-reduced-motion', async () => {
    const releases = ref<ChangelogItem[]>([
      makeRelease({ version: '0.5.0', isInstalled: true }),
      makeRelease({ version: '0.1.0' })
    ]);

    const { activeReleaseKey, isExpanded, setReleaseElement, jumpToRelease } =
      useChangelogNavigation(releases);

    expect(activeReleaseKey.value).toBe('local-0.5.0');
    expect(isExpanded(releases.value[1]!, 1)).toBe(false);

    const targetEl = document.createElement('article');
    targetEl.id = 'release-0-1-0';
    const scrollIntoView = vi.fn();
    const focus = vi.fn();
    Object.defineProperty(targetEl, 'scrollIntoView', {
      value: scrollIntoView,
      configurable: true
    });
    Object.defineProperty(targetEl, 'focus', {
      value: focus,
      configurable: true
    });
    setReleaseElement('local-0.1.0', targetEl);

    // Default motion: smooth
    const matchMediaSpy = vi.fn().mockReturnValue({ matches: false });
    vi.stubGlobal('matchMedia', matchMediaSpy);
    if (typeof window !== 'undefined') {
      Object.defineProperty(window, 'matchMedia', {
        value: matchMediaSpy,
        configurable: true
      });
    }

    await jumpToRelease('local-0.1.0');

    expect(isExpanded(releases.value[1]!, 1)).toBe(true);
    expect(activeReleaseKey.value).toBe('local-0.1.0');
    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: 'smooth',
      block: 'start'
    });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });

    // Reduced motion: auto
    scrollIntoView.mockClear();
    matchMediaSpy.mockReturnValue({ matches: true });
    await jumpToRelease('local-0.1.0');
    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: 'auto',
      block: 'start'
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('tracks visible release via IntersectionObserver anchored to scrollable ancestor and disconnects on unmount', async () => {
    const observerState: {
      callback: IntersectionObserverCallback | null;
      options: IntersectionObserverInit | undefined;
    } = {
      callback: null,
      options: undefined
    };
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();

    class MockIntersectionObserver {
      constructor(
        cb: IntersectionObserverCallback,
        opts?: IntersectionObserverInit
      ) {
        observerState.callback = cb;
        observerState.options = opts;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
      takeRecords = () => [];
      root = null;
      rootMargin = '';
      thresholds = [];
    }

    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    vi.stubGlobal('CSS', { supports: () => false });

    const scrollParent = document.createElement('div');
    scrollParent.style.overflowY = 'auto';
    const feedEl = document.createElement('div');
    scrollParent.appendChild(feedEl);
    const article1 = document.createElement('article');
    article1.id = 'release-0-5-0';
    const article2 = document.createElement('article');
    article2.id = 'release-0-4-0';
    feedEl.append(article1, article2);
    document.body.appendChild(scrollParent);

    const releases = ref<ChangelogItem[]>([
      makeRelease({ version: '0.5.0', isInstalled: true }),
      makeRelease({ version: '0.4.0' })
    ]);

    let nav!: ReturnType<typeof useChangelogNavigation>;
    const Harness = defineComponent({
      setup() {
        nav = useChangelogNavigation(releases);
        nav.registerFeedElement(feedEl);
        nav.setReleaseElement('local-0.5.0', article1);
        nav.setReleaseElement('local-0.4.0', article2);
        return () => h('div');
      }
    });

    const wrapper = mount(Harness);

    expect(observerState.options?.root).toBe(scrollParent);
    expect(observerState.callback).not.toBeNull();
    expect(observeSpy).toHaveBeenCalledWith(article1);
    expect(observeSpy).toHaveBeenCalledWith(article2);
    expect(nav.activeReleaseKey.value).toBe('local-0.5.0');

    // Simulate scrolling so only 0.4.0 intersects
    observerState.callback?.(
      [
        {
          target: article2,
          isIntersecting: true
        } as unknown as IntersectionObserverEntry
      ],
      {} as IntersectionObserver
    );
    expect(nav.activeReleaseKey.value).toBe('local-0.4.0');

    // Simulate both intersecting -> picks first in release order (0.5.0)
    observerState.callback?.(
      [
        {
          target: article1,
          isIntersecting: true
        } as unknown as IntersectionObserverEntry
      ],
      {} as IntersectionObserver
    );
    expect(nav.activeReleaseKey.value).toBe('local-0.5.0');

    wrapper.unmount();
    expect(disconnectSpy).toHaveBeenCalled();
    scrollParent.remove();
  });

  it('syncs aria-current state on scrollend from registered nav when scroll-target-group is supported', async () => {
    vi.stubGlobal('CSS', {
      supports: (prop: string) => prop === 'scroll-target-group: auto'
    });

    const scrollParent = document.createElement('div');
    scrollParent.style.overflowY = 'auto';
    const feedEl = document.createElement('div');
    scrollParent.appendChild(feedEl);
    const navEl = document.createElement('nav');
    const link = document.createElement('a');
    link.setAttribute('href', '#release-0-4-0');
    navEl.appendChild(link);
    navEl.querySelector = vi.fn((selector: string) =>
      selector === 'a:target-current' ? link : null
    ) as unknown as typeof navEl.querySelector;
    document.body.append(scrollParent, navEl);

    const releases = ref<ChangelogItem[]>([
      makeRelease({ version: '0.5.0', isInstalled: true }),
      makeRelease({ version: '0.4.0' })
    ]);

    let nav!: ReturnType<typeof useChangelogNavigation>;
    const Harness = defineComponent({
      setup() {
        nav = useChangelogNavigation(releases);
        nav.registerFeedElement(feedEl);
        nav.registerNavElement(navEl);
        return () => h('div');
      }
    });

    const wrapper = mount(Harness);

    expect(nav.usesNativeScrollSpy.value).toBe(true);
    expect(nav.activeReleaseKey.value).toBe('local-0.4.0');

    // Change target-current result and trigger scrollend on scrollParent
    navEl.querySelector = vi.fn(() => {
      const first = document.createElement('a');
      first.setAttribute('href', '#release-0-5-0');
      return first;
    }) as unknown as typeof navEl.querySelector;
    scrollParent.dispatchEvent(new Event('scrollend'));
    expect(nav.activeReleaseKey.value).toBe('local-0.5.0');

    wrapper.unmount();
    scrollParent.remove();
    navEl.remove();
  });
});
