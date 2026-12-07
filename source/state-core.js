/* Wird state core v4
 * Local-first storage with schema validation, migration, recovery snapshots,
 * read-back verification and transactional backup import.
 * Exposes window.WirdCore in browsers and module.exports in Node tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WirdCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SCHEMA_VERSION = 4;
  const BACKUP_FORMAT_VERSION = 4;
  const MAX_BACKUP_FILE_BYTES = 8 * 1024 * 1024;
  const DEFAULT_KEYS = Object.freeze({
    main: 'wird.app.state.v1',
    backup: 'wird.app.state.recovery.v1',
    preImport: 'wird.app.preImport.v1',
    importMarker: 'wird.app.importInProgress.v1',
    corrupt: 'wird.app.state.corrupt.v1',
    corruptArchive: 'wird.app.state.corruptArchive.v1',
    preSave: 'wird.app.preSave.v1',
    saveMarker: 'wird.app.saveInProgress.v1'
  });
  // Retired tabs are migration inputs only; Quran progress fields remain preserved and exportable.
  const LEGACY_TAB_IDS = new Set(['quran', 'adhkar', 'muhasabah']);
  const ALLOWED_TABS = new Set(['today', 'daily-adhkar', 'awrad', 'ihya', 'settings']);
  // Retained only to validate and preserve legacy 1.3.x data during backup/import migration; no active 1.5.0 feature uses these records.
  const MUHASABAH_HOUR_STATES = new Set(['worship', 'repair', 'permissible']);
  const MUHASABAH_LIMBS = new Set(['العين', 'الأذن', 'اللسان', 'البطن', 'الفرج', 'اليد', 'الرجل', 'القلب']);
  const MUHASABAH_PERIOD_IDS = new Set([
    'dawn-sunrise', 'sunrise-zawal-1', 'sunrise-zawal-2',
    'zawal-asr-1', 'zawal-asr-2', 'asr-maghrib-1', 'asr-maghrib-2',
    'maghrib-sleep-1', 'maghrib-sleep-2', 'last-night-1', 'last-night-2', 'sleep-wird'
  ]);
  const ALLOWED_KINDS = new Set(['personal', 'quran', 'dua', 'dhikr']);
  const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

  class WirdValidationError extends Error {
    constructor(message, field) {
      super(message);
      this.name = 'WirdValidationError';
      this.field = field || '';
    }
  }

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  function assertSafeObject(value, field) {
    if (!isPlainObject(value)) throw new WirdValidationError('Expected a plain object', field);
    for (const key of Object.keys(value)) {
      if (UNSAFE_KEYS.has(key)) throw new WirdValidationError('Unsafe object key', `${field}.${key}`);
    }
  }

  function isDateKey(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
  }

  function localDateKey(date) {
    const value = date || new Date();
    return value.getFullYear() + '-' + String(value.getMonth() + 1).padStart(2, '0') + '-' +
      String(value.getDate()).padStart(2, '0');
  }

  function assertCompletionDate(date, field) {
    if (!isDateKey(date)) throw new WirdValidationError('Invalid completion date', field);
    if (date > localDateKey()) {
      throw new WirdValidationError('Future completion date is not allowed', field);
    }
  }

  function dateOrdinal(key) {
    const parts = key.split('-').map(Number);
    return Math.floor(Date.UTC(parts[0], parts[1] - 1, parts[2]) / 86400000);
  }

  function createQuranPlan(current, pages, days, startDate) {
    const start = startDate || localDateKey();
    if (!Number.isSafeInteger(pages) || pages < 1 || pages > 2000 ||
        !Number.isSafeInteger(days) || days < 1 || days > 365 || !isDateKey(start)) {
      throw new WirdValidationError('Invalid Quran plan values', 'quran.plan');
    }
    const changed = pages !== current.pages || days !== current.days;
    return { changed, plan: changed ? { pages, days, start, logs: {} } : current };
  }

  function getQuranSummary(quran, today) {
    const currentDate = today || localDateKey();
    if (!isDateKey(currentDate)) throw new WirdValidationError('Invalid summary date', 'quran.today');
    const logs = quran && isPlainObject(quran.logs) ? quran.logs : {};
    let total = 0;
    for (const [date, count] of Object.entries(logs)) {
      if (isDateKey(date) && date <= currentDate && Number.isSafeInteger(count) && count >= 0) total += count;
    }
    const start = quran && isDateKey(quran.start) ? quran.start : currentDate;
    const elapsedDays = Math.max(0, dateOrdinal(currentDate) - dateOrdinal(start));
    const todayCount = Number.isSafeInteger(logs[currentDate]) && logs[currentDate] >= 0 ? logs[currentDate] : 0;
    return { total, today: todayCount, elapsedDays };
  }

  function isTime(value) {
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return false;
    return true;
  }

  function ownEntries(value, field, maxEntries) {
    assertSafeObject(value, field);
    const entries = Object.entries(value);
    if (entries.length > maxEntries) throw new WirdValidationError('Too many entries', field);
    return entries;
  }

  function finiteInt(value, min, max, field) {
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw new WirdValidationError(`Expected an integer from ${min} to ${max}`, field);
    }
    return value;
  }

  function boundedString(value, max, field, allowEmpty) {
    if (typeof value !== 'string' || value.length > max || (!allowEmpty && value.trim().length === 0)) {
      throw new WirdValidationError('Invalid text value', field);
    }
    return value;
  }

  function normalizeCountMaps(value, field, maxDates, maxCount) {
    const out = Object.create(null);
    const source = value === undefined ? {} : value;
    for (const [date, counts] of ownEntries(source, field, maxDates)) {
      assertCompletionDate(date, `${field}.${date}`);
      const day = Object.create(null);
      for (const [key, count] of ownEntries(counts, `${field}.${date}`, 500)) {
        boundedString(key, 140, `${field}.${date}.${key}`, false);
        day[key] = finiteInt(count, 0, maxCount, `${field}.${date}.${key}`);
      }
      out[date] = day;
    }
    return out;
  }

  function normalizeBooleanMaps(value, field, maxDates, maxEntries) {
    const out = Object.create(null);
    const source = value === undefined ? {} : value;
    for (const [date, values] of ownEntries(source, field, maxDates)) {
      assertCompletionDate(date, `${field}.${date}`);
      const day = Object.create(null);
      for (const [key, checked] of ownEntries(values, `${field}.${date}`, maxEntries)) {
        boundedString(key, 100, `${field}.${date}.${key}`, false);
        if (typeof checked !== 'boolean') {
          throw new WirdValidationError('Expected a boolean completion marker', `${field}.${date}.${key}`);
        }
        if (checked) day[key] = true;
      }
      if (Object.keys(day).length) out[date] = day;
    }
    return out;
  }

  function normalizeMuhasabah(input, defaults) {
    const source = input === undefined ? (defaults || {}) : input;
    assertSafeObject(source, 'muhasabah');
    const daySource = source.days === undefined ? {} : source.days;
    const days = Object.create(null);
    for (const [date, rawDay] of ownEntries(daySource, 'muhasabah.days', 3660)) {
      assertCompletionDate(date, `muhasabah.days.${date}`);
      assertSafeObject(rawDay, `muhasabah.days.${date}`);

      const intention = rawDay.intention === undefined ? '' : boundedString(rawDay.intention, 500, `muhasabah.days.${date}.intention`, true);
      const limbsInput = rawDay.limbs === undefined ? [] : rawDay.limbs;
      if (!Array.isArray(limbsInput) || limbsInput.length > 8) throw new WirdValidationError('Invalid body-part commitments', `muhasabah.days.${date}.limbs`);
      const limbs = [];
      const limbSet = new Set();
      for (const limb of limbsInput) {
        if (!MUHASABAH_LIMBS.has(limb) || limbSet.has(limb)) throw new WirdValidationError('Unknown or duplicate body-part commitment', `muhasabah.days.${date}.limbs`);
        limbSet.add(limb); limbs.push(limb);
      }

      const notesInput = rawDay.vigilanceNotes === undefined ? [] : rawDay.vigilanceNotes;
      if (!Array.isArray(notesInput) || notesInput.length > 30) throw new WirdValidationError('Invalid vigilance notes', `muhasabah.days.${date}.vigilanceNotes`);
      const vigilanceNotes = notesInput.map((note, index) => boundedString(note, 1000, `muhasabah.days.${date}.vigilanceNotes[${index}]`, false));

      const hoursInput = rawDay.hours === undefined ? [] : rawDay.hours;
      if (!Array.isArray(hoursInput) || hoursInput.length > 24) throw new WirdValidationError('Invalid hourly review', `muhasabah.days.${date}.hours`);
      const hours = hoursInput.map((hour, index) => {
        if (hour !== null && !MUHASABAH_HOUR_STATES.has(hour)) throw new WirdValidationError('Unknown hourly review state', `muhasabah.days.${date}.hours[${index}]`);
        return hour;
      });
      while (hours.length < 24) hours.push(null);

      const ledgerInput = rawDay.ledgers === undefined ? {} : rawDay.ledgers;
      assertSafeObject(ledgerInput, `muhasabah.days.${date}.ledgers`);
      const ledgers = {
        why: ledgerInput.why === undefined ? '' : boundedString(ledgerInput.why, 500, `muhasabah.days.${date}.ledgers.why`, true),
        how: ledgerInput.how === undefined ? '' : boundedString(ledgerInput.how, 500, `muhasabah.days.${date}.ledgers.how`, true),
        forWhom: ledgerInput.forWhom === undefined ? '' : boundedString(ledgerInput.forWhom, 500, `muhasabah.days.${date}.ledgers.forWhom`, true)
      };
      const correctionPlan = rawDay.correctionPlan === undefined ? '' : boundedString(rawDay.correctionPlan, 800, `muhasabah.days.${date}.correctionPlan`, true);
      const reflection = rawDay.reflection === undefined ? '' : boundedString(rawDay.reflection, 1000, `muhasabah.days.${date}.reflection`, true);

      const periodsInput = rawDay.completedPeriods === undefined ? [] : rawDay.completedPeriods;
      if (!Array.isArray(periodsInput) || periodsInput.length > 12) throw new WirdValidationError('Invalid completed periods', `muhasabah.days.${date}.completedPeriods`);
      const completedPeriods = [];
      const periodSet = new Set();
      for (const period of periodsInput) {
        if (!MUHASABAH_PERIOD_IDS.has(period) || periodSet.has(period)) throw new WirdValidationError('Unknown or duplicate wird period', `muhasabah.days.${date}.completedPeriods`);
        periodSet.add(period); completedPeriods.push(period);
      }

      const commitmentsInput = rawDay.commitments === undefined ? [] : rawDay.commitments;
      if (!Array.isArray(commitmentsInput) || commitmentsInput.length > 30) throw new WirdValidationError('Invalid personal commitments', `muhasabah.days.${date}.commitments`);
      const commitments = [];
      const commitmentIds = new Set();
      for (let index = 0; index < commitmentsInput.length; index++) {
        const item = commitmentsInput[index];
        assertSafeObject(item, `muhasabah.days.${date}.commitments[${index}]`);
        const id = boundedString(item.id, 64, `muhasabah.days.${date}.commitments[${index}].id`, false);
        if (commitmentIds.has(id)) throw new WirdValidationError('Duplicate commitment id', `muhasabah.days.${date}.commitments[${index}].id`);
        commitmentIds.add(id);
        const done = item.done === undefined ? false : item.done;
        if (typeof done !== 'boolean') throw new WirdValidationError('Invalid commitment state', `muhasabah.days.${date}.commitments[${index}].done`);
        commitments.push({
          id,
          title: boundedString(item.title, 80, `muhasabah.days.${date}.commitments[${index}].title`, false),
          done
        });
      }

      days[date] = { intention, limbs, vigilanceNotes, hours, ledgers, correctionPlan, reflection, completedPeriods, commitments };
    }
    return { days };
  }

  function normalizeState(input, defaults) {
    assertSafeObject(input, 'state');
    const d = typeof defaults === 'function' ? defaults() : (defaults || {});
    assertSafeObject(d, 'defaults');

    if (input.schemaVersion !== undefined && (!Number.isInteger(input.schemaVersion) || input.schemaVersion < 1 || input.schemaVersion > SCHEMA_VERSION)) {
      throw new WirdValidationError('Unsupported state schema version', 'schemaVersion');
    }

    const theme = input.theme === undefined ? (d.theme || 'light') : input.theme;
    if (theme !== 'light' && theme !== 'dark') throw new WirdValidationError('Invalid theme', 'theme');

    const favoritesInput = input.favorites === undefined ? (d.favorites || []) : input.favorites;
    if (!Array.isArray(favoritesInput) || favoritesInput.length > 1000) throw new WirdValidationError('Invalid favorites list', 'favorites');
    const favorites = [];
    const favSet = new Set();
    for (const id of favoritesInput) {
      boundedString(id, 100, 'favorites[]', false);
      if (favSet.has(id)) throw new WirdValidationError('Duplicate favorite id', 'favorites');
      favSet.add(id); favorites.push(id);
    }

    const personalInput = input.personal === undefined ? (d.personal || []) : input.personal;
    if (!Array.isArray(personalInput) || personalInput.length > 200) throw new WirdValidationError('Invalid personal awrad list', 'personal');
    const personal = [];
    const ids = new Set();
    for (let i = 0; i < personalInput.length; i++) {
      const item = personalInput[i];
      assertSafeObject(item, `personal[${i}]`);
      const id = boundedString(item.id, 100, `personal[${i}].id`, false);
      if (UNSAFE_KEYS.has(id)) throw new WirdValidationError('Unsafe personal id', `personal[${i}].id`);
      if (ids.has(id)) throw new WirdValidationError('Duplicate personal id', `personal[${i}].id`);
      ids.add(id);
      const kind = item.kind === undefined ? 'personal' : item.kind;
      if (!ALLOWED_KINDS.has(kind)) throw new WirdValidationError('Invalid personal kind', `personal[${i}].kind`);
      const mode = item.mode === undefined ? 'count' : item.mode;
      if (mode !== 'count' && mode !== 'check') throw new WirdValidationError('Invalid personal tracking mode', `personal[${i}].mode`);
      const target = finiteInt(item.target, 1, mode === 'check' ? 1 : 100000, `personal[${i}].target`);
      const step = mode === 'check'
        ? (item.step === undefined ? 1 : finiteInt(item.step, 1, 1, `personal[${i}].step`))
        : finiteInt(item.step === undefined ? 1 : item.step, 1, Math.min(10000, target), `personal[${i}].step`);
      const archived = item.archived === undefined ? false : item.archived;
      if (typeof archived !== 'boolean') throw new WirdValidationError('Invalid personal archive state', `personal[${i}].archived`);
      personal.push({
        id,
        title: boundedString(item.title, 60, `personal[${i}].title`, false),
        text: boundedString(item.text === undefined ? '' : item.text, 600, `personal[${i}].text`, true),
        target, kind, mode, step, archived
      });
    }

    const q = input.quran === undefined ? (d.quran || {}) : input.quran;
    assertSafeObject(q, 'quran');
    const pages = q.pages === undefined ? 604 : finiteInt(q.pages, 1, 2000, 'quran.pages');
    const days = q.days === undefined ? 30 : finiteInt(q.days, 1, 365, 'quran.days');
    const start = q.start === undefined ? (d.quran && d.quran.start) : q.start;
    if (!isDateKey(start)) throw new WirdValidationError('Invalid Quran plan start date', 'quran.start');
    const logs = Object.create(null);
    for (const [date, count] of ownEntries(q.logs === undefined ? {} : q.logs, 'quran.logs', 5000)) {
      assertCompletionDate(date, `quran.logs.${date}`);
      logs[date] = finiteInt(count, 0, 2000, `quran.logs.${date}`);
    }

    const storedAdhkarSource = input.adhkarSource === undefined
      ? (d.adhkarSource === undefined ? 'haddad' : d.adhkarSource)
      : input.adhkarSource;
    if (!['haddad', 'nawawi'].includes(storedAdhkarSource)) {
      throw new WirdValidationError('Invalid morning/evening adhkar source', 'adhkarSource');
    }
    // Preserve old backup compatibility while retiring the selectable source setting.
    const adhkarSource = 'haddad';

    const r = input.reminders === undefined ? (d.reminders || {}) : input.reminders;
    assertSafeObject(r, 'reminders');
    const reminderEnabled = r.enabled === undefined ? false : r.enabled;
    if (typeof reminderEnabled !== 'boolean') throw new WirdValidationError('Invalid reminders.enabled', 'reminders.enabled');
    const morning = r.morning === undefined ? '06:00' : r.morning;
    const evening = r.evening === undefined ? '17:00' : r.evening;
    if (!isTime(morning)) throw new WirdValidationError('Invalid morning reminder time', 'reminders.morning');
    if (!isTime(evening)) throw new WirdValidationError('Invalid evening reminder time', 'reminders.evening');
    const lastSent = Object.create(null);
    for (const [kind, date] of ownEntries(r.lastSent === undefined ? {} : r.lastSent, 'reminders.lastSent', 2)) {
      if (!['morning', 'evening'].includes(kind) || !isDateKey(date)) {
        throw new WirdValidationError('Invalid reminder history', `reminders.lastSent.${kind}`);
      }
      lastSent[kind] = date;
    }

    let activeTab = input.activeTab === undefined ? (d.activeTab || 'today') : input.activeTab;
    if (LEGACY_TAB_IDS.has(activeTab)) activeTab = 'today';
    if (!ALLOWED_TABS.has(activeTab)) throw new WirdValidationError('Invalid active tab', 'activeTab');
    const muhasabah = normalizeMuhasabah(input.muhasabah, d.muhasabah || {});

    return {
      schemaVersion: SCHEMA_VERSION,
      theme,
      favorites,
      dailyCounts: normalizeCountMaps(input.dailyCounts === undefined ? (d.dailyCounts || {}) : input.dailyCounts, 'dailyCounts', 3660, 100000),
      personal,
      personalCounts: normalizeCountMaps(input.personalCounts === undefined ? (d.personalCounts || {}) : input.personalCounts, 'personalCounts', 3660, 100000),
      personalDone: normalizeBooleanMaps(input.personalDone === undefined ? (d.personalDone || {}) : input.personalDone, 'personalDone', 3660, 200),
      quran: { pages, days, start, logs },
      adhkarSource,
      reminders: { enabled: reminderEnabled, morning, evening, lastSent },
      muhasabah,
      activeTab
    };
  }

  function validateState(input, defaults) {
    try {
      const state = normalizeState(input, defaults);
      return { valid: true, state, migrated: input.schemaVersion !== SCHEMA_VERSION };
    } catch (error) {
      return { valid: false, error: error.message, field: error.field || '' };
    }
  }

  function parseStored(raw, defaults) {
    if (typeof raw !== 'string' || raw.length === 0) return { valid: false, error: 'empty' };
    try {
      const parsed = JSON.parse(raw);
      const candidate = parsed && parsed.app === 'wird' ? parsed.state : parsed;
      return validateState(candidate, defaults);
    } catch (error) {
      return { valid: false, error: error.message };
    }
  }

  function createBackup(state, exportedAt) {
    const checked = validateState(state);
    if (!checked.valid) throw new WirdValidationError(`Cannot export invalid state: ${checked.error}`, checked.field);
    return {
      app: 'wird',
      formatVersion: BACKUP_FORMAT_VERSION,
      version: BACKUP_FORMAT_VERSION,
      exportedAt: exportedAt || new Date().toISOString(),
      state: checked.state
    };
  }

  function validateBackup(input) {
    if (!isPlainObject(input) || input.app !== 'wird') return { valid: false, error: 'ليس ملف نسخة احتياطية من وِرد.' };
    const formatVersion = input.formatVersion === undefined ? input.version : input.formatVersion;
    if (!Number.isInteger(formatVersion) || formatVersion < 1 || formatVersion > BACKUP_FORMAT_VERSION) {
      return { valid: false, error: 'إصدار النسخة الاحتياطية غير مدعوم.' };
    }
    const checked = validateState(input.state);
    if (!checked.valid) return { valid: false, error: `بيانات النسخة غير صالحة: ${checked.error}`, field: checked.field };
    return { valid: true, state: checked.state, formatVersion, migrated: checked.migrated || formatVersion < BACKUP_FORMAT_VERSION };
  }

  function createStore(storage, options) {
    const keys = Object.assign({}, DEFAULT_KEYS, options && options.keys ? options.keys : {});
    const isLockHeld = options && typeof options.isLockHeld === 'function'
      ? options.isLockHeld : null;
    let lastKnownState = null;
    let persistenceAvailable = true;
    let blockedSnapshot = null;
    let blockedTransaction = null;
    let recoveryLocked = false;
    let corruptArchiveConflict = false;

    function get(key) { return storage.getItem(key); }
    function put(key, value) {
      if (value === null || value === undefined) storage.removeItem(key);
      else storage.setItem(key, String(value));
      const expected = value === null || value === undefined ? null : String(value);
      return get(key) === expected;
    }
    function remove(key) { storage.removeItem(key); return get(key) === null; }

    function isStorageSnapshot(value) {
      return isPlainObject(value) &&
        Object.prototype.hasOwnProperty.call(value, 'main') &&
        Object.prototype.hasOwnProperty.call(value, 'backup') &&
        (value.main === null || typeof value.main === 'string') &&
        (value.backup === null || typeof value.backup === 'string');
    }

    // A rollback is proved only by comparing a fresh read of both keys with
    // the exact bytes captured before the transaction (including null).
    function restoreSnapshot(snapshot) {
      if (!isStorageSnapshot(snapshot)) {
        return { ok: false, mainVerified: false, backupVerified: false };
      }
      const expectedMain = snapshot.main === null ? null : String(snapshot.main);
      const expectedBackup = snapshot.backup === null ? null : String(snapshot.backup);
      const write = (key, value) => {
        try {
          if (value === null) storage.removeItem(key);
          else storage.setItem(key, value);
        } catch (_) {
          // A failed write may still have changed storage; read-back is authoritative.
        }
      };
      write(keys.main, expectedMain);
      write(keys.backup, expectedBackup);
      let actualMain, actualBackup;
      try {
        actualMain = get(keys.main);
        actualBackup = get(keys.backup);
      } catch (_) {
        return { ok: false, mainVerified: false, backupVerified: false };
      }
      const mainVerified = actualMain === expectedMain;
      const backupVerified = actualBackup === expectedBackup;
      return { ok: mainVerified && backupVerified, mainVerified, backupVerified };
    }

    function baselineFromSnapshot(snapshot, defaults) {
      let main = snapshot.main === null ? { valid: false } : parseStored(snapshot.main, defaults);
      if (main.valid) return main;
      let backup = snapshot.backup === null ? { valid: false } : parseStored(snapshot.backup, defaults);
      if (backup.valid) return backup;
      if (snapshot.main === null && snapshot.backup === null) {
        return validateState(lastKnownState || defaults, defaults);
      }
      return { valid: false, error: 'No validated state exists in the restored transaction snapshot.' };
    }

    function clearTransaction(markerKey, snapshotKey) {
      let markerRemoved = false;
      try { markerRemoved = remove(markerKey); } catch (_) { markerRemoved = false; }
      if (!markerRemoved) return false;
      // An orphaned snapshot is harmless once its marker is gone.
      try { remove(snapshotKey); } catch (_) { /* safe orphan snapshot */ }
      return true;
    }

    function recoverPersistence() {
      if (persistenceAvailable && !recoveryLocked && !blockedSnapshot) {
        return { ok: true, recovered: false, state: lastKnownState };
      }
      if (isLockHeld && !isLockHeld()) {
        return { ok: false, blocked: true, error: 'يلزم امتلاك قفل التخزين المشترك قبل استرداد المعاملة.' };
      }
      if (!blockedSnapshot || !blockedTransaction) {
        return { ok: false, blocked: true, error: 'لا توجد نسخة استرداد دائمة مكتملة يمكن التحقق منها؛ لا تمسح بيانات المتصفح.' };
      }

      let baseline;
      if (blockedTransaction.kind === 'save' && blockedTransaction.phase === 'committed') {
        let current = parseStored(get(keys.main));
        if (!current.valid) {
          const backup = parseStored(get(keys.backup));
          if (!backup.valid || !put(keys.main, JSON.stringify(backup.state))) {
            return { ok: false, blocked: true, error: 'تعذر التحقق من الحالة المحفوظة أو نسخة الاسترداد بعد اكتمال الحفظ.' };
          }
          current = backup;
        }
        baseline = current;
      } else {
        const restored = restoreSnapshot(blockedSnapshot);
        if (!restored.ok) {
          return { ok: false, blocked: true, error: 'تعذرت استعادة القيم السابقة والتحقق منها؛ بقي سجل الاسترداد محفوظًا.' };
        }
        baseline = baselineFromSnapshot(blockedSnapshot, lastKnownState || {});
      }

      if (!baseline.valid) {
        return { ok: false, blocked: true, error: 'استُعيدت القيم الخام، لكن تعذر التحقق من وجود حالة سليمة لاستئناف التطبيق.' };
      }

      const markerKey = blockedTransaction.kind === 'import' ? keys.importMarker : keys.saveMarker;
      const snapshotKey = blockedTransaction.kind === 'import' ? keys.preImport : keys.preSave;
      if (!clearTransaction(markerKey, snapshotKey)) {
        return { ok: false, blocked: true, error: 'استُعيدت البيانات، لكن تعذر إغلاق سجل المعاملة الدائم؛ أُبقي التطبيق في وضع الحماية.' };
      }

      lastKnownState = baseline.state;
      persistenceAvailable = true;
      recoveryLocked = false;
      blockedSnapshot = null;
      blockedTransaction = null;
      return { ok: true, recovered: true, state: lastKnownState };
    }

    function blockRecovery(kind, phase, snapshot, notice) {
      persistenceAvailable = false;
      recoveryLocked = true;
      if (snapshot && isStorageSnapshot(snapshot)) blockedSnapshot = snapshot;
      blockedTransaction = { kind, phase, snapshot: blockedSnapshot };
      return { recovered: false, blocked: true, notice };
    }

    function deferInterruptedRecoveryUntilLock(defaults) {
      if (!isLockHeld || isLockHeld()) return null;
      let saveMarker, importMarker;
      try {
        saveMarker = get(keys.saveMarker);
        importMarker = get(keys.importMarker);
      } catch (error) {
        const deferred = blockRecovery('save', 'unknown', null,
          'تعذر فحص سجل المعاملة قبل امتلاك قفل التخزين؛ أُوقف الحفظ دون تعديل البيانات.');
        return { state: normalizeState(defaults), notice: deferred.notice, persistent: false, blocked: true, recovered: false };
      }
      if (saveMarker === null && importMarker === null) return null;

      let kind, phase, snapshotKey, snapshot;
      if (saveMarker !== null && importMarker === null) {
        kind = 'save'; phase = saveMarker; snapshotKey = keys.preSave;
      } else if (importMarker !== null && saveMarker === null) {
        kind = 'import'; phase = 'prepared'; snapshotKey = keys.preImport;
      } else {
        const deferred = blockRecovery('save', 'unknown', null,
          'عُثر على سجلات معاملات متداخلة؛ لم نجرِ استردادًا دون قفل التخزين.');
        return { state: normalizeState(defaults), notice: deferred.notice, persistent: false, blocked: true, recovered: false };
      }
      try {
        const raw = get(snapshotKey);
        snapshot = typeof raw === 'string' && raw.length > 0 ? JSON.parse(raw) : null;
      } catch (_) { snapshot = null; }
      const valid = isStorageSnapshot(snapshot);
      const deferred = blockRecovery(kind, phase, valid ? snapshot : null,
        'توجد معاملة حفظ أو استيراد في نافذة أخرى؛ أُجّل الاسترداد حتى امتلاك القفل المشترك.');
      lastKnownState = normalizeState(defaults);
      return {
        state: lastKnownState,
        notice: deferred.notice,
        persistent: false,
        blocked: true,
        recovered: false
      };
    }

    function recoverInterruptedSave(defaults) {
      const marker = get(keys.saveMarker);
      if (marker === null) return { recovered: false, blocked: false, notice: '' };
      if (marker !== 'prepared' && marker !== 'committed') {
        return blockRecovery('save', 'unknown', null,
          'عُثر على علامة معاملة حفظ غير معروفة؛ أُوقف التطبيق دون تعديل البيانات.');
      }

      let snapshot;
      try {
        const raw = get(keys.preSave);
        if (typeof raw !== 'string' || raw.length === 0) throw new Error('missing save snapshot');
        snapshot = JSON.parse(raw);
      } catch (_) {
        return blockRecovery('save', marker, null,
          'تعذر قراءة سجل الحفظ الدائم؛ لم نكتب فوق البيانات، واحتفظ ببيانات المتصفح.');
      }
      if (!isStorageSnapshot(snapshot)) {
        return blockRecovery('save', marker, null,
          'سجل الحفظ الدائم غير مكتمل؛ أُوقف التطبيق حفاظًا على البيانات.');
      }

      blockedSnapshot = snapshot;
      blockedTransaction = { kind: 'save', phase: marker, snapshot };

      if (marker === 'prepared') {
        const restored = restoreSnapshot(snapshot);
        if (!restored.ok) {
          return blockRecovery('save', marker, snapshot,
            'اكتُشفت عملية حفظ غير مكتملة وتعذر إثبات استعادة الحالة السابقة؛ يمكنك إعادة محاولة الاسترداد دون حذف بيانات المتصفح.');
        }
        const baseline = baselineFromSnapshot(snapshot, defaults);
        if (!baseline.valid) {
          return blockRecovery('save', marker, snapshot,
            'أُعيدت القيم السابقة، لكن تعذر التحقق من صلاحية الحالة؛ بقي التطبيق في وضع الحماية.');
        }
        if (!clearTransaction(keys.saveMarker, keys.preSave)) {
          return blockRecovery('save', marker, snapshot,
            'أُعيدت الحالة السابقة، لكن تعذر إغلاق سجل المعاملة؛ بقي التطبيق في وضع الحماية.');
        }
        lastKnownState = baseline.state;
        persistenceAvailable = true;
        recoveryLocked = false;
        blockedSnapshot = null;
        blockedTransaction = null;
        return { recovered: true, blocked: false, notice: 'اكتُشفت عملية حفظ غير مكتملة بعد إعادة التشغيل، وأُعيدت آخر حالة سابقة سليمة.' };
      }

      // A committed marker means every data write and validation completed before
      // the process stopped. Keep that state and only finish transaction cleanup.
      let committed = parseStored(get(keys.main), defaults);
      if (!committed.valid) {
        const backup = parseStored(get(keys.backup), defaults);
        if (!backup.valid || !put(keys.main, JSON.stringify(backup.state))) {
          return blockRecovery('save', marker, snapshot,
            'سجل المعاملة يشير إلى اكتمال الحفظ، لكن تعذر التحقق من الحالة والنسخة الاحتياطية.');
        }
        committed = backup;
      }
      if (!clearTransaction(keys.saveMarker, keys.preSave)) {
        return blockRecovery('save', marker, snapshot,
          'الحالة المحفوظة سليمة، لكن تعذر إغلاق سجل المعاملة؛ بقي التطبيق في وضع الحماية.');
      }
      lastKnownState = committed.state;
      persistenceAvailable = true;
      recoveryLocked = false;
      blockedSnapshot = null;
      blockedTransaction = null;
      return { recovered: true, blocked: false, notice: 'اكتُشفت عملية حفظ مكتملة انقطع التطبيق قبل إنهاء سجلها؛ تم اعتماد الحالة والتحقق منها.' };
    }

    function recoverInterruptedImport(defaults) {
      const marker = get(keys.importMarker);
      if (marker === null) return { recovered: false, blocked: false, notice: '' };
      if (marker !== '1') {
        return blockRecovery('import', 'prepared', null,
          'عُثر على علامة استيراد غير معروفة؛ لم نجرِ تغييرات تلقائية على البيانات.');
      }
      let snapshot;
      try { snapshot = JSON.parse(get(keys.preImport) || 'null'); }
      catch (_) {
        return blockRecovery('import', 'prepared', null,
          'تعذر استرداد عملية استيراد متوقفة؛ احتفظ بملفات المتصفح ولا تمسح بياناته.');
      }
      if (!isStorageSnapshot(snapshot)) {
        return blockRecovery('import', 'prepared', null,
          'ملف التراجع غير مكتمل؛ لم تُجرَ تغييرات تلقائية على بياناتك.');
      }
      blockedSnapshot = snapshot;
      blockedTransaction = { kind: 'import', phase: 'prepared', snapshot };
      if (!restoreSnapshot(snapshot).ok) {
        return blockRecovery('import', 'prepared', snapshot,
          'فشل التحقق من استرجاع الحالة السابقة؛ بقيت بيانات الاسترداد محفوظة ويمكن إعادة المحاولة.');
      }
      const baseline = baselineFromSnapshot(snapshot, defaults);
      if (!baseline.valid) {
        return blockRecovery('import', 'prepared', snapshot,
          'أُعيدت القيم السابقة، لكن تعذر التحقق من صلاحية الحالة؛ بقي التطبيق في وضع الحماية.');
      }
      if (!clearTransaction(keys.importMarker, keys.preImport)) {
        return blockRecovery('import', 'prepared', snapshot,
          'أُعيدت الحالة السابقة، لكن تعذر إغلاق سجل الاستيراد؛ بقي التطبيق في وضع الحماية.');
      }
      lastKnownState = baseline.state;
      persistenceAvailable = true;
      recoveryLocked = false;
      blockedSnapshot = null;
      blockedTransaction = null;
      return { recovered: true, blocked: false, notice: 'اكتُشفت عملية استيراد غير مكتملة، وأُعيدت الحالة السابقة.' };
    }

    function load(defaultFactory) {
      const defaults = typeof defaultFactory === 'function' ? defaultFactory() : (defaultFactory || {});
      if (blockedSnapshot) {
        return {
          state: lastKnownState || normalizeState(defaults),
          notice: 'الحفظ متوقف بعد تعذر إثبات التراجع؛ استخدم زر إعادة محاولة استرداد البيانات، ولا تمسح بيانات المتصفح.',
          persistent: false,
          blocked: true,
          recovered: false
        };
      }
      try {
        const deferred = deferInterruptedRecoveryUntilLock(defaults);
        if (deferred) return deferred;
        const saveRecovery = recoverInterruptedSave(defaults);
        if (saveRecovery.blocked) {
          lastKnownState = normalizeState(defaults);
          return { state: lastKnownState, notice: saveRecovery.notice, persistent: false, blocked: true, recovered: false };
        }
        const importRecovery = recoverInterruptedImport(defaults);
        if (importRecovery.blocked) {
          lastKnownState = normalizeState(defaults);
          return { state: lastKnownState, notice: importRecovery.notice, persistent: false, blocked: true, recovered: false };
        }

        const mayRepairStorage = !isLockHeld || isLockHeld();
        let raw = get(keys.main);
        let checked = raw === null ? { valid: false, error: 'missing' } : parseStored(raw, defaults);
        const notices = [saveRecovery.notice, importRecovery.notice].filter(Boolean);
        let notice = notices.join(' ');
        let recovered = saveRecovery.recovered || importRecovery.recovered;
        let source = 'main';

        if (!checked.valid && raw !== null) {
          if (mayRepairStorage) {
            // Preserve each distinct corrupt byte sequence. Never overwrite an
            // earlier diagnostic snapshot; if both archive slots are occupied,
            // leave the live primary untouched and require manual intervention.
            let archived = false;
            try {
              const first = get(keys.corrupt);
              const second = get(keys.corruptArchive);
              if (first === null) archived = put(keys.corrupt, raw);
              else if (first === raw || second === raw) archived = true;
              else if (second === null) archived = put(keys.corruptArchive, raw);
            } catch (_) {
              archived = false;
            }
            if (!archived) {
              corruptArchiveConflict = true;
              lastKnownState = normalizeState(defaults);
              persistenceAvailable = false;
              return {
                state: lastKnownState,
                notice: 'عُثر على ملف رئيسي تالف، لكن أرشيفَي الفساد محفوظان مسبقًا أو تعذر التحقق من حفظ نسخة جديدة. لم نغيّر الملف الرئيسي أو الأرشيف؛ احتفظ ببيانات المتصفح ولا تستورد نسخة فوقها قبل نسخها يدويًا.',
                persistent: false,
                blocked: false,
                recovered: false,
                corrupt: true,
                corruptArchiveConflict: true
              };
            }
          }
          const backupRaw = get(keys.backup);
          const backup = parseStored(backupRaw, defaults);
          if (backup.valid) {
            const backupSerialized = JSON.stringify(backup.state);
            if (mayRepairStorage && !put(keys.main, backupSerialized)) throw new Error('backup read-back failed');
            checked = backup; raw = backupSerialized;
            notice = mayRepairStorage
              ? 'تعذّر التحقق من الحفظ الأساسي؛ استُعيدت آخر نسخة سليمة.'
              : 'تعذّر التحقق من الحفظ الأساسي؛ عُرضت نسخة الاسترداد للقراءة فقط حتى تأمين قفل التخزين.';
            recovered = true; source = 'recovery';
          } else {
            lastKnownState = normalizeState(defaults);
            persistenceAvailable = false;
            return { state: lastKnownState, notice: 'تعذرت قراءة البيانات المحفوظة ولم توجد نسخة سليمة قابلة للاستعادة. احتفظ ببيانات المتصفح؛ لم نحذف الملف المتضرر.', persistent: false, blocked: false, recovered: false, corrupt: true };
          }
        } else if (raw === null) {
          const backupRaw = get(keys.backup);
          const backup = parseStored(backupRaw, defaults);
          if (backup.valid) {
            if (mayRepairStorage && !put(keys.main, JSON.stringify(backup.state))) throw new Error('backup restore read-back failed');
            checked = backup;
            notice = mayRepairStorage
              ? 'أُعيدت بياناتك من نسخة الاسترداد المحلية.'
              : 'عُرضت نسخة الاسترداد للقراءة فقط حتى تأمين قفل التخزين.';
            recovered = true; source = 'recovery';
          } else {
            checked = validateState(defaults, defaults); source = 'defaults';
          }
        }

        const finalState = checked.state || normalizeState(defaults);
        lastKnownState = finalState;
        persistenceAvailable = true;
        if (checked.migrated && source === 'main') {
          if (!mayRepairStorage) {
            notice = 'قُرئت بيانات الإصدار السابق؛ سيُثبّت الترحيل بعد تأمين قفل التخزين المشترك.';
          } else {
            const migration = save(finalState);
            if (!migration.ok) notice = 'تمت قراءة بيانات الإصدار السابق، لكن تعذّر تثبيت ترحيلها الآمن. لم يُعلن الحفظ مكتملًا.';
            else if (!notice) notice = 'تم تحديث بنية البيانات مع الإبقاء على تقدمك السابق.';
          }
        }
        return { state: finalState, notice, persistent: persistenceAvailable, blocked: false, recovered, source };
      } catch (error) {
        persistenceAvailable = false;
        lastKnownState = normalizeState(defaults);
        return { state: lastKnownState, notice: 'تعذر الوصول إلى التخزين المحلي أو إتمام الاسترداد؛ أوقفنا الكتابة حمايةً للبيانات.', persistent: false, blocked: true, error: error.message };
      }
    }

    function save(input) {
      if (isLockHeld && !isLockHeld()) {
        return {
          ok: false, error: 'A shared storage lock is required before writing application state.',
          state: lastKnownState, rolledBack: true, blocked: false, status: 'storage_lock_required'
        };
      }
      if (!persistenceAvailable || recoveryLocked || blockedSnapshot) {
        return {
          ok: false,
          error: 'Persistence is blocked because a prior rollback or recovery could not be verified.',
          state: lastKnownState,
          rolledBack: false,
          blocked: true
        };
      }
      let next;
      try { next = normalizeState(input); }
      catch (error) { return { ok: false, error: 'validation: ' + error.message, state: lastKnownState, rolledBack: true }; }

      let snapshot = null;
      let transactionStarted = false;
      let markerState = null;
      try {
        snapshot = { main: get(keys.main), backup: get(keys.backup) };
        const snapshotText = JSON.stringify(snapshot);
        if (!put(keys.preSave, snapshotText)) throw new Error('durable save snapshot read-back failed');
        if (!put(keys.saveMarker, 'prepared')) throw new Error('save transaction marker read-back failed');
        transactionStarted = true;

        if (snapshot.main !== null) {
          const oldCheck = parseStored(snapshot.main);
          if (oldCheck.valid && !put(keys.backup, snapshot.main)) throw new Error('backup read-back failed');
        }
        const serialized = JSON.stringify(next);
        if (!put(keys.main, serialized)) throw new Error('main read-back mismatch');
        const verified = parseStored(get(keys.main));
        if (!verified.valid) throw new Error('saved state failed validation');

        // The committed marker is the durable decision point. A crash before it
        // rolls back; a crash after it keeps the fully verified new state.
        let committed = false;
        try { committed = put(keys.saveMarker, 'committed'); }
        catch (_) {
          try { committed = get(keys.saveMarker) === 'committed'; } catch (_) { committed = false; }
        }
        if (!committed) throw new Error('save commit marker could not be verified');

        lastKnownState = verified.state;
        persistenceAvailable = true;
        recoveryLocked = false;
        blockedSnapshot = null;
        blockedTransaction = null;
        // Cleanup is best-effort after the durable commit decision. If interrupted,
        // load() recognizes "committed" and safely finishes cleanup.
        // Remove the snapshot only after the marker is confirmed absent.
        clearTransaction(keys.saveMarker, keys.preSave);
        return { ok: true, state: lastKnownState, rolledBack: false };
      } catch (error) {
        let markerReadable = true;
        try { markerState = get(keys.saveMarker); } catch (_) { markerReadable = false; }
        if (markerState === 'committed') {
          const current = parseStored(get(keys.main));
          if (current.valid) {
            lastKnownState = current.state;
            persistenceAvailable = true;
            recoveryLocked = false;
            blockedSnapshot = null;
            blockedTransaction = null;
            // Keep the snapshot if marker cleanup cannot be confirmed.
            clearTransaction(keys.saveMarker, keys.preSave);
            return { ok: true, state: lastKnownState, rolledBack: false, committedAfterReadback: true };
          }
        }

        const started = transactionStarted || markerState === 'prepared' || !markerReadable;
        const rollback = started && snapshot
          ? restoreSnapshot(snapshot)
          : (markerReadable && markerState === null && snapshot
              ? { ok: true, mainVerified: true, backupVerified: true }
              : { ok: false, mainVerified: false, backupVerified: false });

        let markerCleared = !started;
        if (rollback.ok && started) {
          markerCleared = clearTransaction(keys.saveMarker, keys.preSave);
        } else if (rollback.ok && snapshot) {
          try { remove(keys.preSave); } catch (_) { /* harmless orphan without marker */ }
        }
        const rollbackComplete = rollback.ok && markerCleared;
        if (!rollbackComplete) {
          persistenceAvailable = false;
          recoveryLocked = true;
          if (snapshot) {
            blockedSnapshot = snapshot;
            blockedTransaction = { kind: 'save', phase: 'prepared', snapshot };
          }
        } else {
          persistenceAvailable = true;
          recoveryLocked = false;
          blockedSnapshot = null;
          blockedTransaction = null;
        }
        return {
          ok: false,
          error: error.message,
          state: lastKnownState,
          rolledBack: rollbackComplete,
          rollbackVerified: rollbackComplete,
          rollbackDetails: { main: rollback.mainVerified, backup: rollback.backupVerified, marker: markerCleared },
          status: rollbackComplete ? 'save_failed_rolled_back' : 'save_failed_rollback_unverified',
          blocked: !rollbackComplete
        };
      }
    }

    function importState(input) {
      if (isLockHeld && !isLockHeld()) {
        return {
          ok: false, error: 'A shared storage lock is required before importing application state.',
          rolledBack: true, blocked: false, status: 'storage_lock_required'
        };
      }
      if (corruptArchiveConflict) {
        return {
          ok: false,
          error: 'Import is blocked because the current corrupt state could not be preserved without replacing an earlier corrupt archive.',
          rolledBack: false,
          blocked: true,
          status: 'corrupt_archive_conflict'
        };
      }
      if (recoveryLocked || blockedSnapshot) {
        return {
          ok: false,
          error: 'Import is blocked because a previous rollback or recovery could not be verified. Use the explicit recovery path first.',
          rolledBack: false,
          blocked: true,
          status: 'persistence_blocked'
        };
      }
      let next;
      try { next = normalizeState(input); }
      catch (error) { return { ok: false, error: 'validation: ' + error.message, rolledBack: true }; }

      let snapshot;
      try {
        snapshot = { main: get(keys.main), backup: get(keys.backup) };
        const snapshotText = JSON.stringify(snapshot);
        if (!put(keys.preImport, snapshotText)) throw new Error('rollback snapshot read-back failed');
        if (!put(keys.importMarker, '1')) throw new Error('import marker read-back failed');
        if (!put(keys.main, JSON.stringify(next))) throw new Error('imported state read-back mismatch');
        const checked = parseStored(get(keys.main));
        if (!checked.valid) throw new Error('imported state failed validation');
        if (snapshot.main !== null) {
          const old = parseStored(snapshot.main);
          if (old.valid && !put(keys.backup, snapshot.main)) throw new Error('previous state backup read-back failed');
        }
        if (!remove(keys.importMarker)) throw new Error('could not close import transaction');
        try { remove(keys.preImport); } catch (_) { /* harmless orphan snapshot */ }
        lastKnownState = checked.state;
        persistenceAvailable = true;
        blockedSnapshot = null;
        blockedTransaction = null;
        recoveryLocked = false;
        return { ok: true, state: checked.state, rolledBack: false };
      } catch (error) {
        const rollback = snapshot
          ? restoreSnapshot(snapshot)
          : { ok: false, mainVerified: false, backupVerified: false };
        let markerCleared = false;
        if (rollback.ok) markerCleared = clearTransaction(keys.importMarker, keys.preImport);
        const rollbackComplete = rollback.ok && markerCleared;
        if (rollbackComplete) {
          const baseline = baselineFromSnapshot(snapshot, lastKnownState || {});
          if (baseline.valid) lastKnownState = baseline.state;
          persistenceAvailable = true;
          recoveryLocked = false;
          blockedSnapshot = null;
          blockedTransaction = null;
        } else {
          persistenceAvailable = false;
          recoveryLocked = true;
          if (snapshot) {
            blockedSnapshot = snapshot;
            blockedTransaction = { kind: 'import', phase: 'prepared', snapshot };
          }
        }
        return {
          ok: false,
          error: error.message,
          rolledBack: rollbackComplete,
          rollbackVerified: rollbackComplete,
          rollbackDetails: { main: rollback.mainVerified, backup: rollback.backupVerified, marker: markerCleared },
          blocked: !rollbackComplete,
          status: rollbackComplete ? 'import_failed_rolled_back' : 'import_failed_rollback_unverified'
        };
      }
    }

    function getStatus() {
      return {
        persistent: persistenceAvailable,
        blocked: recoveryLocked || !!blockedSnapshot || !persistenceAvailable || corruptArchiveConflict,
        recoverable: !!blockedSnapshot && !!blockedTransaction,
        keys: Object.assign({}, keys)
      };
    }

    return Object.freeze({ load, save, importState, recoverPersistence, getStatus, keys: Object.assign({}, keys) });
  }

  return Object.freeze({
    SCHEMA_VERSION,
    BACKUP_FORMAT_VERSION,
    MAX_BACKUP_FILE_BYTES,
    DEFAULT_KEYS,
    WirdValidationError,
    isDateKey,
    isTime,
    createQuranPlan,
    getQuranSummary,
    normalizeState,
    normalizeMuhasabah,
    validateState,
    createBackup,
    validateBackup,
    createStore
  });
});
