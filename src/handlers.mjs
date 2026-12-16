// =============================================================================
// handlers.mjs — Route Handlers (business logic boundary)
// =============================================================================
// Pure request handlers. Each handler receives minimal inputs (URL, method)
// and returns a Web-standard Response object built by response.mjs.
//
// No Node-specific objects (IncomingMessage, ServerResponse) are referenced
// here, which keeps this module testable and decoupled from the HTTP server.
//
// HEAD support:
//   HTTP spec requires HEAD responses to carry the same status/headers as GET
//   but no body. We strip the body here so the server layer stays trivial.
// =============================================================================

import { aggregateHero } from './aggregator.mjs';
import { createLogger } from './logger.mjs';
import {
  buildSuccessResponse,
  buildAggregateFailedResponse,
  buildHealthResponse,
  buildOptionsResponse,
  buildNotFoundResponse,
  buildMethodNotAllowedResponse,
} from './response.mjs';

const log = createLogger('handlers');

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Returns a HEAD-safe copy of a Response: same status + headers, empty body.
 * @param {Response} res
 * @returns {Response}
 */
function asHeadResponse(res) {
  return new Response(null, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

/**
 * Reads a boolean-ish query param ("1" / "true").
 * @param {URLSearchParams} params
 * @param {string} name
 * @returns {boolean}
 */
function isTruthyParam(params, name) {
  const v = params.get(name);
  if (v === null) return false;
  const lower = v.toLowerCase();
  return lower === '1' || lower === 'true' || lower === '';
}

// -----------------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------------

/**
 * GET /  and  GET /hero  and  GET /api/hero
 *
 * Flow:
 *   1. Check ?nocache=1 (or ?refresh=1) → mark response as no-store.
 *   2. Run aggregator (random main → retry different main → backup).
 *   3. Build success (raw passthrough) or failure response.
 *   4. Strip body if the method is HEAD.
 *
 * @param {URL} url
 * @param {string} method
 * @returns {Promise<Response>}
 */
export async function handleHero(url, method) {
  const noCache =
    isTruthyParam(url.searchParams, 'nocache') ||
    isTruthyParam(url.searchParams, 'refresh');

  try {
    const result = await aggregateHero();

    let response;
    if (result.ok) {
      response = buildSuccessResponse({
        bodyText: result.bodyText,
        workerId: result.workerId,
        count: result.count,
        noCache,
      });
    } else {
      response = buildAggregateFailedResponse(result.attemptedWorkers);
    }

    return method === 'HEAD' ? asHeadResponse(response) : response;
  } catch (err) {
    // Defensive: aggregator is designed never to throw, but if a runtime
    // error slips through (e.g. OOM, unexpected bug), we still return a
    // valid JSON payload instead of crashing the request.
    log.error('unexpected error in handleHero', {
      message: err?.message,
    });
    const fallback = buildAggregateFailedResponse([]);
    return method === 'HEAD' ? asHeadResponse(fallback) : fallback;
  }
}

/**
 * GET /health  and  HEAD /health
 *
 * Instant, no outbound calls — ideal for UptimeRobot / cron-job.org pings.
 *
 * @param {string} method
 * @returns {Response}
 */
export function handleHealth(method) {
  const response = buildHealthResponse();
  return method === 'HEAD' ? asHeadResponse(response) : response;
}

/**
 * OPTIONS (CORS preflight) — no body, 204.
 * @returns {Response}
 */
export function handleOptions() {
  return buildOptionsResponse();
}

/**
 * 404 — unknown route.
 * @returns {Response}
 */
export function handleNotFound() {
  return buildNotFoundResponse();
}

/**
 * 405 — known route, unsupported method.
 * @returns {Response}
 */
export function handleMethodNotAllowed() {
  return buildMethodNotAllowedResponse();
}
