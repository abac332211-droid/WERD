'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sourcePath = path.join(__dirname, '..', 'ihya-awrad-ui.js');
const source = fs.readFileSync(sourcePath, 'utf8');
const STORAGE_KEY = 'wird.ihya-awrad.progress.v1';
// UI-only fake vault; cryptographic behavior is verified by secure-vault.test.cjs.
const backupRegistry = new Map();
let nextBackupId = 1;

async function createHarness(initialState, options = {}) {
  const values = new Map();
  if (options.initialRaw !== undefined) values.set(STORAGE_KEY, options.initialRaw);
  else if (initialState) values.set(STORAGE_KEY, JSON.stringify(initialState));
  if (options.extraStorage) for (const [key, value] of Object.entries(options.extraStorage)) values.set(key, value);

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
      if (this.failNextSet || (options.failProgressWrite && key === STORAGE_KEY && !this.failedProgressWrite)) {
        this.failNextSet = false;
        this.failedProgressWrite = true;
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
  let exportedBlob = null;
  const rollbackButton = { hidden: true };
  const confirmResponses = Array.isArray(options.confirmResponses)
    ? options.confirmResponses.slice()
    : [options.confirmResult === undefined ? true : options.confirmResult];
  let confirmCount = 0;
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
      if (id === 'ihyaRollbackImport') return rollbackButton;
      if (id === 'ihyaRetryRecovery') return { hidden: true };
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
  let lockTail = Promise.resolve();
  let lockHeld = false;
  const vault = {
    storage,
    ready: Promise.resolve(),
    async reload() { return true; },
    async flush() { return options.failVaultFlush !== true; },
    async createPortableBackup() {
      const testId = 'ui-backup-' + nextBackupId++;
      backupRegistry.set(testId, new Map(Array.from(values.entries()).filter(([key]) => key.startsWith('wird.'))));
      return {
        format: 'wird-encrypted-vault-backup',
        payloadType: 'complete-vault',
        cipher: 'AES-256-GCM',
        kdf: { name: 'Argon2id-v1.3' },
        salt: 'dGVzdC1zYWx0',
        iv: 'dGVzdC1pdi0xMjM0',
        ciphertext: 'b3BhcXVlLXRlc3QtY2lwaGVydGV4dA==',
        testId
      };
    },
    async decodePortableBackup(envelope) {
      const snapshot = envelope && backupRegistry.get(envelope.testId);
      if (!snapshot) throw new Error('test vault backup not found');
      return new Map(snapshot);
    },
    async replaceRecords(records) {
      for (const key of Array.from(values.keys())) if (key.startsWith('wird.')) values.delete(key);
      for (const [key, value] of records.entries()) values.set(String(key), String(value));
      return true;
    }
  };

  const window = {
    WirdVault: vault,
    localStorage: storage,
    navigator: options.lockUnavailable ? {} : { locks: { request: function (_name, lockOptions, callback) {
      if (lockOptions && lockOptions.ifAvailable && lockHeld) return Promise.resolve().then(() => callback(null));
      const operation = lockTail.then(async function () {
        lockHeld = true;
        try { return await callback({ name: _name }); }
        finally { lockHeld = false; }
      });
      lockTail = operation.then(() => undefined, () => undefined);
      return operation;
    } } },
    addEventListener() {},
    IhyaAwradCore: core,
    confirm: () => {
      confirmCount += 1;
      return confirmResponses.length ? confirmResponses.shift() : true;
    }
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
    constructor(parts, options) {
      this.parts = parts;
      this.options = options;
      this.size = Buffer.byteLength(parts.map(part => String(part)).join(''), 'utf8');
    }
  }
  const fakeURL = {
    createObjectURL(blob) { exportedBlob = blob; return 'blob:test-export'; },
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

  await window.WirdIhyaAwrad.init();

  function click(action, id, group) {
    const button = {
      getAttribute(name) {
        if (name === 'data-ihya-action') return action;
        if (name === 'data-id') return id;
        if (name === 'data-group') return group;
        return null;
      }
    };
    if (typeof documentHandlers.click !== 'function') return Promise.resolve(false);
    return documentHandlers.click({
      target: {
        closest(selector) {
          return selector === '[data-ihya-action]' ? button : null;
        }
      }
    });
  }

  function exportProgress() {
    if (typeof documentHandlers.click !== 'function') return Promise.resolve(false);
    return documentHandlers.click({
      target: {
        closest(selector) {
          return selector === '#ihyaExportProgress' ? {} : null;
        }
      }
    });
  }

  function importFile(file) {
    if (typeof inputHandlers.change !== 'function') return Promise.resolve(false);
    return inputHandlers.change({ target: { files: [file], value: 'selected' } });
  }

  function rollbackImport() {
    if (typeof documentHandlers.click !== 'function') return Promise.resolve(false);
    return documentHandlers.click({
      target: {
        closest(selector) {
          return selector === '#ihyaRollbackImport' ? rollbackButton : null;
        }
      }
    });
  }

  return {
    storage,
    status,
    click,
    importFile,
    exportProgress,
    rollbackImport,
    downloads,
    get readerCount() { return readerCount; },
    get exportedBlob() { return exportedBlob; },
    get rollbackVisible() { return !rollbackButton.hidden; },
    get confirmCount() { return confirmCount; },
    retryRecovery() { return window.WirdIhyaAwrad.retryRecovery(false); },
    async flush() { await Promise.resolve(); await Promise.resolve(); await new Promise(resolve => setImmediate(resolve)); },
    transactionKeys: { snapshot: 'wird.ihya-awrad.transactionSnapshot.v1', marker: 'wird.ihya-awrad.transactionInProgress.v1', preImport: 'wird.ihya-awrad.preImport.v1' }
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

test('unreadable stored progress is not overwritten by later actions or imports', async () => {
  const corruptRaw = '{"broken":';
  const app = await createHarness(null, { initialRaw: corruptRaw });
  assert.equal(app.storage.peek(STORAGE_KEY), corruptRaw);
  assert.match(app.status.textContent, /الحفظ المحلي غير متاح حاليًا|تعذرت قراءة تقدم الإحياء/);

  await app.click('toggle-wird', 'day-1');
  assert.equal(app.storage.peek(STORAGE_KEY), corruptRaw);
  assert.match(app.status.textContent, /أُوقف الحفظ والاستيراد والتصدير|تعذر قراءة تقدم الإحياء/);

  await app.importFile(payload(dayState({ wordCounts: { 'word-1': 3 } })));
  assert.equal(app.storage.peek(STORAGE_KEY), corruptRaw);
  assert.match(app.status.textContent, /تعذر الاستيراد|متوقفان حفاظًا/);
});

test('an unreadable state re-read blocks later writes without changing the prior raw bytes', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 4 } });
  const app = await createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  app.storage.mismatchNextRead = true;

  await app.click('count-up', 'word-1', 'word');
  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.match(app.status.textContent, /تعذر قراءة الحالة قبل المعاملة|تعذر قراءة تقدم الإحياء|تغير تقدم الإحياء/);

  await app.click('toggle-wird', 'day-1');
  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.match(app.status.textContent, /تعذر قراءة الحالة قبل المعاملة|الحفظ والاستيراد|أوقف الحفظ/);
});

