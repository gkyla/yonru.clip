// @vitest-environment nuxt
import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import PipelineErrorCard from '../../app/components/home/PipelineErrorCard.vue';
import type { PipelineErrorDetail } from '../../app/types/clipper';

describe('PipelineErrorCard Component', () => {
  const globalConfig = {
    stubs: {
      Icon: true,
      NuxtIcon: true,
      NuxtLink: {
        props: ['to'],
        template: '<a :href="to"><slot /></a>'
      }
    }
  };

  it('renders provider 503 high demand error clearly with external badge, settings link, retry, and raw details toggle', async () => {
    const detail: PipelineErrorDetail = {
      origin: 'provider',
      code: 'high_demand',
      title: 'Gemini is experiencing high demand',
      message:
        "Google's Gemini service is temporarily overloaded for Gemini 3.5 Flash-Lite (gemini-3.5-flash-lite) (503). This is an issue on Gemini's side, not a bug in Yonru Clip.",
      hint: 'Wait a moment and retry, or switch to another Hook Discovery Model in Settings > AI Model.',
      model: 'gemini-3.5-flash-lite',
      raw_error:
        '503 UNAVAILABLE. This model is currently experiencing high demand.',
      retryable: true
    };

    const wrapper = mount(PipelineErrorCard, {
      props: {
        error: detail.message,
        errorDetail: detail,
        canRetry: true
      },
      global: globalConfig
    });

    expect(wrapper.attributes('role')).toBe('alert');
    expect(wrapper.text()).toContain('GEMINI SERVICE');
    expect(wrapper.text()).toContain('gemini-3.5-flash-lite');
    expect(wrapper.text()).toContain('Gemini is experiencing high demand');
    expect(wrapper.text()).toContain("Gemini's side");

    const settingsLink = wrapper.find('a[href="/settings?tab=api"]');
    expect(settingsLink.exists()).toBe(true);

    // Raw details collapsed by default
    expect(wrapper.find('#pipeline-error-raw-details').exists()).toBe(false);
    const detailsBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Technical details'));
    expect(detailsBtn).toBeDefined();
    await detailsBtn!.trigger('click');
    expect(wrapper.find('#pipeline-error-raw-details').text()).toContain(
      '503 UNAVAILABLE'
    );

    const retryBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Retry'));
    expect(retryBtn).toBeDefined();
    await retryBtn!.trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);

    const dismissBtn = wrapper.find('button[aria-label="Dismiss error"]');
    expect(dismissBtn.classes()).toContain('min-h-[44px]');
    expect(dismissBtn.classes()).toContain('min-w-[44px]');
    await dismissBtn.trigger('click');
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
  });

  it('hides Retry when canRetry is false even if errorDetail.retryable is true', () => {
    const detail: PipelineErrorDetail = {
      origin: 'provider',
      code: 'high_demand',
      title: 'Gemini is experiencing high demand',
      message: 'Service busy.',
      hint: 'Retry when ready.',
      retryable: true
    };

    const wrapper = mount(PipelineErrorCard, {
      props: {
        error: detail.message,
        errorDetail: detail,
        canRetry: false
      },
      global: globalConfig
    });

    expect(
      wrapper.findAll('button').some(b => b.text().includes('Retry'))
    ).toBe(false);
  });

  it('hides Retry and highlights API KEY / CONFIG for missing_api_key', () => {
    const detail: PipelineErrorDetail = {
      origin: 'config',
      code: 'missing_api_key',
      title: 'Gemini API key not configured',
      message: 'No valid Gemini API key is configured in Settings.',
      hint: 'Open Settings > AI Model and add at least one valid Gemini API key.',
      model: 'gemini-3.5-flash-lite',
      raw_error: null,
      retryable: false
    };

    const wrapper = mount(PipelineErrorCard, {
      props: {
        error: detail.message,
        errorDetail: detail,
        canRetry: true
      },
      global: globalConfig
    });

    expect(wrapper.text()).toContain('API KEY / CONFIG');
    expect(wrapper.find('a[href="/settings?tab=api"]').exists()).toBe(true);
    expect(
      wrapper.findAll('button').some(b => b.text().includes('Retry'))
    ).toBe(false);
  });

  it('renders plain fallback string gracefully when errorDetail is absent', () => {
    const wrapper = mount(PipelineErrorCard, {
      props: {
        error:
          'No transcript found. Yonru requires videos with available closed-captions to guarantee accurate frame synchronization.',
        errorDetail: null
      },
      global: globalConfig
    });

    expect(wrapper.text()).toContain('PIPELINE');
    expect(wrapper.text()).toContain('No closed-captions transcript found');
    expect(
      wrapper.findAll('button').some(b => b.text().includes('Retry'))
    ).toBe(false);
  });

  it('renders YouTube 403 error with YOUTUBE badge, cookies settings link, Retry, and raw details without AI Model link', async () => {
    const detail: PipelineErrorDetail = {
      origin: 'youtube',
      code: 'youtube_forbidden',
      title: 'YouTube blocked this download (403 Forbidden)',
      message:
        'YouTube blocked the video stream with HTTP 403 Forbidden, even after retrying without saved cookies.',
      hint: 'Open Settings > YouTube Cookies to update or remove cookies.txt, or try again later after updating yt-dlp.',
      model: null,
      raw_error:
        'ERROR: unable to download video data: HTTP Error 403: Forbidden',
      retryable: true
    };

    const wrapper = mount(PipelineErrorCard, {
      props: {
        error: detail.message,
        errorDetail: detail,
        canRetry: true
      },
      global: globalConfig
    });

    expect(wrapper.text()).toContain('YOUTUBE');
    expect(wrapper.text()).toContain(
      'YouTube blocked this download (403 Forbidden)'
    );
    expect(wrapper.find('a[href="/settings?tab=cookies"]').exists()).toBe(true);
    expect(wrapper.find('a[href="/settings?tab=cookies"]').text()).toContain(
      'Open YouTube Cookies Settings'
    );
    expect(wrapper.find('a[href="/settings?tab=api"]').exists()).toBe(false);
    expect(
      wrapper.findAll('button').some(b => b.text().includes('Retry'))
    ).toBe(true);

    const detailsBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Technical details'));
    expect(detailsBtn).toBeDefined();
    await detailsBtn!.trigger('click');
    expect(wrapper.find('#pipeline-error-raw-details').text()).toContain(
      'HTTP Error 403: Forbidden'
    );
  });

  it('renders cookies settings action for youtube_auth_required', () => {
    const detail: PipelineErrorDetail = {
      origin: 'youtube',
      code: 'youtube_auth_required',
      title: 'YouTube requires sign-in or fresh cookies',
      message:
        'YouTube rejected your saved cookies or asked for sign-in verification.',
      hint: 'Open Settings > YouTube Cookies to upload a fresh cookies.txt file.',
      retryable: true
    };

    const wrapper = mount(PipelineErrorCard, {
      props: {
        error: detail.message,
        errorDetail: detail,
        canRetry: true
      },
      global: globalConfig
    });

    expect(wrapper.text()).toContain('YOUTUBE');
    expect(wrapper.find('a[href="/settings?tab=cookies"]').exists()).toBe(true);
    expect(wrapper.find('a[href="/settings?tab=api"]').exists()).toBe(false);
  });

  it('hides Retry and settings links for non-retryable youtube_unavailable error', () => {
    const detail: PipelineErrorDetail = {
      origin: 'youtube',
      code: 'youtube_unavailable',
      title: 'YouTube video is unavailable',
      message:
        'This YouTube video is private, removed, region-restricted, or not available to download.',
      hint: 'Confirm the video is public and playable in your browser, then try another URL.',
      retryable: false
    };

    const wrapper = mount(PipelineErrorCard, {
      props: {
        error: detail.message,
        errorDetail: detail,
        canRetry: true
      },
      global: globalConfig
    });

    expect(wrapper.text()).toContain('YOUTUBE');
    expect(
      wrapper.findAll('button').some(b => b.text().includes('Retry'))
    ).toBe(false);
    expect(wrapper.find('a[href="/settings?tab=cookies"]').exists()).toBe(
      false
    );
    expect(wrapper.find('a[href="/settings?tab=api"]').exists()).toBe(false);
  });

  it('classifies raw YouTube 403 and Video unavailable fallback strings as YOUTUBE instead of GEMINI SERVICE', async () => {
    const forbiddenWrapper = mount(PipelineErrorCard, {
      props: {
        error:
          'YouTube Download Error: ERROR: unable to download video data: HTTP Error 403: Forbidden',
        errorDetail: null,
        canRetry: true
      },
      global: globalConfig
    });

    expect(forbiddenWrapper.text()).toContain('YOUTUBE');
    expect(forbiddenWrapper.text()).not.toContain('GEMINI SERVICE');
    expect(
      forbiddenWrapper.find('a[href="/settings?tab=cookies"]').exists()
    ).toBe(true);
    const detailsBtn = forbiddenWrapper
      .findAll('button')
      .find(b => b.text().includes('Technical details'));
    expect(detailsBtn).toBeDefined();
    await detailsBtn!.trigger('click');
    expect(
      forbiddenWrapper.find('#pipeline-error-raw-details').text()
    ).toContain('HTTP Error 403: Forbidden');

    const unavailableWrapper = mount(PipelineErrorCard, {
      props: {
        error: 'YouTube Download Error: ERROR: Video unavailable',
        errorDetail: null,
        canRetry: true
      },
      global: globalConfig
    });

    expect(unavailableWrapper.text()).toContain('YOUTUBE');
    expect(unavailableWrapper.text()).not.toContain('GEMINI SERVICE');
    expect(
      unavailableWrapper.findAll('button').some(b => b.text().includes('Retry'))
    ).toBe(false);

    const networkWrapper = mount(PipelineErrorCard, {
      props: {
        error:
          'YouTube Download Error: urlopen error [Errno 8] nodename nor servname provided',
        errorDetail: null,
        canRetry: true
      },
      global: globalConfig
    });
    expect(networkWrapper.text()).toContain('NETWORK');
    expect(networkWrapper.text()).not.toContain('YOUTUBE');

    const bare403Wrapper = mount(PipelineErrorCard, {
      props: {
        error: 'ERROR: HTTP Error 403: Forbidden',
        errorDetail: null,
        canRetry: true
      },
      global: globalConfig
    });
    expect(bare403Wrapper.text()).toContain('YOUTUBE');
    expect(
      bare403Wrapper.find('a[href="/settings?tab=cookies"]').exists()
    ).toBe(true);
  });

  it('renders GEMINI SERVICE badge, Retry, and AI Model Settings link for structured and fallback 504 timeout errors', () => {
    const detail: PipelineErrorDetail = {
      origin: 'provider',
      code: 'provider_error',
      title: 'Gemini timed out analyzing transcript',
      message:
        "Gemini 4 Hydrogen (gemini-4-hydrogen) timed out (504 DEADLINE_EXCEEDED) before completing transcript analysis. This is a timeout on Gemini's side, not a bug in Yonru Clip.",
      hint: 'Retry analysis, or switch to a faster Hook Discovery Model such as Gemini 3.6 Flash or Gemini 3.5 Flash-Lite in Settings > AI Model.',
      model: 'gemini-4-hydrogen',
      raw_error: '504 DEADLINE_EXCEEDED',
      retryable: true
    };

    const structuredWrapper = mount(PipelineErrorCard, {
      props: {
        error: detail.message,
        errorDetail: detail,
        canRetry: true
      },
      global: globalConfig
    });

    expect(structuredWrapper.text()).toContain('GEMINI SERVICE');
    expect(structuredWrapper.text()).toContain(
      'Gemini timed out analyzing transcript'
    );
    expect(structuredWrapper.find('a[href="/settings?tab=api"]').exists()).toBe(
      true
    );
    expect(
      structuredWrapper.findAll('button').some(b => b.text().includes('Retry'))
    ).toBe(true);

    const fallbackWrapper = mount(PipelineErrorCard, {
      props: {
        error:
          "504 DEADLINE_EXCEEDED. {'error': {'code': 504, 'message': 'Deadline expired before operation could complete.', 'status': 'DEADLINE_EXCEEDED'}}",
        errorDetail: null,
        canRetry: true
      },
      global: globalConfig
    });

    expect(fallbackWrapper.text()).toContain('GEMINI SERVICE');
    expect(fallbackWrapper.text()).toContain(
      'Gemini timed out analyzing transcript'
    );
    expect(fallbackWrapper.find('a[href="/settings?tab=api"]').exists()).toBe(
      true
    );
    expect(
      fallbackWrapper.findAll('button').some(b => b.text().includes('Retry'))
    ).toBe(true);
  });

  it('classifies raw 403 PERMISSION_DENIED with #project-unavailable URL as API KEY / CONFIG instead of high demand', async () => {
    const billingWrapper = mount(PipelineErrorCard, {
      props: {
        error:
          "403 PERMISSION_DENIED. {'error': {'code': 403, 'message': 'The Gemini API free tier is not available for this project. To use the Gemini API, please set up billing to upgrade to the paid tier at https://aistudio.google.com/billing. For more information, see https://aistudio.google.com/docs/troubleshooting#project-unavailable.', 'status': 'PERMISSION_DENIED'}}",
        errorDetail: null,
        canRetry: true
      },
      global: globalConfig
    });

    expect(billingWrapper.text()).toContain('API KEY / CONFIG');
    expect(billingWrapper.text()).not.toContain('GEMINI SERVICE');
    expect(billingWrapper.text()).toContain(
      'Gemini API billing required for this project'
    );
    expect(billingWrapper.text()).not.toContain(
      'Gemini is experiencing high demand'
    );
    expect(billingWrapper.find('a[href="/settings?tab=api"]').exists()).toBe(
      true
    );
    expect(
      billingWrapper.findAll('button').some(b => b.text().includes('Retry'))
    ).toBe(false);

    const detailsBtn = billingWrapper
      .findAll('button')
      .find(b => b.text().includes('Technical details'));
    expect(detailsBtn).toBeDefined();
    await detailsBtn!.trigger('click');
    expect(
      billingWrapper.find('#pipeline-error-raw-details').text()
    ).toContain('403 PERMISSION_DENIED');

    const genericWrapper = mount(PipelineErrorCard, {
      props: {
        error:
          '403 PERMISSION_DENIED. See https://aistudio.google.com/docs/troubleshooting#project-unavailable',
        errorDetail: null,
        canRetry: true
      },
      global: globalConfig
    });
    expect(genericWrapper.text()).toContain('API KEY / CONFIG');
    expect(genericWrapper.text()).toContain('Gemini API permission denied');
    expect(genericWrapper.text()).not.toContain(
      'Gemini is experiencing high demand'
    );

    const mixedForbiddenWrapper = mount(PipelineErrorCard, {
      props: {
        error: '403 Forbidden PERMISSION_DENIED',
        errorDetail: null,
        canRetry: true
      },
      global: globalConfig
    });
    expect(mixedForbiddenWrapper.text()).toContain('API KEY / CONFIG');
    expect(mixedForbiddenWrapper.text()).not.toContain('YOUTUBE');
  });

  it('still classifies real 503 UNAVAILABLE and Service Unavailable fallback strings as high demand', () => {
    for (const msg of [
      '503 UNAVAILABLE. This model is currently experiencing high demand.',
      'Service Unavailable'
    ]) {
      const wrapper = mount(PipelineErrorCard, {
        props: {
          error: msg,
          errorDetail: null,
          canRetry: true
        },
        global: globalConfig
      });
      expect(wrapper.text()).toContain('GEMINI SERVICE');
      expect(wrapper.text()).toContain('Gemini is experiencing high demand');
      expect(
        wrapper.findAll('button').some(b => b.text().includes('Retry'))
      ).toBe(true);
    }
  });
});
