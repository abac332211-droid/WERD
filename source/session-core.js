/* Wird session timer core — a private time-measuring aid, not a worship score. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WirdSessionCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const VERSION = 1;
  const MODES = Object.freeze(['stopwatch', 'countdown']);
  const STATUSES = Object.freeze(['idle', 'running', 'paused', 'finished']);
  const MIN_TARGET_SECONDS = 60;
  const MAX_TARGET_SECONDS = 180 * 60;
  // All live elapsed-time measurements use the monotonic performance clock.
  // Wall-clock time is deliberately never consulted for session duration.
  function now(clock) {
    const source = clock || {};
    const perf = Object.prototype.hasOwnProperty.call(source, 'performance')
      ? source.performance
      : (typeof performance !== 'undefined' ? performance : null);
    if (!perf || typeof perf.now !== 'function') {
      throw new Error('A monotonic performance clock is required for session timing.');
    }
    const tick = perf.now();
    if (!Number.isFinite(tick) || tick < 0) {
      throw new Error('The monotonic performance clock returned an invalid value.');
    }
    return tick;
  }
  function monotonicNow() { return now(); }
  function createSession(options) {
    const opts = options || {};
    const mode = MODES.includes(opts.mode) ? opts.mode : 'stopwatch';
    const target = Number.isInteger(opts.targetSeconds) && opts.targetSeconds >= MIN_TARGET_SECONDS && opts.targetSeconds <= MAX_TARGET_SECONDS ? opts.targetSeconds : 900;
    return { version: VERSION, mode, status: 'idle', targetSeconds: target, elapsedMs: 0, startedAt: null };
  }
  function validateSession(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { valid: false, error: 'Invalid session object' };
    if (input.version !== VERSION || !MODES.includes(input.mode) || !STATUSES.includes(input.status) ||
        !Number.isInteger(input.targetSeconds) || input.targetSeconds < MIN_TARGET_SECONDS || input.targetSeconds > MAX_TARGET_SECONDS ||
        !Number.isFinite(input.elapsedMs) || input.elapsedMs < 0 ||
        !(input.startedAt === null || (Number.isFinite(input.startedAt) && input.startedAt >= 0))) return { valid: false, error: 'Invalid session fields' };
    if (input.status === 'running' && input.startedAt === null) return { valid: false, error: 'Running session requires a start timestamp' };
    if (input.status !== 'running' && input.startedAt !== null) return { valid: false, error: 'Stopped session cannot have a start timestamp' };
    if (input.status === 'idle' && input.elapsedMs !== 0) return { valid: false, error: 'Idle session must be empty' };
    if (input.mode === 'countdown' && input.elapsedMs > input.targetSeconds * 1000) return { valid: false, error: 'Countdown elapsed time exceeds its target' };
    return { valid: true, session: { version: VERSION, mode: input.mode, status: input.status, targetSeconds: input.targetSeconds, elapsedMs: input.elapsedMs, startedAt: input.startedAt } };
  }
  function elapsedAt(session, now) {
    if (session.status !== 'running') return session.elapsedMs;
    const current = Number.isFinite(now) && now >= 0 ? now : monotonicNow();
    return session.elapsedMs + Math.max(0, current - session.startedAt);
  }

  // Persisted "running" sessions are process-local: performance.now() cannot
  // be compared after a reload/restart. Recover only the last saved checkpoint
  // as paused, without inventing any duration that elapsed while the app was closed.
  function restoreSession(input) {
    const checked = validateSession(input);
    if (!checked.valid) return { valid: false, error: checked.error, session: null, recovered: false };
    const session = checked.session;
    if (session.status === 'running') {
      return {
        valid: true,
        recovered: true,
        session: { ...session, status: 'paused', startedAt: null }
      };
    }
    return { valid: true, recovered: false, session, };
  }

  // Checkpoint a running session so a process kill loses at most the interval
  // since the last successful persistence; keep the live monotonic anchor fresh.
  function checkpoint(session, currentNow) {
    const checked = validateSession(session);
    if (!checked.valid || checked.session.status !== 'running') return null;
    const tick = Number.isFinite(currentNow) && currentNow >= 0 ? currentNow : monotonicNow();
    const elapsed = elapsedAt(checked.session, tick);
    if (checked.session.mode === 'countdown' && elapsed >= checked.session.targetSeconds * 1000) {
      return {
        ...checked.session,
        status: 'finished',
        elapsedMs: checked.session.targetSeconds * 1000,
        startedAt: null
      };
    }
    return { ...checked.session, elapsedMs: elapsed, startedAt: tick };
  }
  function snapshot(session, now) {
    const checked = validateSession(session);
    if (!checked.valid) throw new TypeError(checked.error);
    const current = checked.session;
    let elapsed = elapsedAt(current, now), next = { ...current };
    if (current.status === 'running' && current.mode === 'countdown' && elapsed >= current.targetSeconds * 1000) {
      elapsed = current.targetSeconds * 1000;
      next = { ...current, status: 'finished', elapsedMs: elapsed, startedAt: null };
    }
    return { state: next, elapsedMs: elapsed, remainingMs: current.mode === 'countdown' ? Math.max(0, current.targetSeconds * 1000 - elapsed) : 0 };
  }
  function start(session, now) {
    const c = validateSession(session);
    if (!c.valid || c.session.status === 'running' || c.session.status === 'finished') return null;
    return { ...c.session, status: 'running', startedAt: Number.isFinite(now) && now >= 0 ? now : monotonicNow() };
  }
  function pause(session, now) {
    const c = validateSession(session);
    if (!c.valid || c.session.status !== 'running') return null;
    const s = snapshot(c.session, now);
    return s.state.status === 'finished' ? s.state : { ...c.session, status: 'paused', elapsedMs: s.elapsedMs, startedAt: null };
  }
  function finish(session, now) {
    const c = validateSession(session);
    if (!c.valid || c.session.status === 'idle' || c.session.status === 'finished') return null;
    const s = snapshot(c.session, now);
    return { ...s.state, status: 'finished', elapsedMs: s.elapsedMs, startedAt: null };
  }
  function reset(session) {
    const c = validateSession(session);
    return c.valid ? { ...c.session, status: 'idle', elapsedMs: 0, startedAt: null } : createSession();
  }
  function setMode(session, mode) {
    const c = validateSession(session);
    if (!c.valid || !MODES.includes(mode) || c.session.status === 'running' || c.session.status === 'paused') return null;
    return createSession({ mode, targetSeconds: c.session.targetSeconds });
  }
  function setTargetMinutes(session, minutes) {
    const c = validateSession(session);
    if (!c.valid || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_TARGET_SECONDS / 60 ||
        c.session.status === 'running' || c.session.status === 'paused') return null;
    return { ...c.session, status: 'idle', targetSeconds: minutes * 60, elapsedMs: 0, startedAt: null };
  }
  function formatTime(milliseconds) {
    const total = Math.max(0, Math.floor((Number.isFinite(milliseconds) ? milliseconds : 0) / 1000));
    const hours = Math.floor(total / 3600), minutes = Math.floor((total % 3600) / 60), seconds = total % 60;
    const pad = value => String(value).padStart(2, '0');
    return hours > 0 ? pad(hours)+':'+pad(minutes)+':'+pad(seconds) : pad(Math.floor(total/60))+':'+pad(seconds);
  }
  return Object.freeze({ VERSION, MODES, STATUSES, MIN_TARGET_SECONDS, MAX_TARGET_SECONDS, now, createSession, validateSession, restoreSession, checkpoint, elapsedAt, snapshot, start, pause, finish, reset, setMode, setTargetMinutes, formatTime });
});