test('a failed localStorage write does not change in-memory progress', async () => {
  const app = await createHarness();
  app.storage.failNextSet = true;
  await app.click('toggle-wird', 'day-1');
  assert.equal(app.storage.peek(STORAGE_KEY), null);
  assert.match(app.status.textContent, /تعذر تثبيت سجل الاسترداد الدائم|تعذر تثبيت التغيير/);

  await app.click('count-up', 'word-1', 'word');
  const saved = JSON.parse(app.storage.peek(STORAGE_KEY));
  const today = Object.keys(saved.days)[0];
  assert.deepEqual(Array.from(saved.days[today].completed), []);
  assert.equal(saved.days[today].wordCounts['word-1'], 1);
});

test('an import is not reported successful when durable storage fails', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 2 } });
  const app = await createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  const incoming = dayState({ completed: ['day-1'], wordCounts: { 'word-1': 9 } });

  app.storage.failNextSet = true;
  await app.importFile(payload(incoming));

  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.match(app.status.textContent, /تعذر الاستيراد|تعذر تثبيت سجل الاسترداد الدائم/);
  assert.doesNotMatch(app.status.textContent, /تم استيراد/);

  await app.click('count-up', 'word-1', 'word');
  const saved = JSON.parse(app.storage.peek(STORAGE_KEY));
  const today = Object.keys(saved.days)[0];
  assert.deepEqual(Array.from(saved.days[today].completed), []);
  assert.equal(saved.days[today].wordCounts['word-1'], 3);
});

