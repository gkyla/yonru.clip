import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import GeminiKeysPane from '../../app/components/settings/GeminiKeysPane.vue';
import type { KeyListItem } from '../../app/components/HomeSettings.vue';
import TranscriptionEnginePane from '../../app/components/settings/TranscriptionEnginePane.vue';
import YouTubeCookiesPane from '../../app/components/settings/YouTubeCookiesPane.vue';
import SystemEnvironmentPane from '../../app/components/settings/SystemEnvironmentPane.vue';

const globalMountOptions = {
  stubs: {
    Icon: true,
    NuxtIcon: true
  }
};

const mockTranscriptionEngine = ref<'faster-whisper' | 'tinyasr'>(
  'faster-whisper'
);
const mockWhisperModel = ref('base');
vi.mock('../../app/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => ({
    transcriptionEngine: mockTranscriptionEngine,
    whisperModel: mockWhisperModel,
    whisperModels: [
      {
        id: 'tiny',
        name: 'Tiny',
        speed: 'Ultra Fast',
        desc: 'Fastest preview'
      },
      { id: 'base', name: 'Base', speed: 'Very Fast', desc: 'Default balance' }
    ],
    showToast: vi.fn()
  })
}));

describe('SystemEnvironmentPane Component', () => {
  const emptyValidation = {
    testing: false,
    tested: false,
    valid: false,
    message: '',
    detectedPath: ''
  };

  it('renders minimal OK rows with collapsed path panels when tools are healthy', async () => {
    const wrapper = mount(SystemEnvironmentPane, {
      props: {
        ffmpegPath: '',
        nodePath: '',
        savedFfmpegPath: '',
        savedNodePath: '',
        ffmpegValidation: { ...emptyValidation },
        nodeValidation: { ...emptyValidation },
        healthData: {
          ffmpeg: { status: 'OK', path: '/usr/local/bin/ffmpeg' },
          node: { status: 'OK', path: '/usr/local/bin/node' },
          python_env: { status: 'OK' }
        },
        checkingHealth: false,
        healthError: null
      },
      global: globalMountOptions
    });

    expect(wrapper.text()).toContain('System');
    expect(wrapper.text()).toContain('FFmpeg');
    expect(wrapper.text()).toContain('/usr/local/bin/ffmpeg');
    expect(wrapper.text()).toContain('Node.js');
    expect(wrapper.text()).toContain('/usr/local/bin/node');
    expect(wrapper.text()).toContain('Python Environment');
    expect(wrapper.text()).toContain('Ready');
    expect(wrapper.text()).not.toContain('Gemini');
    expect(wrapper.text()).not.toContain('Cookies');
    expect(wrapper.text()).not.toContain('.env');
    expect(wrapper.text()).not.toContain('FastAPI');
    expect(wrapper.text()).not.toContain('Backend');

    expect(wrapper.find('#ffmpeg-override-panel').exists()).toBe(false);

    const toggleBtn = wrapper
      .find('[data-testid="system-tool-ffmpeg"]')
      .findAll('button')
      .find(b => b.text().includes('Custom path'));
    expect(toggleBtn).toBeDefined();
    expect(toggleBtn!.attributes('aria-expanded')).toBe('false');
    await toggleBtn!.trigger('click');
    expect(toggleBtn!.attributes('aria-expanded')).toBe('true');
    expect(wrapper.find('#ffmpeg-override-panel').exists()).toBe(true);

    const recheckBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Re-check'));
    expect(recheckBtn).toBeDefined();
    await recheckBtn!.trigger('click');
    expect(wrapper.emitted('recheck')).toBeTruthy();
  });

  it('auto-expands missing tool path panel with OS-neutral links and emits per-tool actions', async () => {
    const wrapper = mount(SystemEnvironmentPane, {
      props: {
        ffmpegPath: '/custom/bin/ffmpeg',
        nodePath: '',
        savedFfmpegPath: '/custom/bin/ffmpeg',
        savedNodePath: '',
        ffmpegValidation: {
          testing: false,
          tested: true,
          valid: true,
          message: 'Valid binary location.',
          detectedPath: '/custom/bin/ffmpeg'
        },
        nodeValidation: { ...emptyValidation },
        healthData: {
          ffmpeg: { status: 'OK', path: '/custom/bin/ffmpeg' },
          node: { status: 'Missing', path: '' },
          python_env: { status: 'Missing' }
        },
        checkingHealth: false,
        healthError: null
      },
      global: globalMountOptions
    });

    expect(wrapper.text()).toContain('Needs attention');
    expect(wrapper.text()).toContain('Download Node.js (nodejs.org)');
    expect(wrapper.text()).toContain('python run.py');
    expect(wrapper.text()).not.toContain('brew install');
    expect(wrapper.text()).not.toContain('.env');
    expect(wrapper.text()).not.toContain('backend/requirements.txt');
    expect(wrapper.find('#node-override-panel').exists()).toBe(true);
    expect(wrapper.find('#ffmpeg-override-panel').exists()).toBe(true);
    expect(wrapper.text()).toContain('Valid binary location.');

    const testFfmpegBtn = wrapper
      .find('[data-testid="system-tool-ffmpeg"]')
      .findAll('button')
      .find(b => b.text().includes('Test'));
    await testFfmpegBtn!.trigger('click');
    expect(wrapper.emitted('testBinaryPath')?.[0]).toEqual(['ffmpeg']);

    await wrapper
      .find('[data-testid="system-tool-ffmpeg"] form')
      .trigger('submit');
    expect(wrapper.emitted('saveBinaryPath')?.[0]).toEqual(['ffmpeg']);

    const resetBtn = wrapper
      .find('[data-testid="system-tool-ffmpeg"]')
      .findAll('button')
      .find(b => b.text().includes('Reset to default'));
    await resetBtn!.trigger('click');
    expect(wrapper.emitted('resetBinaryPath')?.[0]).toEqual(['ffmpeg']);
  });

  it('renders loading and retryable backend error states', async () => {
    const loadingWrapper = mount(SystemEnvironmentPane, {
      props: {
        ffmpegPath: '',
        nodePath: '',
        ffmpegValidation: { ...emptyValidation },
        nodeValidation: { ...emptyValidation },
        healthData: null,
        checkingHealth: true,
        healthError: null
      },
      global: globalMountOptions
    });
    expect(loadingWrapper.text()).toContain('Checking local system tools...');

    const uncheckedWrapper = mount(SystemEnvironmentPane, {
      props: {
        ffmpegPath: '',
        nodePath: '',
        ffmpegValidation: { ...emptyValidation },
        nodeValidation: { ...emptyValidation },
        healthData: null,
        checkingHealth: false,
        healthError: null
      },
      global: globalMountOptions
    });
    expect(uncheckedWrapper.text()).toContain('Not checked');
    expect(uncheckedWrapper.text()).not.toContain('Needs attention');

    const errorWrapper = mount(SystemEnvironmentPane, {
      props: {
        ffmpegPath: '',
        nodePath: '',
        ffmpegValidation: { ...emptyValidation },
        nodeValidation: { ...emptyValidation },
        healthData: null,
        checkingHealth: false,
        healthError: 'Backend connection failed.'
      },
      global: globalMountOptions
    });
    expect(errorWrapper.find('[role="alert"]').text()).toContain(
      'Backend connection failed.'
    );
    const retryBtn = errorWrapper
      .findAll('button')
      .find(b => b.text().includes('Retry check'));
    await retryBtn!.trigger('click');
    expect(errorWrapper.emitted('recheck')).toBeTruthy();
  });

  it('renders Video Exporter Browser status, one-click Download now action, downloading state, Node gate, and retryable error', async () => {
    // 1. Healthy exporter_browser
    const okWrapper = mount(SystemEnvironmentPane, {
      props: {
        ffmpegPath: '',
        nodePath: '',
        ffmpegValidation: { ...emptyValidation },
        nodeValidation: { ...emptyValidation },
        healthData: {
          ffmpeg: { status: 'OK', path: '/usr/local/bin/ffmpeg' },
          node: { status: 'OK', path: '/usr/local/bin/node' },
          python_env: { status: 'OK' },
          exporter_browser: {
            status: 'OK',
            installed: true,
            path: '/ws/shared/remotion/node_modules/.remotion/chrome-headless-shell/mac-arm64/chrome-headless-shell'
          }
        },
        checkingHealth: false,
        healthError: null
      },
      global: globalMountOptions
    });
    const okRow = okWrapper.find(
      '[data-testid="system-tool-exporter-browser"]'
    );
    expect(okRow.exists()).toBe(true);
    expect(okRow.text()).toContain('Video Exporter Browser');
    expect(okRow.text()).toContain('OK');
    expect(okRow.text()).toContain('Ready');
    expect(okRow.text()).not.toContain('chrome-headless-shell');

    // 2. Missing exporter_browser with healthy Node -> Download now emits ensureExporterBrowser
    const missingWrapper = mount(SystemEnvironmentPane, {
      props: {
        ffmpegPath: '',
        nodePath: '',
        ffmpegValidation: { ...emptyValidation },
        nodeValidation: { ...emptyValidation },
        healthData: {
          ffmpeg: { status: 'OK', path: '/usr/local/bin/ffmpeg' },
          node: { status: 'OK', path: '/usr/local/bin/node' },
          python_env: { status: 'OK' },
          exporter_browser: { status: 'Missing', installed: false }
        },
        checkingHealth: false,
        healthError: null
      },
      global: globalMountOptions
    });
    const missingRow = missingWrapper.find(
      '[data-testid="system-tool-exporter-browser"]'
    );
    expect(missingRow.text()).toContain('Needs attention');
    const downloadBtn = missingRow
      .findAll('button')
      .find(b => b.text().includes('Download now'));
    expect(downloadBtn).toBeDefined();
    expect(downloadBtn!.attributes('disabled')).toBeUndefined();
    await downloadBtn!.trigger('click');
    expect(missingWrapper.emitted('ensureExporterBrowser')).toBeTruthy();

    // 3. Downloading state -> polite live region + disabled button
    const downloadingWrapper = mount(SystemEnvironmentPane, {
      props: {
        ffmpegPath: '',
        nodePath: '',
        ffmpegValidation: { ...emptyValidation },
        nodeValidation: { ...emptyValidation },
        healthData: {
          ffmpeg: { status: 'OK', path: '/usr/local/bin/ffmpeg' },
          node: { status: 'OK', path: '/usr/local/bin/node' },
          python_env: { status: 'OK' },
          exporter_browser: { status: 'Missing', installed: false }
        },
        checkingHealth: false,
        downloadingExporterBrowser: true
      },
      global: globalMountOptions
    });
    const dlRow = downloadingWrapper.find(
      '[data-testid="system-tool-exporter-browser"]'
    );
    expect(dlRow.text()).toContain('Downloading...');
    expect(dlRow.find('[aria-live="polite"]').exists()).toBe(true);
    const dlBtn = dlRow
      .findAll('button')
      .find(b => b.text().includes('Downloading'));
    expect(dlBtn?.attributes('disabled')).toBeDefined();

    // 4. Node.js missing -> Download now disabled with Node guidance
    const noNodeWrapper = mount(SystemEnvironmentPane, {
      props: {
        ffmpegPath: '',
        nodePath: '',
        ffmpegValidation: { ...emptyValidation },
        nodeValidation: { ...emptyValidation },
        healthData: {
          ffmpeg: { status: 'OK', path: '/usr/local/bin/ffmpeg' },
          node: { status: 'Missing', path: '' },
          python_env: { status: 'OK' },
          exporter_browser: { status: 'Missing', installed: false }
        },
        checkingHealth: false
      },
      global: globalMountOptions
    });
    const noNodeRow = noNodeWrapper.find(
      '[data-testid="system-tool-exporter-browser"]'
    );
    expect(noNodeRow.text()).toContain('Node.js');
    const disabledBtn = noNodeRow
      .findAll('button')
      .find(b => b.text().includes('Download now'));
    expect(disabledBtn?.attributes('disabled')).toBeDefined();

    // 5. Error state -> role="alert" + Retry download button
    const errorBrowserWrapper = mount(SystemEnvironmentPane, {
      props: {
        ffmpegPath: '',
        nodePath: '',
        ffmpegValidation: { ...emptyValidation },
        nodeValidation: { ...emptyValidation },
        healthData: {
          ffmpeg: { status: 'OK', path: '/usr/local/bin/ffmpeg' },
          node: { status: 'OK', path: '/usr/local/bin/node' },
          python_env: { status: 'OK' },
          exporter_browser: { status: 'Missing', installed: false }
        },
        checkingHealth: false,
        exporterBrowserError: 'Download timed out.'
      },
      global: globalMountOptions
    });
    const errRow = errorBrowserWrapper.find(
      '[data-testid="system-tool-exporter-browser"]'
    );
    expect(errRow.find('[role="alert"]').text()).toContain(
      'Download timed out.'
    );
    const retryDlBtn = errRow
      .findAll('button')
      .find(b => b.text().includes('Retry download'));
    expect(retryDlBtn).toBeDefined();
    await retryDlBtn!.trigger('click');
    expect(errorBrowserWrapper.emitted('ensureExporterBrowser')).toBeTruthy();
  });
});

