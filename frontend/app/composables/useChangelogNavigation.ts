import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  nextTick,
  onMounted,
  onScopeDispose,
  ref,
  watch,
  type Ref
} from 'vue';
import type { ChangelogItem } from './useChangelog';

export interface ChangelogNavItem {
  key: string;
  anchorId: string;
  version: string;
  isInstalled: boolean;
  isAvailableUpdate: boolean;
}

export function getReleaseKey(release: ChangelogItem, index: number): string {
  return `${release.source || 'local'}-${release.version || index}`;
}

export function getReleaseAnchorId(
  release: ChangelogItem,
  index: number
): string {
  const slug = (release.version || String(index))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug ? `release-${slug}` : `release-${index}`;
}

function defaultExpandedFor(release: ChangelogItem, index: number): boolean {
  return index === 0 || Boolean(release.isAvailableUpdate);
}

function findScrollContainer(startEl: HTMLElement | null): HTMLElement | null {
  if (typeof window === 'undefined' || !startEl) return null;
  let current: HTMLElement | null = startEl.parentElement;
  while (current) {
    const overflowY = window.getComputedStyle(current).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

/**
 * Coordinates release card disclosure state and scroll-linked release navigation.
 */
export function useChangelogNavigation(releases: Ref<ChangelogItem[]>) {
  const expandedOverrides = ref<Record<string, boolean>>({});
  const activeReleaseKey = ref<string>('');
  const usesNativeScrollSpy = ref<boolean>(false);
  const releaseElements = new Map<string, HTMLElement>();
  const navElements = new Set<HTMLElement>();
  let feedElement: HTMLElement | null = null;
  let isMounted = false;
  let cleanupScrollSpy: (() => void) | null = null;
  let syncNativeScrollSpyState: (() => void) | null = null;

  const navItems = computed<ChangelogNavItem[]>(() => {
    return releases.value.map((release, index) => ({
      key: getReleaseKey(release, index),
      anchorId: getReleaseAnchorId(release, index),
      version: release.version || '',
      isInstalled: Boolean(release.isInstalled),
      isAvailableUpdate: Boolean(release.isAvailableUpdate)
    }));
  });

  watch(
    navItems,
    items => {
      const firstItem = items[0];
      if (!firstItem) {
        activeReleaseKey.value = '';
        return;
      }
      const stillExists = items.some(
        item => item.key === activeReleaseKey.value
      );
      if (!activeReleaseKey.value || !stillExists) {
        activeReleaseKey.value = firstItem.key;
      }
    },
    { immediate: true }
  );

  function teardownScrollSpy(): void {
    if (cleanupScrollSpy) {
      cleanupScrollSpy();
      cleanupScrollSpy = null;
    }
    syncNativeScrollSpyState = null;
  }

  function setupScrollSpy(): void {
    teardownScrollSpy();
    if (
      !isMounted ||
      typeof window === 'undefined' ||
      navItems.value.length === 0
    ) {
      return;
    }

    const scrollContainer = findScrollContainer(feedElement);
    const supportsScrollTargetGroup =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('scroll-target-group: auto');
    usesNativeScrollSpy.value = supportsScrollTargetGroup;

    if (supportsScrollTargetGroup) {
      const syncFromNativeScrollSpy = () => {
        // Inspect only registered nav elements, preferring a laid-out nav over a responsive hidden copy.
        const navs = Array.from(navElements);
        const visibleNav = navs.find(nav => nav.offsetParent !== null);
        const searchList = visibleNav ? [visibleNav] : navs;

        for (const nav of searchList) {
          let currentLink: Element | null = null;
          try {
            currentLink = nav.querySelector('a:target-current');
          } catch {
            // Ignore in test environments whose DOM selector parser rejects pseudo-classes
          }
          const href = currentLink?.getAttribute('href');
          if (!href) continue;
          const matched = navItems.value.find(
            item => `#${item.anchorId}` === href
          );
          if (matched) {
            activeReleaseKey.value = matched.key;
            return;
          }
        }
      };

      syncNativeScrollSpyState = syncFromNativeScrollSpy;
      const target: EventTarget = scrollContainer ?? document;
      syncFromNativeScrollSpy();
      target.addEventListener('scrollend', syncFromNativeScrollSpy);
      cleanupScrollSpy = () => {
        target.removeEventListener('scrollend', syncFromNativeScrollSpy);
      };
      return;
    }

    if (typeof IntersectionObserver === 'undefined') {
      return;
    }

    const intersectingKeys = new Set<string>();
    const elementToKey = new Map<HTMLElement, string>();
    for (const [key, el] of releaseElements.entries()) {
      elementToKey.set(el, key);
    }
    if (elementToKey.size === 0) {
      return;
    }

    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const matchedKey =
            entry.target instanceof HTMLElement
              ? elementToKey.get(entry.target)
              : undefined;
          if (!matchedKey) continue;
          if (entry.isIntersecting) {
            intersectingKeys.add(matchedKey);
          } else {
            intersectingKeys.delete(matchedKey);
          }
        }
        const topVisible = navItems.value.find(item =>
          intersectingKeys.has(item.key)
        );
        if (topVisible) {
          activeReleaseKey.value = topVisible.key;
        }
      },
      {
        root: scrollContainer,
        rootMargin: '-12% 0px -68% 0px',
        threshold: 0
      }
    );

    for (const el of elementToKey.keys()) {
      observer.observe(el);
    }

    cleanupScrollSpy = () => {
      observer.disconnect();
    };
  }

  if (getCurrentInstance()) {
    onMounted(() => {
      isMounted = true;
      setupScrollSpy();
    });
  }

  if (getCurrentScope()) {
    watch(navItems, async () => {
      if (!isMounted) return;
      await nextTick();
      setupScrollSpy();
    });

    onScopeDispose(() => {
      isMounted = false;
      teardownScrollSpy();
      releaseElements.clear();
      navElements.clear();
      feedElement = null;
    });
  }

  function isExpanded(release: ChangelogItem, index: number): boolean {
    const key = getReleaseKey(release, index);
    if (Object.prototype.hasOwnProperty.call(expandedOverrides.value, key)) {
      return Boolean(expandedOverrides.value[key]);
    }
    return defaultExpandedFor(release, index);
  }

  function toggleRelease(release: ChangelogItem, index: number): void {
    const key = getReleaseKey(release, index);
    expandedOverrides.value = {
      ...expandedOverrides.value,
      [key]: !isExpanded(release, index)
    };
  }

  function expandRelease(key: string): void {
    expandedOverrides.value = {
      ...expandedOverrides.value,
      [key]: true
    };
  }

  const allExpanded = computed<boolean>(() => {
    if (releases.value.length === 0) return false;
    return releases.value.every((release, index) => isExpanded(release, index));
  });

  function toggleAll(): void {
    // Mixed state always resolves to expanding every card; only collapse when all are open.
    const nextExpanded = !allExpanded.value;
    const nextOverrides: Record<string, boolean> = {
      ...expandedOverrides.value
    };
    releases.value.forEach((release, index) => {
      nextOverrides[getReleaseKey(release, index)] = nextExpanded;
    });
    expandedOverrides.value = nextOverrides;
  }

  function registerFeedElement(el: HTMLElement | null): void {
    if (feedElement === el) return;
    feedElement = el;
    if (isMounted) {
      setupScrollSpy();
    }
  }

  function registerNavElement(
    el: HTMLElement | null,
    prevEl?: HTMLElement | null
  ): void {
    if (prevEl && prevEl !== el) {
      navElements.delete(prevEl);
    }
    if (el) {
      navElements.add(el);
    }
  }

  function setReleaseElement(key: string, el: HTMLElement | null): void {
    if (el) {
      if (releaseElements.get(key) === el) return;
      releaseElements.set(key, el);
    } else {
      if (!releaseElements.has(key)) return;
      releaseElements.delete(key);
    }
    if (isMounted) {
      setupScrollSpy();
    }
  }

  async function jumpToRelease(key: string): Promise<void> {
    expandRelease(key);
    activeReleaseKey.value = key;
    await nextTick();

    const item = navItems.value.find(entry => entry.key === key);
    const target =
      releaseElements.get(key) ??
      (item && typeof document !== 'undefined'
        ? document.getElementById(item.anchorId)
        : null);
    if (!target) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    target.scrollIntoView?.({
      behavior: prefersReduced ? 'auto' : 'smooth',
      block: 'start'
    });
    target.focus?.({ preventScroll: true });

    // Reduced-motion instant scroll skips smooth scroll animations and may not emit scrollend.
    if (
      prefersReduced &&
      syncNativeScrollSpyState &&
      typeof requestAnimationFrame === 'function'
    ) {
      requestAnimationFrame(() => {
        syncNativeScrollSpyState?.();
      });
    }
  }

  return {
    navItems,
    activeReleaseKey,
    usesNativeScrollSpy,
    allExpanded,
    isExpanded,
    toggleRelease,
    expandRelease,
    toggleAll,
    registerFeedElement,
    registerNavElement,
    setReleaseElement,
    jumpToRelease
  };
}
