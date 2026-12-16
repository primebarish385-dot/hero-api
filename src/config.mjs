// =============================================================================
// config.mjs — Environment Configuration & Dynamic Worker Discovery
// =============================================================================
// Runs once at server startup. All env vars are parsed & validated here so
// that request handlers never need to re-check them (zero per-request cost).
//
// Fail-fast philosophy:
//   Invalid or missing required env vars throw immediately at boot time,
//   preventing the server from starting in a broken state.
//
// Dynamic worker discovery:
//   Any env var matching HERO_WORKER_<number> is auto-registered as a main
//   worker ("w-1", "w-2", ... "w-10", ...). To add workers later, just append
//   HERO_WORKER_6, HERO_WORKER_7, etc. — no code changes required.
//
//   HERO_WORKER_BACKUP is registered separately as "w-backup".
// =============================================================================

import { createLogger } from './logger.mjs';

const log = createLogger('config');

// -----------------------------------------------------------------------------
// Parsing helpers (strict, fail-fast)
// -----------------------------------------------------------------------------

/**
 * Parses a positive integer env var.
 * @param {string|undefined} raw
 * @param {number} fallback
 * @param {string} name  Used in error messages
 * @returns {number}
 */
function parseInteger(raw, fallback, name) {
  if (raw === undefined || raw === '') return fallback;
  const num = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`[config] Invalid integer for ${name}: "${raw}"`);
  }
  return num;
}

/**
 * Parses a boolean env var ("true" / "false"). Defaults to fallback if unset.
 * @param {string|undefined} raw
 * @param {boolean} fallback
 * @returns {boolean}
 */
function parseBoolean(raw, fallback) {
  if (raw === undefined || raw === '') return fallback;
  return String(raw).trim().toLowerCase() === 'true';
}

/**
 * Validates & normalizes a worker URL.
 * - Trims whitespace
 * - Strips trailing slash(es)
 * - Ensures http:// or https:// scheme
 * @param {string|undefined} raw
 * @param {string} name
 * @returns {string}
 */
function normalizeUrl(raw, name) {
  if (!raw || typeof raw !== 'string') {
    throw new Error(`[config] Missing URL for ${name}`);
  }
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error(`[config] Invalid URL for ${name}: "${raw}"`);
  }
  return trimmed;
}

// -----------------------------------------------------------------------------
// Worker discovery
// -----------------------------------------------------------------------------

const WORKER_KEY_PATTERN = /^HERO_WORKER_(\d+)$/;

/**
 * Scans process.env for HERO_WORKER_<number> entries and returns them
 * sorted numerically by their index (so w-2 < w-10 — not lexicographic).
 *
 * @param {NodeJS.ProcessEnv} env
 * @returns {Array<{id: string, url: string}>}
 */
function discoverMainWorkers(env) {
  /** @type {Array<{num: number, id: string, url: string}>} */
  const found = [];

  for (const [key, value] of Object.entries(env)) {
    const match = key.match(WORKER_KEY_PATTERN);
    if (!match) continue;

    const num = Number.parseInt(match[1], 10);
    if (!Number.isFinite(num) || num <= 0) continue;

    found.push({
      num,
      id: `w-${num}`,
      url: normalizeUrl(value, key),
    });
  }

  // Numeric sort so w-1, w-2, ..., w-10, w-11
  found.sort((a, b) => a.num - b.num);

  return found.map(({ id, url }) => ({ id, url }));
}

// -----------------------------------------------------------------------------
// Main loader
// -----------------------------------------------------------------------------

/**
 * Loads & validates configuration from an env object.
 * Exported separately so it can be unit-tested with a custom env.
 *
 * @param {NodeJS.ProcessEnv} env
 */
function loadConfig(env) {
  // 1. Main workers (must have at least one)
  const workers = discoverMainWorkers(env);
  if (workers.length === 0) {
    throw new Error(
      '[config] No main workers configured. Set HERO_WORKER_1, HERO_WORKER_2, ...'
    );
  }

  // 2. Backup worker (required — used when all main attempts fail)
  const backupRaw = env.HERO_WORKER_BACKUP;
  if (!backupRaw) {
    throw new Error('[config] HERO_WORKER_BACKUP is required');
  }
  const backupWorker = {
    id: 'w-backup',
    url: normalizeUrl(backupRaw, 'HERO_WORKER_BACKUP'),
  };

  // 3. Runtime tuning
  const port = parseInteger(env.PORT, 10000, 'PORT');
  const requestTimeoutMs = parseInteger(env.REQUEST_TIMEOUT_MS, 3000, 'REQUEST_TIMEOUT_MS');
  const browserCacheMaxAge = parseInteger(env.BROWSER_CACHE_MAX_AGE, 300, 'BROWSER_CACHE_MAX_AGE');
  const allowedOrigin = (env.ALLOWED_ORIGIN || '*').trim() || '*';
  const includeWorkerInBody = parseBoolean(env.INCLUDE_WORKER_IN_BODY, false);

  return {
    port,
    workers,                // [{ id: 'w-1', url: '...' }, ...]
    backupWorker,           // { id: 'w-backup', url: '...' }
    requestTimeoutMs,       // per-outbound-request timeout
    allowedOrigin,          // CORS origin
    browserCacheMaxAge,     // Cache-Control max-age (seconds)
    includeWorkerInBody,    // if true, add _debug.worker to response body
  };
}

// -----------------------------------------------------------------------------
// Singleton config for the running process
// -----------------------------------------------------------------------------

const config = loadConfig(process.env);

// Startup diagnostic (visible in Render → Logs on every deploy)
log.info('configuration loaded', {
  port: config.port,
  mainWorkers: config.workers.length,
  workerIds: config.workers.map((w) => w.id).join(','),
  backup: config.backupWorker.id,
  timeoutMs: config.requestTimeoutMs,
  cacheMaxAge: config.browserCacheMaxAge,
  corsOrigin: config.allowedOrigin,
  includeWorkerInBody: config.includeWorkerInBody,
});

// Default export = the singleton config used by other modules
export default config;

// Named export for tests / future flexibility
export { loadConfig };