test('a read-back mismatch rolls storage back and keeps the prior state', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 4 } });
  const app = await createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  const incoming = dayState({ completed: ['day-1'] });

  app.storage.mismatchNextRead = true;
  await app.importFile(payload(incoming));

  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.match(app.status.textContent, /تعذر الاستيراد|تعذر قراءة الحالة قبل المعاملة/);
  assert.doesNotMatch(app.status.textContent, /تم استيراد/);
});

test('invalid calendar dates are rejected before replacing saved progress', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 5 } });
  const app = await createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  const invalid = {
    version: 1,
    days: {
      '2026-02-30': { completed: [], wordCounts: {}, fajrCounts: {} }
    }
  };

  await app.importFile(payload(invalid));
  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.match(app.status.textContent, /تاريخ غير صحيح/);
});

test('export is blocked when saved progress cannot be read', async () => {
  const corruptRaw = '{"broken":';
  const app = await createHarness(null, { initialRaw: corruptRaw });

  await app.exportProgress();

  assert.deepEqual(app.downloads, []);
  assert.equal(app.storage.peek(STORAGE_KEY), corruptRaw);
  assert.match(app.status.textContent, /تعذر التصدير|تعذر تصدير نسخة موثوقة/);
  assert.match(app.status.textContent, /لم ننشئ نسخة ناقصة/);
});

test('export creates a file when the in-memory progress came from a valid read', async () => {
  const app = await createHarness(dayState({ wordCounts: { 'word-1': 4 } }));

  await app.exportProgress();

  assert.equal(app.downloads.length, 1);
  assert.match(app.downloads[0], /^wird-encrypted-vault-\d{4}-\d{2}-\d{2}\.json$/);
  assert.match(app.status.textContent, /أُنشئت نسخة مشفرة كاملة من وِرد/);
});

test('import preserves more than 730 daily records instead of silently truncating history', async () => {
  const days = Object.create(null);
  const first = Date.UTC(2023, 0, 1);
  for (let index = 0; index < 731; index += 1) {
    const key = new Date(first + index * 86400000).toISOString().slice(0, 10);
    days[key] = { completed: [], wordCounts: {}, fajrCounts: {} };
  }
  const app = await createHarness(dayState());
  const incoming = payload({ version: 1, days });

  assert.ok(incoming.size < 512 * 1024);
  await app.importFile(incoming);

  const saved = JSON.parse(app.storage.peek(STORAGE_KEY));
  assert.equal(Object.keys(saved.days).length, 731);
  assert.ok(Object.prototype.hasOwnProperty.call(saved.days, '2023-01-01'));
  assert.ok(Object.prototype.hasOwnProperty.call(saved.days, '2024-12-31'));
  assert.match(app.status.textContent, /تم استيراد.*تقدم الإحياء القديم إلى الخزنة المشفرة/);
});

test('oversized import files are rejected before FileReader parses them', async () => {
  const app = await createHarness(dayState());
  const readsBefore = app.readerCount;
  await app.importFile({ size: 8 * 1024 * 1024 + 1, text: '{}' });
  assert.equal(app.readerCount, readsBefore);
  assert.match(app.status.textContent, /8 ميبيبايت/);
});

