/* Independent UI and local progress for the Ihya awrad module.
 * This module deliberately does not read or write Muhasabah state.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'wird.ihya-awrad.progress.v1';
  const VERSION = 1;
  const MAX_COUNT = 100000;
  const MAX_DAY_RECORDS = 10000;
  // 8 MiB bounds browser memory/localStorage use while accommodating the full
  // 10,000-day schema. Export and import enforce this same actual-byte limit.
  const MAX_PROGRESS_FILE_BYTES = 8 * 1024 * 1024;
  const PRE_IMPORT_KEY = 'wird.ihya-awrad.preImport.v1';
  let memoryState = { version: VERSION, days: Object.create(null) };
  let storageAvailable = true;
  let persistenceBlocked = false;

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
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw === null) {
        // A missing key is a normal first run; an empty string is corrupt data.
        memoryState = { version: VERSION, days: Object.create(null) };
        storageAvailable = true;
        return;
      }
      if (typeof raw !== 'string' || raw.length === 0) {
        throw new Error('قيمة التخزين فارغة وليست حالة أول تشغيل.');
      }
      memoryState = normalizeState(JSON.parse(raw));
      storageAvailable = true;
      persistenceBlocked = false;
    } catch (error) {
      storageAvailable = false;
      persistenceBlocked = true;
      // Never overwrite unreadable data automatically, even after a user action.
      memoryState = { version: VERSION, days: Object.create(null) };
      setStatus('تعذر قراءة تقدم الإحياء المحفوظ؛ أُوقف الحفظ والاستيراد والتصدير حتى لا تُستبدل البيانات غير المقروءة.');
    }
  }

  function statesEqual(left, right) {
    return JSON.stringify(normalizeState(left)) === JSON.stringify(normalizeState(right));
  }

  function readVerifiedCurrentProgress() {
    const storage = window.localStorage;
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) {
      if (Object.keys(memoryState.days).length !== 0) {
        throw new Error('المفتاح المحفوظ مفقود بينما توجد بيانات في الذاكرة؛ لم نعتمد هذه الحالة.');
      }
      return { raw: null, state: normalizeState(memoryState) };
    }
    if (typeof raw !== 'string' || raw.length === 0) {
      throw new Error('بيانات التقدم المحفوظة فارغة أو تالفة.');
    }
    const saved = normalizeState(JSON.parse(raw));
    if (!statesEqual(saved, memoryState)) {
      throw new Error('تختلف البيانات المحفوظة عن آخر حالة موثوقة في الذاكرة.');
    }
    return { raw: raw, state: saved };
  }

  function readPreviousImportSnapshot() {
    const raw = window.localStorage.getItem(PRE_IMPORT_KEY);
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

  function writeAndVerifyRaw(storage, raw) {
    try {
      if (raw === null) storage.removeItem(STORAGE_KEY);
      else storage.setItem(STORAGE_KEY, raw);
    } catch (_) {
      // A throwing write can still have changed storage; the read-back decides.
    }
    try { return storage.getItem(STORAGE_KEY) === raw; }
    catch (_) { return false; }
  }

  function rollbackImportedProgress() {
    if (persistenceBlocked) {
      setStatus('التراجع متوقف لأن سلامة التخزين لم تعد مؤكدة؛ احتفظ ببيانات المتصفح ولا تمسحها.');
      return false;
    }
    if (!window.confirm('سيُستبدل التقدم الحالي بالنسخة التي سبقت آخر استيراد، وستفقد أي تعديلات أُجريت بعده. هل تتابع؟')) {
      setStatus('أُلغي التراجع؛ لم تتغير البيانات.');
      return false;
    }
    let current;
    let previous;
    try {
      current = readVerifiedCurrentProgress();
      previous = readPreviousImportSnapshot();
      if (!previous) throw new Error('لا توجد نسخة سابقة محفوظة لآخر استيراد.');
    } catch (error) {
      setStatus('تعذر التراجع: ' + error.message);
      return false;
    }
    if (!writeAndVerifyRaw(window.localStorage, previous.snapshot.previousRaw)) {
      persistenceBlocked = true;
      storageAvailable = false;
      setStatus('فشل التراجع ولم يمكن إثبات استعادة البيانات السابقة؛ أُوقف الحفظ والاستيراد والتصدير حفاظًا على البيانات.');
      return false;
    }
    memoryState = previous.previousState;
    storageAvailable = true;
    let rollbackMessage = 'أُعيدت نسخة التقدم السابقة كاملة وتحققنا من قراءتها بعد الكتابة.';
    try {
      window.localStorage.removeItem(PRE_IMPORT_KEY);
      if (window.localStorage.getItem(PRE_IMPORT_KEY) !== null) {
        rollbackMessage = 'أُعيدت الحالة السابقة، لكن بقي ملف التراجع المستقل محفوظًا ولم يُحذف.';
      }
    } catch (_) {
      rollbackMessage = 'أُعيدت الحالة السابقة كاملة؛ تعذر حذف ملف التراجع المستقل، فبقي محفوظًا دون تأثير.';
    }
    render();
    setStatus(rollbackMessage);
    return true;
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

  function persistCandidate(candidate) {
    if (persistenceBlocked) {
      storageAvailable = false;
      setStatus('الحفظ والاستيراد متوقفان حفاظًا على بيانات سابقة تعذرت قراءتها أو استعادتها.');
      return null;
    }
    const serialized = JSON.stringify(candidate);
    let storage;
    let previousRaw;

    try {
      storage = window.localStorage;
      previousRaw = storage.getItem(STORAGE_KEY);
    } catch (error) {
      storageAvailable = false;
      setStatus('تعذر الوصول إلى التخزين المحلي؛ لم يُعتمد التغيير.');
      return null;
    }

    try {
      storage.setItem(STORAGE_KEY, serialized);
      const readBack = storage.getItem(STORAGE_KEY);
      if (readBack !== serialized) throw new Error('تعذر مطابقة البيانات بعد الكتابة.');
      const verified = normalizeState(JSON.parse(readBack));
      if (JSON.stringify(verified) !== serialized) throw new Error('فشل التحقق من البيانات المحفوظة.');
      storageAvailable = true;
      return verified;
    } catch (error) {
      let rollbackVerified = false;
      try {
        if (previousRaw === null) storage.removeItem(STORAGE_KEY);
        else storage.setItem(STORAGE_KEY, previousRaw);
        rollbackVerified = storage.getItem(STORAGE_KEY) === previousRaw;
      } catch (rollbackError) {
        rollbackVerified = false;
      }

      storageAvailable = false;
      if (!rollbackVerified) persistenceBlocked = true;
      setStatus(rollbackVerified
        ? 'تعذر تثبيت التغيير والتحقق منه؛ أُبقي التقدم السابق كما هو.'
        : 'تعذر تثبيت التغيير ولم يمكن تأكيد استعادة النسخة السابقة؛ أُوقف الحفظ والاستيراد حفاظًا على البيانات.');
      return null;
    }
  }

  function commitState(mutator) {
    let candidate;
    try {
      candidate = normalizeState(JSON.parse(JSON.stringify(memoryState)));
      mutator(candidate);
      candidate = normalizeState(candidate);
    } catch (error) {
      setStatus('تعذر تحديث تقدم أوراد الإحياء: ' + error.message);
      return false;
    }

    const persisted = persistCandidate(candidate);
    if (!persisted) return false;
    memoryState = persisted;
    storageAvailable = true;
    return true;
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
  }

  function changeCount(group, id, delta) {
    const allowed = group === 'word' ? allowedWordIds() : group === 'fajr' ? allowedFajrIds() : null;
    if (!allowed || !allowed.has(id) || !Number.isInteger(delta)) return false;

    const saved = commitState(function (candidate) {
      const record = todayRecord(candidate, true);
      const target = group === 'word' ? record.wordCounts : record.fajrCounts;
      const next = Math.max(0, Math.min(MAX_COUNT, (target[id] || 0) + delta));
      target[id] = next;
    });
    renderRepeatedWords();
    if (saved) setStatus('تم حفظ تحديث العدّاد محليًا.');
    return saved;
  }

  function handleAction(button) {
    const action = button.getAttribute('data-ihya-action');
    const id = button.getAttribute('data-id');

    if (action === 'toggle-wird') {
      if (!allowedWirdIds().has(id)) return false;
      const saved = commitState(function (candidate) {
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
      changeCount(group, id, action === 'count-up' ? 1 : -1);
      return true;
    }

    if (action === 'count-reset') {
      const group = button.getAttribute('data-group');
      const allowed = group === 'word' ? allowedWordIds() : group === 'fajr' ? allowedFajrIds() : null;
      if (!allowed || !allowed.has(id)) return false;
      const saved = commitState(function (candidate) {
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
      const saved = commitState(function (candidate) {
        delete candidate.days[dateKey()];
      });
      render();
      if (saved) setStatus('تم تصفير تقدم اليوم وحفظ التغيير.');
      return true;
    }

    return false;
  }
  function exportProgress() {
    if (persistenceBlocked) {
      setStatus('تعذر تصدير نسخة موثوقة: تعذرت قراءة التقدم المحفوظ أو استعادته؛ لم يُنشأ ملف قد يبدو نسخة احتياطية وهو فارغ أو ناقص. لا تمسح بيانات المتصفح.');
      return false;
    }
    let verified;
    try {
      verified = readVerifiedCurrentProgress();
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
    const payload = {
      app: 'wird-ihya-awrad',
      version: VERSION,
      exportedAt: new Date().toISOString(),
      progress: verified.state
    };
    const serialized = JSON.stringify(payload);
    const blob = new Blob([serialized], { type: 'application/json;charset=utf-8' });
    if (!Number.isFinite(blob.size) || blob.size <= 0 || blob.size > MAX_PROGRESS_FILE_BYTES) {
      setStatus('تعذر التصدير: حجم النسخة الفعلي يتجاوز الحد الموحد 8 ميبيبايت؛ لم تُحذف أي سجلات.');
      return false;
    }
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'wird-ihya-progress-' + dateKey() + '.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setStatus('جهّز التطبيق ملف تقدم أوراد الإحياء؛ حجم الملف الفعلي ضمن الحد القابل للاستيراد.');
    return true;
  }

  function importProgress(file) {
    if (!file) return false;
    if (persistenceBlocked) {
      setStatus('تعذر الاستيراد: التخزين في وضع الحماية بسبب بيانات غير مقروءة أو تراجع غير متحقق.');
      return false;
    }
    if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_PROGRESS_FILE_BYTES) {
      setStatus('تعذر الاستيراد: يجب أن يكون حجم الملف الفعلي أكبر من صفر ولا يتجاوز 8 ميبيبايت.');
      return false;
    }
    if (!window.confirm('سيستبدل هذا الملف تقدم أوراد الإحياء المحفوظ حاليًا. سنحتفظ بنسخة مستقلة قابلة للتحقق للرجوع إلى الحالة السابقة بعد الاستيراد. هل تتابع؟')) {
      setStatus('أُلغي الاستيراد؛ لم تتغير أي بيانات.');
      return false;
    }

    let reader;
    try {
      reader = new FileReader();
      reader.onload = function () {
        let current;
        let snapshotText;
        try {
          const text = String(reader.result == null ? '' : reader.result);
          const actualSize = new Blob([text]).size;
          if (!Number.isFinite(actualSize) || actualSize <= 0 || actualSize > MAX_PROGRESS_FILE_BYTES ||
              actualSize !== file.size) {
            throw new Error('حجم محتوى الملف المقروء لا يطابق حجمه الفعلي أو يتجاوز 8 ميبيبايت.');
          }
          const input = JSON.parse(text);
          if (!input || input.app !== 'wird-ihya-awrad' || input.version !== VERSION) {
            throw new Error('ملف النسخة ليس نسخة تقدم أوراد الإحياء.');
          }
          const candidate = normalizeState(input.progress);
          current = readVerifiedCurrentProgress();
          const snapshot = {
            app: 'wird-ihya-awrad-pre-import',
            version: 1,
            createdAt: new Date().toISOString(),
            previousRaw: current.raw,
            previousProgress: current.state
          };
          snapshotText = JSON.stringify(snapshot);
          const storage = window.localStorage;
          storage.setItem(PRE_IMPORT_KEY, snapshotText);
          if (storage.getItem(PRE_IMPORT_KEY) !== snapshotText) {
            throw new Error('تعذر تثبيت نسخة التراجع المستقلة أو التحقق من قراءتها.');
          }
          readPreviousImportSnapshot();

          const serialized = JSON.stringify(candidate);
          try {
            storage.setItem(STORAGE_KEY, serialized);
            const readBack = storage.getItem(STORAGE_KEY);
            if (readBack !== serialized) throw new Error('تعذر مطابقة التقدم بعد كتابة الاستيراد.');
            const verified = normalizeState(JSON.parse(readBack));
            if (!statesEqual(verified, candidate)) throw new Error('فشل التحقق الكامل من التقدم المستورد.');
            memoryState = verified;
            storageAvailable = true;
            persistenceBlocked = false;
            render();
            setStatus('تم استيراد تقدم أوراد الإحياء؛ تحققنا من نسخة التراجع المستقلة ومن مطابقة البيانات بعد الحفظ. يمكنك التراجع عن آخر استيراد.');
          } catch (writeError) {
            if (!writeAndVerifyRaw(storage, current.raw)) {
              persistenceBlocked = true;
              storageAvailable = false;
              throw new Error('فشل حفظ الاستيراد وفشل التحقق من استعادة التقدم السابق؛ أُوقف الحفظ والاستيراد والتصدير حمايةً للبيانات.');
            }
            memoryState = current.state;
            storageAvailable = true;
            throw new Error('تعذر تثبيت التقدم المستورد؛ أُعيدت الحالة السابقة والتحقق منها. ' + writeError.message);
          }
        } catch (error) {
          setStatus('تعذر الاستيراد: ' + error.message);
        }
      };
      reader.onerror = function () { setStatus('تعذرت قراءة ملف التقدم.'); };
      reader.readAsText(file);
    } catch (error) {
      setStatus('تعذرت قراءة ملف التقدم: ' + error.message);
    }
    return true;
  }
  function init() {
    loadState();
    document.addEventListener('click', function (event) {
      const button = event.target.closest('[data-ihya-action]');
      if (button) handleAction(button);
      if (event.target.closest('#ihyaExportProgress')) exportProgress();
      if (event.target.closest('#ihyaRollbackImport')) rollbackImportedProgress();
    });
    const input = document.getElementById('ihyaImportProgressFile');
    if (input) input.addEventListener('change', function (event) {
      importProgress(event.target.files && event.target.files[0]);
      event.target.value = '';
    });
    updateRollbackButton();
    render();
  }

  root.WirdIhyaAwrad = Object.freeze({
    init: init,
    render: render,
    updateDashboard: updateDashboard,
    storageKey: STORAGE_KEY
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : this);
