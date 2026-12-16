// =============================================================================
// logger.mjs — Lightweight Tagged Logger
// =============================================================================
// Zero-dependency structured logger optimized for Render's log viewer.
//
// Format:
//   [2026-12-15T12:00:00.000Z] [INFO ] [aggregator] attempt=1 worker=w-3 ok
//
// Every log line carries a [module] tag matching the source file name, so
// filtering Render logs by tag (e.g. "[worker-client]") immediately points
// to the exact file where an issue occurred.
// =============================================================================

const LEVELS = {
  INFO: 'INFO ',
  WARN: 'WARN ',
  ERROR: 'ERROR',
};

/**
 * Serializes an optional metadata object into a compact "k=v k=v" suffix.
 * Keeps logs single-line and grep-friendly.
 *
 * Examples:
 *   formatMeta({ worker: 'w-2', status: 429 })
 *     -> "worker=w-2 status=429"
 *   formatMeta(undefined)
 *     -> ""
 */
function formatMeta(meta) {
  if (!meta || typeof meta !== 'object') return '';
  const parts = [];
  for (const [key, value] of Object.entries(meta)) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'object') {
      parts.push(`${key}=${safeStringify(value)}`);
    } else {
      parts.push(`${key}=${String(value)}`);
    }
  }
  return parts.length ? ` ${parts.join(' ')}` : '';
}

/**
 * Safe JSON stringify that never throws (defensive for circular refs, etc.).
 */
function safeStringify(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return '[unserializable]';
  }
}

/**
 * Core log emitter.
 * @param {'INFO'|'WARN'|'ERROR'} level
 * @param {string} module  Source module tag (e.g. "aggregator")
 * @param {string} message Short human-readable message
 * @param {object} [meta]  Optional key-value context
 */
function emit(level, module, message, meta) {
  const ts = new Date().toISOString();
  const levelLabel = LEVELS[level] || level;
  const metaStr = formatMeta(meta);
  const line = `[${ts}] [${levelLabel}] [${module}] ${message}${metaStr}`;

  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

/**
 * Creates a scoped logger bound to a specific module name.
 *
 * Usage:
 *   const log = createLogger('aggregator');
 *   log.info('attempt ok', { attempt: 1, worker: 'w-3' });
 *   log.warn('timeout', { worker: 'w-2' });
 *   log.error('all failed', { attempts: 3 });
 */
export function createLogger(module) {
  return {
    info:  (message, meta) => emit('INFO',  module, message, meta),
    warn:  (message, meta) => emit('WARN',  module, message, meta),
    error: (message, meta) => emit('ERROR', module, message, meta),
  };
}

// Default export kept for convenience (rarely needed directly).
export default { createLogger };