test('a valid import reports success only after the exact state is read back', async () => {
  const app = await createHarness(dayState({ wordCounts: { 'word-1': 1 } }));
  const incoming = dayState({ completed: ['day-1'], wordCounts: { 'word-1': 6 } });
  await app.importFile(payload(incoming));

  const saved = JSON.parse(app.storage.peek(STORAGE_KEY));
  const today = Object.keys(saved.days)[0];
  assert.deepEqual(Array.from(saved.days[today].completed), ['day-1']);
  assert.equal(saved.days[today].wordCounts['word-1'], 6);
  assert.match(app.status.textContent, /تم استيراد.*تقدم الإحياء القديم إلى الخزنة المشفرة/);
});

test('complete encrypted vault import delegates authentication and replacement to the vault API', async () => {
  const exporter = await createHarness(dayState({ completed: ['day-1'], wordCounts: { 'word-1': 7 } }));
  await exporter.exportProgress();
  const text = exporter.exportedBlob.parts.map(part => String(part)).join('');
  const importer = await createHarness(dayState({ wordCounts: { 'word-1': 2 } }));
  await importer.importFile({ size: Buffer.byteLength(text, 'utf8'), text });
  const restored = JSON.parse(importer.storage.peek(STORAGE_KEY));
  const day = Object.keys(restored.days)[0];
  assert.deepEqual(Array.from(restored.days[day].completed), ['day-1']);
  assert.equal(restored.days[day].wordCounts['word-1'], 7);
  assert.match(importer.status.textContent, /تم استيراد الخزنة الكاملة المشفرة/);
});


test('Ihya view is present once, all HTML IDs are unique, and core assets load before app.js', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'HTML IDs must be unique');
  assert.equal((html.match(/<section id="ihyaView"/g) || []).length, 1);
  assert.match(app, /'ihya'/);
  assert.ok(html.indexOf('native-bridge.bundle.js') < html.indexOf('secure-vault-core.js'));
  assert.ok(html.indexOf('secure-vault-core.js') < html.indexOf('ihya-awrad-ui.js'));
  assert.ok(html.indexOf('ihya-awrad-core.js') < html.indexOf('ihya-awrad-ui.js'));
  assert.ok(html.indexOf('ihya-awrad-ui.js') < html.indexOf('app.js'));
  assert.ok(sw.includes('./ihya-awrad-core.js'));
  assert.ok(sw.includes('./ihya-awrad-ui.js'));
});


test('missing Ihya progress is included in the complete encrypted vault backup, while an empty record is protected', async () => {
  const firstRun = await createHarness(null);
  await firstRun.exportProgress();
  assert.equal(firstRun.downloads.length, 1);
  assert.match(firstRun.status.textContent, /أُنشئت نسخة مشفرة كاملة من وِرد/);

  const app = await createHarness(null, { initialRaw: '' });
  assert.equal(app.storage.peek(STORAGE_KEY), '');
  await app.click('toggle-wird', 'day-1');
  await app.exportProgress();
  assert.equal(app.storage.peek(STORAGE_KEY), '');
  assert.equal(app.downloads.length, 0);
  assert.match(app.status.textContent, /تعذر التصدير|تعذر تصدير نسخة موثوقة/);
});

test('export and import use the same actual 8 MiB byte limit', async () => {
  const app = await createHarness(dayState({ wordCounts: { 'word-1': 3 } }));
  const text = payload(dayState()).text;
  const oversized = { size: 8 * 1024 * 1024 + 1, text };
  const reads = app.readerCount;
  await app.importFile(oversized);
  assert.equal(app.readerCount, reads);
  assert.match(app.status.textContent, /8 ميبيبايت/);

  await app.exportProgress();
  assert.ok(app.exportedBlob);
  assert.ok(app.exportedBlob.size > 0 && app.exportedBlob.size <= 8 * 1024 * 1024);
});

