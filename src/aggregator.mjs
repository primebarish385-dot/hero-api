// =============================================================================
// aggregator.mjs — Core Orchestration Logic
// =============================================================================
// Implements the retry/fallback ladder:
//
//   Attempt 1: random main worker          (e.g. w-3)
//   Attempt 2: different random main       (e.g. w-1)   [only if #1 failed]
//   Attempt 3: backup worker               (w-backup)   [only if #2 failed]
//
// Returns a plain result object; never throws. No JSON parsing/rewriting
// happens here — the raw body text from the winning worker is passed through
// untouched to keep CPU usage near zero on Render's 0.1 CPU free tier.
// =============================================================================

import { randomInt } from 'node:crypto';
import config from './config.mjs';
import { createLogger } from './logger.mjs';
import { callWorker } from './worker-client.mjs';

const log = createLogger('aggregator');

/**
 * Picks a uniformly random element from an array using crypto.randomInt.
 * Avoids Math.random()'s modulo bias and is extremely fast for small arrays.
 *
 * @template T
 * @param {T[]} arr
 * @returns {T}
 */
function pickRandom(arr) {
  return arr[randomInt(arr.length)];
}

/**
 * @typedef {Object} AggregateSuccess
 * @property {true}  ok
 * @property {string} workerId    "w-1" ... "w-5" | "w-backup"
 * @property {string} bodyText    Raw JSON text from the worker (passthrough)
 * @property {number} count       Parsed count (for logging only)
 * @property {number} attempt     1 | 2 | 3 (for logging / headers if needed)
 */

/**
 * @typedef {Object} AggregateFailure
 * @property {false}    ok
 * @property {string[]} attemptedWorkers  Worker IDs tried, in order
 */

/**
 * Runs the full aggregation flow and returns the winning worker's payload.
 *
 * @returns {Promise<AggregateSuccess | AggregateFailure>}
 */
export async function aggregateHero() {
  const attemptedWorkers = [];

  // ---------------------------------------------------------------------------
  // Attempt 1 — random main worker
  // ---------------------------------------------------------------------------
  const firstWorker = pickRandom(config.workers);
  attemptedWorkers.push(firstWorker.id);

  let result = await callWorker(firstWorker, config.requestTimeoutMs);
  if (result.ok) {
    return {
      ok: true,
      workerId: result.worker.id,
      bodyText: result.bodyText,
      count: result.count,
      attempt: 1,
    };
  }

  // ---------------------------------------------------------------------------
  // Attempt 2 — retry with a *different* random main worker (if any remain)
  // ---------------------------------------------------------------------------
  const remainingMain = config.workers.filter((w) => w.id !== firstWorker.id);

  if (remainingMain.length > 0) {
    const secondWorker = pickRandom(remainingMain);
    attemptedWorkers.push(secondWorker.id);

    result = await callWorker(secondWorker, config.requestTimeoutMs);
    if (result.ok) {
      log.warn('succeeded on retry', {
        first: firstWorker.id,
        second: secondWorker.id,
      });
      return {
        ok: true,
        workerId: result.worker.id,
        bodyText: result.bodyText,
        count: result.count,
        attempt: 2,
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Attempt 3 — backup worker (final safety net)
  // ---------------------------------------------------------------------------
  log.warn('all main attempts failed, falling back to backup', {
    attempted: attemptedWorkers.join(','),
  });

  const backup = config.backupWorker;
  attemptedWorkers.push(backup.id);

  result = await callWorker(backup, config.requestTimeoutMs);
  if (result.ok) {
    log.info('succeeded on backup', { backup: backup.id });
    return {
      ok: true,
      workerId: result.worker.id,
      bodyText: result.bodyText,
      count: result.count,
      attempt: 3,
    };
  }

  // ---------------------------------------------------------------------------
  // All attempts failed
  // ---------------------------------------------------------------------------
  log.error('all workers failed', {
    attempted: attemptedWorkers.join(','),
  });

  return {
    ok: false,
    attemptedWorkers,
  };
}
