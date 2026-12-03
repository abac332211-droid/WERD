'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sourcePath = path.join(__dirname, '..', 'ihya-awrad-ui.js');
const source = fs.readFileSync(sourcePath, 'utf8');
const STORAGE_KEY = 'wird.ihya-awrad.progress.v1';

function createHarness(initialState, options = {}) {
  const values = new Map();
  if (options.initialRaw !== undefined) values.set(STORAGE_KEY, options.initialRaw);
  else if (initialState) values.set(STORAGE_KEY, JSON.stringify(initialState));

  const storage = {
    failNextSet: false,
    failRollbackSet: false,
    setCount: 0,
    mismatchNextRead: false,
    mismatchReadCount: 0,
    getItem(key) {
      if (this.mismatchNextRead && values.has(key)) {
        this.mismatchReadCount += 1;
        if (this.mismatchReadCount === 2) {
          this.mismatchNextRead = false;
          this.mismatchReadCount = 0;
          return '{"deliberately":"mismatched"}';
        }
      }
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      this.setCount += 1;
      if (this.failNextSet) {
        this.failNextSet = false;
        throw new Error('QuotaExceededError');
      }
      if (this.failRollbackSet && this.setCount >= 2) {
        this.failRollbackSet = false;
        throw new Error('RollbackQuotaExceededError');
      }
      values.set(key, String(value));
    },
    removeItem(key) {
      if (options.failRemove) throw new Error('RollbackRemoveFailed');
      values.delete(key);
    },
    peek(key) { return values.has(key) ? values.get(key) : null; }
  };

  const documentHandlers = Object.create(null);
  const inputHandlers = Object.create(null);
  const status = { textContent: '' };
  const downloads = [];
  const importInput = {
    value: '',
    addEventListener(type, callback) { inputHandlers[type] = callback; }
  };
  const document = {
    readyState: 'loading',
    body: { appendChild() {} },
    addEventListener(type, callback) { documentHandlers[type] = callback; },
    getElementById(id) {
      if (id === 'ihyaStorageStatus') return status;
      if (id === 'ihyaImportProgressFile') return importInput;
      return null;
    },
    createElement(tag) {
      if (tag !== 'a') throw new Error('Unexpected element: ' + tag);
      return {
        href: '',
        download: '',
        click() { downloads.push(this.download); },
        remove() {}
      };
    }
  };

  const citation = { printedPages: [471, 473], pdfPages: [17, 19] };
  const core = {
    getDayWirds: () => [{ id: 'day-1', title: 'ورد النهار', order: 1 }],
    getNightWirds: () => [{ id: 'night-1', title: 'ورد الليل', groupOrder: 1 }],
    getSleepWird: () => ({ id: 'sleep-1', title: 'ورد النوم' }),
    getRepeatedWords: () => [{ id: 'word-1', order: 1, text: 'ذكر تجريبي', citation }],
    getFirstWirdSpecificRoutine: () => [{
      id: 'fajr-1', text: 'استغفار', context: 'بعد ركعتي سنة الفجر', count: 70, citation
    }],
    getNightRevivalRanks: () => [],
    getRepetitionGuidance: () => ({ citation })
  };
  const window = {
    localStorage: storage,
    IhyaAwradCore: core,
    confirm: () => true
  };

  let readerCount = 0;
  class FakeFileReader {
    readAsText(file) {
      readerCount += 1;
      this.result = file.text;
      if (typeof this.onload === 'function') this.onload();
    }
  }

  class FakeBlob {
    constructor(parts, options) { this.parts = parts; this.options = options; }
  }
  const fakeURL = {
    createObjectURL() { return 'blob:test-export'; },
    revokeObjectURL() {}
  };

  vm.runInNewContext(source, {
    window,
    document,
    FileReader: FakeFileReader,
    Blob: FakeBlob,
    URL: fakeURL,
    console
  });

  window.WirdIhyaAwrad.init();

  function click(action, id, group) {
    const button = {
      getAttribute(name) {
        if (name === 'data-ihya-action') return action;
        if (name === 'data-id') return id;
        if (name === 'data-group') return group;
        return null;
      }
    };
    documentHandlers.click({
      target: {
        closest(selector) {
          return selector === '[data-ihya-action]' ? button : null;
        }
      }
    });
  }

  function exportProgress() {
    documentHandlers.click({
      target: {
        closest(selector) {
          return selector === '#ihyaExportProgress' ? {} : null;
        }
      }
    });
  }

  function importFile(file) {
    inputHandlers.change({ target: { files: [file], value: 'selected' } });
  }

  return {
    storage,
    status,
    click,
    importFile,
    exportProgress,
    downloads,
    get readerCount() { return readerCount; }
  };
}

