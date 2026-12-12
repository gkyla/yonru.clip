// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { reactive, ref } from 'vue';
import DefaultLayout from '../../app/layouts/default.vue';

const mockRoute = reactive({
  path: '/'
});

mockNuxtImport('useRoute', () => () => mockRoute);

mockNuxtImport('useWorkspaceShell', () => () => ({
  cachedVideos: ref([]),
  lastAccessedVideo: ref(null),
  lastAccessedClip: ref(null),
  videoTitle: ref(''),
  jobStatus: ref('idle'),
  whisperModel: ref('base')
}));

describe('Default Layout activeView resolution', () => {
  const mountLayout = () =>
    mount(DefaultLayout, {
      global: {
        stubs: {
          HomeSidebar: {
            props: ['activeView'],
            template:
              '<div data-testid="sidebar-stub" :data-active-view="activeView" />'
          }
        }
      }
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mockRoute.path = '/';
  });

  it('preserves existing route resolution for /settings', () => {
    mockRoute.path = '/settings';
    const wrapper = mountLayout();
    expect(
      wrapper
        .find('[data-testid="sidebar-stub"]')
        .attributes('data-active-view')
    ).toBe('settings');
  });

  it('maps /learn and nested /learn/* routes to activeView "learn"', () => {
    mockRoute.path = '/learn';
    const wrapper = mountLayout();
    expect(
      wrapper
        .find('[data-testid="sidebar-stub"]')
        .attributes('data-active-view')
    ).toBe('learn');

    mockRoute.path = '/learn/getting-started';
    const nestedWrapper = mountLayout();
    expect(
      nestedWrapper
        .find('[data-testid="sidebar-stub"]')
        .attributes('data-active-view')
    ).toBe('learn');
  });

  it('does not map removed /docs route to docs view', () => {
    mockRoute.path = '/docs';
    const wrapper = mountLayout();
    expect(
      wrapper
        .find('[data-testid="sidebar-stub"]')
        .attributes('data-active-view')
    ).toBe('home');
  });
});