describe('GeminiKeysPane Component', () => {
  it('renders Hook Discovery Model selector, Gemini API Keys, and emits selectModel & key events', async () => {
    const keysList = [
      {
        id: 'k1',
        title: 'Primary Key',
        value: 'AIzaSy1234567890',
        show: false,
        status: 'valid' as const,
        error: '',
        activeFlash: false
      }
    ];

    const wrapper = mount(GeminiKeysPane, {
      props: {
        keysList,
        selectedModel: 'gemini-3.5-flash-lite' as const,
        savingModel: false,
        modelSaveError: '',
        hasUnsavedChanges: true,
        testingKey: false,
        testResult: { status: 'idle' as const, message: '' },
        draggedIndex: null,
        'onUpdate:keysList': (val: any) => wrapper.setProps({ keysList: val })
      },
      global: globalMountOptions
    });

    expect(wrapper.text()).toContain('AI Model');
    expect(wrapper.text()).toContain('Hook Discovery Model');
    expect(wrapper.text()).toContain('Provider:');
    expect(wrapper.text()).toContain('Gemini');
    expect(wrapper.text()).toContain(
      'Fastest, lightest scan for simple transcripts.'
    );
    expect(wrapper.text()).not.toContain('Quick scan · Fastest');
    expect(wrapper.text().toLowerCase()).not.toContain('free-tier');
    expect(
      wrapper.find('[data-testid="hook-model-paid-indicator"]').exists()
    ).toBe(false);
    const rateLink = wrapper.find(
      'a[href="https://aistudio.google.com/rate-limit"]'
    );
    expect(rateLink.exists()).toBe(true);

    const modelSelect = wrapper.find('select#hook-discovery-model-select');
    expect(modelSelect.exists()).toBe(true);
    const optgroups = modelSelect.findAll('optgroup');
    expect(optgroups.map(g => g.attributes('label'))).toEqual([
      'Free Tier Available',
      'Paid Only API'
    ]);
    expect(
      optgroups.map(g =>
        g.findAll('option').map(o => (o.element as HTMLOptionElement).value)
      )
    ).toEqual([
      [
        'gemini-helium',
        'gemini-4-hydrogen',
        'gemini-3.8-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash-lite'
      ],
      ['gemini-4-carbon', 'gemini-4-neon']
    ]);
    expect(modelSelect.findAll('option').length).toBe(7);
    expect(modelSelect.findAll('option').map(o => o.text().trim())).toEqual([
      'Gemini Helium',
      'Gemini 4 Hydrogen',
      'Gemini 3.8 Flash',
      'Gemini 3.6 Flash',
      'Gemini 3.5 Flash-Lite',
      'Gemini 4 Carbon',
      'Gemini 4 Neon'
    ]);

    await modelSelect.setValue('gemini-3.6-flash');
    expect(wrapper.emitted('selectModel')?.[0]).toEqual(['gemini-3.6-flash']);

    expect(wrapper.text()).toContain('Gemini API Keys');
    expect(wrapper.text()).toContain('#1 Primary');
    expect(
      (wrapper.find('input[type="text"]').element as HTMLInputElement).value
    ).toBe('Primary Key');
    expect(wrapper.text()).toContain('Unsaved changes');

    expect(wrapper.text()).toContain('Save Keys');
    expect(wrapper.text()).toContain('Test Connections');
    expect(wrapper.text()).not.toContain('.env');

    const addBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Add Fallback Key'));
    await addBtn!.trigger('click');
    expect(wrapper.emitted('addKey')).toBeTruthy();

    const saveBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Save Keys'));
    await saveBtn!.trigger('click');
    expect(wrapper.emitted('saveApiKeys')).toBeTruthy();

    const testBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    await testBtn!.trigger('click');
    expect(wrapper.emitted('testApiKeys')).toBeTruthy();
  });

  it('displays loading indicator and error alert for model updates', () => {
    const wrapper = mount(GeminiKeysPane, {
      props: {
        keysList: [],
        selectedModel: 'gemini-3.8-flash' as const,
        savingModel: true,
        modelSaveError: 'Backend unreachable',
        hasUnsavedChanges: false,
        testingKey: false,
        testResult: { status: 'idle' as const, message: '' },
        draggedIndex: null
      },
      global: globalMountOptions
    });

    expect(wrapper.find('[role="status"]').text()).toContain('Saving...');
    expect(wrapper.find('[role="alert"]').text()).toContain(
      'Backend unreachable'
    );
    expect(
      (
        wrapper.find('select#hook-discovery-model-select')
          .element as HTMLSelectElement
      ).disabled
    ).toBe(true);
  });

  it('renders Paid API indicator for paid-only models, hides removed model metadata row, and hides indicator for free-available models', async () => {
    const wrapper = mount(GeminiKeysPane, {
      props: {
        keysList: [],
        selectedModel: 'gemini-4-carbon' as const,
        savingModel: false,
        modelSaveError: '',
        hasUnsavedChanges: false,
        testingKey: false,
        testResult: { status: 'idle' as const, message: '' },
        draggedIndex: null
      },
      global: globalMountOptions
    });

    const paidIndicator = wrapper.find(
      '[data-testid="hook-model-paid-indicator"]'
    );
    expect(paidIndicator.exists()).toBe(true);
    expect(paidIndicator.text()).toBe('Paid API');
    expect(wrapper.text()).toContain(
      'Deepest reasoning for subtle stories and layered debates.'
    );
    expect(wrapper.text()).not.toContain('Maximum reasoning · Deliberate');
    expect(
      wrapper
        .find('section[aria-labelledby="hook-discovery-model-label"] code')
        .exists()
    ).toBe(false);

    const modelSelect = wrapper.find('select#hook-discovery-model-select');
    await modelSelect.setValue('gemini-4-neon');
    expect(wrapper.emitted('selectModel')?.[0]).toEqual(['gemini-4-neon']);

    await wrapper.setProps({ selectedModel: 'gemini-4-hydrogen' });
    expect(
      wrapper.find('[data-testid="hook-model-paid-indicator"]').exists()
    ).toBe(false);
  });

  it('shows Save Changes action when all keys are removed with unsaved changes and hides Test Connections', async () => {
    const wrapper = mount(GeminiKeysPane, {
      props: {
        keysList: [],
        hasUnsavedChanges: true,
        testingKey: false,
        testResult: { status: 'idle' as const, message: '' },
        draggedIndex: null
      },
      global: globalMountOptions
    });

    expect(wrapper.text()).toContain(
      'All API keys removed. Click Save Changes to clear your saved keys, or add a new key.'
    );
    expect(wrapper.text()).not.toContain('.env');
    expect(wrapper.text()).toContain('Unsaved changes');

    const saveBtn = wrapper.find('[data-testid="save-api-keys-btn"]');
    expect(saveBtn.exists()).toBe(true);
    expect(saveBtn.text()).toContain('Save Changes');
    expect((saveBtn.element as HTMLButtonElement).disabled).toBe(false);

    const testBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(testBtn).toBeUndefined();

    await saveBtn.trigger('click');
    expect(wrapper.emitted('saveApiKeys')).toBeTruthy();

    await wrapper.setProps({ savingKeys: true });
    const busySaveBtn = wrapper.find('[data-testid="save-api-keys-btn"]');
    expect((busySaveBtn.element as HTMLButtonElement).disabled).toBe(true);
    expect(busySaveBtn.attributes('aria-busy')).toBe('true');
    expect(busySaveBtn.text()).toContain('Saving...');

    await wrapper.setProps({ hasUnsavedChanges: false, savingKeys: false });
    expect(wrapper.find('[data-testid="save-api-keys-btn"]').exists()).toBe(
      false
    );
    expect(wrapper.text()).not.toContain('Unsaved changes');
    expect(wrapper.text()).toContain(
      'No API keys configured. Add a Gemini API key to enable AI hook discovery.'
    );
  });

  it('scrolls to target section, applies 1.4s spotlight, respects reduced motion, focuses target control, and emits apiKeyFocusHandled', async () => {
    const createKeyRow = (id: string, value: string): KeyListItem => ({
      id,
      title: '',
      value,
      show: false,
      status: 'idle',
      error: '',
      activeFlash: false
    });

    vi.useFakeTimers();
    let prefersReducedMotion = false;

    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches:
          query === '(prefers-reduced-motion: reduce)' && prefersReducedMotion,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    });

    const scrollIntoViewSpy = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;

    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');

    let wrapper: ReturnType<typeof mount<typeof GeminiKeysPane>> | null = null;
    try {
      wrapper = mount(GeminiKeysPane, {
        attachTo: document.body,
        props: {
          keysList: [createKeyRow('k1', ''), createKeyRow('k2', '')],
          hasUnsavedChanges: false,
          testingKey: false,
          testResult: { status: 'idle' as const, message: '' },
          draggedIndex: null,
          apiKeyFocusRequestId: 1
        },
        global: globalMountOptions
      });

      await nextTick();
      await nextTick();

      expect(wrapper.find('[data-testid="api-key-guide-hint"]').exists()).toBe(
        false
      );
      expect(wrapper.text()).not.toContain(
        'Paste your Gemini API key into the field below, then click Save Keys.'
      );

      const section = wrapper.find('[data-testid="gemini-api-keys-section"]');
      expect(section.exists()).toBe(true);
      expect(section.element.tagName).toBe('DIV');
      expect(section.attributes('id')).toBe('gemini-api-keys-section');
      expect(section.classes()).toContain('p-3.5');
      expect(section.classes()).toContain('scroll-mt-24');
      expect(section.classes()).toContain('bg-surface-dark/20');
      expect(section.classes()).not.toContain('bg-accent-500/[0.06]');
      expect(section.classes()).toContain('gemini-keys-spotlight');
      expect(section.classes()).toContain('border-accent-500');
      expect(section.classes()).toContain('motion-safe:duration-150');

      expect(scrollIntoViewSpy).toHaveBeenCalledWith({
        behavior: 'smooth',
        block: 'start'
      });

      const firstEmptyInput = wrapper.find('input[name="key_value_0"]')
        .element as HTMLInputElement;
      expect(document.activeElement).toBe(firstEmptyInput);
      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
      expect(wrapper.emitted('apiKeyFocusHandled')).toEqual([[1]]);

      vi.advanceTimersByTime(1399);
      await nextTick();
      expect(section.classes()).toContain('gemini-keys-spotlight');
      expect(section.classes()).toContain('motion-safe:duration-150');

      vi.advanceTimersByTime(1);
      await nextTick();
      expect(section.classes()).not.toContain('gemini-keys-spotlight');
      expect(section.classes()).toContain('border-surface-border/70');
      expect(section.classes()).toContain('motion-safe:duration-700');
      expect(section.classes()).toContain('bg-surface-dark/20');
      expect(section.classes()).toContain('p-3.5');

      prefersReducedMotion = true;
      await wrapper.setProps({
        keysList: [createKeyRow('k1', 'AIzaSyReadyKey123')],
        hasUnsavedChanges: true,
        apiKeyFocusRequestId: 2
      });
      await nextTick();

      expect(scrollIntoViewSpy).toHaveBeenLastCalledWith({
        behavior: 'auto',
        block: 'start'
      });
      const saveBtn = wrapper.find('[data-testid="save-api-keys-btn"]')
        .element as HTMLButtonElement;
      expect(document.activeElement).toBe(saveBtn);
      expect(wrapper.emitted('apiKeyFocusHandled')).toEqual([[1], [2]]);
      expect(section.classes()).toContain('gemini-keys-spotlight');

      vi.advanceTimersByTime(1000);
      await nextTick();
      expect(section.classes()).toContain('gemini-keys-spotlight');

      await wrapper.setProps({ apiKeyFocusRequestId: 3 });
      await nextTick();
      vi.advanceTimersByTime(1000);
      await nextTick();
      expect(section.classes()).toContain('gemini-keys-spotlight');

      vi.advanceTimersByTime(400);
      await nextTick();
      expect(section.classes()).not.toContain('gemini-keys-spotlight');
      expect(wrapper.emitted('apiKeyFocusHandled')).toEqual([[1], [2], [3]]);
    } finally {
      wrapper?.unmount();
      focusSpy.mockRestore();
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia
      });
      vi.useRealTimers();
    }
  });

  it('renders collapsible setup guide closed by default, opens on focus request, preserves manual toggles, and collapses after saving a key', async () => {
    const createKeyRow = (id: string, value: string): KeyListItem => ({
      id,
      title: '',
      value,
      show: false,
      status: 'idle',
      error: '',
      activeFlash: false
    });

    const wrapper = mount(GeminiKeysPane, {
      props: {
        keysList: [],
        hasUnsavedChanges: false,
        testingKey: false,
        testResult: { status: 'idle' as const, message: '' },
        draggedIndex: null,
        hasSavedKeys: false
      },
      global: globalMountOptions
    });

    const section = wrapper.find('[data-testid="gemini-api-keys-section"]');
    const guide = wrapper.find('[data-testid="gemini-key-guide"]');
    expect(guide.exists()).toBe(true);
    expect(guide.element.tagName).toBe('DETAILS');

    expect(
      section.element.compareDocumentPosition(guide.element) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    // Closed on default even when no keys are saved
    expect((guide.element as HTMLDetailsElement).open).toBe(false);

    const summary = guide.find('summary');
    expect(summary.exists()).toBe(true);
    expect(summary.find('h1, h2, h3, h4, h5, h6').exists()).toBe(false);
    expect(summary.text()).toContain('How to get a Gemini API key');

    const aiStudioLink = guide.find(
      '[data-testid="gemini-guide-aistudio-link"]'
    );
    expect(aiStudioLink.exists()).toBe(true);
    expect(aiStudioLink.attributes('href')).toBe(
      'https://aistudio.google.com/app/apikey'
    );
    expect(aiStudioLink.attributes('target')).toBe('_blank');
    expect(aiStudioLink.attributes('rel')).toBe('noopener noreferrer');
    expect(aiStudioLink.text()).toBe('Google AI Studio API Keys');
    expect(aiStudioLink.classes()).toContain('hover:text-white');
    expect(aiStudioLink.classes()).toContain('hover:decoration-2');
    expect(aiStudioLink.classes()).not.toContain('hover:text-accent-300');

    expect(guide.text()).toContain('Create API key');
    expect(guide.text()).toContain('AIzaSy...');
    expect(guide.text()).toContain('Save Keys');
    expect(guide.text()).toContain(
      'Google AI Studio offers a free key that works with Gemini Helium, the default Hook Discovery Model.'
    );
    expect(guide.text().toLowerCase()).not.toContain('free-tier');
    expect(guide.text()).not.toContain('.env');
    expect(guide.text()).not.toContain('—');

    // Opens on guided focus request
    await wrapper.setProps({ apiKeyFocusRequestId: 1 });
    await nextTick();
    expect((guide.element as HTMLDetailsElement).open).toBe(true);

    // Typing an unsaved key does not collapse while hasSavedKeys is false
    await wrapper.setProps({
      keysList: [createKeyRow('k1', 'AIzaSyDraftKey')],
      hasUnsavedChanges: true
    });
    expect((guide.element as HTMLDetailsElement).open).toBe(true);

    // Manual toggle is preserved across unrelated prop updates
    (guide.element as HTMLDetailsElement).open = false;
    await guide.trigger('toggle');
    expect((guide.element as HTMLDetailsElement).open).toBe(false);

    await wrapper.setProps({ selectedModel: 'gemini-3.8-flash' });
    expect((guide.element as HTMLDetailsElement).open).toBe(false);

    // Re-expands on subsequent focus request
    await wrapper.setProps({ apiKeyFocusRequestId: 2 });
    await nextTick();
    expect((guide.element as HTMLDetailsElement).open).toBe(true);

    // Collapses when keys transition from unsaved to saved
    await wrapper.setProps({ hasSavedKeys: true, hasUnsavedChanges: false });
    expect((guide.element as HTMLDetailsElement).open).toBe(false);

    // Clearing saved keys back to 0 stays closed
    await wrapper.setProps({ hasSavedKeys: false, keysList: [] });
    expect((guide.element as HTMLDetailsElement).open).toBe(false);

    // Standalone mount with empty keys also defaults closed
    const standaloneEmpty = mount(GeminiKeysPane, {
      props: {
        keysList: [],
        hasUnsavedChanges: false,
        testingKey: false,
        testResult: { status: 'idle' as const, message: '' },
        draggedIndex: null
      },
      global: globalMountOptions
    });
    expect(
      (
        standaloneEmpty.find('[data-testid="gemini-key-guide"]')
          .element as HTMLDetailsElement
      ).open
    ).toBe(false);
  });

  it('renders Thinking Level segmented buttons filtered per model, emits selectThinkingLevel, and hides when unsupported', async () => {
    const wrapper = mount(GeminiKeysPane, {
      props: {
        keysList: [],
        selectedModel: 'gemini-4-hydrogen' as const,
        selectedThinkingLevel: 'high' as const,
        savingModel: false,
        savingThinkingLevel: false,
        thinkingLevelSaveError: '',
        hasUnsavedChanges: false,
        testingKey: false,
        testResult: { status: 'idle' as const, message: '' },
        draggedIndex: null
      },
      global: globalMountOptions
    });

    const group = wrapper.find(
      '[role="group"][aria-labelledby="thinking-level-label"]'
    );
    expect(group.exists()).toBe(true);
    const buttons = group.findAll('button');
    expect(buttons.map(btn => btn.text().trim())).toEqual([
      'Auto',
      'Low',
      'Medium',
      'High'
    ]);
    expect(buttons[3]?.attributes('aria-pressed')).toBe('true');
    expect(buttons[0]?.attributes('aria-pressed')).toBe('false');
    expect(wrapper.text()).not.toContain('—');

    const hintRow = wrapper.find('#thinking-level-hint').element.parentElement;
    expect(hintRow?.textContent).toContain(
      'Check Google AI Studio rate limits'
    );

    await buttons[1]!.trigger('click');
    expect(wrapper.emitted('selectThinkingLevel')).toEqual([['low']]);

    // Switching to 3.6 Flash exposes Minimal option
    await wrapper.setProps({
      selectedModel: 'gemini-3.6-flash' as const,
      selectedThinkingLevel: 'minimal' as const
    });
    const extendedButtons = wrapper
      .find('[role="group"][aria-labelledby="thinking-level-label"]')
      .findAll('button');
    expect(extendedButtons.map(btn => btn.text().trim())).toEqual([
      'Auto',
      'Minimal',
      'Low',
      'Medium',
      'High'
    ]);
    expect(extendedButtons[1]?.attributes('aria-pressed')).toBe('true');

    // Saving state disables buttons and shows status; error renders alert
    await wrapper.setProps({
      savingThinkingLevel: true,
      thinkingLevelSaveError: 'Unsupported Thinking Level'
    });
    expect(wrapper.text()).toContain('Saving...');
    expect(
      wrapper.find('#hook-discovery-model-select').attributes('disabled')
    ).toBeDefined();
    expect(
      wrapper
        .find('[role="group"][aria-labelledby="thinking-level-label"]')
        .findAll('button')
        .every(btn => btn.attributes('disabled') !== undefined)
    ).toBe(true);
    expect(wrapper.find('[role="alert"]').text()).toContain(
      'Unsupported Thinking Level'
    );

    // Model without thinking support hides the Thinking Level control entirely
    await wrapper.setProps({
      selectedModel: 'gemini-4-hydrogen' as const,
      modelOptions: [
        {
          id: 'gemini-4-hydrogen' as const,
          provider: 'gemini' as const,
          providerLabel: 'Gemini',
          name: 'Gemini 4 Hydrogen',
          shortLabel: '4 Hydrogen',
          tier: 'Default',
          billingAccess: 'free_and_paid' as const,
          capabilityNote: 'Strong reasoning',
          speedNote: 'Deliberate',
          desc: 'Test model with no thinking levels.',
          supportedThinkingLevels: []
        }
      ],
      savingThinkingLevel: false,
      thinkingLevelSaveError: ''
    });
    expect(
      wrapper
        .find('[role="group"][aria-labelledby="thinking-level-label"]')
        .exists()
    ).toBe(false);
    expect(wrapper.text()).toContain('Check Google AI Studio rate limits');
  });
});