function payload(progress, size) {
  const text = JSON.stringify({
    app: 'wird-ihya-awrad',
    version: 1,
    exportedAt: '2026-12-03T00:00:00.000Z',
    progress
  });
  return { text, size: size === undefined ? Buffer.byteLength(text, 'utf8') : size };
}

function dayState(fields = {}) {
  const date = new Date().toISOString().slice(0, 10);
  return {
    version: 1,
    days: {
      [date]: {
        completed: [],
        wordCounts: {},
        fajrCounts: {},
        ...fields
      }
    }
  };
}

test('unreadable stored progress is not overwritten by later actions or imports', () => {
  const corruptRaw = '{"broken":';
  const app = createHarness(null, { initialRaw: corruptRaw });
  assert.equal(app.storage.peek(STORAGE_KEY), corruptRaw);
  assert.match(app.status.textContent, /الحفظ المحلي غير متاح حاليًا|تعذر قراءة تقدم الإحياء/);

  app.click('toggle-wird', 'day-1');
  assert.equal(app.storage.peek(STORAGE_KEY), corruptRaw);
  assert.match(app.status.textContent, /متوقفان حفاظًا/);

  app.importFile(payload(dayState({ wordCounts: { 'word-1': 3 } })));
  assert.equal(app.storage.peek(STORAGE_KEY), corruptRaw);
  assert.match(app.status.textContent, /تعذر الاستيراد|متوقفان حفاظًا/);
});

