import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { ref } from 'vue';
import HomeChangelog from '../../app/components/HomeChangelog.vue';
import type { ChangelogItem } from '../../app/composables/useChangelog';
import type {
  ReleaseCheckResult,
  RemoteReleaseDto
} from '../../app/composables/useReleaseUpdates';
import type {
  SelfUpdatePreflightResponse,
  SelfUpdateStatusResponse
} from '../../app/composables/useSelfUpdate';

const mockReleasesData: ChangelogItem[] = [
  {
    version: '0.3.0',
    date: '2026-11-13',
    title: 'Multi-Track NLE Timeline & Audio Library',
    isInstalled: true,
    isAvailableUpdate: false,
    source: 'local',
    githubReleaseUrl: 'https://github.com/gkyla/yonru.clip/releases/tag/v0.3.0'
  },
  {
    version: '0.1.0',
    date: '2026-10-21',
    title: 'Welcome to Yonru Clip',
    badge: 'Initial Release',
    isInstalled: false,
    isAvailableUpdate: false,
    source: 'local',
    githubReleaseUrl: 'https://github.com/gkyla/yonru.clip/releases/tag/v0.1.0'
  }
];

const mockReleases = ref<ChangelogItem[]>(mockReleasesData);
const mockStatus = ref<'idle' | 'pending' | 'success' | 'error'>('success');
const mockInstalledVersion = ref('0.3.0');
const mockHasAvailableUpdate = ref(false);
const mockLatestAvailableVersion = ref<string | null>(null);
const mockLatestAvailableRelease = ref<RemoteReleaseDto | null>(null);
const mockIsRefreshing = ref(false);
const mockIsOffline = ref(false);
const mockRemoteError = ref<string | null>(null);
const mockFetchReleases = vi.fn();
const mockRefreshReleases = vi.fn();
const mockShowToast = vi.fn();

const mockPreflight = ref<SelfUpdatePreflightResponse | null>(null);
const mockPreflightError = ref<string | null>(null);
const mockIsCheckingPreflight = ref(false);
const mockUpdateStatus = ref<SelfUpdateStatusResponse | null>(null);
const mockIsUpdating = ref(false);
const mockIsReconnecting = ref(false);
const mockUpdateError = ref<string | null>(null);
const mockRunPreflight = vi.fn();
const mockStartUpdate = vi.fn();
const mockDismissFailure = vi.fn();
const mockReconcileStatusOnMount = vi.fn();

vi.mock('../../app/composables/useChangelog', () => ({
  useChangelog: () => ({
    releases: mockReleases,
    status: mockStatus,
    installedVersion: mockInstalledVersion,
    hasAvailableUpdate: mockHasAvailableUpdate,
    latestAvailableVersion: mockLatestAvailableVersion,
    latestAvailableRelease: mockLatestAvailableRelease,
    isRefreshing: mockIsRefreshing,
    isOffline: mockIsOffline,
    remoteError: mockRemoteError,
    fetchReleases: mockFetchReleases,
    refreshReleases: mockRefreshReleases
  })
}));

vi.mock('../../app/composables/useSelfUpdate', async importOriginal => {
  const actual =
    await importOriginal<
      typeof import('../../app/composables/useSelfUpdate')
    >();
  return {
    ...actual,
    useSelfUpdate: () => ({
      preflight: mockPreflight,
      preflightError: mockPreflightError,
      isCheckingPreflight: mockIsCheckingPreflight,
      status: mockUpdateStatus,
      isUpdating: mockIsUpdating,
      isReconnecting: mockIsReconnecting,
      updateError: mockUpdateError,
      runPreflight: mockRunPreflight,
      startUpdate: mockStartUpdate,
      acknowledgeUpdate: vi.fn(),
      dismissFailure: mockDismissFailure,
      reconcileStatusOnMount: mockReconcileStatusOnMount,
      resetState: vi.fn()
    })
  };
});

vi.mock('../../app/composables/useAppNotifier', () => ({
  useAppNotifier: () => ({
    toast: ref(null),
    showToast: mockShowToast,
    dismissToast: vi.fn()
  })
}));

const defaultStubs = {
  Icon: true,
  NuxtIcon: true,
  ContentRenderer: {
    template: '<div class="content-renderer-stub">Release body content</div>'
  }
};

const buildMockCheckResult = (): ReleaseCheckResult => {
  if (mockIsOffline.value) {
    return { status: 'offline' };
  }
  if (mockHasAvailableUpdate.value && mockLatestAvailableVersion.value) {
    return {
      status: 'update_available',
      installedVersion: mockInstalledVersion.value,
      latestVersion: mockLatestAvailableVersion.value
    };
  }
  return {
    status: 'up_to_date',
    installedVersion: mockInstalledVersion.value
  };
};