describe('TranscriptionEnginePane Component', () => {
  it('renders unified 3-card layout (TinyASR, Whisper Medium, Whisper Large-v3) with keyboard navigation and zero legacy tiers', async () => {
    mockTranscriptionEngine.value = 'tinyasr';
    mockWhisperModel.value = 'medium';
    const wrapper = mount(TranscriptionEnginePane, {
      props: {
        hardwareProfile: null,
        detectingHardware: false,
        hardwareError: null
      },
      global: globalMountOptions
    });

    expect(wrapper.text()).toContain('Transcription');
    expect(wrapper.text()).toContain('Calculate Speed');

    const detectBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Calculate Speed'));
    await detectBtn!.trigger('click');
    expect(wrapper.emitted('detectHardware')).toBeTruthy();

    const radioGroup = wrapper.find('[aria-label="Transcription engine"]');
    expect(radioGroup.exists()).toBe(true);
    const radios = radioGroup.findAll('button[role="radio"]');
    expect(radios).toHaveLength(3);
    expect(radios[0]!.text()).toContain('TinyASR');
    expect(radios[1]!.text()).toContain('Whisper Medium');
    expect(radios[2]!.text()).toContain('Whisper Large-v3');
    expect(radioGroup.text()).not.toContain('Tiny\n');
    expect(radioGroup.text()).not.toContain('Whisper Base');
    expect(radioGroup.text()).not.toContain('Whisper Small');

    await radios[1]!.trigger('click');
    expect(wrapper.emitted('selectOption')?.[0]).toEqual(['medium']);

    await radios[1]!.trigger('keydown', { key: 'ArrowRight' });
    expect(wrapper.emitted('selectOption')?.[1]).toEqual(['large-v3']);

    await radios[0]!.trigger('keydown', { key: 'ArrowLeft' });
    expect(wrapper.emitted('selectOption')?.[2]).toEqual(['large-v3']);
  });

  it('renders CUDA status note, live download progress with sibling Cancel button, Whisper delete, and TinyASR cache states', async () => {
    mockTranscriptionEngine.value = 'tinyasr';
    const noCudaProfile = {
      cpu: { brand: 'Intel i7', arch: 'x86_64', cores: 8, os: 'Windows' },
      memory: { total_gb: 16 },
      gpu: {
        type: 'cuda' as const,
        name: 'NVIDIA GeForce RTX 2060',
        vram_gb: 6,
        compute_cap: 7.5,
        cuda_available: false,
        cuda_unavailable_reason:
          'CUDA 12 runtime (cublas64_12.dll) was not detected.'
      },
      recommended_option: 'tinyasr' as const,
      recommended_model: 'medium' as const,
      recommendation_reason:
        'TinyASR is recommended because GPU acceleration is unavailable.',
      recommended_engine: 'tinyasr' as const,
      engine_estimates: {
        tinyasr: { estimated_seconds: 5, display_text: '~5s / 60s clip' }
      },
      model_estimates: {
        medium: { estimated_seconds: 45, display_text: '~45s / 60s clip' },
        'large-v3': { estimated_seconds: 110, display_text: '~110s / 60s clip' }
      },
      model_capacities: {
        medium: { status: 'supported' as const },
        'large-v3': { status: 'heavy' as const, warning: 'Very slow on CPU.' }
      }
    };

    const downloadingWrapper = mount(TranscriptionEnginePane, {
      props: {
        hardwareProfile: noCudaProfile,
        detectingHardware: false,
        loadingTinyasrCache: true,
        whisperModelsStatus: {
          models: {
            medium: {
              model_id: 'medium',
              repo_id: 'Systran/faster-whisper-medium',
              downloaded: false,
              size_bytes: 0,
              estimated_size_bytes: 1_530_000_000
            },
            'large-v3': {
              model_id: 'large-v3',
              repo_id: 'Systran/faster-whisper-large-v3',
              downloaded: true,
              size_bytes: 3_090_000_000,
              estimated_size_bytes: 3_090_000_000
            }
          },
          active_download: {
            status: 'downloading',
            model_id: 'medium',
            downloaded_bytes: 500_000_000,
            total_bytes: 1_530_000_000,
            percent: 32.7,
            current_file: 'model.bin',
            error: null
          }
        }
      },
      global: globalMountOptions
    });

    expect(
      downloadingWrapper
        .find('[data-testid="recommended-badge-tinyasr"]')
        .text()
    ).toContain('Recommended');
    expect(
      downloadingWrapper.find('[data-testid="cuda-unavailable-note"]').text()
    ).toContain('cublas64_12.dll');
    const progressEl = downloadingWrapper.find(
      '[data-testid="download-progress-medium"]'
    );
    expect(progressEl.exists()).toBe(true);
    expect(progressEl.text()).toContain('33%');
    expect(progressEl.text()).toContain('model.bin');

    // Cancel button must NOT be nested inside any button
    const cancelBtn = progressEl
      .findAll('button')
      .find(b => b.text().trim() === 'Cancel');
    expect(cancelBtn).toBeDefined();
    expect(cancelBtn!.element.parentElement?.closest('button')).toBeNull();
    await cancelBtn!.trigger('click');
    expect(downloadingWrapper.emitted('cancelWhisperDownload')).toBeTruthy();

    // Whisper cache delete button
    const deleteLargeBtn = downloadingWrapper.find(
      '[data-testid="delete-whisper-large-v3"]'
    );
    expect(deleteLargeBtn.exists()).toBe(true);
    await deleteLargeBtn.trigger('click');
    expect(downloadingWrapper.emitted('deleteWhisperModel')?.[0]).toEqual([
      'large-v3'
    ]);

    expect(downloadingWrapper.text()).toContain(
      'Checking local TinyASR cache...'
    );

    // 2. TinyASR error state + Retry emit
    const errorWrapper = mount(TranscriptionEnginePane, {
      props: {
        hardwareProfile: noCudaProfile,
        detectingHardware: false,
        tinyasrCacheError: 'Cache endpoint offline.'
      },
      global: globalMountOptions
    });
    expect(errorWrapper.find('[role="alert"]').text()).toContain(
      'Cache endpoint offline.'
    );
    await errorWrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Retry')!
      .trigger('click');
    expect(errorWrapper.emitted('refreshTinyasrCache')).toBeTruthy();

    // 3. Empty state (Clear Cache disabled)
    const emptyWrapper = mount(TranscriptionEnginePane, {
      props: {
        hardwareProfile: noCudaProfile,
        detectingHardware: false,
        tinyasrCache: {
          cache_dir: '/cache/rev-abc',
          revision: '0b8ad96c',
          packs: [],
          pack_count: 0,
          total_size_bytes: 0
        }
      },
      global: globalMountOptions
    });
    expect(emptyWrapper.text()).toContain('No language packs downloaded yet');
    const emptyClearBtn = emptyWrapper
      .findAll('button')
      .find(b => b.text().includes('Clear Cache'));
    expect(emptyClearBtn!.attributes('disabled')).toBeDefined();

    // 4. Populated state + Clear Cache emit
    const popWrapper = mount(TranscriptionEnginePane, {
      props: {
        hardwareProfile: noCudaProfile,
        detectingHardware: false,
        tinyasrCache: {
          cache_dir: '/cache/rev-abc',
          revision: '0b8ad96c',
          packs: [
            {
              file: 'id-ms.tzf.gz',
              label: 'Indonesian, Malay',
              kind: 'language',
              size_bytes: 31307736
            }
          ],
          pack_count: 1,
          total_size_bytes: 31307736
        }
      },
      global: globalMountOptions
    });
    expect(popWrapper.text()).toContain('Indonesian, Malay');
    expect(popWrapper.text()).toContain('id-ms.tzf.gz');
    expect(popWrapper.text()).toContain('29.9 MB');
    await popWrapper
      .findAll('button')
      .find(b => b.text().includes('Clear Cache'))!
      .trigger('click');
    expect(popWrapper.emitted('clearTinyasrCache')).toBeTruthy();

    // Zero em dashes in rendered pane text (antislop R-02)
    expect(popWrapper.text()).not.toContain('—');
  });

  it('renders retryable alert when hardwareError is set', async () => {
    const wrapper = mount(TranscriptionEnginePane, {
      props: {
        hardwareProfile: null,
        detectingHardware: false,
        hardwareError: 'Hardware scan timed out.'
      },
      global: globalMountOptions
    });

    expect(wrapper.find('[role="alert"]').text()).toContain(
      'Hardware scan timed out.'
    );
    const retryBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Retry scan'));
    await retryBtn!.trigger('click');
    expect(wrapper.emitted('detectHardware')).toBeTruthy();
  });
});

