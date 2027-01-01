/**
 * Node.js warm worker for TinyASR WebAssembly transcription and tinylid detection.
 *
 * Protocol (JSON Lines on stdin/stdout; diagnostics on stderr):
 *   Request:  { "id": <number|string>, "cmd": "ping" | "transcribe" | "shutdown", ... }
 *   Response: { "id": <number|string>, "ok": true, ... }
 *          or { "id": <number|string>, "ok": false, "error": "<message>" }
 *
 * Pure Node.js 18+ ESM using built-in modules only.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const DEFAULT_HF_REVISION = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239';
const DOWNLOAD_TIMEOUT_MS = 120_000;
const DEFAULT_SAMPLE_RATE = 16000;
const PAD_SECONDS = 0.5;
const PAD_SAMPLES = Math.round(PAD_SECONDS * DEFAULT_SAMPLE_RATE); // 8000 samples (issue #107)
const CHUNK_SAMPLES = 80000;
const BEAM_WIDTH = 1; // greedy (issue #91)
const LID_CONFIDENCE_THRESHOLD = 0.4;
const MAX_LOADED_MODELS = 2;
const HALLUCINATION_MAX_WORD_DUR = 0.055;
const HALLUCINATION_MAX_GAP = 0.055;
const HALLUCINATION_MIN_WORDS = 3;
const HALLUCINATION_MIN_CHARS = 10;
const HALLUCINATION_MIN_CHARS_PER_SEC = 40;
const SHORT_WORD_TRIGGER_DUR = 0.12;
const MIN_POSITIVE_WORD_DUR = 0.04;
const TARGET_DUR_BASE = 0.18;
const TARGET_DUR_PER_CHAR = 0.025;
const TARGET_DUR_MIN = 0.2;
const TARGET_DUR_MAX = 0.34;

const MODELS = [
  { file: 'en-ru-uk.tzf', langs: ['en', 'ru', 'uk'] },
  { file: 'en-es-it-pt.tzf', langs: ['es', 'it', 'pt'] },
  { file: 'uz.tzf', langs: ['uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'] },
  { file: 'fa.tzf', langs: ['fa'] },
  { file: 'en-km.tzf', langs: ['km'] },
  {
    file: 'ar.tzf',
    langs: [
      'ar',
      'ar-EG',
      'ar-Levantine',
      'ar-Gulf',
      'ar-IQ',
      'ar-MA',
      'ar-DZ',
      'ar-TN',
      'ar-LY',
      'ar-SD',
      'ar-YE',
      'ar-MR'
    ]
  },
  { file: 'id-ms.tzf', langs: ['id', 'ms'] },
  { file: 'fr-de.tzf', langs: ['fr', 'de'] },
  { file: 'zh.tzf', langs: ['zh-Hans', 'zh-Hant'] },
  { file: 'tr-az.tzf', langs: ['tr', 'az'] },
  { file: 'hi-mr-ur.tzf', langs: ['hi', 'hi-Deva', 'mr', 'mr-Deva', 'ur'] },
  { file: 'pl-cs-sk.tzf', langs: ['pl', 'cs', 'sk'] },
  {
    file: 'bg-sr-hr-bs-sl-mk.tzf',
    langs: ['bg', 'sr', 'sr_latn', 'hr', 'bs', 'sl', 'mk']
  },
  { file: 'ko.tzf', langs: ['ko'] },
  { file: 'vi.tzf', langs: ['vi'] },
  {
    file: 'nl-sv-no-da-is-af.tzf',
    langs: ['nl', 'sv', 'no-Bokmål', 'no-Nynorsk', 'da', 'is', 'af']
  },
  { file: 'ja.tzf', langs: ['ja', 'ja-Hira', 'ja-Kana'] },
  { file: 'he.tzf', langs: ['he'] },
  { file: 'kk-ky.tzf', langs: ['kk', 'ky'] },
  { file: 'th-lo.tzf', langs: ['th', 'lo'] },
  { file: 'my.tzf', langs: ['my'] },
  {
    file: 'gu-bn-pa-si-or-as.tzf',
    langs: ['gu', 'bn', 'pa', 'si', 'or', 'as']
  },
  { file: 'ta-te-kn-ml.tzf', langs: ['ta', 'te', 'kn', 'ml'] },
  { file: 'hu-fi-et.tzf', langs: ['hu', 'fi', 'et'] },
  { file: 'ro-sq.tzf', langs: ['ro', 'sq'] },
  { file: 'el.tzf', langs: ['el'] },
  { file: 'ka-hy.tzf', langs: ['ka', 'hy'] },
  { file: 'yue.tzf', langs: ['yue'] },
  { file: 'lt-lv.tzf', langs: ['lt', 'lv'] },
  { file: 'ku.tzf', langs: ['ku-Kurmanji', 'ku-Sorani'] },
  { file: 'tt-ba.tzf', langs: ['tt', 'ba'] },
  { file: 'mn.tzf', langs: ['mn'] },
  { file: 'tg.tzf', langs: ['tg'] },
  { file: 'tk.tzf', langs: ['tk'] },
  { file: 'am.tzf', langs: ['am'] },
  { file: 'be.tzf', langs: ['be'] },
  { file: 'bn.tzf', langs: ['bn'] }
];

// Explicit alias -> model code mapping (mirrors upstream CODES + base defaults)
const LANGUAGE_ALIASES = {
  zh: 'zh-Hans',
  'zh-cn': 'zh-Hans',
  'zh-sg': 'zh-Hans',
  'zh-tw': 'zh-Hant',
  'zh-hk': 'zh-Hant',
  uz: 'uz-Latn',
  no: 'no-Bokmål',
  nb: 'no-Bokmål',
  nn: 'no-Nynorsk',
  ku: 'ku-Kurmanji',
  kmr: 'ku-Kurmanji',
  ckb: 'ku-Sorani',
  in: 'id'
};

// Build language -> { file, code } lookup; later entries (e.g. dedicated bn.tzf) override earlier ones.
const MODEL_MAP = new Map();
for (const entry of MODELS) {
  for (const tag of entry.langs) {
    const lowerTag = tag.toLowerCase();
    MODEL_MAP.set(lowerTag, { file: entry.file, code: tag });
    const base = lowerTag.split(/[-_]/)[0];
    if (base && !MODEL_MAP.has(base)) {
      MODEL_MAP.set(base, { file: entry.file, code: tag });
    } else if (base === 'bn' && entry.file === 'bn.tzf') {
      MODEL_MAP.set('bn', { file: entry.file, code: tag });
    }
  }
}

function resolveLanguageSpec(rawLang) {
  if (typeof rawLang !== 'string') return null;
  const cleaned = rawLang.trim();
  if (!cleaned || cleaned.toLowerCase() === 'auto') return null;
  const lower = cleaned.toLowerCase();
  if (LANGUAGE_ALIASES[lower]) {
    const mapped = LANGUAGE_ALIASES[lower];
    const hit = MODEL_MAP.get(mapped.toLowerCase());
    if (hit) return hit;
  }
  if (MODEL_MAP.has(lower)) return MODEL_MAP.get(lower);
  const base = lower.split(/[-_]/)[0];
  if (base && LANGUAGE_ALIASES[base]) {
    const mapped = LANGUAGE_ALIASES[base];
    const hit = MODEL_MAP.get(mapped.toLowerCase());
    if (hit) return hit;
  }
  if (base && MODEL_MAP.has(base)) return MODEL_MAP.get(base);
  return null;
}

function parseArgs(argv) {
  const opts = {
    wasmDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'tinyasr'),
    cacheDir: process.env.YONRU_TINYASR_CACHE_DIR || path.join(os.homedir(), '.cache', 'yonru-clip', 'tinyasr'),
    hfRev: DEFAULT_HF_REVISION,
    hfBaseUrl: ''
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--wasm-dir' && next) {
      opts.wasmDir = path.resolve(next);
      i += 1;
    } else if (arg === '--cache-dir' && next) {
      opts.cacheDir = path.resolve(next);
      i += 1;
    } else if (arg === '--hf-rev' && next) {
      opts.hfRev = next.trim();
      i += 1;
    } else if (arg === '--hf-base-url' && next) {
      opts.hfBaseUrl = next.trim().replace(/\/+$/, '') + '/';
      i += 1;
    }
  }
  if (!opts.hfBaseUrl) {
    opts.hfBaseUrl = `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${opts.hfRev}/models/`;
  }
  opts.revCacheDir = path.join(opts.cacheDir, `rev-${opts.hfRev.slice(0, 12)}`);
  return opts;
}

function logErr(msg) {
  process.stderr.write(`[tinyasr-worker] ${msg}\n`);
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

export function computeTargetWordDuration(word) {
  const safe = typeof word === 'string' ? word : '';
  const stripped = safe.replace(/[^\p{L}\p{N}]/gu, '');
  const charLen = stripped.length || safe.length;
  return round3(
    Math.max(
      TARGET_DUR_MIN,
      Math.min(TARGET_DUR_MAX, TARGET_DUR_BASE + TARGET_DUR_PER_CHAR * charLen)
    )
  );
}

export function filterHallucinationBursts(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const kept = [];
  let run = [];

  const flushRun = () => {
    if (run.length === 0) return;
    if (run.length >= HALLUCINATION_MIN_WORDS) {
      const totalChars = run.reduce(
        (sum, item) => sum + item.word.replace(/\s+/g, '').length,
        0
      );
      const span = Math.max(
        0.001,
        run[run.length - 1].rawEnd - run[0].rawStart
      );
      const cps = totalChars / span;
      if (
        totalChars >= HALLUCINATION_MIN_CHARS &&
        cps > HALLUCINATION_MIN_CHARS_PER_SEC
      ) {
        run = [];
        return;
      }
    }
    kept.push(...run);
    run = [];
  };

  for (const entry of entries) {
    const rawDur = round3(entry.rawEnd - entry.rawStart);
    if (rawDur <= HALLUCINATION_MAX_WORD_DUR) {
      if (
        run.length > 0 &&
        entry.rawStart - run[run.length - 1].rawEnd > HALLUCINATION_MAX_GAP
      ) {
        flushRun();
      }
      run.push(entry);
    } else {
      flushRun();
      kept.push(entry);
    }
  }
  flushRun();
  return kept;
}

export function normalizeShortWordTimings(words, audioDurationSec = 0) {
  if (!Array.isArray(words) || words.length === 0) return [];
  const out = words.map((w) => ({
    word: w.word,
    start: round3(Math.max(0, w.start)),
    end: round3(Math.max(0, w.end))
  }));

  // Pass 1: repair collapsed-start / 0ms clusters (e.g. words clamped to t = 0)
  for (let i = 0; i < out.length; i += 1) {
    const curr = out[i];
    const isCollapsed =
      curr.end <= curr.start ||
      (i + 1 < out.length && out[i + 1].start <= curr.start + 0.001);
    if (!isCollapsed) continue;

    const clusterStart = curr.start;
    let k = i + 1;
    while (k < out.length && out[k].start <= clusterStart + 0.001) {
      k += 1;
    }

    const targets = [];
    let totalTarget = 0;
    for (let j = i; j < k; j += 1) {
      const t = computeTargetWordDuration(out[j].word);
      targets.push(t);
      totalTarget += t;
    }

    const nextStart =
      k < out.length
        ? out[k].start
        : audioDurationSec > clusterStart
          ? audioDurationSec
          : clusterStart + totalTarget;
    const available = Math.max(0, nextStart - clusterStart);
    const count = k - i;

    if (available > 0) {
      const span = Math.min(available, totalTarget);
      let cursor = clusterStart;
      for (let m = 0; m < count; m += 1) {
        const idx = i + m;
        const start = round3(cursor);
        let end;
        if (m === count - 1) {
          end = round3(clusterStart + span);
        } else {
          const share = totalTarget > 0 ? (targets[m] / totalTarget) * span : span / count;
          end = round3(cursor + share);
          if (end <= start && available >= 0.001 * count) {
            end = round3(start + 0.001);
          }
        }
        out[idx].start = start;
        out[idx].end = end > start ? end : start;
        cursor = out[idx].end;
      }
    } else {
      let cursor = clusterStart;
      for (let m = 0; m < count; m += 1) {
        const idx = i + m;
        out[idx].start = round3(cursor);
        out[idx].end = round3(cursor + MIN_POSITIVE_WORD_DUR);
        cursor = out[idx].end;
      }
    }

    i = k - 1;
  }

  // Pass 2: conditional tail extension for <= 0.12s words into trailing silence gap
  for (let i = 0; i < out.length; i += 1) {
    const w = out[i];
    const dur = round3(w.end - w.start);
    if (dur <= SHORT_WORD_TRIGGER_DUR) {
      const target = computeTargetWordDuration(w.word);
      const nextStart = i + 1 < out.length ? out[i + 1].start : null;
      const ceiling =
        nextStart !== null
          ? nextStart
          : audioDurationSec > w.start
            ? audioDurationSec
            : w.start + target;
      const desiredEnd = Math.min(w.start + target, ceiling);
      if (desiredEnd > w.end) {
        w.end = round3(desiredEnd);
      }
    }
    if (w.end <= w.start) {
      w.end = round3(w.start + 0.01);
      if (
        i + 1 < out.length &&
        out[i + 1].start < w.end &&
        out[i + 1].end - w.end >= 0.04
      ) {
        out[i + 1].start = w.end;
      }
    }
  }

  return out;
}

export function postProcessTinyASRWords(rawTokens, audioDurationSec = 0) {
  if (!Array.isArray(rawTokens) || rawTokens.length === 0) return [];
  const entries = [];
  for (const tok of rawTokens) {
    if (!tok || typeof tok.text !== 'string') continue;
    if (tok.text === '\n' || tok.text === '\n\n') continue;
    const trimmed = tok.text.trim();
    if (!trimmed) continue;

    const rawStart = Number.isFinite(Number(tok.start)) ? Number(tok.start) : 0;
    const rawEnd = Number.isFinite(Number(tok.end)) ? Number(tok.end) : rawStart;
    const start = round3(Math.max(0, rawStart - PAD_SECONDS));
    const end = round3(Math.max(start, rawEnd - PAD_SECONDS));

    if (tok.join === true && entries.length > 0) {
      const prev = entries[entries.length - 1];
      prev.word = prev.word + trimmed;
      prev.end = round3(Math.max(prev.end, end));
      prev.rawEnd = Math.max(prev.rawEnd, rawEnd);
    } else {
      entries.push({ word: trimmed, start, end, rawStart, rawEnd });
    }
  }

  const filtered = filterHallucinationBursts(entries).map((e) => ({
    word: e.word,
    start: e.start,
    end: e.end
  }));
  return normalizeShortWordTimings(filtered, audioDurationSec);
}

function writeOut(payload) {
  process.stdout.write(JSON.stringify(payload) + '\n');
}

function readCStr(exports, ptr) {
  if (!ptr) return '';
  const mem = new Uint8Array(exports.memory.buffer);
  let end = ptr;
  while (end < mem.length && mem[end] !== 0) end += 1;
  return new TextDecoder().decode(mem.subarray(ptr, end));
}

function allocBytes(exports, allocFn, deallocFn, bytes, fn) {
  const ptr = allocFn(bytes.length);
  try {
    new Uint8Array(exports.memory.buffer).set(bytes, ptr);
    return fn(ptr, bytes.length);
  } finally {
    deallocFn(ptr, bytes.length);
  }
}

function allocCStr(exports, allocFn, deallocFn, text, fn) {
  const bytes = new TextEncoder().encode(text + '\0');
  return allocBytes(exports, allocFn, deallocFn, bytes, fn);
}

function withFloat32(exports, allocFn, deallocFn, floats, fn) {
  const byteLen = floats.length * 4;
  const ptr = allocFn(byteLen);
  try {
    new Float32Array(exports.memory.buffer, ptr, floats.length).set(floats);
    return fn(ptr, floats.length);
  } finally {
    deallocFn(ptr, byteLen);
  }
}

function parseWavToMono16k(buffer) {
  if (buffer.length < 12) throw new Error('WAV file is too short.');
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Input audio is not a valid RIFF/WAVE file.');
  }

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;

  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = Math.min(buffer.length, bodyStart + chunkSize);

    if (chunkId === 'fmt ' && chunkSize >= 16) {
      audioFormat = buffer.readUInt16LE(bodyStart);
      numChannels = buffer.readUInt16LE(bodyStart + 2);
      sampleRate = buffer.readUInt32LE(bodyStart + 4);
      bitsPerSample = buffer.readUInt16LE(bodyStart + 14);
      if (audioFormat === 0xfffe && chunkSize >= 40) {
        audioFormat = buffer.readUInt16LE(bodyStart + 24);
      }
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataLength = bodyEnd - bodyStart;
      break;
    }

    offset = bodyStart + chunkSize + (chunkSize & 1);
  }

  if (dataOffset < 0 || numChannels <= 0 || sampleRate <= 0 || bitsPerSample <= 0) {
    throw new Error('WAV file is missing valid fmt/data chunks.');
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameStride = bytesPerSample * numChannels;
  if (frameStride <= 0) throw new Error('Invalid WAV frame stride.');

  const numFrames = Math.floor(dataLength / frameStride);
  const mono = new Float32Array(numFrames);

  for (let i = 0; i < numFrames; i += 1) {
    let sum = 0;
    const frameStart = dataOffset + i * frameStride;
    for (let ch = 0; ch < numChannels; ch += 1) {
      const samplePos = frameStart + ch * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = buffer.readFloatLE(samplePos);
      } else if (audioFormat === 1 && bitsPerSample === 16) {
        val = buffer.readInt16LE(samplePos) / 32768;
      } else if (audioFormat === 1 && bitsPerSample === 32) {
        val = buffer.readInt32LE(samplePos) / 2147483648;
      } else if (audioFormat === 1 && bitsPerSample === 24) {
        let s =
          buffer[samplePos] |
          (buffer[samplePos + 1] << 8) |
          (buffer[samplePos + 2] << 16);
        if (s & 0x800000) s |= 0xff000000;
        val = s / 8388608;
      } else if (audioFormat === 1 && bitsPerSample === 8) {
        val = (buffer[samplePos] - 128) / 128;
      } else {
        throw new Error(`Unsupported WAV format=${audioFormat} bitsPerSample=${bitsPerSample}.`);
      }
      sum += val;
    }
    mono[i] = Math.max(-1, Math.min(1, sum / numChannels));
  }

  if (sampleRate === DEFAULT_SAMPLE_RATE || numFrames === 0) {
    return mono;
  }

  const ratio = sampleRate / DEFAULT_SAMPLE_RATE;
  const outLength = Math.max(1, Math.round(numFrames / ratio));
  const resampled = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = mono[Math.min(idx, numFrames - 1)];
    const b = mono[Math.min(idx + 1, numFrames - 1)];
    resampled[i] = a + (b - a) * frac;
  }
  return resampled;
}

class TinyASRRuntime {
  constructor(opts) {
    this.opts = opts;
    this.wasmModule = null;
    this.wasmVariant = null;
    this.asrExports = null;
    this.lidExports = null;
    this.vadBytes = null;
    this.lidPtr = 0;
    this.lidCandidates = '';
    // LRU map: modelFile -> pointer (insertion order; most recent at end)
    this.loadedModels = new Map();
  }

  async ensureWasm() {
    if (this.wasmModule) return;
    const now = () => performance.now() / 1000;
    const relaxedPath = path.join(this.opts.wasmDir, 'tinyasr-relaxed.wasm');
    const standardPath = path.join(this.opts.wasmDir, 'tinyasr.wasm');

    let chosenBytes = null;
    let chosenVariant = null;

    if (fs.existsSync(relaxedPath)) {
      const relaxedBytes = await fsp.readFile(relaxedPath);
      if (WebAssembly.validate(relaxedBytes)) {
        try {
          const mod = new WebAssembly.Module(relaxedBytes);
          // Smoke instantiate to verify relaxed-SIMD runtime support on this host.
          new WebAssembly.Instance(mod, { env: { now } });
          this.wasmModule = mod;
          chosenVariant = 'relaxed';
          chosenBytes = relaxedBytes;
        } catch (err) {
          logErr(`Relaxed SIMD WASM failed to instantiate, falling back to standard: ${err.message}`);
        }
      }
    }

    if (!this.wasmModule) {
      const stdBytes = await fsp.readFile(standardPath);
      this.wasmModule = new WebAssembly.Module(stdBytes);
      chosenVariant = 'standard';
      chosenBytes = stdBytes;
    }

    if (!chosenBytes) throw new Error('No usable TinyASR WASM binary found.');
    this.wasmVariant = chosenVariant;
    this.asrExports = new WebAssembly.Instance(this.wasmModule, { env: { now } }).exports;
    this.lidExports = new WebAssembly.Instance(this.wasmModule, { env: { now } }).exports;
  }

  async loadModelBytes(filename) {
    const gzName = filename.endsWith('.gz') ? filename : `${filename}.gz`;
    await fsp.mkdir(this.opts.revCacheDir, { recursive: true });
    const dest = path.join(this.opts.revCacheDir, gzName);

    if (fs.existsSync(dest)) {
      try {
        const cached = await fsp.readFile(dest);
        if (cached.length < 2 || cached[0] !== 0x1f || cached[1] !== 0x8b) {
          throw new Error('invalid gzip header');
        }
        return new Uint8Array(zlib.gunzipSync(cached));
      } catch (err) {
        logErr(`Cached file ${gzName} is corrupt (${err.message}); removing and re-downloading.`);
        await fsp.unlink(dest).catch(() => {});
      }
    }

    const url = `${this.opts.hfBaseUrl}${gzName}`;
    logErr(`Downloading ${gzName} from ${url}`);
    const response = await fetch(url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
    });
    if (!response.ok) {
      throw new Error(`Failed to download ${gzName}: HTTP ${response.status} ${response.statusText}`);
    }
    const raw = Buffer.from(await response.arrayBuffer());
    if (raw.length < 2 || raw[0] !== 0x1f || raw[1] !== 0x8b) {
      throw new Error(`Downloaded file ${gzName} is not a valid gzip archive.`);
    }
    // Validate and unpack gzip once before persisting atomically.
    const unpacked = new Uint8Array(zlib.gunzipSync(raw));

    const tmpPath = `${dest}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
    try {
      await fsp.writeFile(tmpPath, raw);
      await fsp.rename(tmpPath, dest);
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }
    return unpacked;
  }

  async ensureVadAndLid() {
    await this.ensureWasm();
    if (!this.vadBytes) {
      this.vadBytes = await this.loadModelBytes('silero_vad.onnx.gz');
    }
    if (!this.lidPtr) {
      const lidBytes = await this.loadModelBytes('tinylid.bin.gz');
      const ex = this.lidExports;
      const ptr = allocBytes(ex, ex.tinylid_alloc, ex.tinylid_dealloc, lidBytes, (p, len) =>
        ex.tinylid_load(p, len)
      );
      if (!ptr) throw new Error('tinylid_load returned NULL.');
      const vadRc = allocBytes(ex, ex.tinylid_alloc, ex.tinylid_dealloc, this.vadBytes, (vp, vlen) =>
        ex.tinylid_set_vad(ptr, vp, vlen)
      );
      if (vadRc !== 0) {
        ex.tinylid_free(ptr);
        throw new Error(`tinylid_set_vad failed with code ${vadRc}.`);
      }
      this.lidPtr = ptr;

      const count = ex.tinylid_num_languages(ptr);
      const candidates = [];
      for (let i = 0; i < count; i += 1) {
        const lang = readCStr(ex, ex.tinylid_language(ptr, i));
        const spec = resolveLanguageSpec(lang);
        if (spec && !candidates.includes(spec.code)) {
          candidates.push(spec.code);
        }
      }
      this.lidCandidates = candidates.join(',');
    }
  }

  detectLanguage(pcm) {
    const ex = this.lidExports;
    const outLen = 64;
    const langOutPtr = ex.tinylid_alloc(outLen);
    const probOutPtr = ex.tinylid_alloc(4);
    try {
      new Uint8Array(ex.memory.buffer, langOutPtr, outLen).fill(0);
      new Float32Array(ex.memory.buffer, probOutPtr, 1)[0] = 0;
      const rc = withFloat32(ex, ex.tinylid_alloc, ex.tinylid_dealloc, pcm, (audioPtr, n) =>
        allocCStr(ex, ex.tinylid_alloc, ex.tinylid_dealloc, this.lidCandidates, (candPtr) =>
          ex.tinylid_detect(this.lidPtr, audioPtr, n, candPtr, langOutPtr, outLen, probOutPtr)
        )
      );
      if (rc === 0) {
        return { zeroSpeech: true, lang: null, confidence: 0 };
      }
      if (rc < 0) {
        throw new Error(`tinylid_detect failed with code ${rc}.`);
      }
      const detectedLang = readCStr(ex, langOutPtr);
      const confidence = new Float32Array(ex.memory.buffer, probOutPtr, 1)[0] || 0;
      return { zeroSpeech: false, lang: detectedLang, confidence };
    } finally {
      ex.tinylid_dealloc(langOutPtr, outLen);
      ex.tinylid_dealloc(probOutPtr, 4);
    }
  }

  async ensureAsrModel(modelFile) {
    await this.ensureWasm();
    if (this.loadedModels.has(modelFile)) {
      const existing = this.loadedModels.get(modelFile);
      this.loadedModels.delete(modelFile);
      this.loadedModels.set(modelFile, existing);
      return existing;
    }

    while (this.loadedModels.size >= MAX_LOADED_MODELS) {
      const oldestKey = this.loadedModels.keys().next().value;
      const oldestPtr = this.loadedModels.get(oldestKey);
      this.loadedModels.delete(oldestKey);
      if (oldestPtr) this.asrExports.tinyasr_free(oldestPtr);
    }

    const modelBytes = await this.loadModelBytes(`${modelFile}.gz`);
    const ex = this.asrExports;
    const errLen = 256;
    const errPtr = ex.tinyasr_alloc(errLen);
    let modelPtr = 0;
    try {
      new Uint8Array(ex.memory.buffer, errPtr, errLen).fill(0);
      modelPtr = allocBytes(ex, ex.tinyasr_alloc, ex.tinyasr_dealloc, modelBytes, (mp, mlen) =>
        allocBytes(ex, ex.tinyasr_alloc, ex.tinyasr_dealloc, this.vadBytes, (vp, vlen) =>
          ex.tinyasr_load(mp, mlen, vp, vlen, errPtr, errLen)
        )
      );
      if (!modelPtr) {
        const reason = readCStr(ex, errPtr) || `Failed to load model ${modelFile}.`;
        throw new Error(reason);
      }
    } finally {
      ex.tinyasr_dealloc(errPtr, errLen);
    }

    this.loadedModels.set(modelFile, modelPtr);
    return modelPtr;
  }

  async transcribe(audioPath, languageHint) {
    if (!audioPath || typeof audioPath !== 'string') {
      throw new Error('audio_path is required.');
    }
    const wavBuf = await fsp.readFile(audioPath);
    const pcm = parseWavToMono16k(wavBuf);
    if (pcm.length === 0) {
      return {
        words: [],
        zero_speech: true,
        detected_language: null,
        confidence: 0,
        model_file: null
      };
    }

    await this.ensureVadAndLid();
    const lid = this.detectLanguage(pcm);
    if (lid.zeroSpeech) {
      return {
        words: [],
        zero_speech: true,
        detected_language: null,
        confidence: 0,
        model_file: null
      };
    }

    let chosenSpec = resolveLanguageSpec(lid.lang);
    let usedLanguage = lid.lang;
    const hintSpec = resolveLanguageSpec(languageHint);
    if (lid.confidence < LID_CONFIDENCE_THRESHOLD && hintSpec) {
      chosenSpec = hintSpec;
      usedLanguage = hintSpec.code;
    }
    if (!chosenSpec) {
      chosenSpec = resolveLanguageSpec('en');
      usedLanguage = chosenSpec.code;
    }

    const modelPtr = await this.ensureAsrModel(chosenSpec.file);
    const ex = this.asrExports;
    const errLen = 512;
    const errPtr = ex.tinyasr_alloc(errLen);
    let filePtr = 0;
    try {
      new Uint8Array(ex.memory.buffer, errPtr, errLen).fill(0);
      filePtr = allocCStr(ex, ex.tinyasr_alloc, ex.tinyasr_dealloc, chosenSpec.code, (lp) =>
        ex.tinyasr_file_new(modelPtr, lp, BEAM_WIDTH, errPtr, errLen)
      );
      if (!filePtr) {
        const reason = readCStr(ex, errPtr) || `tinyasr_file_new failed for ${chosenSpec.code}.`;
        throw new Error(reason);
      }

      // Pad leading & trailing silence to mitigate upstream issue #107
      const padded = new Float32Array(PAD_SAMPLES + pcm.length + PAD_SAMPLES);
      padded.set(pcm, PAD_SAMPLES);

      const rawTokens = [];
      const drain = () => {
        for (;;) {
          const jsonPtr = ex.tinyasr_file_next(filePtr);
          if (!jsonPtr) break;
          const jsonStr = readCStr(ex, jsonPtr);
          if (!jsonStr) continue;
          const parsed = JSON.parse(jsonStr);
          if (Array.isArray(parsed)) {
            rawTokens.push(...parsed);
          }
        }
      };

      for (let off = 0; off < padded.length; off += CHUNK_SAMPLES) {
        const slice = padded.subarray(off, Math.min(off + CHUNK_SAMPLES, padded.length));
        withFloat32(ex, ex.tinyasr_alloc, ex.tinyasr_dealloc, slice, (p, n) => {
          ex.tinyasr_file_push(filePtr, p, n);
        });
        drain();
      }
      ex.tinyasr_file_finish(filePtr);
      drain();

      const words = postProcessTinyASRWords(
        rawTokens,
        round3(pcm.length / DEFAULT_SAMPLE_RATE)
      );

      return {
        words,
        zero_speech: words.length === 0,
        detected_language: usedLanguage,
        confidence: round3(lid.confidence),
        model_file: chosenSpec.file
      };
    } finally {
      if (filePtr) ex.tinyasr_file_free(filePtr);
      ex.tinyasr_dealloc(errPtr, errLen);
    }
  }

  close() {
    if (this.asrExports) {
      for (const ptr of this.loadedModels.values()) {
        if (ptr) this.asrExports.tinyasr_free(ptr);
      }
    }
    this.loadedModels.clear();
    if (this.lidExports && this.lidPtr) {
      this.lidExports.tinylid_free(this.lidPtr);
      this.lidPtr = 0;
    }
  }
}

function startWorkerCli() {
  const opts = parseArgs(process.argv.slice(2));
  const runtime = new TinyASRRuntime(opts);

  let queue = Promise.resolve();
  let closing = false;

  function handleLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch (err) {
      writeOut({ id: null, ok: false, error: `Invalid JSON request: ${err.message}` });
      return;
    }

    const reqId = req && req.id !== undefined ? req.id : null;
    queue = queue.then(async () => {
      try {
        if (req.cmd === 'ping') {
          await runtime.ensureWasm();
          writeOut({
            id: reqId,
            ok: true,
            wasm_variant: runtime.wasmVariant,
            hf_revision: opts.hfRev,
            cache_dir: opts.revCacheDir
          });
        } else if (req.cmd === 'transcribe') {
          const result = await runtime.transcribe(req.audio_path, req.language_hint);
          writeOut({ id: reqId, ok: true, ...result });
        } else if (req.cmd === 'shutdown') {
          closing = true;
          runtime.close();
          writeOut({ id: reqId, ok: true });
          process.exit(0);
        } else {
          writeOut({ id: reqId, ok: false, error: `Unknown command: ${String(req.cmd)}` });
        }
      } catch (err) {
        writeOut({
          id: reqId,
          ok: false,
          error: err && err.message ? err.message : String(err)
        });
      }
    });
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', handleLine);
  rl.on('close', () => {
    if (!closing) {
      queue.finally(() => {
        runtime.close();
        process.exit(0);
      });
    }
  });
}

function isDirectEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    const argvPath = fs.realpathSync(path.resolve(process.argv[1]));
    const selfPath = fs.realpathSync(fileURLToPath(import.meta.url));
    return process.platform === 'win32'
      ? argvPath.toLowerCase() === selfPath.toLowerCase()
      : argvPath === selfPath;
  } catch {
    return false;
  }
}

if (isDirectEntrypoint()) {
  startWorkerCli();
}
