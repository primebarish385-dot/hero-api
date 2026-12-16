// =============================================================================
// worker-client.mjs — Outbound HTTP Client for Hero Workers
// =============================================================================
// Calls a single worker's /hero endpoint with a timeout and safe error handling.
//
// Design goals:
//   • Never throws — always returns a structured result object.
//   • Raw response text is returned untouched (for zero re-stringify passthrough).
//   • Failures are classified by `reason` so aggregator can decide next step.
//   • Cloudflare-blocked requests are avoided by sending a browser-like UA.
//   • Every failure is logged with the [worker-client] tag → easy log filtering.
// =============================================================================

import { createLogger } from './logger.mjs';

const log = createLogger('worker-client');

// Browser-like User-Agent. Cloudflare blocks requests without a UA (403),
// so this is required for outbound calls to *.workers.dev domains.
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

/**
 * @typedef {Object} Worker
 * @property {string} id   Short id ("w-1", "w-backup", ...)
 * @property {string} url  Base URL without trailing slash
 */

/**
 * @typedef {Object} WorkerCallSuccess
 * @property {true} ok
 * @property {Worker} worker
 * @property {string} bodyText  Raw JSON text (for passthrough)
 * @property {number} count     Parsed count from payload (for logging)
 */

/**
 * @typedef {Object} WorkerCallFailure
 * @property {false} ok
 * @property {Worker} worker
 * @property {string} reason    "timeout" | "network_error" | "http_<code>"
 *                              | "invalid_json" | "empty_count"
 * @property {number} [status]  HTTP status when applicable
 * @property {number} [count]   Parsed count when applicable
 */

/**
 * Calls a single worker's /hero endpoint.
 *
 * @param {Worker} worker
 * @param {number} timeoutMs
 * @returns {Promise<WorkerCallSuccess | WorkerCallFailure>}
 */
export async function callWorker(worker, timeoutMs) {
  const url = `${worker.url}/hero`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    // 1. HTTP-level failure
    if (!res.ok) {
      log.warn('worker returned non-OK', { worker: worker.id, status: res.status });
      return { ok: false, worker, reason: `http_${res.status}`, status: res.status };
    }

    // 2. Read body once; keep the raw text for passthrough
    const bodyText = await res.text();

    // 3. Validate JSON shape (must be parseable and have count > 0)
    let parsed;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      log.warn('worker returned invalid JSON', { worker: worker.id });
      return { ok: false, worker, reason: 'invalid_json' };
    }

    const count = typeof parsed?.count === 'number' ? parsed.count : 0;
    const hasItems = Array.isArray(parsed?.items);

    if (count <= 0 || !hasItems) {
      log.warn('worker returned empty payload', { worker: worker.id, count });
      return { ok: false, worker, reason: 'empty_count', count };
    }

    // 4. Success — return raw text + parsed count
    return { ok: true, worker, bodyText, count };
  } catch (err) {
    // AbortSignal.timeout throws "TimeoutError" (Node 20+) or "AbortError"
    const name = err?.name || '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      log.warn('worker request timed out', { worker: worker.id, timeoutMs });
      return { ok: false, worker, reason: 'timeout' };
    }

    log.warn('worker request failed', {
      worker: worker.id,
      reason: 'network_error',
      message: err?.message,
    });
    return { ok: false, worker, reason: 'network_error' };
  }
}