describe('YouTubeCookiesPane Component', () => {
  it('renders active cookie card with collapsed guide and emits deleteCookies', async () => {
    const wrapper = mount(YouTubeCookiesPane, {
      props: {
        cookiesStatus: {
          exists: true,
          size_bytes: 4096,
          last_modified: '2026-09-01T12:00:00Z'
        },
        deletingCookies: false
      },
      global: globalMountOptions
    });

    expect(wrapper.text()).toContain('cookies.txt');
    expect(wrapper.text()).toContain('Active');
    expect(wrapper.text()).not.toContain('File size');
    expect(wrapper.text()).not.toContain('Last updated');
    expect(wrapper.text()).not.toContain('4 KB');
    expect(wrapper.text()).not.toContain('Netscape');

    const activeStatus = wrapper.find('[data-testid="cookies-active-status"]');
    expect(activeStatus.exists()).toBe(true);
    expect(activeStatus.text()).toContain('Active');
    expect(activeStatus.classes()).not.toContain('border');
    expect(activeStatus.classes()).not.toContain('border-emerald-500/30');
    expect(activeStatus.classes()).not.toContain('bg-emerald-500/10');

    const savedNote = wrapper.find('[data-testid="cookies-saved-note"]');
    expect(savedNote.exists()).toBe(true);
    expect(savedNote.text()).toContain('Saved in the app');
    expect(savedNote.text().toLowerCase()).not.toContain('backend');
    expect(savedNote.text()).not.toContain('.env');

    const purposeNote = wrapper.find('[data-testid="cookies-purpose-note"]');
    expect(purposeNote.exists()).toBe(true);
    expect(purposeNote.text()).toContain('Why yt-dlp may need YouTube cookies');

    expect(wrapper.find('input[type="file"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Replace');

    const details = wrapper.find('details.cookies-guide');
    expect(details.exists()).toBe(true);
    expect((details.element as HTMLDetailsElement).open).toBe(false);

    const deleteBtn = wrapper.find('[data-testid="delete-cookies-btn"]');
    expect(deleteBtn.exists()).toBe(true);
    expect(deleteBtn.text()).toContain('Delete');
    expect(deleteBtn.classes()).toContain('bg-surface-dark');
    expect(deleteBtn.classes()).toContain('border-surface-border');
    expect(deleteBtn.classes()).not.toContain('bg-red-500/10');
    expect(deleteBtn.classes()).not.toContain('border-red-500/30');

    await deleteBtn.trigger('click');

    expect(wrapper.emitted('deleteCookies')).toBeTruthy();
  });
});
