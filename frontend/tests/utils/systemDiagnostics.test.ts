import { describe, it, expect } from 'vitest';
import {
  hasMissingSystemTools,
  isPrerequisiteMissing
} from '../../app/utils/systemDiagnostics';

describe('System Diagnostics TDD', () => {
  it('returns false when health data is null or undefined', () => {
    expect(isPrerequisiteMissing(null)).toBe(false);
    expect(isPrerequisiteMissing(undefined)).toBe(false);
  });

  it('returns false when all required prerequisites are OK or Configured even if cookies are missing', () => {
    const health = {
      ffmpeg: { status: 'OK' },
      node: { status: 'OK' },
      python_env: { status: 'OK' },
      gemini_api: { status: 'Configured' },
      cookies: { status: 'Not Configured' }
    };
    expect(isPrerequisiteMissing(health)).toBe(false);
  });

  it('returns true when any engine dependency (ffmpeg, node, python_env) status is not OK', () => {
    const healthWithBadFFmpeg = {
      ffmpeg: { status: 'Missing' },
      node: { status: 'OK' },
      python_env: { status: 'OK' },
      gemini_api: { status: 'Configured' },
      cookies: { status: 'Configured' }
    };
    expect(isPrerequisiteMissing(healthWithBadFFmpeg)).toBe(true);

    const healthWithBadNode = {
      ffmpeg: { status: 'OK' },
      node: { status: 'Missing' },
      python_env: { status: 'OK' },
      gemini_api: { status: 'Configured' },
      cookies: { status: 'Configured' }
    };
    expect(isPrerequisiteMissing(healthWithBadNode)).toBe(true);

    const healthWithBadPython = {
      ffmpeg: { status: 'OK' },
      node: { status: 'OK' },
      python_env: { status: 'Error' },
      gemini_api: { status: 'Configured' },
      cookies: { status: 'Configured' }
    };
    expect(isPrerequisiteMissing(healthWithBadPython)).toBe(true);
  });

  it('returns true when gemini_api status is not Configured and ignores missing cookies', () => {
    const healthWithBadGemini = {
      ffmpeg: { status: 'OK' },
      node: { status: 'OK' },
      python_env: { status: 'OK' },
      gemini_api: { status: 'Missing' },
      cookies: { status: 'Configured' }
    };
    expect(isPrerequisiteMissing(healthWithBadGemini)).toBe(true);

    const healthWithMissingCookiesOnly = {
      ffmpeg: { status: 'OK' },
      node: { status: 'OK' },
      python_env: { status: 'OK' },
      gemini_api: { status: 'Configured' },
      cookies: { status: 'Missing' }
    };
    expect(isPrerequisiteMissing(healthWithMissingCookiesOnly)).toBe(false);
  });

  it('returns true when exporter_browser status is not OK and false when OK', () => {
    const healthMissingBrowser = {
      ffmpeg: { status: 'OK' },
      node: { status: 'OK' },
      python_env: { status: 'OK' },
      exporter_browser: { status: 'Missing' },
      gemini_api: { status: 'Configured' }
    };
    expect(isPrerequisiteMissing(healthMissingBrowser)).toBe(true);

    const healthOkBrowser = {
      ffmpeg: { status: 'OK' },
      node: { status: 'OK' },
      python_env: { status: 'OK' },
      exporter_browser: { status: 'OK' },
      gemini_api: { status: 'Configured' }
    };
    expect(isPrerequisiteMissing(healthOkBrowser)).toBe(false);
  });

  it('hasMissingSystemTools shares system prerequisite checks across optional and required modes', () => {
    expect(hasMissingSystemTools(null)).toBe(false);
    expect(
      hasMissingSystemTools({
        ffmpeg: { status: 'OK' },
        node: { status: 'OK' },
        gemini_api: { status: 'Missing' }
      })
    ).toBe(false);
    expect(
      hasMissingSystemTools(
        {
          ffmpeg: { status: 'OK' },
          node: { status: 'OK' },
          gemini_api: { status: 'Missing' }
        },
        { requireCoreKeys: true }
      )
    ).toBe(true);
    expect(
      hasMissingSystemTools(
        {
          ffmpeg: { status: 'OK' },
          node: { status: 'OK' },
          python_env: { status: 'OK' },
          gemini_api: { status: 'Missing' }
        },
        { requireCoreKeys: true }
      )
    ).toBe(false);
    expect(
      hasMissingSystemTools(
        {
          ffmpeg: { status: 'OK' },
          node: { status: 'OK' },
          python_env: { status: 'OK' },
          exporter_browser: { status: 'Missing' }
        },
        { requireCoreKeys: true }
      )
    ).toBe(true);
  });
});