test('an unverified rollback blocks future writes instead of risking prior data', () => {
  const previous = dayState({ wordCounts: { 'word-1': 4 } });
  const app = createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  app.storage.mismatchNextRead = true;
  app.storage.failRollbackSet = true;

  app.click('count-up', 'word-1', 'word');
  assert.notEqual(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.match(app.status.textContent, /أُوقف الحفظ والاستيراد/);

  const candidateRaw = app.storage.peek(STORAGE_KEY);
  app.click('toggle-wird', 'day-1');
  assert.equal(app.storage.peek(STORAGE_KEY), candidateRaw);
  assert.match(app.status.textContent, /متوقفان حفاظًا/);
});

test('a failed localStorage write does not change in-memory progress', () => {
  const app = createHarness();
  app.storage.failNextSet = true;
  app.click('toggle-wird', 'day-1');
  assert.equal(app.storage.peek(STORAGE_KEY), null);
  assert.match(app.status.textContent, /تعذر تثبيت التغيير/);

  app.click('count-up', 'word-1', 'word');
  const saved = JSON.parse(app.storage.peek(STORAGE_KEY));
  const today = Object.keys(saved.days)[0];
  assert.deepEqual(Array.from(saved.days[today].completed), []);
  assert.equal(saved.days[today].wordCounts['word-1'], 1);
});

test('an import is not reported successful when durable storage fails', () => {
  const previous = dayState({ wordCounts: { 'word-1': 2 } });
  const app = createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  const incoming = dayState({ completed: ['day-1'], wordCounts: { 'word-1': 9 } });

  app.storage.failNextSet = true;
  app.importFile(payload(incoming));

  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.match(app.status.textContent, /تعذر الاستيراد/);
  assert.doesNotMatch(app.status.textContent, /تم استيراد/);

  app.click('count-up', 'word-1', 'word');
  const saved = JSON.parse(app.storage.peek(STORAGE_KEY));
  const today = Object.keys(saved.days)[0];
  assert.deepEqual(Array.from(saved.days[today].completed), []);
  assert.equal(saved.days[today].wordCounts['word-1'], 3);
});

test('a read-back mismatch rolls storage back and keeps the prior state', () => {
  const previous = dayState({ wordCounts: { 'word-1': 4 } });
  const app = createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  const incoming = dayState({ completed: ['day-1'] });

  app.storage.mismatchNextRead = true;
  app.importFile(payload(incoming));

  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.match(app.status.textContent, /تعذر الاستيراد/);
  assert.doesNotMatch(app.status.textContent, /تم استيراد/);
});

test('invalid calendar dates are rejected before replacing saved progress', () => {
  const previous = dayState({ wordCounts: { 'word-1': 5 } });
  const app = createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  const invalid = {
    version: 1,
    days: {
      '2026-02-30': { completed: [], wordCounts: {}, fajrCounts: {} }
    }
  };

  app.importFile(payload(invalid));
  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.match(app.status.textContent, /تاريخ غير صحيح/);
});

test('export is blocked when saved progress cannot be read', () => {
  const corruptRaw = '{"broken":';
  const app = createHarness(null, { initialRaw: corruptRaw });

  app.exportProgress();

  assert.deepEqual(app.downloads, []);
  assert.equal(app.storage.peek(STORAGE_KEY), corruptRaw);
  assert.match(app.status.textContent, /تعذر تصدير نسخة موثوقة/);
  assert.match(app.status.textContent, /لا تمسح بيانات المتصفح/);
});

test('export creates a file when the in-memory progress came from a valid read', () => {
  const app = createHarness(dayState({ wordCounts: { 'word-1': 4 } }));

  app.exportProgress();

  assert.equal(app.downloads.length, 1);
  assert.match(app.downloads[0], /^wird-ihya-progress-\\d{4}-\\d{2}-\\d{2}\\.json$/);
  assert.match(app.status.textContent, /جهّز التطبيق ملف تقدم أوراد الإحياء للتصدير/);
});

test('import preserves more than 730 daily records instead of silently truncating history', () => {
  const days = Object.create(null);
  const first = Date.UTC(2023, 0, 1);
  for (let index = 0; index < 731; index += 1) {
    const key = new Date(first + index * 86400000).toISOString().slice(0, 10);
    days[key] = { completed: [], wordCounts: {}, fajrCounts: {} };
  }
  const app = createHarness(dayState());
  const incoming = payload({ version: 1, days });

  assert.ok(incoming.size < 512 * 1024);
  app.importFile(incoming);

  const saved = JSON.parse(app.storage.peek(STORAGE_KEY));
  assert.equal(Object.keys(saved.days).length, 731);
  assert.ok(Object.prototype.hasOwnProperty.call(saved.days, '2023-01-01'));
  assert.ok(Object.prototype.hasOwnProperty.call(saved.days, '2025-01-01'));
  assert.match(app.status.textContent, /تم استيراد.*التحقق من حفظه محليًا/);
});

test('oversized import files are rejected before FileReader parses them', () => {
  const app = createHarness(dayState());
  const readsBefore = app.readerCount;
  app.importFile({ size: 512 * 1024 + 1, text: '{}' });
  assert.equal(app.readerCount, readsBefore);
  assert.match(app.status.textContent, /512 كيلوبايت/);
});

test('a valid import reports success only after the exact state is read back', () => {
  const app = createHarness(dayState({ wordCounts: { 'word-1': 1 } }));
  const incoming = dayState({ completed: ['day-1'], wordCounts: { 'word-1': 6 } });
  app.importFile(payload(incoming));

  const saved = JSON.parse(app.storage.peek(STORAGE_KEY));
  const today = Object.keys(saved.days)[0];
  assert.deepEqual(Array.from(saved.days[today].completed), ['day-1']);
  assert.equal(saved.days[today].wordCounts['word-1'], 6);
  assert.match(app.status.textContent, /تم استيراد.*التحقق من حفظه محليًا/);
});

test('Ihya view is present once, all HTML IDs are unique, and core assets load before app.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'HTML IDs must be unique');
  assert.equal((html.match(/<section id="ihyaView"/g) || []).length, 1);
  assert.match(app, /'ihya'/);
  assert.ok(html.indexOf('ihya-awrad-core.js') < html.indexOf('ihya-awrad-ui.js'));
  assert.ok(html.indexOf('ihya-awrad-ui.js') < html.indexOf('app.js'));
  assert.ok(sw.includes('./ihya-awrad-core.js'));
  assert.ok(sw.includes('./ihya-awrad-ui.js'));
});