test('731 daily records import without truncation and retain every field', async () => {
  const days = Object.create(null);
  const start = new Date();
  start.setHours(12, 0, 0, 0);
  for (let index = 0; index < 731; index += 1) {
    const current = new Date(start);
    current.setDate(current.getDate() - index);
    const key = [current.getFullYear(), String(current.getMonth() + 1).padStart(2, '0'), String(current.getDate()).padStart(2, '0')].join('-');
    days[key] = { completed: ['day-1', 'night-1'], wordCounts: { 'word-1': index % 100 }, fajrCounts: { 'fajr-1': index % 70 } };
  }
  const app = await createHarness(dayState());
  const incoming = payload({ version: 1, days });
  assert.ok(incoming.size < 8 * 1024 * 1024);
  await app.importFile(incoming);
  const saved = JSON.parse(app.storage.peek(STORAGE_KEY));
  assert.deepEqual(saved.days, JSON.parse(JSON.stringify(days)));
  assert.match(app.status.textContent, /تم استيراد.*تقدم الإحياء القديم إلى الخزنة المشفرة/);
});

test('10,000 daily records round-trip through the complete-vault backup interface without truncation', async () => {
  const days = Object.create(null);
  const start = new Date();
  start.setHours(12, 0, 0, 0);
  for (let index = 0; index < 10000; index += 1) {
    const current = new Date(start);
    current.setDate(current.getDate() - index);
    const key = [current.getFullYear(), String(current.getMonth() + 1).padStart(2, '0'), String(current.getDate()).padStart(2, '0')].join('-');
    days[key] = {
      completed: ['day-1', 'night-1'],
      wordCounts: { 'word-1': index % 100000 },
      fajrCounts: { 'fajr-1': index % 100000 }
    };
  }
  const initial = { version: 1, days };
  const exporter = await createHarness(initial);
  await exporter.exportProgress();
  assert.equal(exporter.downloads.length, 1);
  assert.ok(exporter.exportedBlob.size <= 8 * 1024 * 1024);
  const exportedText = exporter.exportedBlob.parts.map(part => String(part)).join('');
  const exported = JSON.parse(exportedText);
  assert.equal(exported.format, 'wird-encrypted-vault-backup');
  assert.equal(exported.payloadType, 'complete-vault');
  assert.equal(exported.cipher, 'AES-256-GCM');
  assert.equal(exported.kdf.name, 'Argon2id-v1.3');
  assert.equal(exportedText.includes('wordCounts'), false);

  const importer = await createHarness(dayState());
  await importer.importFile({ size: Buffer.byteLength(exportedText, 'utf8'), text: exportedText });
  const restored = JSON.parse(importer.storage.peek(STORAGE_KEY));
  assert.deepEqual(restored.days, JSON.parse(JSON.stringify(days)));
  assert.match(importer.status.textContent, /تم استيراد الخزنة الكاملة المشفرة/);
});

test('future dated Ihya completion records are rejected without replacing current progress', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 6 } });
  const app = await createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const key = [tomorrow.getFullYear(), String(tomorrow.getMonth() + 1).padStart(2, '0'), String(tomorrow.getDate()).padStart(2, '0')].join('-');
  await app.importFile(payload({ version: 1, days: { [key]: { completed: ['day-1'], wordCounts: {}, fajrCounts: {} } } }));
  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.match(app.status.textContent, /مستقبلي/);
});

test('cancelled Ihya import reads the selected file but does not replace current data', async () => {
  const app = await createHarness(dayState({ wordCounts: { 'word-1': 4 } }), { confirmResult: false });
  const before = app.storage.peek(STORAGE_KEY);
  const readsBefore = app.readerCount;
  await app.importFile(payload(dayState({ completed: ['day-1'] })));
  assert.equal(app.storage.peek(STORAGE_KEY), before);
  assert.equal(app.readerCount, readsBefore + 1);
  assert.equal(app.confirmCount, 1);
  assert.match(app.status.textContent, /أُلغي الاستيراد/);
});

