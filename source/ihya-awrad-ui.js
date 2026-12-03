/* Independent UI and local progress for the Ihya awrad module.
 * This module deliberately does not read or write Muhasabah state.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'wird.ihya-awrad.progress.v1';
  const VERSION = 1;
  const MAX_COUNT = 100000;
  const MAX_DAY_RECORDS = 10000;
  const MAX_IMPORT_BYTES = 512 * 1024;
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
    if (keys.some(function (key) { return !isValidDateKey(key); })) {
      throw new Error('يحتوي الملف على تاريخ غير صحيح.');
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
      if (!raw) return;
      memoryState = normalizeState(JSON.parse(raw));
    } catch (error) {
      storageAvailable = false;
      persistenceBlocked = true;
      // Never overwrite unreadable data automatically, even after a user action.
      memoryState = { version: VERSION, days: Object.create(null) };
      setStatus('تعذر قراءة تقدم الإحياء المحفوظ؛ أُوقف الحفظ والاستيراد حتى لا تُستبدل البيانات غير المقروءة.');
    }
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
    const payload = {
      app: 'wird-ihya-awrad',
      version: VERSION,
      exportedAt: new Date().toISOString(),
      progress: memoryState
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'wird-ihya-progress-' + dateKey() + '.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setStatus('جهّز التطبيق ملف تقدم أوراد الإحياء للتصدير.');
    return true;
  }

  function importProgress(file) {
    if (!file) return;
    if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_IMPORT_BYTES) {
      setStatus('تعذر الاستيراد: يجب أن يكون حجم الملف أكبر من صفر ولا يتجاوز 512 كيلوبايت.');
      return;
    }

    let reader;
    try {
      reader = new FileReader();
      reader.onload = function () {
        try {
          const input = JSON.parse(String(reader.result || ''));
          if (!input || input.app !== 'wird-ihya-awrad' || input.version !== VERSION) {
            throw new Error('ملف النسخة ليس نسخة تقدم أوراد الإحياء.');
          }

          const candidate = normalizeState(input.progress);
          const persisted = persistCandidate(candidate);
          if (!persisted) {
            throw new Error('لم يثبت الحفظ الدائم؛ أُبقي التقدم السابق ولم يُعلن نجاح الاستيراد.');
          }

          memoryState = persisted;
          storageAvailable = true;
          render();
          setStatus('تم استيراد تقدم أوراد الإحياء والتحقق من حفظه محليًا.');
        } catch (error) {
          setStatus('تعذر الاستيراد: ' + error.message);
        }
      };
      reader.onerror = function () { setStatus('تعذرت قراءة ملف التقدم.'); };
      reader.readAsText(file);
    } catch (error) {
      setStatus('تعذرت قراءة ملف التقدم: ' + error.message);
    }
  }
  function init() {
    loadState();
    document.addEventListener('click', function (event) {
      const button = event.target.closest('[data-ihya-action]');
      if (button) handleAction(button);
      if (event.target.closest('#ihyaExportProgress')) exportProgress();
    });
    const input = document.getElementById('ihyaImportProgressFile');
    if (input) input.addEventListener('change', function (event) {
      importProgress(event.target.files && event.target.files[0]);
      event.target.value = '';
    });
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
