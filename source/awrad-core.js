(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else if (root) root.WirdAwrad = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_TARGET = 100000;
  const MAX_STEP = 10000;
  const MAX_COUNT = 100000;
  const KINDS = new Set(['personal', 'quran', 'dua', 'dhikr']);
  const MODES = new Set(['count', 'check']);
  const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  function isDateKey(value) {
    const match = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day;
  }

  function positiveInt(value, fallback, max) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 1
      ? Math.min(number, max)
      : fallback;
  }

  function nonNegativeInt(value, max) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 0
      ? Math.min(number, max)
      : 0;
  }

  function normalizeWird(raw) {
    if (!isPlainObject(raw)) return null;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const text = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (!id || id.length > 100 || UNSAFE.has(id) || !title || title.length > 60 || text.length > 600) return null;

    const kind = KINDS.has(raw.kind) ? raw.kind : 'personal';
    const mode = MODES.has(raw.mode) ? raw.mode : 'count';
    const target = mode === 'check' ? 1 : positiveInt(raw.target, 100, MAX_TARGET);
    const step = mode === 'check' ? 1 : positiveInt(raw.step, 1, Math.min(MAX_STEP, target));
    if (mode === 'count' && step > target) return null;
    if (raw.archived !== undefined && typeof raw.archived !== 'boolean') return null;

    return { id, title, text, kind, mode, target, step, archived: raw.archived === true };
  }

  function getCount(wird, counts) {
    if (!wird || !isPlainObject(counts) || !Object.prototype.hasOwnProperty.call(counts, wird.id)) return 0;
    return nonNegativeInt(counts[wird.id], MAX_COUNT);
  }

  function isCheckedDone(wird, done) {
    return !!wird && isPlainObject(done) &&
      Object.prototype.hasOwnProperty.call(done, wird.id) && done[wird.id] === true;
  }

  function isCompleted(wird, counts, done) {
    return !!wird && (isCheckedDone(wird, done) ||
      (wird.mode !== 'check' && getCount(wird, counts) >= wird.target));
  }

  function applyBatchDelta(currentCount, delta, target) {
    const base = nonNegativeInt(currentCount, MAX_COUNT);
    const limit = positiveInt(target, MAX_TARGET, MAX_TARGET);
    const amount = Number(delta);
    if (!Number.isSafeInteger(amount)) return Math.min(base, limit);
    return Math.max(0, Math.min(limit, base + amount));
  }

  function getProgress(wird, counts, done) {
    if (!wird) return null;
    const count = getCount(wird, counts);
    const manualDone = isCheckedDone(wird, done);
    const autoDone = wird.mode !== 'check' && count >= wird.target;
    const completed = manualDone || autoDone;
    const remaining = wird.mode === 'check' || completed ? 0 : Math.max(0, wird.target - count);
    const step = wird.mode === 'check' ? 1 : Math.max(1, wird.step || 1);
    return {
      count,
      target: wird.target,
      step,
      done: completed,
      autoDone,
      manualDone,
      remaining,
      remainingBatches: remaining > 0 ? Math.ceil(remaining / step) : 0,
      percent: wird.mode === 'check'
        ? (completed ? 100 : 0)
        : (autoDone ? 100 : Math.min(100, Math.round(count / wird.target * 100)))
    };
  }

  function summarizeDay(list, counts, done) {
    const active = Array.isArray(list) ? list.filter(item => item && item.archived !== true) : [];
    let completed = 0;
    for (const wird of active) if (isCompleted(wird, counts, done)) completed += 1;
    return { total: active.length, done: completed, remaining: Math.max(0, active.length - completed) };
  }

  function localDateKey(date) {
    return date.getFullYear() + '-' +
      String(date.getMonth() + 1).padStart(2, '0') + '-' +
      String(date.getDate()).padStart(2, '0');
  }

  function getRecentDates(anchorDateKey, daysCount) {
    const days = Math.max(1, Math.min(30, positiveInt(daysCount, 7, 30)));
    const anchor = isDateKey(anchorDateKey) ? anchorDateKey : localDateKey(new Date());
    const parts = anchor.split('-').map(Number);
    const base = Date.UTC(parts[0], parts[1] - 1, parts[2]);
    const dates = [];
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const date = new Date(base - offset * 86400000);
      dates.push(date.getUTCFullYear() + '-' +
        String(date.getUTCMonth() + 1).padStart(2, '0') + '-' +
        String(date.getUTCDate()).padStart(2, '0'));
    }
    return dates;
  }

  function getWirdHistory(wird, personalCounts, personalDone, anchorDateKey, daysCount) {
    if (!wird) return [];
    return getRecentDates(anchorDateKey, daysCount || 7).map(dateKey => {
      const counts = isPlainObject(personalCounts) ? personalCounts[dateKey] : null;
      const done = isPlainObject(personalDone) ? personalDone[dateKey] : null;
      const count = getCount(wird, counts);
      const completed = isCompleted(wird, counts, done);
      return {
        dateKey,
        count,
        status: completed ? 'done' : (count > 0 ? 'partial' : 'none')
      };
    });
  }

  return Object.freeze({
    MAX_TARGET, MAX_STEP, MAX_COUNT, isDateKey, normalizeWird, getCount,
    isCheckedDone, isCompleted, applyBatchDelta, getProgress,
    summarizeDay, getRecentDates, getWirdHistory
  });
});