test('successful Ihya import keeps a verified prior snapshot and explicit rollback restores it', async () => {
  const previous = dayState({ completed: ['night-1'], wordCounts: { 'word-1': 4 }, fajrCounts: { 'fajr-1': 8 } });
  const app = await createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  const incoming = dayState({ completed: ['day-1'], wordCounts: { 'word-1': 90 }, fajrCounts: { 'fajr-1': 60 } });
  await app.importFile(payload(incoming));
  assert.notEqual(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.equal(app.rollbackVisible, true);
  assert.match(app.status.textContent, /يمكنك التراجع/);

  await app.rollbackImport();
  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.equal(app.rollbackVisible, false);
  const restored = JSON.parse(app.storage.peek(STORAGE_KEY));
  assert.deepEqual(restored.days, JSON.parse(JSON.stringify(previous.days)));
  assert.match(app.status.textContent, /أُعيدت نسخة التقدم السابقة/);
});

test('import write failure restores prior data and never claims success', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 5 } });
  const app = await createHarness(previous, { failProgressWrite: true });
  const previousRaw = app.storage.peek(STORAGE_KEY);
  await app.importFile(payload(dayState({ completed: ['day-1'], wordCounts: { 'word-1': 99 } })));
  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  assert.doesNotMatch(app.status.textContent, /تم استيراد/);
  assert.match(app.status.textContent, /تعذر تثبيت التغيير|تعذر تثبيت تقدم الإحياء/);
});

test('empty, malformed and future Ihya records fail without changing saved progress', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 5 } });
  const app = await createHarness(previous);
  const previousRaw = app.storage.peek(STORAGE_KEY);
  await app.importFile({ size: 1, text: '' });
  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
  await app.importFile(payload({ version: 1, days: { '2026-02-30': { completed: [], wordCounts: {}, fajrCounts: {} } } }));
  assert.equal(app.storage.peek(STORAGE_KEY), previousRaw);
});


function makeTransactionSnapshot(previous, next, previousImportRaw = null, nextImportRaw = previousImportRaw, kind = 'save') {
  const previousProgressRaw = JSON.stringify(previous);
  const nextProgressRaw = JSON.stringify(next);
  return {
    app: 'wird-ihya-awrad-transaction',
    version: 1,
    kind,
    createdAt: '2026-12-06T00:00:00.000Z',
    previousProgressRaw,
    previousImportRaw,
    previousProgress: previous,
    nextProgressRaw,
    nextImportRaw
  };
}

test('a prepared Ihya save journal is rolled back and verified on cold start', async () => {
  const previous = dayState({ completed: ['night-1'], wordCounts: { 'word-1': 3 } });
  const next = dayState({ completed: ['day-1'], wordCounts: { 'word-1': 99 } });
  const keys = {
    snapshot: 'wird.ihya-awrad.transactionSnapshot.v1',
    marker: 'wird.ihya-awrad.transactionInProgress.v1'
  };
  const journal = makeTransactionSnapshot(previous, next);
  const app = await createHarness(previous, {
    initialRaw: JSON.stringify(next),
    extraStorage: { [keys.snapshot]: JSON.stringify(journal), [keys.marker]: 'prepared' }
  });
  await app.flush();
  assert.equal(app.storage.peek(STORAGE_KEY), JSON.stringify(previous));
  assert.equal(app.storage.peek(keys.marker), null);
  assert.equal(app.storage.peek(keys.snapshot), null);
  assert.match(app.status.textContent, /استُعيدت الحالة السابقة/);
});

test('a committed Ihya transaction keeps the fully verified new state on cold start', async () => {
  const previous = dayState({ completed: ['night-1'], wordCounts: { 'word-1': 3 } });
  const next = dayState({ completed: ['day-1'], wordCounts: { 'word-1': 99 } });
  const keys = {
    snapshot: 'wird.ihya-awrad.transactionSnapshot.v1',
    marker: 'wird.ihya-awrad.transactionInProgress.v1'
  };
  const journal = makeTransactionSnapshot(previous, next);
  const app = await createHarness(previous, {
    initialRaw: JSON.stringify(next),
    extraStorage: { [keys.snapshot]: JSON.stringify(journal), [keys.marker]: 'committed' }
  });
  await app.flush();
  assert.equal(app.storage.peek(STORAGE_KEY), JSON.stringify(next));
  assert.equal(app.storage.peek(keys.marker), null);
  assert.equal(app.storage.peek(keys.snapshot), null);
  assert.match(app.status.textContent, /اكتملت معاملة الإحياء/);
});