describe('HomeChangelog Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReleases.value = [...mockReleasesData];
    mockStatus.value = 'success';
    mockInstalledVersion.value = '0.3.0';
    mockHasAvailableUpdate.value = false;
    mockLatestAvailableVersion.value = null;
    mockLatestAvailableRelease.value = null;
    mockIsRefreshing.value = false;
    mockIsOffline.value = false;
    mockRemoteError.value = null;
    mockFetchReleases.mockImplementation(async () => buildMockCheckResult());
    mockRefreshReleases.mockImplementation(async () => buildMockCheckResult());
    mockPreflight.value = null;
    mockPreflightError.value = null;
    mockIsCheckingPreflight.value = false;
    mockUpdateStatus.value = null;
    mockIsUpdating.value = false;
    mockIsReconnecting.value = false;
    mockUpdateError.value = null;
    mockRunPreflight.mockResolvedValue(null);
    mockStartUpdate.mockResolvedValue('completed');
    mockDismissFailure.mockResolvedValue(undefined);
    mockReconcileStatusOnMount.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders header with plain inline installed version, refresh button, and GitHub releases link', () => {
    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    expect(wrapper.find('h1').text()).toBe('Changelog');
    const headerVersion = wrapper.find(
      '[data-testid="changelog-installed-version"]'
    );
    expect(headerVersion.exists()).toBe(true);
    expect(headerVersion.text()).toBe('(installed v0.3.0)');
    expect(headerVersion.classes().some(cls => cls.startsWith('bg-'))).toBe(
      false
    );
    expect(headerVersion.classes().some(cls => cls.startsWith('border'))).toBe(
      false
    );
    expect(
      wrapper
        .find('a[href="https://github.com/gkyla/yonru.clip/releases"]')
        .exists()
    ).toBe(true);
    expect(mockFetchReleases).toHaveBeenCalled();
  });

  it('triggers manual refresh when Check for Updates button is clicked', async () => {
    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    const refreshBtn = wrapper.find('[data-testid="changelog-refresh-btn"]');
    expect(refreshBtn.exists()).toBe(true);
    await refreshBtn.trigger('click');

    expect(mockRefreshReleases).toHaveBeenCalledTimes(1);
  });

  it('renders minimal Available Update banner without manual disclosure, plus remote markdown body and Installed badge', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.4.0';
    mockLatestAvailableRelease.value = {
      version: '0.4.0',
      title: 'Hybrid Release Discovery',
      date: '2026-11-16',
      body: '### Features\n\n- **Changelog**: Remote release checks',
      githubReleaseUrl:
        'https://github.com/gkyla/yonru.clip/releases/tag/v0.4.0'
    };
    mockReleases.value = [
      {
        version: '0.4.0',
        date: '2026-11-16',
        title: 'Hybrid Release Discovery',
        badge: 'Available Update',
        isAvailableUpdate: true,
        isInstalled: false,
        source: 'remote',
        githubReleaseUrl:
          'https://github.com/gkyla/yonru.clip/releases/tag/v0.4.0',
        rawBody: '### Features\n\n- **Changelog**: Remote release checks'
      },
      ...mockReleasesData
    ];

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    // Minimal update banner: version heading, Installed version, Update Now, and View on GitHub link
    const banner = wrapper.find('[data-testid="available-update-banner"]');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain('Yonru Clip v0.4.0 is available');
    expect(banner.text()).not.toContain('Available Update');
    expect(banner.text()).toContain('Installed v0.3.0');
    expect(wrapper.find('[data-testid="update-now-btn"]').exists()).toBe(true);
    expect(
      banner
        .find(
          'a[href="https://github.com/gkyla/yonru.clip/releases/tag/v0.4.0"]'
        )
        .exists()
    ).toBe(true);
    expect(wrapper.find('[data-testid="manual-update-details"]').exists()).toBe(
      false
    );
    expect(banner.text()).not.toContain('git fetch origin --tags');
    expect(banner.text()).not.toContain('Manual Archive Update Steps');

    // Timeline cards
    const articles = wrapper.findAll('article');
    expect(articles.length).toBe(3);

    // Remote card uses ChangelogMarkdownRenderer (not ContentRenderer stub) and shows Available Update
    expect(articles[0]?.text()).toContain('v0.4.0');
    expect(articles[0]?.text()).toContain('Available Update');
    expect(articles[0]?.text()).toContain('Remote release checks');
    expect(articles[0]?.find('.content-renderer-stub').exists()).toBe(false);

    // Highest local card shows Installed badge and renders via ContentRenderer
    expect(articles[1]?.text()).toContain('v0.3.0');
    expect(articles[1]?.text()).toContain('Installed');
    expect(articles[1]?.find('.content-renderer-stub').exists()).toBe(true);

    // Older local card retains Initial Release badge
    expect(articles[2]?.text()).toContain('v0.1.0');
    expect(articles[2]?.text()).toContain('Initial Release');
  });

  it('shows non-blocking offline notice while keeping local releases visible', () => {
    mockIsOffline.value = true;
    mockRemoteError.value = 'GitHub API rate limit reached (403).';

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    const notice = wrapper.find('[data-testid="remote-offline-notice"]');
    expect(notice.exists()).toBe(true);
    expect(notice.text()).toContain('GitHub API rate limit reached (403).');
    expect(wrapper.findAll('article').length).toBe(2);
  });

  it('renders error state with retry action when status is error', async () => {
    mockStatus.value = 'error';
    mockReleases.value = [];

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    expect(wrapper.text()).toContain('Failed to Load Changelog');
    const retryBtn = wrapper.find('[data-testid="changelog-retry-btn"]');
    expect(retryBtn.exists()).toBe(true);
    await retryBtn.trigger('click');
    expect(mockRefreshReleases).toHaveBeenCalledTimes(1);
  });

  it('renders empty state when releases array is empty', () => {
    mockReleases.value = [];

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    expect(wrapper.text()).toContain('No Releases Found');
    expect(wrapper.text()).toContain(
      'No changelog markdown documents were discovered'
    );
  });

  it('renders loading skeleton when status is pending', () => {
    mockStatus.value = 'pending';

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    expect(wrapper.findAll('.animate-pulse').length).toBeGreaterThan(0);
  });

  it('opens preflight confirmation dialog when Update Now is clicked and starts update on confirm', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.4.0';
    mockLatestAvailableRelease.value = {
      version: '0.4.0',
      title: 'One-Click Updater',
      date: '2026-11-16',
      githubReleaseUrl:
        'https://github.com/gkyla/yonru.clip/releases/tag/v0.4.0'
    };

    const passingPreflight: SelfUpdatePreflightResponse = {
      supported: true,
      canUpdate: true,
      currentVersion: '0.3.0',
      targetVersion: '0.4.0',
      targetTag: 'v0.4.0',
      mode: 'production',
      branch: 'main',
      initialCommit: 'abc1234',
      checks: [
        {
          id: 'supervisor',
          label: 'Managed by Yonru Launcher',
          passed: true,
          detail: null
        },
        {
          id: 'tag_fast_forward',
          label: 'Tag v0.4.0 verified',
          passed: true,
          detail: null
        }
      ],
      dirtyFiles: [],
      activeJobs: [],
      activeRenders: 0,
      blockingReason: null,
      manualCommand:
        'git fetch origin --tags && git merge --ff-only v0.4.0 && python run.py'
    };
    mockPreflight.value = passingPreflight;
    mockRunPreflight.mockResolvedValue(passingPreflight);

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    await wrapper.find('[data-testid="update-now-btn"]').trigger('click');
    await flushPromises();

    expect(mockRunPreflight).toHaveBeenCalledWith('0.4.0');
    const dialog = wrapper.find('[data-testid="self-update-dialog"]');
    expect(dialog.exists()).toBe(true);
    expect(dialog.classes()).toContain('yonru-modal-dialog');
    expect(dialog.classes()).toContain('bg-surface-card');
    expect(dialog.classes()).toContain('border-surface-border');
    expect(dialog.find('#self-update-dialog-title').text()).toBe(
      'Update Yonru Clip to v0.4.0'
    );
    // Passing technical checks are hidden when ready to update
    expect(dialog.text()).not.toContain('Managed by Yonru Launcher');
    expect(dialog.text()).not.toContain('Tag v0.4.0 verified');
    // Plain-language two-line summary appears instead of raw file paths
    const summary = dialog.find('[data-testid="update-impact-summary"]');
    expect(summary.exists()).toBe(true);
    expect(summary.classes()).toContain('bg-surface-dark');
    expect(summary.text()).toContain('Will be replaced or removed');
    expect(summary.text()).toContain('Stays safe');
    expect(summary.text()).toContain('clips');
    expect(summary.text()).not.toContain('backend/.env');

    const confirmBtn = wrapper.find('[data-testid="confirm-self-update-btn"]');
    expect(confirmBtn.exists()).toBe(true);
    expect(confirmBtn.attributes('disabled')).toBeUndefined();
    await confirmBtn.trigger('click');
    await flushPromises();

    expect(mockStartUpdate).toHaveBeenCalledWith('0.4.0');
  });

  it('disables confirm CTA, keeps Update Now clickable, and shows failing check plus Git fallback inside dialog without raw paths', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.4.0';
    mockLatestAvailableRelease.value = {
      version: '0.4.0',
      title: 'One-Click Updater',
      date: '2026-11-16',
      githubReleaseUrl:
        'https://github.com/gkyla/yonru.clip/releases/tag/v0.4.0'
    };

    const blockedPreflight: SelfUpdatePreflightResponse = {
      supported: false,
      canUpdate: false,
      currentVersion: '0.3.0',
      targetVersion: '0.4.0',
      targetTag: 'v0.4.0',
      mode: 'standalone',
      branch: 'main',
      initialCommit: 'abc1234',
      checks: [
        {
          id: 'supervisor',
          label: 'Managed by Yonru Launcher',
          passed: false,
          detail: 'Run via python run.py to enable automatic restarts.'
        },
        {
          id: 'idle_workers',
          label: 'No active jobs or renders',
          passed: true,
          detail: null
        }
      ],
      dirtyFiles: ['backend/main.py', 'run.py'],
      activeJobs: [],
      activeRenders: 0,
      blockingReason: 'Run via python run.py to enable automatic restarts.',
      manualCommand:
        'git fetch origin --tags && git merge --ff-only v0.4.0 && python run.py'
    };
    mockPreflight.value = blockedPreflight;
    mockRunPreflight.mockResolvedValue(blockedPreflight);

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="manual-update-details"]').exists()).toBe(
      false
    );
    const updateBtn = wrapper.find('[data-testid="update-now-btn"]');
    expect(updateBtn.attributes('disabled')).toBeUndefined();

    await updateBtn.trigger('click');
    await flushPromises();

    const confirmBtn = wrapper.find('[data-testid="confirm-self-update-btn"]');
    expect(confirmBtn.attributes('disabled')).toBeDefined();
    const dialog = wrapper.find('[data-testid="self-update-dialog"]');
    expect(dialog.text()).toContain(
      'Run via python run.py to enable automatic restarts.'
    );
    expect(dialog.text()).toContain('Managed by Yonru Launcher');
    expect(dialog.text()).not.toContain('No active jobs or renders');
    // Raw dirty file paths are not exposed; plain count is shown instead
    expect(dialog.find('[data-testid="preflight-dirty-files"]').exists()).toBe(
      false
    );
    expect(dialog.text()).toContain('2 modified app file(s)');
    expect(dialog.text()).not.toContain('backend/main.py');
    const summary = dialog.find('[data-testid="update-impact-summary"]');
    expect(summary.text()).toContain(
      'uncommitted edits block the update instead of being overwritten'
    );
    expect(summary.text()).not.toContain(
      "and any direct edits made to Yonru's code"
    );
    const modalFallback = wrapper.find('[data-testid="modal-manual-fallback"]');
    expect(modalFallback.exists()).toBe(true);
    expect(modalFallback.text()).toContain(
      'git fetch origin --tags && git merge --ff-only v0.4.0 && python run.py'
    );
  });

  it('does not duplicate the modified files notice when another check fails before clean_tree', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.4.0';
    mockLatestAvailableRelease.value = {
      version: '0.4.0',
      title: 'One-Click Updater',
      date: '2026-11-16',
      githubReleaseUrl:
        'https://github.com/gkyla/yonru.clip/releases/tag/v0.4.0'
    };
    const blockedPreflight: SelfUpdatePreflightResponse = {
      supported: false,
      canUpdate: false,
      installMode: 'git',
      currentVersion: '0.3.0',
      targetVersion: '0.4.0',
      targetTag: 'v0.4.0',
      mode: 'standalone',
      branch: 'main',
      initialCommit: 'abc1234',
      checks: [
        {
          id: 'supervisor',
          label: 'Managed by Yonru Launcher',
          passed: false,
          detail: 'Run via python run.py to enable automatic restarts.'
        },
        {
          id: 'clean_tree',
          label: 'App files ready for update',
          passed: false,
          detail:
            '2 modified app file(s) need to be saved or reverted before updating.'
        }
      ],
      dirtyFiles: ['backend/main.py', 'run.py'],
      activeJobs: [],
      activeRenders: 0,
      blockingReason: 'Run via python run.py to enable automatic restarts.',
      manualCommand:
        'git fetch origin --tags && git merge --ff-only v0.4.0 && python run.py'
    };
    mockPreflight.value = blockedPreflight;
    mockRunPreflight.mockResolvedValue(blockedPreflight);

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await wrapper.find('[data-testid="update-now-btn"]').trigger('click');
    await flushPromises();

    const dialog = wrapper.find('[data-testid="self-update-dialog"]');
    const matches = dialog.text().match(/2 modified app file\(s\)/g) ?? [];
    expect(matches).toHaveLength(1);
  });

  it('renders live stepper during update, keeps dialog locked, and dismisses rollback failure', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.4.0';
    mockLatestAvailableRelease.value = {
      version: '0.4.0',
      title: 'One-Click Updater',
      date: '2026-11-16',
      githubReleaseUrl:
        'https://github.com/gkyla/yonru.clip/releases/tag/v0.4.0'
    };
    mockIsUpdating.value = true;
    mockUpdateStatus.value = {
      state: 'updating',
      step: 'building_frontend',
      message: 'Building production web interface...',
      currentVersion: '0.3.0',
      targetVersion: '0.4.0',
      targetTag: 'v0.4.0',
      rolledBack: false,
      error: null,
      steps: [
        { id: 'stopping_services', label: 'Stopping services', status: 'done' },
        {
          id: 'building_frontend',
          label: 'Building interface',
          status: 'active'
        }
      ]
    };

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await flushPromises();

    const dialog = wrapper.find('[data-testid="self-update-dialog"]');
    expect(dialog.text()).toContain('Building production web interface...');
    expect(dialog.text()).toContain('Stopping services');
    expect(dialog.attributes('closedby')).toBe('none');

    // Simulate rollback failure after restart
    mockIsUpdating.value = false;
    mockUpdateStatus.value = {
      state: 'failed',
      step: 'building_frontend',
      message: 'Update to v0.4.0 failed and was rolled back.',
      currentVersion: '0.3.0',
      targetVersion: '0.4.0',
      targetTag: 'v0.4.0',
      rolledBack: true,
      error: 'Vite build syntax error',
      steps: [
        {
          id: 'building_frontend',
          label: 'Building interface',
          status: 'failed'
        }
      ]
    };
    mockUpdateError.value = 'Vite build syntax error';
    await flushPromises();

    expect(dialog.text()).toContain('Vite build syntax error');
    const dismissBtn = wrapper.find('[data-testid="dismiss-self-update-btn"]');
    expect(dismissBtn.exists()).toBe(true);
    await dismissBtn.trigger('click');
    await flushPromises();

    expect(mockDismissFailure).toHaveBeenCalledTimes(1);
  });

  it('unlocks dialog and renders timeout error recovery when verification times out', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.4.0';
    mockIsUpdating.value = false;
    mockUpdateStatus.value = {
      state: 'restarting',
      step: 'restarting',
      message: 'Restarting Yonru...',
      currentVersion: '0.3.0',
      targetVersion: '0.4.0',
      targetTag: 'v0.4.0',
      rolledBack: false,
      error: null,
      steps: []
    };
    mockUpdateError.value =
      'Timed out waiting for Yonru to finish restarting. Refresh the page to check the current version.';

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await flushPromises();

    const dialog = wrapper.find('[data-testid="self-update-dialog"]');
    expect(dialog.attributes('closedby')).toBe('closerequest');
    expect(dialog.text()).toContain(
      'Timed out waiting for Yonru to finish restarting.'
    );

    const dismissBtn = wrapper.find('[data-testid="dismiss-self-update-btn"]');
    expect(dismissBtn.exists()).toBe(true);
    await dismissBtn.trigger('click');
    await flushPromises();

    expect(mockDismissFailure).toHaveBeenCalledTimes(1);
  });

  it('keeps Available Update banner minimal without manual disclosure in archive mode', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.5.0';
    mockLatestAvailableRelease.value = {
      version: '0.5.0',
      title: 'Archive Updater',
      date: '2026-12-01',
      githubReleaseUrl:
        'https://github.com/gkyla/yonru.clip/releases/tag/v0.5.0'
    };
    const archivePreflight: SelfUpdatePreflightResponse = {
      supported: true,
      canUpdate: true,
      installMode: 'archive',
      currentVersion: '0.4.0',
      targetVersion: '0.5.0',
      targetTag: 'v0.5.0',
      mode: 'production',
      branch: '',
      initialCommit: '',
      checks: [
        {
          id: 'supervisor',
          label: 'Managed by Yonru Launcher',
          passed: true,
          detail: null
        }
      ],
      dirtyFiles: [],
      activeJobs: [],
      activeRenders: 0,
      blockingReason: null,
      manualCommand: '',
      archiveUrl:
        'https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip',
      manualSteps: [
        'Close Yonru Clip completely.',
        'Download the official v0.5.0 ZIP from https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip.'
      ]
    };
    mockPreflight.value = archivePreflight;
    mockRunPreflight.mockResolvedValue(archivePreflight);

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await flushPromises();

    const banner = wrapper.find('[data-testid="available-update-banner"]');
    expect(banner.exists()).toBe(true);
    expect(banner.text()).toContain('Yonru Clip v0.5.0 is available');
    expect(banner.text()).toContain('Installed v0.3.0');
    expect(banner.text()).not.toContain('git fetch origin --tags');
    expect(banner.text()).not.toContain('Manual Archive Update Steps');
    expect(banner.text()).not.toContain('backend/.env');
    expect(wrapper.find('[data-testid="manual-update-details"]').exists()).toBe(
      false
    );
    expect(
      wrapper.find('[data-testid="copy-update-command-btn"]').exists()
    ).toBe(false);
  });

  it('opens Archive confirmation dialog with two-line summary, hidden passing checks, and triggers update on confirm', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.5.0';
    mockLatestAvailableRelease.value = {
      version: '0.5.0',
      title: 'Archive Updater',
      date: '2026-12-01',
      githubReleaseUrl:
        'https://github.com/gkyla/yonru.clip/releases/tag/v0.5.0'
    };
    const passingArchive: SelfUpdatePreflightResponse = {
      supported: true,
      canUpdate: true,
      installMode: 'archive',
      currentVersion: '0.4.0',
      targetVersion: '0.5.0',
      targetTag: 'v0.5.0',
      mode: 'production',
      branch: '',
      initialCommit: '',
      checks: [
        {
          id: 'supervisor',
          label: 'Managed by Yonru Launcher',
          passed: true,
          detail: null
        },
        {
          id: 'target_version',
          label: 'Upgrade path to v0.5.0 verified',
          passed: true,
          detail: null
        },
        {
          id: 'archive_source',
          label: 'Release archive v0.5.0 downloadable & folder writable',
          passed: true,
          detail: null
        },
        {
          id: 'data_preserved',
          label: 'Your clips, settings, and local files stay safe',
          passed: true,
          detail: null
        }
      ],
      dirtyFiles: [],
      activeJobs: [],
      activeRenders: 0,
      blockingReason: null,
      manualCommand: '',
      archiveUrl:
        'https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip',
      manualSteps: ['Close Yonru Clip completely.']
    };
    mockPreflight.value = passingArchive;
    mockRunPreflight.mockResolvedValue(passingArchive);

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await wrapper.find('[data-testid="update-now-btn"]').trigger('click');
    await flushPromises();

    const dialog = wrapper.find('[data-testid="self-update-dialog"]');
    expect(dialog.text()).toContain('official GitHub release archive');
    expect(dialog.text()).not.toContain('Managed by Yonru Launcher');
    expect(dialog.text()).not.toContain('Upgrade path to v0.5.0 verified');
    const summary = dialog.find('[data-testid="update-impact-summary"]');
    expect(summary.exists()).toBe(true);
    expect(summary.text()).toContain('Will be replaced or removed');
    expect(summary.text()).toContain('Old Yonru app files');
    expect(summary.text()).toContain('Stays safe');
    expect(summary.text()).toContain('downloaded speech models');
    expect(dialog.text()).not.toContain('backend/.env');
    expect(dialog.text()).not.toContain('venv');
    expect(dialog.text()).not.toContain('node_modules');

    const confirmBtn = wrapper.find('[data-testid="confirm-self-update-btn"]');
    expect(confirmBtn.attributes('disabled')).toBeUndefined();
    await confirmBtn.trigger('click');
    await flushPromises();
    expect(mockStartUpdate).toHaveBeenCalledWith('0.5.0');
  });

  it('shows Archive manual fallback without raw paths in modal when Archive preflight is blocked', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.5.0';
    mockLatestAvailableRelease.value = {
      version: '0.5.0',
      title: 'Archive Updater',
      date: '2026-12-01',
      githubReleaseUrl:
        'https://github.com/gkyla/yonru.clip/releases/tag/v0.5.0'
    };
    const blockedArchive: SelfUpdatePreflightResponse = {
      supported: false,
      canUpdate: false,
      installMode: 'archive',
      currentVersion: '0.4.0',
      targetVersion: '0.5.0',
      targetTag: 'v0.5.0',
      mode: 'standalone',
      branch: '',
      initialCommit: '',
      checks: [
        {
          id: 'supervisor',
          label: 'Managed by Yonru Launcher',
          passed: false,
          detail: 'Run via python run.py to enable automatic restarts.'
        }
      ],
      dirtyFiles: [],
      activeJobs: [],
      activeRenders: 0,
      blockingReason: 'Run via python run.py to enable automatic restarts.',
      manualCommand: '',
      archiveUrl:
        'https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip',
      manualSteps: ['Close Yonru Clip completely.', 'Extract the release ZIP.']
    };
    mockPreflight.value = blockedArchive;
    mockRunPreflight.mockResolvedValue(blockedArchive);

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="manual-update-details"]').exists()).toBe(
      false
    );

    await wrapper.find('[data-testid="update-now-btn"]').trigger('click');
    await flushPromises();

    expect(
      wrapper
        .find('[data-testid="confirm-self-update-btn"]')
        .attributes('disabled')
    ).toBeDefined();

    const modalFallback = wrapper.find('[data-testid="modal-manual-fallback"]');
    expect(modalFallback.exists()).toBe(true);
    expect(modalFallback.text()).toContain('Manual archive update fallback:');
    expect(modalFallback.text()).toContain('Extract the release ZIP.');
    expect(modalFallback.text()).not.toContain('backend/.env');
    expect(modalFallback.text()).not.toContain('git fetch');

    const modalLink = wrapper.find(
      '[data-testid="modal-archive-download-link"]'
    );
    expect(modalLink.exists()).toBe(true);
    expect(modalLink.attributes('href')).toBe(
      'https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip'
    );
  });

  it('renders path-free Archive recovery fallback and Dismiss clears Archive rollback failure', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.5.0';
    mockUpdateStatus.value = {
      state: 'failed',
      step: 'building_frontend',
      message: 'Update to v0.5.0 failed and was rolled back.',
      currentVersion: '0.4.0',
      targetVersion: '0.5.0',
      targetTag: 'v0.5.0',
      installMode: 'archive',
      archiveUrl:
        'https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip',
      rolledBack: true,
      error: 'Nuxt generate failed',
      steps: []
    };
    mockUpdateError.value = 'Nuxt generate failed';

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await flushPromises();

    const dialog = wrapper.find('[data-testid="self-update-dialog"]');
    expect(dialog.find('#self-update-dialog-title').text()).toBe(
      'Update to v0.5.0 Rolled Back'
    );
    expect(dialog.text()).toContain('stayed safe');
    expect(dialog.text()).not.toContain('backend/.env');
    expect(dialog.text()).not.toContain('venv');
    expect(dialog.text()).not.toContain('node_modules');
    const recoveryFallback = wrapper.find(
      '[data-testid="recovery-archive-fallback"]'
    );
    expect(recoveryFallback.exists()).toBe(true);
    expect(recoveryFallback.text()).not.toContain('git fetch');
    expect(recoveryFallback.find('a').attributes('href')).toBe(
      'https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip'
    );

    await wrapper
      .find('[data-testid="dismiss-self-update-btn"]')
      .trigger('click');
    await flushPromises();
    expect(mockDismissFailure).toHaveBeenCalledTimes(1);
  });

  it('titles pre-apply archive failures as Self-Update Failed rather than Rolled Back', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.5.0';
    mockUpdateStatus.value = {
      state: 'failed',
      step: 'downloading_archive',
      message: 'Update to v0.5.0 failed before applying files.',
      currentVersion: '0.4.0',
      targetVersion: '0.5.0',
      targetTag: 'v0.5.0',
      installMode: 'archive',
      rolledBack: false,
      error: 'HTTP 404 Not Found',
      steps: []
    };
    mockUpdateError.value = 'HTTP 404 Not Found';

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await flushPromises();

    const dialog = wrapper.find('[data-testid="self-update-dialog"]');
    expect(dialog.find('#self-update-dialog-title').text()).toBe(
      'Update to v0.5.0 Failed'
    );
  });

  it('renders single fail-fast git_cli check cleanly with Git manual fallback in Git mode', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.5.0';
    mockLatestAvailableRelease.value = {
      version: '0.5.0',
      title: 'Git Update',
      date: '2026-12-01',
      githubReleaseUrl:
        'https://github.com/gkyla/yonru.clip/releases/tag/v0.5.0'
    };
    const gitCliMissing: SelfUpdatePreflightResponse = {
      supported: true,
      canUpdate: false,
      installMode: 'git',
      currentVersion: '0.4.0',
      targetVersion: '0.5.0',
      targetTag: 'v0.5.0',
      mode: 'production',
      branch: '',
      initialCommit: '',
      checks: [
        {
          id: 'supervisor',
          label: 'Managed by Yonru Launcher',
          passed: true,
          detail: null
        },
        {
          id: 'git_cli',
          label: 'Git repository and CLI available',
          passed: false,
          detail:
            'Git CLI is not installed or not on PATH. Install Git to update this Git workspace.'
        }
      ],
      dirtyFiles: [],
      activeJobs: [],
      activeRenders: 0,
      blockingReason:
        'Git CLI is not installed or not on PATH. Install Git to update this Git workspace.',
      manualCommand:
        'git fetch origin --tags && git merge --ff-only v0.5.0 && python run.py',
      archiveUrl: null,
      manualSteps: []
    };
    mockPreflight.value = gitCliMissing;
    mockRunPreflight.mockResolvedValue(gitCliMissing);

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await wrapper.find('[data-testid="update-now-btn"]').trigger('click');
    await flushPromises();

    const dialog = wrapper.find('[data-testid="self-update-dialog"]');
    expect(dialog.text()).not.toContain('Managed by Yonru Launcher');
    expect(dialog.text()).toContain('Git repository and CLI available');
    expect(dialog.text()).toContain('Git CLI is not installed or not on PATH.');
    expect(
      wrapper.find('[data-testid="modal-manual-fallback"]').text()
    ).toContain('git fetch origin --tags && git merge --ff-only v0.5.0');
  });

  it('shows success toast when clicking Check for Updates confirms Installed Version is up to date', async () => {
    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    await wrapper
      .find('[data-testid="changelog-refresh-btn"]')
      .trigger('click');
    await flushPromises();

    expect(mockRefreshReleases).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith(
      'Yonru Clip is up to date (v0.3.0).',
      'success'
    );
  });

  it('shows info toast when clicking Check for Updates finds or re-confirms an Available Update, and stays silent when offline', async () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.4.0';
    mockLatestAvailableRelease.value = {
      version: '0.4.0',
      title: 'Hybrid Release Discovery',
      date: '2026-11-16',
      githubReleaseUrl:
        'https://github.com/gkyla/yonru.clip/releases/tag/v0.4.0'
    };

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    expect(
      wrapper.find('[data-testid="available-update-banner"]').exists()
    ).toBe(true);

    await wrapper
      .find('[data-testid="changelog-refresh-btn"]')
      .trigger('click');
    await flushPromises();

    expect(mockShowToast).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith(
      'Update available: v0.4.0.',
      'info'
    );

    mockShowToast.mockClear();
    mockIsOffline.value = true;
    mockRefreshReleases.mockResolvedValueOnce({ status: 'offline' });

    await wrapper
      .find('[data-testid="changelog-refresh-btn"]')
      .trigger('click');
    await flushPromises();

    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('notifies after offline notice Retry recovery and keeps non-manual triggers silent', async () => {
    mockIsOffline.value = true;
    mockRemoteError.value = 'Network unreachable.';

    let capturedOnCompleted: (() => Promise<void>) | undefined;
    mockReconcileStatusOnMount.mockImplementation(
      async (opts?: { onCompleted?: () => Promise<void> }) => {
        capturedOnCompleted = opts?.onCompleted;
      }
    );

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await flushPromises();

    // Initial mount fetch and post-Self-Update refresh stay silent
    expect(mockShowToast).not.toHaveBeenCalled();
    expect(capturedOnCompleted).toBeTypeOf('function');
    await capturedOnCompleted?.();
    expect(mockShowToast).not.toHaveBeenCalled();

    const offlineRetryBtn = wrapper.find(
      '[data-testid="remote-offline-notice"] button'
    );
    expect(offlineRetryBtn.exists()).toBe(true);

    // Offline notice Retry when still offline stays silent
    await offlineRetryBtn.trigger('click');
    await flushPromises();
    expect(mockShowToast).not.toHaveBeenCalled();

    // Offline notice Retry recovering to up to date emits success toast
    mockIsOffline.value = false;
    mockRemoteError.value = null;
    await offlineRetryBtn.trigger('click');
    await flushPromises();
    expect(mockShowToast).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith(
      'Yonru Clip is up to date (v0.3.0).',
      'success'
    );

    // Offline notice Retry recovering with Available Update emits info toast
    mockShowToast.mockClear();
    mockIsOffline.value = true;
    mockRemoteError.value = 'Network unreachable.';
    await flushPromises();

    const offlineRetryBtnAgain = wrapper.find(
      '[data-testid="remote-offline-notice"] button'
    );
    mockIsOffline.value = false;
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.4.0';
    await offlineRetryBtnAgain.trigger('click');
    await flushPromises();
    expect(mockShowToast).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith(
      'Update available: v0.4.0.',
      'info'
    );

    // Local changelog load-error Retry stays silent
    mockShowToast.mockClear();
    mockStatus.value = 'error';
    mockReleases.value = [];
    await flushPromises();

    await wrapper.find('[data-testid="changelog-retry-btn"]').trigger('click');
    await flushPromises();
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('suppresses toast when unmounted mid-flight or when a manual check is superseded', async () => {
    let resolveUnmountedCheck!: (result: ReleaseCheckResult) => void;
    mockRefreshReleases.mockImplementationOnce(
      () =>
        new Promise<ReleaseCheckResult>(resolve => {
          resolveUnmountedCheck = resolve;
        })
    );

    const wrapperToUnmount = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    await wrapperToUnmount
      .find('[data-testid="changelog-refresh-btn"]')
      .trigger('click');

    wrapperToUnmount.unmount();
    resolveUnmountedCheck({ status: 'up_to_date', installedVersion: '0.3.0' });
    await flushPromises();
    expect(mockShowToast).not.toHaveBeenCalled();

    // Direct superseded result suppresses toast
    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });
    mockRefreshReleases.mockResolvedValueOnce({ status: 'superseded' });
    await wrapper
      .find('[data-testid="changelog-refresh-btn"]')
      .trigger('click');
    await flushPromises();
    expect(mockShowToast).not.toHaveBeenCalled();

    // Overlapping manual checks: slow first check resolves after newer second check
    mockIsOffline.value = true;
    mockRemoteError.value = 'Network unreachable.';
    await flushPromises();

    let resolveFirst!: (result: ReleaseCheckResult) => void;
    mockRefreshReleases
      .mockImplementationOnce(
        () =>
          new Promise<ReleaseCheckResult>(resolve => {
            resolveFirst = resolve;
          })
      )
      .mockResolvedValueOnce({
        status: 'update_available',
        installedVersion: '0.3.0',
        latestVersion: '0.4.0'
      });

    await wrapper
      .find('[data-testid="changelog-refresh-btn"]')
      .trigger('click');
    await wrapper
      .find('[data-testid="remote-offline-notice"] button')
      .trigger('click');
    await flushPromises();

    resolveFirst({ status: 'up_to_date', installedVersion: '0.3.0' });
    await flushPromises();

    expect(mockShowToast).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith(
      'Update available: v0.4.0.',
      'info'
    );
  });

  it('renders borderless metadata without badge boxes and suppresses Latest when Installed is shown', () => {
    mockReleases.value = [
      {
        version: '0.3.0',
        date: '2026-11-13',
        title: 'Multi-Track NLE Timeline & Audio Library',
        badge: 'Latest',
        isLatest: true,
        isInstalled: true,
        isAvailableUpdate: false,
        source: 'local',
        githubReleaseUrl:
          'https://github.com/gkyla/yonru.clip/releases/tag/v0.3.0'
      },
      mockReleasesData[1]!
    ];

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    const metaColumns = wrapper.findAll('[data-testid="release-meta-column"]');
    expect(metaColumns).toHaveLength(2);

    const firstMeta = metaColumns[0]!;
    const versionEl = firstMeta.find('[data-testid="release-meta-version"]');
    const statusEl = firstMeta.find('[data-testid="release-meta-status"]');
    const dateEl = firstMeta.find('[data-testid="release-meta-date"]');

    expect(versionEl.text()).toContain('v0.3.0');
    expect(statusEl.text()).toContain('Installed');
    expect(firstMeta.text()).not.toContain('Latest');
    expect(firstMeta.find('[data-testid="release-meta-badge"]').exists()).toBe(
      false
    );

    for (const el of [versionEl, statusEl, dateEl]) {
      const classes = el.classes();
      expect(classes.some(cls => cls.startsWith('bg-'))).toBe(false);
      expect(classes.some(cls => cls.startsWith('border'))).toBe(false);
    }

    // Older release keeps Initial Release as plain borderless text
    const secondBadge = metaColumns[1]!.find(
      '[data-testid="release-meta-badge"]'
    );
    expect(secondBadge.exists()).toBe(true);
    expect(secondBadge.text()).toBe('Initial Release');
    expect(
      secondBadge
        .classes()
        .some(cls => cls.startsWith('bg-') || cls.startsWith('border'))
    ).toBe(false);
  });

  it('defaults newest and Available Update cards expanded while clamping older cards, and supports header toggle, footer expand, and focusin auto-expand', async () => {
    mockReleases.value = [
      {
        version: '0.4.0',
        date: '2026-11-16',
        title: 'Hybrid Release Discovery',
        badge: 'Available Update',
        isAvailableUpdate: true,
        isInstalled: false,
        source: 'remote',
        rawBody: '### Features\n\n- Remote checks'
      },
      ...mockReleasesData
    ];

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    const cards = wrapper.findAll('[data-testid="release-card"]');
    expect(cards).toHaveLength(3);

    // Card 0 (newest / Available Update) starts expanded with icon-only header toggle
    const firstHeaderBtn = cards[0]!.find('[data-testid="release-toggle-btn"]');
    expect(firstHeaderBtn.attributes('aria-expanded')).toBe('true');
    expect(firstHeaderBtn.text().trim()).toBe('');
    expect(firstHeaderBtn.attributes('aria-label')).toBe(
      'Collapse release v0.4.0'
    );
    expect(
      cards[0]!.find('[data-testid="release-card-body"]').classes()
    ).toContain('release-card-body--expanded');
    expect(cards[0]!.find('[data-testid="release-card-fade"]').exists()).toBe(
      false
    );
    expect(
      cards[0]!.find('[data-testid="release-expand-footer-btn"]').exists()
    ).toBe(false);
    expect(cards[0]!.find('[data-testid="release-card-header"]').exists()).toBe(
      true
    );

    // Older cards (0.3.0 and 0.1.0) start collapsed with clamped fade, footer CTA, and mounted content
    const secondHeaderBtn = cards[1]!.find(
      '[data-testid="release-toggle-btn"]'
    );
    expect(secondHeaderBtn.attributes('aria-expanded')).toBe('false');
    expect(secondHeaderBtn.text().trim()).toBe('');
    expect(secondHeaderBtn.attributes('aria-label')).toBe(
      'Expand release v0.3.0'
    );
    expect(cards[1]!.find('[data-testid="release-card-fade"]').exists()).toBe(
      true
    );
    expect(
      cards[1]!.find('[data-testid="release-expand-footer-btn"]').exists()
    ).toBe(true);
    const secondBodyClasses = cards[1]!
      .find('[data-testid="release-card-body"]')
      .classes();
    expect(secondBodyClasses).toContain('overflow-hidden');
    expect(secondBodyClasses).toContain('release-card-body--collapsed');
    expect(cards[1]!.find('.content-renderer-stub').exists()).toBe(true);

    // Header toggle collapses card 0
    await firstHeaderBtn.trigger('click');
    expect(firstHeaderBtn.attributes('aria-expanded')).toBe('false');
    expect(firstHeaderBtn.attributes('aria-label')).toBe(
      'Expand release v0.4.0'
    );
    expect(
      cards[0]!.find('[data-testid="release-card-body"]').classes()
    ).toContain('release-card-body--collapsed');
    expect(cards[0]!.find('[data-testid="release-card-fade"]').exists()).toBe(
      true
    );

    // Collapsed footer CTA expands card 1
    await cards[1]!
      .find('[data-testid="release-expand-footer-btn"]')
      .trigger('click');
    expect(secondHeaderBtn.attributes('aria-expanded')).toBe('true');
    expect(secondHeaderBtn.attributes('aria-label')).toBe(
      'Collapse release v0.3.0'
    );
    expect(
      cards[1]!.find('[data-testid="release-card-body"]').classes()
    ).toContain('release-card-body--expanded');
    expect(cards[1]!.find('[data-testid="release-card-fade"]').exists()).toBe(
      false
    );
    expect(
      cards[1]!.find('[data-testid="release-expand-footer-btn"]').exists()
    ).toBe(false);

    // Focusing inside collapsed card 2 auto-expands it
    const thirdToggleBtn = cards[2]!.find('[data-testid="release-toggle-btn"]');
    expect(thirdToggleBtn.attributes('aria-expanded')).toBe('false');
    await cards[2]!
      .find('[data-testid="release-card-body"]')
      .trigger('focusin');
    expect(thirdToggleBtn.attributes('aria-expanded')).toBe('true');
  });

  it('renders sticky release index rail and bar, toggles all cards, and auto-expands on index jump', async () => {
    vi.stubGlobal('CSS', { supports: () => false });
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.4.0';
    mockReleases.value = [
      {
        version: '0.4.0',
        date: '2026-11-16',
        title: 'Hybrid Release Discovery',
        badge: 'Available Update',
        isAvailableUpdate: true,
        isInstalled: false,
        source: 'remote',
        rawBody: '### Features\n\n- Remote checks'
      },
      ...mockReleasesData
    ];

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    const rail = wrapper.find('[data-testid="release-index-rail"]');
    const bar = wrapper.find('[data-testid="release-index-bar"]');
    expect(rail.exists()).toBe(true);
    expect(bar.exists()).toBe(true);

    const articles = wrapper.findAll('article');
    expect(articles).toHaveLength(3);
    expect(articles[0]!.attributes('id')).toBe('release-0-4-0');
    expect(articles[1]!.attributes('id')).toBe('release-0-3-0');
    expect(articles[2]!.attributes('id')).toBe('release-0-1-0');

    expect(
      rail.find('[data-testid="release-index-link-0.4.0"]').attributes('href')
    ).toBe('#release-0-4-0');
    expect(
      bar
        .find('[data-testid="release-index-bar-link-0.1.0"]')
        .attributes('href')
    ).toBe('#release-0-1-0');

    const toggleAllBtn = wrapper.find(
      '[data-testid="changelog-toggle-all-btn"]'
    );
    expect(toggleAllBtn.text()).toBe('Expand all');
    expect(toggleAllBtn.attributes('aria-expanded')).toBe('false');

    // Expand all cards
    await toggleAllBtn.trigger('click');
    expect(toggleAllBtn.text()).toBe('Collapse all');
    expect(toggleAllBtn.attributes('aria-expanded')).toBe('true');
    for (const btn of wrapper.findAll('[data-testid="release-toggle-btn"]')) {
      expect(btn.attributes('aria-expanded')).toBe('true');
    }

    // Collapse all cards
    await toggleAllBtn.trigger('click');
    expect(toggleAllBtn.text()).toBe('Expand all');
    expect(toggleAllBtn.attributes('aria-expanded')).toBe('false');
    for (const btn of wrapper.findAll('[data-testid="release-toggle-btn"]')) {
      expect(btn.attributes('aria-expanded')).toBe('false');
    }

    // Click collapsed 0.1.0 link in sticky index -> auto-expands, marks aria-current, scrolls target
    const targetArticle = articles[2]!.element as HTMLElement;
    const scrollIntoView = vi.fn();
    Object.defineProperty(targetArticle, 'scrollIntoView', {
      value: scrollIntoView,
      configurable: true
    });

    const targetLink = rail.find('[data-testid="release-index-link-0.1.0"]');
    await targetLink.trigger('click');
    await flushPromises();

    expect(targetLink.attributes('aria-current')).toBe('true');
    expect(targetLink.classes()).toContain('target-current');
    expect(
      rail.find('[data-testid="release-index-link-0.4.0"]').classes()
    ).not.toContain('target-current');
    expect(
      wrapper
        .findAll('[data-testid="release-toggle-btn"]')[2]!
        .attributes('aria-expanded')
    ).toBe('true');
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('renders plain text instead of anchor when githubReleaseUrl fails URL sanitization', () => {
    mockReleases.value = [
      {
        version: '0.3.0',
        date: '2026-11-13',
        title: 'Sanitized URL Check',
        isInstalled: true,
        isAvailableUpdate: false,
        source: 'local',
        githubReleaseUrl: 'javascript:alert(1)'
      }
    ];

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    const versionEl = wrapper.find('[data-testid="release-meta-version"]');
    expect(versionEl.element.tagName).toBe('SPAN');
    expect(versionEl.attributes('href')).toBeUndefined();
  });

  it('animates block-size fallback when calc-size is unsupported and skips motion when reduced motion is enabled', async () => {
    vi.stubGlobal('CSS', { supports: () => false });
    let reducedMotion = false;
    vi.stubGlobal('matchMedia', () => ({
      matches: reducedMotion,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }));

    const wrapper = mount(HomeChangelog, {
      global: { stubs: defaultStubs }
    });

    const cards = wrapper.findAll('[data-testid="release-card"]');
    const secondCard = cards[1]!;
    const bodyEl = secondCard.find('[data-testid="release-card-body"]')
      .element as HTMLElement;
    const toggleBtn = secondCard.find('[data-testid="release-toggle-btn"]');

    vi.spyOn(bodyEl, 'getBoundingClientRect').mockReturnValue({
      height: 280,
      width: 600,
      top: 0,
      left: 0,
      right: 600,
      bottom: 280,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });
    Object.defineProperty(bodyEl, 'scrollHeight', {
      value: 640,
      configurable: true
    });

    await toggleBtn.trigger('click');
    expect(bodyEl.style.blockSize).toBe('640px');
    expect(bodyEl.style.maxBlockSize).toBe('none');

    const transitionEvent = new Event('transitionend');
    Object.defineProperty(transitionEvent, 'propertyName', {
      value: 'block-size'
    });
    bodyEl.dispatchEvent(transitionEvent);

    expect(bodyEl.style.blockSize).toBe('');
    expect(bodyEl.style.maxBlockSize).toBe('');

    // Reduced motion should skip programmatic height animation
    reducedMotion = true;
    await toggleBtn.trigger('click');
    expect(bodyEl.style.blockSize).toBe('');
  });
});
