import { resolveApiBase } from './apiBase';
import type {
  ClipSessionAck,
  ClipSessionData,
  ClipSessionPatch,
  FacecamBox,
  SubtitleStyleSettings
} from '../types/clipper';

export type {
  ClipSessionAck,
  ClipSessionData,
  ClipSessionHistoryPayload,
  ClipSessionPatch
} from '../types/clipper';

export interface HttpFetchOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

export type HttpFetcher = <T>(
  url: string,
  options?: HttpFetchOptions
) => Promise<T>;

export interface ClipSessionClientOptions {
  apiBase?: string;
  fetcher?: HttpFetcher;
}

interface HttpSessionError extends Error {
  status?: number;
  data?: unknown;
}

function readErrorDetailMessage(data: unknown): string | null {
  if (
    typeof data === 'object' &&
    data !== null &&
    'detail' in data &&
    typeof data.detail === 'string' &&
    data.detail.trim().length > 0
  ) {
    return data.detail;
  }
  return null;
}

/**
 * Resolves the active HTTP transport: injected adapter, Nuxt $fetch, or Fetch API.
 */
export async function executeSessionFetch<T>(
  url: string,
  options?: HttpFetchOptions,
  fetcher?: HttpFetcher
): Promise<T> {
  if (fetcher) {
    return fetcher<T>(url, options);
  }
  const globalFetch = (globalThis as { $fetch?: HttpFetcher }).$fetch;
  if (typeof globalFetch === 'function') {
    return globalFetch<T>(url, options);
  }
  const res = await fetch(url, {
    method: options?.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {})
    },
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined
  });
  if (!res.ok) {
    let data: unknown = undefined;
    if (typeof res.text === 'function') {
      try {
        const raw = await res.text();
        if (raw && raw.trim()) {
          data = JSON.parse(raw);
        }
      } catch {
        data = undefined;
      }
    }
    const detailMessage = readErrorDetailMessage(data) ?? res.statusText;
    const err: HttpSessionError = new Error(detailMessage);
    err.status = res.status;
    if (data !== undefined) {
      err.data = data;
    }
    throw err;
  }
  return res.json() as Promise<T>;
}

export async function loadSession(
  folderName: string,
  clipId: string,
  options?: ClipSessionClientOptions
): Promise<ClipSessionData> {
  const apiBase = options?.apiBase ?? resolveApiBase();
  const url = `${apiBase}/api/clip-session/${encodeURIComponent(folderName)}/${encodeURIComponent(clipId)}`;
  const res = await executeSessionFetch<{
    status: string;
    session: ClipSessionData;
  }>(url, undefined, options?.fetcher);
  return res.session;
}

export async function patchSession(
  folderName: string,
  clipId: string,
  patch: ClipSessionPatch,
  options?: ClipSessionClientOptions
): Promise<ClipSessionAck> {
  const apiBase = options?.apiBase ?? resolveApiBase();
  const url = `${apiBase}/api/clip-session/${encodeURIComponent(folderName)}/${encodeURIComponent(clipId)}`;
  return executeSessionFetch<ClipSessionAck>(
    url,
    {
      method: 'PUT',
      body: patch
    },
    options?.fetcher
  );
}

export async function saveDefaultStyleSettings(
  settings: SubtitleStyleSettings,
  options?: ClipSessionClientOptions
): Promise<unknown> {
  const apiBase = options?.apiBase ?? resolveApiBase();
  const url = `${apiBase}/api/default-style-settings`;
  return executeSessionFetch<unknown>(
    url,
    {
      method: 'PUT',
      body: { settings }
    },
    options?.fetcher
  );
}

export interface SourceFacecamBoxResponse {
  status: string;
  folder_name: string;
  facecam_box: FacecamBox | null;
}

export interface RedetectSourceFacecamBoxResponse extends SourceFacecamBoxResponse {
  detected: boolean;
}

export async function loadSourceFacecamBox(
  folderName: string,
  options?: ClipSessionClientOptions
): Promise<FacecamBox | null> {
  const apiBase = options?.apiBase ?? resolveApiBase();
  const url = `${apiBase}/api/cached/${encodeURIComponent(folderName)}/facecam-box`;
  const res = await executeSessionFetch<SourceFacecamBoxResponse>(
    url,
    undefined,
    options?.fetcher
  );
  return res.facecam_box ?? null;
}

export async function saveSourceFacecamBox(
  folderName: string,
  facecamBox: FacecamBox | null,
  options?: ClipSessionClientOptions
): Promise<FacecamBox | null> {
  const apiBase = options?.apiBase ?? resolveApiBase();
  const url = `${apiBase}/api/cached/${encodeURIComponent(folderName)}/facecam-box`;
  const res = await executeSessionFetch<SourceFacecamBoxResponse>(
    url,
    {
      method: 'PUT',
      body: { facecam_box: facecamBox }
    },
    options?.fetcher
  );
  return res.facecam_box ?? null;
}

export async function redetectSourceFacecamBox(
  folderName: string,
  options?: ClipSessionClientOptions & { clipId?: string | null }
): Promise<RedetectSourceFacecamBoxResponse> {
  const apiBase = options?.apiBase ?? resolveApiBase();
  const url = `${apiBase}/api/cached/${encodeURIComponent(folderName)}/facecam-box/redetect`;
  const body = options?.clipId ? { clip_id: options.clipId } : {};
  const res = await executeSessionFetch<RedetectSourceFacecamBoxResponse>(
    url,
    {
      method: 'POST',
      body
    },
    options?.fetcher
  );
  return {
    status: res.status,
    folder_name: res.folder_name,
    facecam_box: res.facecam_box ?? null,
    detected: Boolean(res.detected && res.facecam_box)
  };
}

/**
 * Client adapter bound to a fixed apiBase and HttpFetcher.
 */
export class ClipSessionClient {
  private apiBase: string;
  private fetcher?: HttpFetcher;

  constructor(apiBase: string = resolveApiBase(), fetcher?: HttpFetcher) {
    this.apiBase = apiBase;
    this.fetcher = fetcher;
  }

  public loadSession(
    folderName: string,
    clipId: string
  ): Promise<ClipSessionData> {
    return loadSession(folderName, clipId, {
      apiBase: this.apiBase,
      fetcher: this.fetcher
    });
  }

  public patchSession(
    folderName: string,
    clipId: string,
    patch: ClipSessionPatch
  ): Promise<ClipSessionAck> {
    return patchSession(folderName, clipId, patch, {
      apiBase: this.apiBase,
      fetcher: this.fetcher
    });
  }

  public saveDefaultStyleSettings(
    settings: SubtitleStyleSettings
  ): Promise<unknown> {
    return saveDefaultStyleSettings(settings, {
      apiBase: this.apiBase,
      fetcher: this.fetcher
    });
  }

  public loadSourceFacecamBox(folderName: string): Promise<FacecamBox | null> {
    return loadSourceFacecamBox(folderName, {
      apiBase: this.apiBase,
      fetcher: this.fetcher
    });
  }

  public saveSourceFacecamBox(
    folderName: string,
    facecamBox: FacecamBox | null
  ): Promise<FacecamBox | null> {
    return saveSourceFacecamBox(folderName, facecamBox, {
      apiBase: this.apiBase,
      fetcher: this.fetcher
    });
  }

  public redetectSourceFacecamBox(
    folderName: string,
    clipId?: string | null
  ): Promise<RedetectSourceFacecamBoxResponse> {
    return redetectSourceFacecamBox(folderName, {
      apiBase: this.apiBase,
      fetcher: this.fetcher,
      clipId
    });
  }
}