test('an invalid committed Ihya state restores the last verified state', async () => {
  const previous = dayState({ completed: ['night-1'], wordCounts: { 'word-1': 3 } });
  const next = { version: 1, days: { '2026-02-30': { completed: [], wordCounts: {}, fajrCounts: {} } } };
  const keys = {
    snapshot: 'wird.ihya-awrad.transactionSnapshot.v1',
    marker: 'wird.ihya-awrad.transactionInProgress.v1'
  };
  const journal = {
    ...makeTransactionSnapshot(previous, next),
    nextProgressRaw: JSON.stringify(next)
  };
  const app = await createHarness(previous, {
    initialRaw: JSON.stringify(next),
    extraStorage: { [keys.snapshot]: JSON.stringify(journal), [keys.marker]: 'committed' }
  });
  await app.flush();
  assert.equal(app.storage.peek(STORAGE_KEY), JSON.stringify(previous));
  assert.equal(app.storage.peek(keys.marker), null);
  assert.match(app.status.textContent, /الحالة السابقة/);
});

test('Ihya writes fail closed when the browser cannot provide a shared cross-tab lock', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 4 } });
  const app = await createHarness(previous, { lockUnavailable: true });
  const before = app.storage.peek(STORAGE_KEY);
  await app.click('count-up', 'word-1', 'word');
  assert.equal(app.storage.peek(STORAGE_KEY), before);
  assert.match(app.status.textContent, /قفل التخزين المشترك/);
});

test('a new Ihya write recovers an interrupted journal before making another change', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 4 } });
  const next = dayState({ wordCounts: { 'word-1': 8 } });
  const keys = {
    snapshot: 'wird.ihya-awrad.transactionSnapshot.v1',
    marker: 'wird.ihya-awrad.transactionInProgress.v1'
  };
  const journal = makeTransactionSnapshot(previous, next);
  const app = await createHarness(previous, {
    initialRaw: JSON.stringify(next),
    extraStorage: { [keys.snapshot]: JSON.stringify(journal), [keys.marker]: 'prepared' }
  });
  await app.flush();
  const recoveredRaw = app.storage.peek(STORAGE_KEY);
  await app.click('count-up', 'word-1', 'word');
  const finalState = JSON.parse(app.storage.peek(STORAGE_KEY));
  const today = Object.keys(finalState.days)[0];
  assert.equal(finalState.days[today].wordCounts['word-1'], 5);
  assert.notEqual(app.storage.peek(STORAGE_KEY), recoveredRaw);
});


test('concurrent Ihya counter actions serialize and preserve both increments', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 4 } });
  const app = await createHarness(previous);
  await Promise.all([
    app.click('count-up', 'word-1', 'word'),
    app.click('count-up', 'word-1', 'word')
  ]);
  await app.flush();
  const saved = JSON.parse(app.storage.peek(STORAGE_KEY));
  const today = Object.keys(saved.days)[0];
  assert.equal(saved.days[today].wordCounts['word-1'], 6);
});

test('corrupt Ihya transaction journals block writes without deleting recovery evidence', async () => {
  const previous = dayState({ wordCounts: { 'word-1': 4 } });
  const keys = {
    snapshot: 'wird.ihya-awrad.transactionSnapshot.v1',
    marker: 'wird.ihya-awrad.transactionInProgress.v1'
  };
  const app = await createHarness(previous, {
    initialRaw: JSON.stringify(dayState({ wordCounts: { 'word-1': 9 } })),
    extraStorage: { [keys.snapshot]: '{"broken":', [keys.marker]: 'prepared' }
  });
  await app.flush();
  const before = app.storage.peek(STORAGE_KEY);
  await app.click('count-up', 'word-1', 'word');
  assert.equal(app.storage.peek(STORAGE_KEY), before);
  assert.equal(app.storage.peek(keys.snapshot), '{"broken":');
  assert.equal(app.storage.peek(keys.marker), 'prepared');
  assert.match(app.status.textContent, /غير صحيحة|غير مكتمل|سجل المعاملة/);
});
