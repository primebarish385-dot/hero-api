// =============================================================================
// server.mjs — Node HTTP Server Entry Point
// =============================================================================
// Boots a minimal http.Server using only Node built-ins (no Express/Fastify).
//
// Responsibilities:
//   • Listen on 0.0.0.0:$PORT (Render assigns PORT dynamically).
//   • Convert IncomingMessage → (method, URL) and call routeRequest().
//   • Convert Web-standard Response → Node ServerResponse (status/headers/body).
//   • Tune keep-alive for Render's reverse proxy.
//   • Handle SIGTERM / SIGINT gracefully (Render sends SIGTERM on redeploy).
//   • Log uncaught errors to Render logs with [server] tag.
//
// Zero dependencies → boot time < 0.5s, RSS ~40–60 MB → fits Render free tier.
// =============================================================================

import http from 'node:http';
import config from './config.mjs';
import { routeRequest } from './router.mjs';
import { createLogger } from './logger.mjs';

const log = createLogger('server');

/**
 * Bridges a Web-standard Response into a Node ServerResponse.
 *
 * @param {Response} webRes
 * @param {http.ServerResponse} nodeRes
 * @param {string} method  Original HTTP method ("GET" / "HEAD" / ...)
 */
async function writeResponse(webRes, nodeRes, method) {
  /** @type {Record<string, string | string[]>} */
  const outHeaders = {};

  // Copy every header from the Web Response (handles multi-value Set-Cookie etc.)
  webRes.headers.forEach((value, key) => {
    const existing = outHeaders[key];
    if (existing === undefined) {
      outHeaders[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      outHeaders[key] = [existing, value];
    }
  });

  nodeRes.writeHead(webRes.status, outHeaders);

  // HEAD, 204, 304 must never carry a body.
  if (method === 'HEAD' || webRes.status === 204 || webRes.status === 304) {
    nodeRes.end();
    return;
  }

  // Payloads are small JSON (~3–6 KB) — read once into a Buffer and send.
  const buf = Buffer.from(await webRes.arrayBuffer());
  nodeRes.end(buf);
}

/**
 * Request listener: parses URL, routes, writes response.
 * Any unexpected error is caught and returned as a minimal 500 JSON.
 *
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 */
async function handleRequest(req, res) {
  const method = (req.method || 'GET').toUpperCase();

  let url;
  try {
    // req.url is like "/hero?nocache=1" — build an absolute URL for the URL API.
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'bad_request' }));
    return;
  }

  try {
    const webRes = await routeRequest(method, url);
    await writeResponse(webRes, res, method);
  } catch (err) {
    log.error('unhandled request error', {
      method,
      path: url.pathname,
      message: err?.message,
    });

    if (!res.headersSent) {
      res.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': config.allowedOrigin,
      });
    }
    res.end(JSON.stringify({ error: 'internal_error' }));
  }
}

// -----------------------------------------------------------------------------
// Create and configure the server
// -----------------------------------------------------------------------------

const server = http.createServer((req, res) => {
  // Fire-and-forget wrapper; errors are handled inside handleRequest.
  handleRequest(req, res);
});

// Render's reverse proxy keeps idle connections for ~55–75s. Setting our
// keep-alive slightly below that prevents "socket hang up" errors.
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;     // must be > keepAliveTimeout
server.requestTimeout = 30000;     // inbound request read timeout

// -----------------------------------------------------------------------------
// Start listening
// -----------------------------------------------------------------------------

server.listen(config.port, '0.0.0.0', () => {
  log.info('server listening', {
    host: '0.0.0.0',
    port: config.port,
    pid: process.pid,
    mainWorkers: config.workers.length,
    backup: config.backupWorker.id,
    timeoutMs: config.requestTimeoutMs,
  });
});

// -----------------------------------------------------------------------------
// Graceful shutdown (Render sends SIGTERM on every redeploy)
// -----------------------------------------------------------------------------

let shuttingDown = false;

/**
 * @param {string} signal
 */
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info('shutdown signal received', { signal });

  server.close(() => {
    log.info('server closed gracefully');
    process.exit(0);
  });

  // Force-exit if in-flight requests take too long.
  setTimeout(() => {
    log.warn('force-exit after timeout');
    process.exit(1);
  }, 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Defensive process-level logging (server stays alive on rejected promises).
process.on('unhandledRejection', (reason) => {
  log.error('unhandledRejection', { reason: String(reason) });
});

process.on('uncaughtException', (err) => {
  log.error('uncaughtException', { message: err?.message });
});

export { server };
