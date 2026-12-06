/* Independent UI and local progress for the Ihya awrad module.
 * This module deliberately does not read or write Muhasabah state.
 */
(function (root) {
  'use strict';

  const secureStorage = window.WirdSecureStorage;
  const secureBackend = secureStorage.storage;
  const STORAGE_KEY = 'wird.ihya-awrad.progress.v1';
  const VERSION = 1;
  const MAX_COUNT = 100000;
  const MAX_DAY_RECORDS = 10000;
  // 8 MiB bounds browser memory/localStorage use while accommodating the full
  // 10,000-day schema. Export and import enforce this same actual-byte limit.
  const MAX_PROGRESS_FILE_BYTES = 8 * 1024 * 1024;
  const PRE_IMPORT_KEY = 'wird.ihya-awrad.preImport.v1';
  const TXN_SNAPSHOT_KEY = 'wird.ihya-awrad.transactionSnapshot.v1';
  const TXN_MARKER_KEY = 'wird.ihya-awrad.transactionInProgress.v1';
  const STORAGE_LOCK_NAME = 'wird-storage-coordinator-v1';
  let memoryState = { version: VERSION, days: Object.create(null) };
  let storageAvailable = true;
  let persistenceBlocked = false;
  let recoveryPending = false;
  let initialized = false;

  function dateKey(date) {
    const d = date || new Date();
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0')
    ].join('-');
  }

  function escapeHTML(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char];
    });
  }

  function allowedWirdIds() {
    return new Set(
      window.IhyaAwradCore.getDayWirds()
        .concat(window.IhyaAwradCore.getNightWirds(), [window.IhyaAwradCore.getSleepWird()])
        .map(function (item) { return item.id; })
    );
  }

  function allowedWordIds() {
    return new Set(window.IhyaAwradCore.getRepeatedWords().map(function (item) { return item.id; }));
  }

  function allowedFajrIds() {
    return new Set(window.IhyaAwradCore.getFirstWirdSpecificRoutine().map(function (item) { return item.id; }));
  }

  function isValidDateKey(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
    const parsed = new Date(key + 'T00:00:00.000Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === key;
  }

  function normalizeState(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || input.version !== VERSION ||
        !input.days || typeof input.days !== 'object' || Array.isArray(input.days)) {
      throw new Error('صيغة ملف تقدم أوراد الإحياء غير صحيحة.');
    }

    const keys = Object.keys(input.days);
    if (keys.length > MAX_DAY_RECORDS) throw new Error('يحتوي الملف على أكثر من 10000 سجل يومي؛ لم تُحذف أي سجلات.');
    const today = dateKey();
    if (keys.some(function (key) { return !isValidDateKey(key) || key > today; })) {
      throw new Error('يحتوي الملف على تاريخ غير صحيح أو سجل إنجاز بتاريخ مستقبلي.');
    }

    const validWirds = allowedWirdIds();
    const validWords = allowedWordIds();
    const validFajr = allowedFajrIds();
    const days = Object.create(null);
    const retainedKeys = keys.sort();

    retainedKeys.forEach(function (key) {
      const raw = input.days[key];
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('بنية سجل اليوم غير صحيحة: ' + key);
      }

      if (raw.completed !== undefined && !Array.isArray(raw.completed)) {
        throw new Error('قائمة الإنجاز غير صحيحة: ' + key);
      }
      const completedInput = raw.completed || [];
      const completed = [];
      completedInput.forEach(function (id) {
        if (typeof id !== 'string' || !validWirds.has(id)) {
          throw new Error('معرّف ورد غير معروف في سجل اليوم: ' + key);
        }
        if (!completed.includes(id)) completed.push(id);
      });

      function cleanCounts(source, allowed, label) {
        const result = Object.create(null);
        if (source === undefined || source === null) return result;
        if (typeof source !== 'object' || Array.isArray(source)) {
          throw new Error('بنية العدّاد غير صحيحة (' + label + '): ' + key);
        }
        Object.keys(source).forEach(function (id) {
          const value = source[id];
          if (!allowed.has(id) || !Number.isSafeInteger(value) || value < 0 || value > MAX_COUNT) {
            throw new Error('قيمة عدّاد غير صحيحة (' + label + '): ' + key);
          }
          result[id] = value;
        });
        return result;
      }

      days[key] = {
        completed: completed,
        wordCounts: cleanCounts(raw.wordCounts, validWords, 'wordCounts'),
        fajrCounts: cleanCounts(raw.fajrCounts, validFajr, 'fajrCounts')
      };
    });

    return { version: VERSION, days: days };
  }
  function loadState() {
    try {
      const storage = secureBackend;
      const markerBefore = storage.getItem(TXN_MARKER_KEY);
      if (markerBefore !== null) {
        storageAvailable = false;
        persistenceBlocked = true;
        recoveryPending = true;
        memoryState = { version: VERSION, days: Object.create(null) };
        setStatus('اكتُشفت معاملة حفظ للإحياء لم تُغلق؛ لم نعدّل بياناتها. ستُعاد محاولة الاسترداد بعد التأكد من خلو قفل التخزين.');
        updateRecoveryButton();
        return;
      }

      const raw = storage.getItem(STORAGE_KEY);
      const markerAfter = storage.getItem(TXN_MARKER_KEY);
      if (markerAfter !== null) {
        storageAvailable = false;
        persistenceBlocked = true;
        recoveryPending = true;
        memoryState = { version: VERSION, days: Object.create(null) };
        setStatus('تغير سجل معاملات الإحياء أثناء القراءة؛ أوقفنا التعديل حتى إعادة التحقق.');
        updateRecoveryButton();
        return;
      }

      if (raw === null) {
        memoryState = { version: VERSION, days: Object.create(null) };
        storageAvailable = true;
        persistenceBlocked = false;
        recoveryPending = false;
        return;
      }
      if (typeof raw !== 'string' || raw.length === 0) {
        throw new Error('قيمة التخزين فارغة وليست حالة أول تشغيل.');
      }
      memoryState = normalizeState(JSON.parse(raw));
      storageAvailable = true;
      persistenceBlocked = false;
      recoveryPending = false;
    } catch (error) {
      storageAvailable = false;
      persistenceBlocked = true;
      recoveryPending = false;
      memoryState = { version: VERSION, days: Object.create(null) };
      setStatus('تعذر قراءة تقدم الإحياء المحفوظ؛ أُوقف الحفظ والاستيراد والتصدير حتى لا تُستبدل البيانات غير المقروءة.');
      updateRecoveryButton();
    }
  }

  function statesEqual(left, right) {
    return JSON.stringify(normalizeState(left)) === JSON.stringify(normalizeState(right));
  }

  function readStoredProgress() {
    const raw = secureBackend.getItem(STORAGE_KEY);
    if (raw === null) return { raw: null, state: { version: VERSION, days: Object.create(null) } };
    if (typeof raw !== 'string' || raw.length === 0) throw new Error('بيانات تقدم الإحياء فارغة أو تالفة.');
    return { raw: raw, state: normalizeState(JSON.parse(raw)) };
  }

  function readVerifiedCurrentProgress() {
    const saved = readStoredProgress();
    if (!statesEqual(saved.state, memoryState)) {
      throw new Error('تغير تقدم الإحياء في نافذة أخرى؛ حدّثنا الحالة ولم نكتب فوق التعديل الآخر.');
    }
    return saved;
  }

  function readPreviousImportSnapshot() {
    const raw = secureBackend.getItem(PRE_IMPORT_KEY);
    if (raw === null) return null;
    if (raw.length === 0) throw new Error('نسخة ما قبل الاستيراد فارغة ولا يمكن التحقق منها.');
    const snapshot = JSON.parse(raw);
    if (!snapshot || snapshot.app !== 'wird-ihya-awrad-pre-import' || snapshot.version !== 1 ||
        !(snapshot.previousRaw === null || typeof snapshot.previousRaw === 'string')) {
      throw new Error('بنية نسخة ما قبل الاستيراد غير صحيحة.');
    }
    const previousState = normalizeState(snapshot.previousProgress);
    if (snapshot.previousRaw === null) {
      if (Object.keys(previousState.days).length !== 0) {
        throw new Error('نسخة ما قبل الاستيراد لا تطابق غياب مفتاح التخزين.');
      }
    } else {
      if (snapshot.previousRaw.length === 0) throw new Error('الحالة السابقة فارغة وغير قابلة للتحقق.');
      const parsedPrevious = normalizeState(JSON.parse(snapshot.previousRaw));
      if (!statesEqual(parsedPrevious, previousState)) {
        throw new Error('فشل مطابقة نسخة التراجع المستقلة مع بياناتها الأصلية.');
      }
    }
    return { raw: raw, snapshot: snapshot, previousState: previousState };
  }

  function writeRawVerified(storage, key, raw) {
    try {
      if (raw === null) storage.removeItem(key);
      else storage.setItem(key, raw);
    } catch (_) {
      // A throwing write may still have succeeded; the read-back is authoritative.
    }
    try { return storage.getItem(key) === raw; }
    catch (_) { return false; }
  }

  function parseJournalSnapshot(raw) {
    if (typeof raw !== 'string' || raw.length === 0) throw new Error('سجل المعاملة الدائم مفقود أو فارغ.');
    const snapshot = JSON.parse(raw);
    if (!snapshot || snapshot.app !== 'wird-ihya-awrad-transaction' || snapshot.version !== 1 ||
        !['save', 'import', 'rollback'].includes(snapshot.kind) ||
        !(snapshot.previousProgressRaw === null || typeof snapshot.previousProgressRaw === 'string') ||
        !(snapshot.previousImportRaw === null || typeof snapshot.previousImportRaw === 'string') ||
        !(snapshot.nextProgressRaw === null || typeof snapshot.nextProgressRaw === 'string') ||
        !(snapshot.nextImportRaw === null || typeof snapshot.nextImportRaw === 'string')) {
      throw new Error('بنية سجل المعاملة الدائم غير صحيحة.');
    }
    const previousProgress = normalizeState(snapshot.previousProgress);
    const previousParsed = snapshot.previousProgressRaw === null
      ? { version: VERSION, days: Object.create(null) }
      : normalizeState(JSON.parse(snapshot.previousProgressRaw));
    if (!statesEqual(previousParsed, previousProgress)) {
      throw new Error('بيانات الحالة السابقة في سجل المعاملة لا تطابق نسختها الخام.');
    }
    return { snapshot, previousProgress };
  }

  function clearTransactionJournal(storage) {
    if (!writeRawVerified(storage, TXN_MARKER_KEY, null)) return false;
    // An orphan snapshot without a marker is inert and safe to clean up later.
    try { storage.removeItem(TXN_SNAPSHOT_KEY); } catch (_) { /* harmless orphan */ }
    return true;
  }

  function restoreTransactionSnapshot(storage, snapshot) {
    const progressRestored = writeRawVerified(storage, STORAGE_KEY, snapshot.previousProgressRaw);
    const importRestored = writeRawVerified(storage, PRE_IMPORT_KEY, snapshot.previousImportRaw);
    return progressRestored && importRestored;
  }

  function recoverInterruptedTransaction() {
    const storage = secureBackend;
    const marker = storage.getItem(TXN_MARKER_KEY);
    if (marker === null) {
      recoveryPending = false;
      return { ok: true, recovered: false };
    }
    if (marker !== 'prepared' && marker !== 'committed') {
      persistenceBlocked = true;
      storageAvailable = false;
      recoveryPending = true;
      return { ok: false, error: 'علامة معاملة الإحياء غير معروفة؛ لم نغيّر البيانات.' };
    }

    let parsed;
    try {
      parsed = parseJournalSnapshot(storage.getItem(TXN_SNAPSHOT_KEY));
    } catch (error) {
      persistenceBlocked = true;
      storageAvailable = false;
      recoveryPending = true;
      return { ok: false, error: 'سجل المعاملة الدائم غير قابل للقراءة أو غير صحيح؛ احتفظ ببيانات المتصفح ولا تمسحها.' };
    }
    const snapshot = parsed.snapshot;
    let chosenState = null;
    let restoredPrevious = false;

    if (marker === 'prepared') {
      if (!restoreTransactionSnapshot(storage, snapshot)) {
        persistenceBlocked = true;
        storageAvailable = false;
        recoveryPending = true;
        return { ok: false, error: 'تعذر التحقق من استعادة التقدم السابق ونسخة الاستيراد السابقة.' };
      }
      chosenState = parsed.previousProgress;
      restoredPrevious = true;
    } else {
      try {
        const actualProgressRaw = storage.getItem(STORAGE_KEY);
        const actualImportRaw = storage.getItem(PRE_IMPORT_KEY);
        const nextProgress = snapshot.nextProgressRaw === null
          ? { version: VERSION, days: Object.create(null) }
          : normalizeState(JSON.parse(snapshot.nextProgressRaw));
        if (actualProgressRaw === snapshot.nextProgressRaw &&
            actualImportRaw === snapshot.nextImportRaw) {
          chosenState = nextProgress;
        } else {
          if (!restoreTransactionSnapshot(storage, snapshot)) {
            throw new Error('فشل التحقق من الحالة الجديدة وتعذر كذلك استعادة الحالة السابقة.');
          }
          chosenState = parsed.previousProgress;
          restoredPrevious = true;
        }
      } catch (error) {
        // A committed marker is not permission to accept invalid or partially
        // written data. Prefer the exact verified pre-transaction snapshot.
        if (!restoreTransactionSnapshot(storage, snapshot)) {
          persistenceBlocked = true;
          storageAvailable = false;
          recoveryPending = true;
          return { ok: false, error: 'تعذر التحقق من الحالة المكتملة وتعذرت استعادة الحالة السابقة: ' + error.message };
        }
        chosenState = parsed.previousProgress;
        restoredPrevious = true;
      }
    }

    if (!clearTransactionJournal(storage)) {
      persistenceBlocked = true;
      storageAvailable = false;
      recoveryPending = true;
      return { ok: false, error: 'تم التحقق من الحالة، لكن تعذر إغلاق سجل المعاملة؛ بقيت الكتابة محظورة.' };
    }

    memoryState = chosenState;
    persistenceBlocked = false;
    storageAvailable = true;
    recoveryPending = false;
    return { ok: true, recovered: true, restoredPrevious };
  }

  function withStorageLock(callback, ifAvailable, skipProgressRefresh) {
    const locks = window.navigator && window.navigator.locks;
    if (!locks || typeof locks.request !== 'function') {
      setStatus('لا يوفر هذا المتصفح قفلًا مشتركًا بين النوافذ؛ عُطّلت تعديلات تقدم الإحياء لمنع الكتابة المتعارضة.');
      return Promise.resolve(false);
    }
    return locks.request(
      STORAGE_LOCK_NAME,
      { mode: 'exclusive', ifAvailable: ifAvailable === true },
      async function (lock) {
        if (!lock) {
          setStatus('تجري عملية حفظ في نافذة أخرى؛ لم ننفذ هذا التعديل. أعد المحاولة بعد انتهائها.');
          return false;
        }
        const refreshed = await secureStorage.reload();
        if (!refreshed) {
          setStatus('تعذر إعادة قراءة الخزنة المشفرة داخل القفل؛ لم ننفذ التغيير.');
          return false;
        }
        if (skipProgressRefresh !== true && secureBackend.getItem(TXN_MARKER_KEY) === null && !persistenceBlocked) {
          try { memoryState = readStoredProgress().state; }
          catch (error) {
            persistenceBlocked = true;
            storageAvailable = false;
            setStatus('تعذر إعادة قراءة تقدم الإحياء المحفوظ قبل التعديل: ' + error.message);
            updateRecoveryButton();
            return false;
          }
        }
        const result = await callback();
        const durable = await secureStorage.flush();
        if (!durable) {
          try { loadState(); render(); } catch (_) {}
          setStatus('تعذر تثبيت تقدم الإحياء في الخزنة المشفرة؛ عُرضت آخر حالة مؤكدة وأُوقف الحفظ حتى إعادة التحقق.');
          updateRecoveryButton();
          return false;
        }
        return result;
      }
    ).catch(function (error) {
      setStatus('تعذر تأمين الكتابة بين النوافذ أو تثبيت التغيير المشفر: ' + (error && error.message ? error.message : 'خطأ غير معروف'));
      return false;
    });
  }

  async function retryRecovery(ifAvailable) {
    let markerPresent = false;
    try { markerPresent = secureBackend.getItem(TXN_MARKER_KEY) !== null; } catch (_) {}
    if (!recoveryPending && !markerPresent) return false;
    recoveryPending = markerPresent || recoveryPending;
    return withStorageLock(function () {
      const result = recoverInterruptedTransaction();
      if (!result.ok) {
        setStatus('تعذرت إعادة محاولة استرداد تقدم الإحياء: ' + result.error);
        updateRecoveryButton();
        return false;
      }
      loadState();
      render();
      setStatus(result.recovered
        ? (result.restoredPrevious
          ? 'استُعيدت الحالة السابقة بعد انقطاع المعاملة والتحقق من البيانات.'
          : 'اكتملت معاملة الإحياء والتحقق من بياناتها بعد إعادة التشغيل.')
        : 'لا توجد معاملة متوقفة؛ قُرئت الحالة المحفوظة.');
      updateRecoveryButton();
      return true;
    }, ifAvailable);
  }

  function ensureRecoveredUnderLock() {
    let marker;
    try { marker = secureBackend.getItem(TXN_MARKER_KEY); }
    catch (error) {
      persistenceBlocked = true;
      storageAvailable = false;
      recoveryPending = true;
      setStatus('تعذر قراءة سجل معاملات الإحياء؛ لم ننفذ أي تعديل.');
      updateRecoveryButton();
      return false;
    }
    if (marker === null) return !persistenceBlocked;
    const result = recoverInterruptedTransaction();
    if (!result.ok) {
      setStatus('توجد معاملة سابقة غير محسومة؛ لم ننفذ العملية الجديدة. ' + result.error);
      updateRecoveryButton();
      return false;
    }
    if (result.recovered) render();
    return true;
  }

  function runJournaledTransaction(kind, nextProgressRaw, nextImportRaw) {
    if (!ensureRecoveredUnderLock()) return false;
    if (persistenceBlocked) {
      setStatus('الحفظ والاستيراد متوقفان حفاظًا على بيانات سابقة تعذرت قراءتها أو استعادتها.');
      return false;
    }
    const storage = secureBackend;
    let current;
    let previousImportRaw;
    try {
      current = readStoredProgress();
      previousImportRaw = storage.getItem(PRE_IMPORT_KEY);
    } catch (error) {
      persistenceBlocked = true;
      storageAvailable = false;
      setStatus('تعذر قراءة الحالة قبل المعاملة؛ لم نكتب فوق بياناتك. ' + error.message);
      return false;
    }

    const desiredImportRaw = nextImportRaw === undefined ? previousImportRaw : nextImportRaw;
    const nextState = nextProgressRaw === null
      ? { version: VERSION, days: Object.create(null) }
      : (function () {
          try { return normalizeState(JSON.parse(nextProgressRaw)); }
          catch (error) { throw new Error('الحالة المراد حفظها غير صالحة: ' + error.message); }
        })();
    const snapshot = {
      app: 'wird-ihya-awrad-transaction',
      version: 1,
      kind,
      createdAt: new Date().toISOString(),
      previousProgressRaw: current.raw,
      previousImportRaw,
      previousProgress: current.state,
      nextProgressRaw,
      nextImportRaw: desiredImportRaw
    };
    const snapshotText = JSON.stringify(snapshot);

    if (!writeRawVerified(storage, TXN_SNAPSHOT_KEY, snapshotText)) {
      setStatus('تعذر تثبيت سجل الاسترداد الدائم؛ لم نبدأ تغيير تقدم الإحياء.');
      return false;
    }
    if (!writeRawVerified(storage, TXN_MARKER_KEY, 'prepared')) {
      const marker = (function () { try { return storage.getItem(TXN_MARKER_KEY); } catch (_) { return 'unreadable'; } })();
      if (marker !== 'prepared') {
        persistenceBlocked = marker !== null && marker !== 'unreadable';
        recoveryPending = persistenceBlocked;
        storageAvailable = !persistenceBlocked;
        setStatus('تعذر تأكيد بدء معاملة الحفظ؛ لم نعتمد التعديل.');
        return false;
      }
    }

    try {
      if (nextImportRaw !== undefined &&
          !writeRawVerified(storage, PRE_IMPORT_KEY, nextImportRaw)) {
        throw new Error('تعذر تثبيت نسخة ما قبل الاستيراد والتحقق منها.');
      }
      if (!writeRawVerified(storage, STORAGE_KEY, nextProgressRaw)) {
        throw new Error('تعذر تثبيت تقدم الإحياء والتحقق من مطابقته.');
      }
      const storedProgress = readStoredProgress();
      if (!statesEqual(storedProgress.state, nextState)) {
        throw new Error('فشل التحقق الكامل من بيانات تقدم الإحياء بعد الكتابة.');
      }
      if (storage.getItem(PRE_IMPORT_KEY) !== desiredImportRaw) {
        throw new Error('فشل التحقق من نسخة ما قبل الاستيراد بعد الكتابة.');
      }
      if (!writeRawVerified(storage, TXN_MARKER_KEY, 'committed') &&
          storage.getItem(TXN_MARKER_KEY) !== 'committed') {
        throw new Error('تعذر تثبيت علامة اكتمال المعاملة.');
      }
    } catch (error) {
      const restored = restoreTransactionSnapshot(storage, snapshot);
      const closed = restored && clearTransactionJournal(storage);
      if (closed) {
        memoryState = current.state;
        storageAvailable = true;
        persistenceBlocked = false;
        recoveryPending = false;
        setStatus('تعذر تثبيت التغيير؛ أُعيدت الحالة السابقة ونسخة التراجع والتحقق منهما.');
      } else {
        storageAvailable = false;
        persistenceBlocked = true;
        recoveryPending = true;
        setStatus('تعذر تثبيت التغيير ولم يمكن إثبات استعادة الحالة السابقة؛ أُوقف الحفظ والاستيراد. أعد محاولة الاسترداد ولا تمسح بيانات المتصفح.');
      }
      updateRecoveryButton();
      return false;
    }

    memoryState = nextState;
    storageAvailable = true;
    persistenceBlocked = false;
    recoveryPending = false;
    if (!clearTransactionJournal(storage)) {
      // The committed marker is intentionally retained; next startup completes cleanup.
      recoveryPending = true;
      setStatus('حُفظ التقدم وتحققنا منه؛ بقي سجل المعاملة المكتملة لإغلاقه لاحقًا.');
    }
    updateRecoveryButton();
    return true;
  }

  function rollbackImportedProgress() {
    if (persistenceBlocked) {
      setStatus('التراجع متوقف لأن سلامة التخزين لم تعد مؤكدة؛ احتفظ ببيانات المتصفح ولا تمسحها.');
      return Promise.resolve(false);
    }
    if (!window.confirm('سيُستبدل التقدم الحالي بالنسخة التي سبقت آخر استيراد، وستفقد أي تعديلات أُجريت بعده. هل تتابع؟')) {
      setStatus('أُلغي التراجع؛ لم تتغير البيانات.');
      return Promise.resolve(false);
    }
    return withStorageLock(function () {
      if (!ensureRecoveredUnderLock()) return false;
      let current, previous;
      try {
        current = readStoredProgress();
        previous = readPreviousImportSnapshot();
        if (!previous) throw new Error('لا توجد نسخة سابقة محفوظة لآخر استيراد.');
      } catch (error) {
        setStatus('تعذر التراجع: ' + error.message);
        return false;
      }
      memoryState = current.state;
      const ok = runJournaledTransaction('rollback', previous.snapshot.previousRaw, null);
      if (ok) {
        render();
        setStatus('أُعيدت نسخة التقدم السابقة كاملة وتحققنا منها بعد الحفظ.');
      }
      return ok;
    });
  }

  function updateRollbackButton() {
    const button = document.getElementById('ihyaRollbackImport');
    if (!button) return;
    if (persistenceBlocked) {
      button.hidden = true;
      return;
    }
    try { button.hidden = !readPreviousImportSnapshot(); }
    catch (_) { button.hidden = true; }
  }

  function updateRecoveryButton() {
    const button = document.getElementById('ihyaRetryRecovery');
    if (button) button.hidden = !recoveryPending;
  }

  async function persistCandidate(candidate) {
    const normalized = normalizeState(candidate);
    const ok = runJournaledTransaction('save', JSON.stringify(normalized), undefined);
    return ok ? normalized : null;
  }

  async function commitState(mutator) {
    return withStorageLock(function () {
      if (!ensureRecoveredUnderLock()) return false;
      if (persistenceBlocked) {
        storageAvailable = false;
        setStatus('الحفظ والاستيراد متوقفان حتى التحقق من سلامة البيانات السابقة.');
        return false;
      }
      let current, candidate;
      try {
        current = readStoredProgress();
        if (!statesEqual(current.state, memoryState)) {
          memoryState = current.state;
          render();
          setStatus('تغير تقدم الإحياء في نافذة أخرى؛ حدّثنا العرض ولم نكتب فوق التعديل الآخر. أعد العملية عند الحاجة.');
          return false;
        }
        candidate = normalizeState(JSON.parse(JSON.stringify(memoryState)));
        mutator(candidate);
        candidate = normalizeState(candidate);
      } catch (error) {
        setStatus('تعذر تحديث تقدم أوراد الإحياء: ' + error.message);
        return false;
      }
      return persistCandidate(candidate).then(function (persisted) {
        if (!persisted) return false;
        memoryState = persisted;
        storageAvailable = true;
        return true;
      });
    });
  }

  function emptyDayRecord() {
    return {
      completed: [],
      wordCounts: Object.create(null),
      fajrCounts: Object.create(null)
    };
  }

  function todayRecord(state, create) {
    const targetState = state || memoryState;
    const key = dateKey();
    if (!targetState.days[key] && create) targetState.days[key] = emptyDayRecord();
    return targetState.days[key] || emptyDayRecord();
  }
  function setStatus(message) {
    const node = document.getElementById('ihyaStorageStatus');
    if (node) node.textContent = message;
  }

  function citation(item) {
    if (!item || !item.citation) return '';
    return 'إحياء علوم الدين، كتاب ترتيب الأوراد في الأوقات وتفصيل إحياء الليل، ص' +
      item.citation.printedPages.join('–') + ' (PDF ' + item.citation.pdfPages.join('–') + ')';
  }

  function completionButton(item, done) {
    return '<button type="button" class="ihya-complete-btn' + (done ? ' is-done' : '') +
      '" data-ihya-action="toggle-wird" data-id="' + escapeHTML(item.id) +
      '" aria-pressed="' + (done ? 'true' : 'false') + '">' +
      (done ? '✓ تم التحديد' : '○ تحديد الإنجاز') + '</button>';
  }

  function wirdCard(item, done, index, group) {
    const period = item.startEvent && item.endEvent
      ? '<div class="ihya-events"><span>' + escapeHTML(item.startEvent) +
        '</span><b>←</b><span>' + escapeHTML(item.endEvent) + '</span></div>' : '';
    const practices = Array.isArray(item.practices) && item.practices.length
      ? '<ul class="ihya-practices">' + item.practices.map(function (line) {
          return '<li>' + escapeHTML(line) + '</li>';
        }).join('') + '</ul>' : '';
    return '<article class="ihya-wird-card' + (done ? ' is-done' : '') + '">' +
      '<div class="ihya-card-top"><span class="ihya-order">' + String(index).padStart(2, '0') +
      '</span><span class="ihya-group-label">' + escapeHTML(group) + '</span></div>' +
      '<h3>' + escapeHTML(item.title) + '</h3>' +
      '<p class="ihya-summary">' + escapeHTML(item.summary || '') + '</p>' + period + practices +
      '<div class="ihya-card-footer"><small>' + escapeHTML(citation(item)) + '</small>' +
      completionButton(item, done) + '</div></article>';
  }

  function renderWirds() {
    const core = window.IhyaAwradCore;
    const record = todayRecord();
    const day = core.getDayWirds();
    const night = core.getNightWirds();
    const sleep = core.getSleepWird();

    const dayNode = document.getElementById('ihyaDayList');
    const nightNode = document.getElementById('ihyaNightList');
    const sleepNode = document.getElementById('ihyaSleepCard');
    if (!dayNode || !nightNode || !sleepNode) return;

    dayNode.innerHTML = day.map(function (item) {
      return wirdCard(item, record.completed.includes(item.id), item.order, 'النهار');
    }).join('');

    nightNode.innerHTML = night.map(function (item) {
      return wirdCard(item, record.completed.includes(item.id), item.groupOrder, 'الليل');
    }).join('');

    const sleepDone = record.completed.includes(sleep.id);
    sleepNode.innerHTML = wirdCard(sleep, sleepDone, 'ن', 'ورد مستقل للنوم') +
      '<p class="ihya-note-inline">يذكر الكتاب ورد النوم على نحو مستقل؛ فلا يُدمج في ترتيب الفترات الأربع المعتادة لليل.</p>';

    const dayDone = day.filter(function (item) { return record.completed.includes(item.id); }).length;
    const nightDone = night.filter(function (item) { return record.completed.includes(item.id); }).length;
    const totalDone = dayDone + nightDone + (sleepDone ? 1 : 0);
    const dayProgress = document.getElementById('ihyaDayProgress');
    const nightProgress = document.getElementById('ihyaNightProgress');
    const totalProgress = document.getElementById('ihyaTotalProgress');
    if (dayProgress) dayProgress.textContent = dayDone + ' / 7';
    if (nightProgress) nightProgress.textContent = nightDone + ' / 4';
    if (totalProgress) totalProgress.textContent = totalDone + ' / 12';
    updateDashboard();
  }

  function counterMarkup(id, value, group) {
    return '<div class="ihya-counter" aria-label="عداد التكرار">' +
      '<button type="button" data-ihya-action="count-down" data-group="' + group +
      '" data-id="' + escapeHTML(id) + '" aria-label="إنقاص العداد">−</button>' +
      '<output>' + String(value || 0) + '</output>' +
      '<button type="button" data-ihya-action="count-up" data-group="' + group +
      '" data-id="' + escapeHTML(id) + '" aria-label="زيادة العداد">＋</button>' +
      '<button type="button" class="ihya-counter-reset" data-ihya-action="count-reset" data-group="' +
      group + '" data-id="' + escapeHTML(id) + '">تصفير</button></div>';
  }

  function renderRepeatedWords() {
    const core = window.IhyaAwradCore;
    const record = todayRecord();
    const wordsNode = document.getElementById('ihyaRepeatedWords');
    const fajrNode = document.getElementById('ihyaFajrRoutine');
    if (!wordsNode || !fajrNode) return;

    wordsNode.innerHTML = core.getRepeatedWords().map(function (item) {
      const count = record.wordCounts[item.id] || 0;
      return '<article class="ihya-word-card"><span class="ihya-word-index">الكلمة ' +
        item.order + ' من 10</span><p>' + escapeHTML(item.text) + '</p><small>' +
        escapeHTML(citation(item)) + '</small>' + counterMarkup(item.id, count, 'word') +
        '</article>';
    }).join('');

    const guidance = core.getRepetitionGuidance();
    document.getElementById('ihyaRepetitionGuidance').textContent =
      'ذكر المؤلف أن التكرار يراعى فيه فراغ القارئ وسعة وقته؛ وذكر 3 أو 7 حدًا أدنى، و10 وسطًا، و70 أو 100 حدًا أعلى. هذا توجيه مرن في النص، وليس عددًا موحدًا مفروضًا على كل قارئ. ' +
      'ومن أمثلته أن يكرر الكلمات العشر عشر مرات لكل كلمة فيكون المجموع مئة. المرجع: ص' +
      guidance.citation.printedPages.join('–') + ' (PDF ' + guidance.citation.pdfPages.join('–') + ').';

    fajrNode.innerHTML = core.getFirstWirdSpecificRoutine().map(function (item) {
      const count = record.fajrCounts[item.id] || 0;
      return '<article class="ihya-fajr-item"><div><strong>' + escapeHTML(item.text) +
        '</strong><p>' + escapeHTML(item.context) + '</p><small>العدد المذكور في هذا الموضع: ' +
        item.count + ' مرة · ' + escapeHTML(citation(item)) +
        '</small></div>' + counterMarkup(item.id, count, 'fajr') + '</article>';
    }).join('');
  }

  function renderNightRanks() {
    const node = document.getElementById('ihyaNightRanks');
    if (!node) return;
    node.innerHTML = window.IhyaAwradCore.getNightRevivalRanks().map(function (item) {
      return '<article class="ihya-rank-card"><span>' + item.rank +
        '</span><div><h3>' + escapeHTML(item.title) + '</h3><p>' +
        escapeHTML(item.summary) + '</p><small>' + escapeHTML(citation(item)) +
        '</small></div></article>';
    }).join('');
  }

  function updateDashboard() {
    const node = document.getElementById('todayIhyaProgress');
    if (!node) return;
    const record = todayRecord();
    const total = window.IhyaAwradCore.getDayWirds().length +
      window.IhyaAwradCore.getNightWirds().length + 1;
    node.textContent = record.completed.length + ' / ' + total;
  }

  function render() {
    if (!window.IhyaAwradCore) return;
    renderWirds();
    renderRepeatedWords();
    renderNightRanks();
    if (persistenceBlocked) {
      setStatus('تعذرت قراءة تقدم الإحياء أو استعادته؛ أُوقف الحفظ والاستيراد والتصدير حفاظًا على بياناتك. لا تمسح بيانات المتصفح.');
    } else if (storageAvailable) {
      setStatus('يُحفظ تقدم هذا القسم محليًا على هذا الجهاز.');
    } else {
      setStatus('تعذر تثبيت آخر تعديل؛ بقيت آخر حالة موثوقة في الذاكرة ولم يُؤكد حفظ التغيير.');
    }
    updateRollbackButton();
    updateRecoveryButton();
  }

  async function changeCount(group, id, delta) {
    const allowed = group === 'word' ? allowedWordIds() : group === 'fajr' ? allowedFajrIds() : null;
    if (!allowed || !allowed.has(id) || !Number.isInteger(delta)) return false;

    const saved = await commitState(function (candidate) {
      const record = todayRecord(candidate, true);
      const target = group === 'word' ? record.wordCounts : record.fajrCounts;
      const next = Math.max(0, Math.min(MAX_COUNT, (target[id] || 0) + delta));
      target[id] = next;
    });
    renderRepeatedWords();
    if (saved) setStatus('تم حفظ تحديث العدّاد محليًا.');
    return saved;
  }

  async function handleAction(button) {
    const action = button.getAttribute('data-ihya-action');
    const id = button.getAttribute('data-id');

    if (action === 'toggle-wird') {
      if (!allowedWirdIds().has(id)) return false;
      const saved = await commitState(function (candidate) {
        const record = todayRecord(candidate, true);
        const set = new Set(record.completed);
        if (set.has(id)) set.delete(id);
        else set.add(id);
        record.completed = Array.from(set);
      });
      renderWirds();
      if (saved) setStatus('تم حفظ علامة الإنجاز محليًا.');
      return true;
    }

    if (action === 'count-up' || action === 'count-down') {
      const group = button.getAttribute('data-group');
      if (group !== 'word' && group !== 'fajr') return false;
      await changeCount(group, id, action === 'count-up' ? 1 : -1);
      return true;
    }

    if (action === 'count-reset') {
      const group = button.getAttribute('data-group');
      const allowed = group === 'word' ? allowedWordIds() : group === 'fajr' ? allowedFajrIds() : null;
      if (!allowed || !allowed.has(id)) return false;
      const saved = await commitState(function (candidate) {
        const record = todayRecord(candidate, true);
        const target = group === 'word' ? record.wordCounts : record.fajrCounts;
        target[id] = 0;
      });
      renderRepeatedWords();
      if (saved) setStatus('تم تصفير العدّاد وحفظ التغيير.');
      return true;
    }

    if (action === 'reset-day') {
      if (!window.confirm('هل تريد تصفير إنجازات اليوم وعدّاداته في قسم الإحياء فقط؟')) return true;
      const saved = await commitState(function (candidate) {
        delete candidate.days[dateKey()];
      });
      render();
      if (saved) setStatus('تم تصفير تقدم اليوم وحفظ التغيير.');
      return true;
    }

    return false;
  }
  async function exportProgress() {
    if (persistenceBlocked) {
      setStatus('تعذر تصدير نسخة موثوقة: تعذرت قراءة التقدم المحفوظ أو استعادته؛ لم يُنشأ ملف قد يبدو نسخة احتياطية وهو فارغ أو ناقص. لا تمسح بيانات المتصفح.');
      return false;
    }
    let payload = null;
    const captured = await withStorageLock(function () {
      if (!ensureRecoveredUnderLock()) return false;
      let verified;
      try {
        verified = readStoredProgress();
        memoryState = verified.state;
        if (verified.raw === null && Object.keys(verified.state.days).length === 0) {
          setStatus('لا يوجد تقدم محفوظ في قسم الإحياء لتصديره بعد؛ لم يُنشأ ملف فارغ.');
          return false;
        }
      } catch (error) {
        persistenceBlocked = true;
        storageAvailable = false;
        setStatus('تعذر تصدير نسخة موثوقة: ' + error.message + ' لا تمسح بيانات المتصفح.');
        return false;
      }
      payload = {
        app: 'wird-ihya-awrad',
        version: VERSION,
        exportedAt: new Date().toISOString(),
        progress: verified.state
      };
      return true;
    });
    if (!captured || !payload) return false;

    let passphrase = null;
    try {
      passphrase = await secureStorage.requestBackupPassphrase('create');
      const envelope = await secureStorage.exportPortable(payload, 'ihya-progress', passphrase);
      passphrase = null;
      const serialized = JSON.stringify(envelope);
      const blob = new Blob([serialized], { type: 'application/json;charset=utf-8' });
      if (!Number.isFinite(blob.size) || blob.size <= 0 || blob.size > MAX_PROGRESS_FILE_BYTES) {
        setStatus('تعذر التصدير: حجم ملف النسخة المشفرة الفعلي يتجاوز 8 ميبيبايت؛ لم تُحذف أي سجلات.');
        return false;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'wird-ihya-encrypted-progress-' + dateKey() + '.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setStatus('أُنشئت نسخة تقدم الإحياء مشفّرة. استخدم عبارة المرور المستقلة نفسها عند الاستيراد واحتفظ بها خارج الملف.');
      return true;
    } catch (error) {
      setStatus('تعذر إنشاء نسخة تقدم الإحياء المشفّرة: ' + error.message);
      return false;
    } finally {
      passphrase = null;
    }
  }

  async function importProgress(file) {
    if (!file) return false;
    if (persistenceBlocked) {
      setStatus('تعذر الاستيراد: التخزين في وضع الحماية بسبب بيانات غير مقروءة أو تراجع غير متحقق.');
      return false;
    }
    if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_PROGRESS_FILE_BYTES) {
      setStatus('تعذر الاستيراد: يجب أن يكون حجم الملف الفعلي أكبر من صفر ولا يتجاوز 8 ميبيبايت.');
      return false;
    }
    try {
      const reader = new FileReader();
      const readText = new Promise(function (resolve, reject) {
        reader.onload = function () { resolve(String(reader.result == null ? '' : reader.result)); };
        reader.onerror = function () { reject(new Error('تعذرت قراءة ملف التقدم.')); };
        reader.readAsText(file);
      });
      const text = await readText;
      const actualSize = new Blob([text]).size;
      if (!Number.isFinite(actualSize) || actualSize <= 0 || actualSize > MAX_PROGRESS_FILE_BYTES) {
        throw new Error('حجم محتوى الملف المقروء لا يطابق حجمه الفعلي أو يتجاوز 8 ميبيبايت.');
      }
      const data = JSON.parse(text);
      let input = data;
      let encryptedBackup = false;
      let passphrase = null;
      if (data && data.format === 'wird-encrypted-backup') {
        passphrase = await secureStorage.requestBackupPassphrase('unlock');
        try {
          input = await secureStorage.importPortable(data, 'ihya-progress', passphrase);
          encryptedBackup = true;
        } finally {
          passphrase = null;
        }
      }
      if (!input || input.app !== 'wird-ihya-awrad' || input.version !== VERSION) {
        throw new Error('ملف النسخة ليس نسخة تقدم أوراد الإحياء.');
      }
      const candidate = normalizeState(input.progress);
      const confirmation = encryptedBackup
        ? 'سيُفك تشفير نسخة تقدم الإحياء محليًا ثم تُستورد. سنحتفظ بنقطة رجوع مستقلة قابلة للتحقق. هل تتابع؟'
        : 'تحذير: هذه نسخة قديمة غير مشفّرة. تجنب مشاركتها أو حفظها في مكان عام. سيُستبدل تقدم الإحياء الحالي مع حفظ نقطة رجوع. هل تتابع؟';
      if (!window.confirm(confirmation)) {
        setStatus('أُلغي الاستيراد؛ لم تتغير أي بيانات.');
        return false;
      }
      return await withStorageLock(function () {
        if (!ensureRecoveredUnderLock()) return false;
        let current;
        try { current = readStoredProgress(); }
        catch (error) { setStatus('تعذر الاستيراد: ' + error.message); return false; }
        memoryState = current.state;
        const snapshot = {
          app: 'wird-ihya-awrad-pre-import',
          version: 1,
          createdAt: new Date().toISOString(),
          previousRaw: current.raw,
          previousProgress: current.state
        };
        const snapshotText = JSON.stringify(snapshot);
        const serialized = JSON.stringify(candidate);
        const ok = runJournaledTransaction('import', serialized, snapshotText);
        if (!ok) return false;
        render();
        setStatus('تم استيراد تقدم أوراد الإحياء؛ أُثبت سجل المعاملة ونسخة التراجع المستقلة وتحققنا من البيانات بعد الحفظ. يمكنك التراجع عن آخر استيراد.');
        return true;
      });
    } catch (error) {
      setStatus('تعذر الاستيراد: ' + error.message);
      return false;
    }
  }

  async function init() {
    if (initialized) return;
    initialized = true;
    try {
      await secureStorage.ready;
    } catch (error) {
      setStatus('لم نفتح الخزنة المشفّرة؛ لم نقرأ تقدم الإحياء من التخزين القديم أو نكتب فوقه. ' + (error && error.message ? error.message : 'أعد تحميل التطبيق بعد معالجة السبب.'));
      return;
    }

    const loaded = await withStorageLock(function () {
      loadState();
      updateRollbackButton();
      updateRecoveryButton();
      render();
      return true;
    }, false, true);

    if (!loaded) {
      const locks = window.navigator && window.navigator.locks;
      if (!locks || typeof locks.request !== 'function') {
        // A read-only initial view is safe; all subsequent writes still fail closed.
        loadState();
        updateRollbackButton();
        updateRecoveryButton();
        render();
        setStatus('لا يوفر هذا المتصفح قفلًا مشتركًا بين النوافذ؛ يعرض وِرد التقدم للقراءة فقط، ولن يحفظ أي تعديل حتى يتوفر Web Locks.');
      } else {
        setStatus('تعذر تهيئة تقدم الإحياء داخل قفل التخزين المشترك؛ لم ننفذ أي تغيير.');
      }
    }

    document.addEventListener('click', function (event) {
      const button = event.target.closest('[data-ihya-action]');
      if (button) return handleAction(button);
      if (event.target.closest('#ihyaExportProgress')) return exportProgress();
      if (event.target.closest('#ihyaRollbackImport')) return rollbackImportedProgress();
      if (event.target.closest('#ihyaRetryRecovery')) return retryRecovery(false);
      return undefined;
    });
    const input = document.getElementById('ihyaImportProgressFile');
    if (input) input.addEventListener('change', function (event) {
      const result = importProgress(event.target.files && event.target.files[0]);
      event.target.value = '';
      return result;
    });
    if (window.addEventListener) {
      window.addEventListener('wird:secure-storage-updated', function () {
        void withStorageLock(function () {
          loadState();
          updateRollbackButton();
          updateRecoveryButton();
          render();
          return true;
        }, true);
      });
    }
    if (recoveryPending) void retryRecovery(true);
  }

  root.WirdIhyaAwrad = Object.freeze({
    init: init,
    render: render,
    updateDashboard: updateDashboard,
    storageKey: STORAGE_KEY,
    retryRecovery: retryRecovery
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : this);
