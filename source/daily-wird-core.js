/* Daily Wird domain helpers.
 * A routine is a stable template; its progress belongs to a local calendar date.
 * This mirrors idempotent recurring-task logic without creating daily copies.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DailyWirdCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  function dateKey(date) {
    if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && parseDateKey(date)) return date;
    const value = date instanceof Date ? date : new Date(date === undefined ? Date.now() : date);
    if (Number.isNaN(value.getTime())) throw new TypeError('Invalid date');
    return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-');
  }
  function parseDateKey(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    const parts = key.split('-').map(Number);
    const value = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
    return value.getFullYear() === parts[0] && value.getMonth() === parts[1] - 1 && value.getDate() === parts[2] ? value : null;
  }
  function shiftDateKey(key, offset) {
    const value = parseDateKey(key);
    if (!value || !Number.isInteger(offset) || Math.abs(offset) > 3660) throw new TypeError('Invalid date or offset');
    value.setDate(value.getDate() + offset);
    return dateKey(value);
  }
  function countFor(dayCounts, id) {
    const value = dayCounts && dayCounts[id];
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  }
  function targetFor(item) {
    const value = Number(item && item.target);
    return Number.isSafeInteger(value) && value > 0 ? value : 1;
  }
  function summarize(items, dayCounts) {
    const list = Array.isArray(items) ? items : [];
    const result = { totalItems: list.length, completedItems: 0, totalRepetitions: 0, totalTarget: 0, percent: 0 };
    for (const item of list) {
      const count = countFor(dayCounts, item.id);
      const target = targetFor(item);
      result.totalRepetitions += count;
      result.totalTarget += target;
      if (count >= target) result.completedItems++;
    }
    result.percent = result.totalItems ? Math.round(result.completedItems / result.totalItems * 100) : 0;
    return result;
  }
  function weekHistory(items, history, referenceDate) {
    const end = dateKey(referenceDate === undefined ? new Date() : referenceDate);
    const list = Array.isArray(items) ? items : [];
    const source = history && typeof history === 'object' ? history : {};
    const rows = [];
    for (let offset = -6; offset <= 0; offset++) {
      const date = shiftDateKey(end, offset);
      const summary = summarize(list, source[date] || {});
      rows.push({
        date,
        label: new Intl.DateTimeFormat('ar-YE', { weekday: 'short', day: 'numeric', month: 'short' }).format(parseDateKey(date)),
        completedItems: summary.completedItems,
        totalItems: summary.totalItems,
        totalRepetitions: summary.totalRepetitions,
        percent: summary.percent
      });
    }
    return rows;
  }
  function streak(item, history, referenceDate) {
    const id = item && item.id;
    if (!id) return 0;
    const today = dateKey(referenceDate === undefined ? new Date() : referenceDate);
    const source = history && typeof history === 'object' ? history : {};
    const target = targetFor(item);
    let cursor = countFor(source[today] || {}, id) >= target ? today : shiftDateKey(today, -1);
    let total = 0;
    for (let checked = 0; checked < 3660; checked++) {
      if (countFor(source[cursor] || {}, id) < target) break;
      total++;
      cursor = shiftDateKey(cursor, -1);
    }
    return total;
  }
  return Object.freeze({ dateKey, parseDateKey, shiftDateKey, summarize, weekHistory, streak });
});
