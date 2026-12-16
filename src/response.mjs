// =============================================================================
// response.mjs — Response Builders
// =============================================================================
// All Response objects returned by handlers are constructed here. Centralizing
// them guarantees consistent CORS, Content-Type, Cache-Control, and debug
// headers across every endpoint.
//
// Success path (aggregator wins):
//   • Raw bodyText from the worker is passed through untouched (no re-stringify)
//   • X-Hero-Worker header carries the winning worker id ("w-3", "w-backup", ...)
//   • Cache-Control: public, max-age=N, stale-while-revalidate=N
//
// Failure path (all workers failed):
//   • 200 with { count: 0, items: [], warning: "aggregator_all_failed" }
//   • Cache-Control: no-store   (so nothing caches a failed payload)
// =============================================================================

import config from './config.mjs';
import { createLogger } from './logger.mjs';

const log = createLogger('response');

// A sane stale-while-revalidate window, at least 10 minutes.
const SWR_SECONDS = Math.max(600, config.browserCacheMaxAge);

/**
 * Standard CORS + safe defaults for every response.
 * @returns {Record<string, string>}
 */
function baseHeaders() {
  /** @type {Record<string, string>} */
  const headers = {
    'Access-Control-Allow-Origin': config.allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',       // cache preflight for 24h
    'X-Content-Type-Options': 'nosniff',
  };
  // If origin is locked to a specific value, tell caches to vary by Origin.
  if (config.allowedOrigin !== '*') {
    headers.Vary = 'Origin';
  }
  return headers;
}

/**
 * JSON response with standard headers. Used for health, 404, 405, and the
 * "all failed" body (none of these are raw worker passthroughs).
 */
function jsonResponse(payload, status, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...baseHeaders(),
      ...extraHeaders,
    },
  });
}

// -----------------------------------------------------------------------------
// Public builders
// -----------------------------------------------------------------------------

/**
 * Builds the response for a successful /hero call.
 * Raw bodyText from the worker is passed through to avoid re-stringify cost.
 *
 * @param {object} opts
 * @param {string} opts.bodyText   Worker's raw JSON string
 * @param {string} opts.workerId   "w-1" ... "w-5" | "w-backup"
 * @param {number} opts.count      Parsed count (for optional logging)
 * @param {boolean} [opts.noCache] True → Cache-Control: no-store
 * @returns {Response}
 */
export function buildSuccessResponse({ bodyText, workerId, count, noCache = false }) {
  let body = bodyText;

  // Optional body-level debug: only when explicitly enabled via env.
  // Costs one parse + stringify, so default is OFF (bandwidth-optimized).
  if (config.includeWorkerInBody) {
    try {
      const parsed = JSON.parse(bodyText);
      parsed._debug = { worker: workerId };
      body = JSON.stringify(parsed);
    } catch (err) {
      log.warn('could not inject _debug.worker, sending raw body', {
        worker: workerId,
        message: err?.message,
      });
    }
  }

  const cacheControl = noCache
    ? 'no-store'
    : `public, max-age=${config.browserCacheMaxAge}, stale-while-revalidate=${SWR_SECONDS}`;

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Hero-Worker': workerId,
      ...baseHeaders(),
    },
  });
}

/**
 * Response when every worker attempt (main × N + backup) failed.
 *
 * Status 200 (not 5xx) so frontend can simply inspect { count: 0 } — matches
 * the original contract. Cache-Control: no-store prevents caching bad payloads.
 *
 * @param {string[]} attemptedWorkers
 * @returns {Response}
 */
export function buildAggregateFailedResponse(attemptedWorkers) {
  log.warn('aggregate failed response', {
    attempted: attemptedWorkers.join(','),
  });
  return jsonResponse(
    {
      updatedAt: new Date().toISOString(),
      count: 0,
      items: [],
      warning: 'aggregator_all_failed',
    },
    200,
    { 'Cache-Control': 'no-store' }
  );
}

/**
 * Lightweight health response. No outbound calls — safe for uptime monitors
 * like UptimeRobot / cron-job.org.
 */
export function buildHealthResponse() {
  return jsonResponse(
    {
      ok: true,
      service: 'hero-aggregator',
      ts: new Date().toISOString(),
      mainWorkers: config.workers.length,
      backupConfigured: true,
    },
    200,
    { 'Cache-Control': 'no-store' }
  );
}

/**
 * CORS preflight response (OPTIONS).
 */
export function buildOptionsResponse() {
  return new Response(null, { status: 204, headers: baseHeaders() });
}

/**
 * 404 — unknown route.
 */
export function buildNotFoundResponse() {
  return jsonResponse(
    { error: 'not_found', message: 'Endpoint does not exist' },
    404,
    { 'Cache-Control': 'no-store' }
  );
}

/**
 * 405 — method not allowed.
 */
export function buildMethodNotAllowedResponse() {
  return jsonResponse(
    { error: 'method_not_allowed', message: 'HTTP method is not supported' },
    405,
    { 'Cache-Control': 'no-store' }
  );
}
