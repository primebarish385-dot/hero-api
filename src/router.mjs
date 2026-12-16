// =============================================================================
// router.mjs — Lightweight Path/Method Dispatcher
// =============================================================================
// Maps (method, pathname) → correct handler from handlers.mjs.
//
// Design choices:
//   • Fast Set lookups (O(1)) instead of regex or array scans.
//   • Trailing slashes are normalized ("/hero/" behaves like "/hero").
//   • Global OPTIONS handling (CORS preflight) short-circuits before lookup.
//   • /favicon.ico returns 204 immediately to avoid noisy 404s from browsers.
//   • Defensive try/catch ensures even an unexpected routing bug returns a
//     valid JSON error instead of crashing the process.
// =============================================================================

import { createLogger } from './logger.mjs';
import {
  handleHero,
  handleHealth,
  handleOptions,
  handleNotFound,
  handleMethodNotAllowed,
} from './handlers.mjs';

const log = createLogger('router');

// Route tables (module-level so they are created once per process).
const HERO_PATHS   = new Set(['/', '/hero', '/api/hero']);
const HEALTH_PATHS = new Set(['/health', '/api/health']);

/**
 * Normalizes a pathname: strips trailing slashes (except root "/").
 * @param {string} pathname
 * @returns {string}
 */
function normalizePath(pathname) {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.replace(/\/+$/, '') || '/';
  }
  return pathname;
}

/**
 * Dispatches an incoming request to the appropriate handler.
 *
 * @param {string} method    HTTP method (GET, HEAD, POST, OPTIONS, ...)
 * @param {URL}    url       Parsed URL (gives access to pathname + searchParams)
 * @returns {Promise<Response>}
 */
export async function routeRequest(method, url) {
  // 1. CORS preflight globally — no path check needed.
  if (method === 'OPTIONS') {
    return handleOptions();
  }

  try {
    const path = normalizePath(url.pathname);

    // 2. Fast short-circuit for browser favicon requests (avoid log noise).
    if (path === '/favicon.ico') {
      return new Response(null, { status: 204 });
    }

    // 3. Hero endpoints: GET or HEAD only.
    if (HERO_PATHS.has(path)) {
      if (method === 'GET' || method === 'HEAD') {
        return await handleHero(url, method);
      }
      return handleMethodNotAllowed();
    }

    // 4. Health endpoints: GET or HEAD only.
    if (HEALTH_PATHS.has(path)) {
      if (method === 'GET' || method === 'HEAD') {
        return handleHealth(method);
      }
      return handleMethodNotAllowed();
    }

    // 5. Unknown path → 404.
    return handleNotFound();
  } catch (err) {
    // Defensive fallback: should never happen because handlers catch internally.
    log.error('unexpected routing error', { message: err?.message });
    return new Response(
      JSON.stringify({ error: 'internal_error', message: 'Unexpected routing error' }),
      {
        status: 500,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        },
      }
    );
  }
}
