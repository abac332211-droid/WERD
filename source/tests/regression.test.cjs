'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');
const WirdCore = require('../state-core.js');
const ReminderCore = require('../reminder-core.js');
const WirdAwrad = require('../awrad-core.js');
const SessionCore = require('../session-core.js');
const IhyaAwradCore = require('../ihya-awrad-core.js');

const root = path.resolve(__dirname, '..');
const today = '2026-12-02';

function sampleState(overrides = {}) {
  return {
    schemaVersion: 4,
    theme: 'light',
    favorites: ['morning-ayat'],
    dailyCounts: { [today]: { 'morning:morning-ayat': 1 } },
    personal: [{ id: 'p-1', title: 'استغفار', text: 'أستغفر الله', target: 100, kind: 'dhikr' }],
    personalCounts: { [today]: { 'p-1': 5 } },
    personalDone: {},
    quran: { pages: 604, days: 30, start: today, logs: { [today]: 12 } },
    adhkarSource: 'haddad',
    reminders: { enabled: false, morning: '06:00', evening: '17:00', lastSent: {} },
    muhasabah: { days: {} },
    activeTab: 'today',
    ...overrides
  };
}

class MemoryStorage {
  constructor(initial = {}, failWrite = null) {
    this.map = new Map(Object.entries(initial));
    this.failWrite = failWrite;
    this.failed = false;
  }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) {
    if (!this.failed && this.failWrite && this.failWrite(key, String(value))) {
      this.failed = true;
      throw new Error('simulated quota/write failure');
    }
    this.map.set(key, String(value));
  }
  removeItem(key) { this.map.delete(key); }
}

function storeFor(storage) {
  return WirdCore.createStore(storage, { keys: { main: 'wird.app.state.v1' } });
}

function validToday(value) {
  return WirdCore.isDateKey(value);
}

test('state normalizer accepts the supported schema and preserves progress', () => {
  const result = WirdCore.validateState(sampleState());
  assert.equal(result.valid, true);
  assert.equal(result.state.quran.logs[today], 12);
  assert.equal(result.state.personalCounts[today]['p-1'], 5);
  assert.equal(result.state.schemaVersion, 4);
});

test('paused Quran tracking migrates its old active tab and preserves plan/logs in backups', () => {
  const oldPlan = { pages: 700, days: 45, start: '2026-10-01', logs: { [today]: 18, '2026-11-30': 22 } };
  const checked = WirdCore.validateState(sampleState({ activeTab: 'quran', quran: oldPlan }));
  assert.equal(checked.valid, true, checked.error);
  assert.equal(checked.state.activeTab, 'today');
  assert.equal(checked.state.quran.pages, oldPlan.pages);
  assert.equal(checked.state.quran.days, oldPlan.days);
  assert.equal(checked.state.quran.start, oldPlan.start);
  assert.equal(checked.state.quran.logs[today], 18);
  assert.equal(checked.state.quran.logs['2026-11-30'], 22);
  const backup = WirdCore.createBackup(checked.state, '2026-12-04T00:00:00.000Z');
  const restored = WirdCore.validateBackup(backup);
  assert.equal(restored.valid, true, restored.error);
  assert.equal(restored.state.quran.pages, oldPlan.pages);
  assert.equal(restored.state.quran.logs[today], 18);
  assert.equal(restored.state.quran.logs['2026-11-30'], 22);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.doesNotMatch(html, /id="quranView"|data-tab="quran"|quranSavePages|saveQuranPlan/);
  assert.doesNotMatch(app, /renderQuran|function addPages|function savePages|function savePlan|quran-plus|quran-minus/);
});

test('al-Wird al-Latif follows the bundled PDF text and keeps independent morning/evening wording', () => {
  const initial = WirdCore.validateState(sampleState());
  assert.equal(initial.valid, true, initial.error);
  assert.equal(initial.state.adhkarSource, 'haddad');
  const legacyNawawi = WirdCore.validateState(sampleState({ adhkarSource: 'nawawi' }));
  assert.equal(legacyNawawi.valid, true, legacyNawawi.error);
  assert.equal(legacyNawawi.state.adhkarSource, 'haddad');
  const backup = WirdCore.createBackup(legacyNawawi.state, '2026-12-04T00:00:00.000Z');
  const restored = WirdCore.validateBackup(backup);
  assert.equal(restored.valid, true, restored.error);
  assert.equal(restored.state.adhkarSource, 'haddad');
  assert.equal(WirdCore.validateState(sampleState({ adhkarSource: 'unapproved' })).valid, false);
  const sources = require('../adhkar-source-core.js');
  assert.equal(sources.DEFAULT_SOURCE, 'haddad');
  assert.equal(sources.getSource('nawawi').id, 'haddad');
  assert.equal(sources.isSourceId('nawawi'), false);
  assert.equal(sources.SOURCE.pdfUrl, 'resources/al-wird-al-latif-alhaddad.pdf');
  const morning = sources.getReading('morning'), evening = sources.getReading('evening');
  assert.equal(morning.items.length, 40); assert.equal(evening.items.length, 40);
  const counts = morning.items.filter(item => item.count).map(item => [item.number, item.count]);
  assert.deepEqual(counts, [[1,3],[2,3],[3,3],[4,3],[7,3],[11,3],[12,3],[13,4],[14,3],[15,3],[16,3],[17,7],[18,10],[37,3],[38,3],[40,3]]);
  assert.equal(morning.items[9].count, null);
  assert.match(morning.items[12].text, /وَأَنَّ سَيِّدَنَا مُحَمَّدًا/);
  assert.match(morning.items[15].text, /وَبِمُحَمَّدٍ/);
  assert.doesNotMatch(morning.items[15].text, /وَبِسَيِّدِنَا/);
  assert.match(morning.items[26].text, /أَسْأَلُكَ الْعَافِيَةَ فِي الدُّنْيَا وَالْآخِرَةِ/);
  assert.match(morning.items[26].text, /الْمُعَافَاةَ الدَّائِمَةَ/);
  assert.match(morning.items[30].text, /^أَصْبَحْنَا/);
  assert.match(evening.items[30].text, /^أَمْسَيْنَا/);
  assert.match(morning.items[31].text, /وَعَلَيْكَ نَتَوَكَّلُ وَإِلَيْكَ النُّشُورُ/);
  assert.match(evening.items[31].text, /وَعَلَيْكَ نَتَوَكَّلُ وَإِلَيْكَ الْمَصِيرُ/);
  assert.match(evening.items[12].text, /وَأَنَّ سَيِّدَنَا مُحَمَّدًا/);
  assert.match(evening.items[34].text, /خَيْرَ مَا بَعْدَهَا/);

  assert.match(morning.items[32].text, /أَصْبَحَ الْمُلْكُ/);
  assert.match(evening.items[32].text, /أَمْسَى الْمُلْكُ/);
  assert.match(morning.items[33].text, /خَيْرَ هَذَا الْيَوْمِ/);
  assert.match(evening.items[33].text, /خَيْرَ هَذِهِ اللَّيْلَةِ/);
  assert.match(morning.items[34].text, /خَيْرَ مَا بَعْدَهُ/);
  assert.match(evening.items[34].text, /خَيْرَ مَا بَعْدَهَا/);
  assert.match(morning.items[35].text, /مَا أَصْبَحَ بِي/);
  assert.match(evening.items[35].text, /مَا أَمْسَى بِي/);
  assert.match(morning.items[36].text, /عَدَدَ خَلْقِهِ/);
  assert.equal(morning.items[36].count, 3);
  assert.match(morning.items[37].text, /الْعَظِيمِ وَبِحَمْدِهِ/);
  assert.equal(morning.items[37].count, 3);
  assert.match(morning.items[38].text, /لَا حَوْلَ وَلَا قُوَّةَ/);
  assert.equal(morning.items[38].count, null);
  assert.match(morning.items[39].text, /عَدَدَ كُلِّ ذَرَّةٍ أَلْفَ مَرَّةٍ/);
  assert.match(morning.items[39].text, /مِفْتَاحِ بَابِ رَحْمَةِ اللَّهِ/);
  assert.equal(morning.items[39].count, 3);
  assert.match(sources.getReminder('morning').title, /الصباح/);
  assert.match(sources.getReminder('evening').title, /المساء/);
});
test('v2 state migrates to v4 and keeps all previously stored Wird data', () => {
  const legacy = sampleState({ schemaVersion: 2 });
  delete legacy.muhasabah;
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(legacy) });
  const loaded = storeFor(storage).load(() => sampleState());
  assert.equal(loaded.state.schemaVersion, 4);
  assert.equal(loaded.state.personal[0].id, 'p-1');
  assert.equal(loaded.state.quran.logs[today], 12);
  assert.equal(Object.keys(loaded.state.muhasabah.days).length, 0);
  assert.ok(storage.getItem(WirdCore.DEFAULT_KEYS.backup));
});

test('legacy self-review records are retained only for non-destructive migration', () => {
  const legacyRecord = {
    days: {
      [today]: {
        intention: 'بيانات قديمة', limbs: ['اللسان'], vigilanceNotes: ['سجل سابق'],
        hours: ['worship'], ledgers: { why: 'قديم' }, correctionPlan: 'قديم',
        reflection: 'قديم', completedPeriods: ['dawn-sunrise'],
        commitments: [{ id: 'old-1', title: 'سجل قديم', done: true }]
      }
    }
  };
  const checked = WirdCore.validateState(sampleState({ muhasabah: legacyRecord }));
  assert.equal(checked.valid, true);
  assert.equal(checked.state.muhasabah.days[today].intention, 'بيانات قديمة');
  assert.equal(checked.state.muhasabah.days[today].commitments[0].done, true);

  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.doesNotMatch(html, /muhasabahView|data-tab="muhasabah"|مكتبة الأذكار السابقة|حصن المسلم/);
  assert.doesNotMatch(html, /muhasabah-core\.js/);
  assert.doesNotMatch(app, /renderMuhasabah|WirdMuhasabah|mutateTodayReview/);
  assert.match(app, /const valid=\['today','daily-adhkar','awrad','ihya','settings'\]/);
  assert.match(app, /activeAdhkarKind=detail\.reminder==='evening'\?'evening':'morning'/);
});

test('legacy removed tab IDs migrate to today while keeping historical user data', () => {
  for (const legacyTab of ['adhkar', 'muhasabah', 'quran']) {
    const checked = WirdCore.validateState(sampleState({
      activeTab: legacyTab,
      favorites: ['old-favorite'],
      dailyCounts: { [today]: { 'old:counter': 7 } }
    }));
    assert.equal(checked.valid, true, checked.error);
    assert.equal(checked.state.activeTab, 'today');
    assert.deepEqual(checked.state.favorites, ['old-favorite']);
    assert.equal(checked.state.dailyCounts[today]['old:counter'], 7);
  }
});

test('legacy dhikr counters and favorites survive state normalization but are not an active source catalog', () => {
  const legacy = sampleState({
    favorites: ['morning-ayat'],
    dailyCounts: { [today]: { 'morning:morning-ayat': 2 } },
    activeTab: 'today'
  });
  const checked = WirdCore.validateState(legacy);
  assert.equal(checked.valid, true);
  assert.deepEqual(checked.state.favorites, ['morning-ayat']);
  assert.equal(checked.state.dailyCounts[today]['morning:morning-ayat'], 2);

  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.doesNotMatch(html, /id="adhkarView"|data-tab="adhkar"|حصن المسلم|مكتبة الأذكار السابقة/);
  assert.match(html, /id="daily-adhkarView"/);
  assert.doesNotMatch(app, /\bDHIKR\b|HISN_URL|renderDhikr|copyDhikr|addDhikr/);
});

test('legacy unversioned state migrates to schema v4 without dropping user data', () => {
  const legacy = sampleState();
  delete legacy.schemaVersion;
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(legacy) });
  const loaded = storeFor(storage).load(() => sampleState({ dailyCounts: {}, personal: [], personalCounts: {}, quran: { pages: 604, days: 30, start: today, logs: {} } }));
  assert.equal(loaded.state.schemaVersion, 4);
  assert.equal(loaded.state.quran.logs[today], 12);
  assert.equal(loaded.state.personal[0].id, 'p-1');
  assert.ok(loaded.notice.includes('تحديث') || loaded.notice.includes('ترحيل') || loaded.notice === '');
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).schemaVersion, 4);
  assert.ok(storage.getItem(WirdCore.DEFAULT_KEYS.backup), 'original valid state is kept as recovery backup');
});

test('invalid dates, times, counts, duplicate IDs and unknown reminder types are rejected', () => {
  assert.equal(validToday('2026-02-31'), false);
  assert.equal(WirdCore.validateState(sampleState({ quran: { pages: 604, days: 30, start: '2026-02-31', logs: {} } })).valid, false);
  assert.equal(WirdCore.validateState(sampleState({ reminders: { enabled: false, morning: '24:80', evening: '17:00' } })).valid, false);
  assert.equal(WirdCore.validateState(sampleState({ dailyCounts: { [today]: { x: -1 } } })).valid, false);
  assert.equal(WirdCore.validateState(sampleState({ dailyCounts: null })).valid, false);
  assert.equal(WirdCore.validateState(sampleState({ personal: [sampleState().personal[0], sampleState().personal[0]] })).valid, false);
  assert.equal(WirdCore.validateState(sampleState({ reminders: { enabled: 'yes', morning: '06:00', evening: '17:00' } })).valid, false);
});

test('prototype-polluting keys are rejected in nested state', () => {
  const payload = JSON.parse('{"schemaVersion":2,"theme":"light","favorites":[],"dailyCounts":{"2026-12-02":{"__proto__":1}},"personal":[],"personalCounts":{},"quran":{"pages":604,"days":30,"start":"2026-12-02","logs":{}},"reminders":{"enabled":false,"morning":"06:00","evening":"17:00"},"activeTab":"today"}');
  assert.equal(WirdCore.validateState(payload).valid, false);
});

test('v4 backup validates and v1/v2/v3 backups remain importable', () => {
  const backup = WirdCore.createBackup(sampleState(), '2026-12-02T00:00:00.000Z');
  assert.equal(backup.formatVersion, 4);
  assert.equal(WirdCore.validateBackup(backup).valid, true);
  const v1 = { app: 'wird', version: 1, exportedAt: '2026-01-01T00:00:00Z', state: sampleState({ schemaVersion: 1 }) };
  assert.equal(WirdCore.validateBackup(v1).valid, true);
  const v2State = sampleState({ schemaVersion: 2 });
  delete v2State.muhasabah;
  assert.equal(WirdCore.validateBackup({ app: 'wird', formatVersion: 2, state: v2State }).valid, true);
  const v3State = sampleState({ schemaVersion: 3 });
  delete v3State.personalDone;
  v3State.personal[0] = { id: 'p-1', title: 'استغفار', text: 'أستغفر الله', target: 100, kind: 'dhikr' };
  const migrated = WirdCore.validateBackup({ app: 'wird', formatVersion: 3, state: v3State });
  assert.equal(migrated.valid, true);
  assert.equal(migrated.state.schemaVersion, 4);
  assert.equal(migrated.state.personal[0].mode, 'count');
  assert.equal(migrated.state.personal[0].step, 1);
  assert.deepEqual(Object.keys(migrated.state.personalDone), []);
  assert.equal(WirdCore.validateBackup({ app: 'wird', version: 99, state: sampleState() }).valid, false);
});

test('save verifies read-back and creates a previous-good-state recovery copy', () => {
  const storage = new MemoryStorage();
  const store = storeFor(storage);
  const defaults = sampleState({ favorites: [], dailyCounts: {}, personal: [], personalCounts: {}, quran: { pages: 604, days: 30, start: today, logs: {} } });
  store.load(() => defaults);
  const first = store.save(sampleState());
  assert.equal(first.ok, true);
  const changed = sampleState({ theme: 'dark' });
  assert.equal(store.save(changed).ok, true);
  const recovered = JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.backup));
  assert.equal(recovered.theme, 'light');
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).theme, 'dark');
});

test('corrupt main data is retained and the last validated recovery copy is restored', () => {
  const previous = JSON.stringify(sampleState());
  const storage = new MemoryStorage({
    [WirdCore.DEFAULT_KEYS.main]: '{broken json',
    [WirdCore.DEFAULT_KEYS.backup]: previous
  });
  const loaded = storeFor(storage).load(() => sampleState({ theme: 'dark' }));
  assert.equal(loaded.recovered, true);
  assert.equal(loaded.state.personal[0].text, 'أستغفر الله');
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.corrupt), '{broken json');
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).quran.logs[today], 12);
});

test('transactional import commits only after read-back verification', () => {
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(sampleState({ theme: 'light' })) });
  const store = storeFor(storage);
  store.load(() => sampleState());
  const result = store.importState(sampleState({ theme: 'dark', quran: { pages: 604, days: 30, start: today, logs: { [today]: 44 } } }));
  assert.equal(result.ok, true);
  assert.equal(result.state.theme, 'dark');
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).quran.logs[today], 44);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.importMarker), null);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.preImport), null);
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.backup)).theme, 'light');
});

test('failed transactional import restores the old main and backup values', () => {
  const oldMain = JSON.stringify(sampleState({ theme: 'light' }));
  const oldBackup = JSON.stringify(sampleState({ theme: 'dark' }));
  const selective = new MemoryStorage({
    [WirdCore.DEFAULT_KEYS.main]: oldMain,
    [WirdCore.DEFAULT_KEYS.backup]: oldBackup
  });
  let failed = false;
  selective.failWrite = (key, value) => {
    if (!failed && key === WirdCore.DEFAULT_KEYS.main && value.includes('"theme":"dark"') && value.includes('"schemaVersion":4')) {
      failed = true;
      return true;
    }
    return false;
  };
  const transactional = storeFor(selective);
  transactional.load(() => sampleState());
  const result = transactional.importState(sampleState({ theme: 'dark' }));
  assert.equal(result.ok, false);
  assert.equal(result.rolledBack, true);
  assert.equal(selective.getItem(WirdCore.DEFAULT_KEYS.main), oldMain);
  assert.equal(selective.getItem(WirdCore.DEFAULT_KEYS.backup), oldBackup);
  assert.equal(selective.getItem(WirdCore.DEFAULT_KEYS.importMarker), null);
});


test('failed ordinary save does not replace the previously validated state', () => {
  const initial = JSON.stringify(sampleState({ theme: 'light' }));
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: initial });
  const store = storeFor(storage);
  store.load(() => sampleState());
  let failed = false;
  storage.failWrite = (key, value) => {
    if (!failed && key === WirdCore.DEFAULT_KEYS.main && value.includes('\"theme\":\"dark\"')) {
      failed = true;
      return true;
    }
    return false;
  };
  const result = store.save(sampleState({ theme: 'dark' }));
  assert.equal(result.ok, false);
  assert.equal(result.rolledBack, true);
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).theme, 'light');
});

test('corrupt state without recovery backup is preserved and flagged for manual restore', () => {
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: '{damaged' });
  const loaded = storeFor(storage).load(() => sampleState({ theme: 'dark' }));
  assert.equal(loaded.corrupt, true);
  assert.equal(loaded.persistent, false);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.corrupt), '{damaged');
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.main), '{damaged');
});


test('a valid external backup can repair a corrupt primary store without erasing its raw evidence', () => {
  const damaged = '{damaged-primary-state';
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: damaged });
  const store = storeFor(storage);
  const loaded = store.load(() => sampleState({ theme: 'dark' }));
  assert.equal(loaded.corrupt, true);
  const imported = store.importState(sampleState({ theme: 'dark' }));
  assert.equal(imported.ok, true);
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).theme, 'dark');
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.corrupt), damaged);
});

test('startup recovers an interrupted import before loading state', () => {
  const oldMain = JSON.stringify(sampleState({ theme: 'light' }));
  const oldBackup = JSON.stringify(sampleState({ theme: 'dark' }));
  const storage = new MemoryStorage({
    [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(sampleState({ theme: 'light', personal: [] })),
    [WirdCore.DEFAULT_KEYS.backup]: oldBackup,
    [WirdCore.DEFAULT_KEYS.preImport]: JSON.stringify({ main: oldMain, backup: oldBackup }),
    [WirdCore.DEFAULT_KEYS.importMarker]: '1'
  });
  const loaded = storeFor(storage).load(() => sampleState());
  assert.equal(loaded.recovered, true);
  assert.equal(loaded.state.theme, 'light');
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.importMarker), null);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.preImport), null);
});

test('service worker requires core assets, skips optional failures and preserves the previous shell on failed install', async () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(sw.includes('const REQUIRED_APP_SHELL = ['));
  assert.ok(sw.includes('const OPTIONAL_APP_SHELL = ['));
  assert.ok(sw.includes('key.startsWith(CACHE_PREFIX)'));
  assert.ok(sw.includes("request.method !== 'GET'"));
  for (const asset of ['./index.html', './app.js', './state-core.js', './adhkar-source-core.js', './ihya-awrad-core.js', './ihya-awrad-ui.js']) {
    assert.ok(sw.includes(asset), 'app shell names required asset ' + asset);
  }

  async function runInstall(failRequired, failOptional) {
    const handlers = Object.create(null);
    const cacheName = (sw.match(/const CACHE_NAME = '([^']+)'/) || [])[1];
    const names = new Set(['wird-shell-v1.4.9-good']);
    const removed = [];
    let requiredAssets = [];
    const cache = {
      async addAll(assets) {
        requiredAssets = assets.slice();
        if (failRequired && assets.includes(failRequired)) throw new Error('required asset unavailable: ' + failRequired);
        names.add(cacheName);
      },
      async add(asset) {
        if (failOptional && asset === failOptional) throw new Error('optional asset unavailable: ' + asset);
      }
    };
    const caches = {
      async open(name) { names.add(name); return cache; },
      async delete(name) { removed.push(name); names.delete(name); return true; },
      async keys() { return Array.from(names); }
    };
    const self = {
      location: { origin: 'https://werd.test' },
      clients: { async claim() {} },
      async skipWaiting() {}
    };
    self.addEventListener = (name, handler) => { handlers[name] = handler; };
    vm.runInNewContext(sw, { self, caches, console });
    let pending;
    handlers.install({ waitUntil(promise) { pending = promise; } });
    try {
      await pending;
      return { ok: true, names, removed, requiredAssets, cacheName };
    } catch (error) {
      return { ok: false, error, names, removed, requiredAssets, cacheName };
    }
  }

  const optionalFailure = await runInstall(null, './icon-512.png');
  assert.equal(optionalFailure.ok, true, 'an optional image failure must not prevent installation');
  assert.ok(optionalFailure.requiredAssets.includes('./app.js'));
  assert.ok(optionalFailure.requiredAssets.includes('./state-core.js'));
  assert.ok(optionalFailure.names.has(optionalFailure.cacheName));

  for (const required of ['./app.js', './state-core.js']) {
    const failed = await runInstall(required, null);
    assert.equal(failed.ok, false, 'installation must fail when ' + required + ' is missing');
    assert.ok(failed.removed.includes(failed.cacheName), 'the incomplete new cache is removed');
    assert.ok(failed.names.has('wird-shell-v1.4.9-good'), 'previous good cache remains untouched');
  }
});

test('PWA exposes the embedded Haddad morning/evening text, keeps Ihya separate and omits the Quran tracker', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const pwaWorkflow = fs.readFileSync(path.join(root, '..', '.github/workflows/verify-pwa.yml'), 'utf8');
  const browserFixture = fs.readFileSync(path.join(root, 'tests/browser/argon2-csp.html'), 'utf8');
  const bridgeEntry = fs.readFileSync(path.join(root, 'native-bridge-entry.mjs'), 'utf8');
  let bridgeIsIgnored = false;
  try {
    execFileSync('git', ['check-ignore', '--quiet', 'source/native-bridge.bundle.js'], { cwd: path.dirname(root) });
    bridgeIsIgnored = true;
  } catch (_) {}

  assert.equal(pkg.version, '1.5.0');
  assert.match(pwaWorkflow, /cp source\/resources\/al-wird-al-latif-alhaddad\.pdf "\$PACKAGE_DIR\/resources\//);
  assert.match(pwaWorkflow, /resources\/al-wird-al-latif-alhaddad\.pdf(?: native-bridge\.bundle\.js)?; do/);
  assert.ok(sw.includes(`wird-shell-v${pkg.version}`));
  assert.equal(manifest.lang, 'ar');
  assert.equal(manifest.dir, 'rtl');
  assert.ok(html.indexOf('state-core.js') < html.indexOf('adhkar-source-core.js'));
  assert.ok(html.indexOf('adhkar-source-core.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('ihya-awrad-core.js') < html.indexOf('ihya-awrad-ui.js'));
  assert.ok(html.indexOf('ihya-awrad-ui.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('awrad-core.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('session-core.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('reminder-core.js') < html.indexOf('native-bridge.bundle.js'));
  assert.ok(html.indexOf('native-bridge.bundle.js') < html.indexOf('native-reminders.js'));
  assert.ok(html.indexOf('native-reminders.js') < html.indexOf('app.js'));

  assert.match(html, /id="daily-adhkarView"/);
  assert.match(html, /data-adhkar-kind="morning"/);
  assert.match(html, /data-adhkar-kind="evening"/);
  assert.match(html, /id="adhkarTextList"/);
  assert.match(html, /resources\/al-wird-al-latif-alhaddad\.pdf/);
  assert.doesNotMatch(html, /adhkarSourceSelect|كتاب الأذكار.*النووي/);
  assert.match(html, /id="ihyaView"/);
  assert.match(html, /data-tab="ihya"/);
  assert.match(html, /id="ihyaDayList"/);
  assert.match(html, /id="ihyaNightRanks"/);
  assert.match(html, /id="sessionTimerDisplay"/);
  assert.doesNotMatch(html, /id="quranView"|data-tab="quran"|quranSavePages|saveQuranPlan/);
  assert.doesNotMatch(html, /id="adhkarView"|id="muhasabahView"|data-tab="adhkar"|data-tab="muhasabah"/);
  assert.doesNotMatch(html, /حصن المسلم|مكتبة الأذكار السابقة|محاسبة النفس/);
  assert.doesNotMatch(html, /muhasabah-core\.js|qurancomplex\.gov\.sa/);
  assert.doesNotMatch(app, /\bDHIKR\b|HISN_URL|WirdMuhasabah|renderMuhasabah|QURAN_COMPLEX_URL/);
  assert.ok(sw.includes('./adhkar-source-core.js'));
  assert.ok(sw.includes('./ihya-awrad-core.js'));
  assert.ok(sw.includes('./ihya-awrad-ui.js'));
  assert.ok(sw.includes('./resources/al-wird-al-latif-alhaddad.pdf'));

  for (const asset of ['./index.html','./styles.css','./state-core.js','./adhkar-source-core.js','./ihya-awrad-core.js','./ihya-awrad-ui.js','./awrad-core.js','./session-core.js','./reminder-core.js','./native-reminders.js','./app.js','./manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png']) {
    assert.ok(fs.existsSync(path.join(root, asset.replace(/^\.\//, ''))), `asset exists: ${asset}`);
    assert.ok(sw.includes(asset), `asset is precached: ${asset}`);
  }
  assert.ok(sw.includes('./native-bridge.bundle.js'), 'the generated bridge remains required by the offline shell');
  assert.match(pkg.scripts['build:native'], /native-bridge-entry\.mjs/);
  assert.match(pkg.scripts['build:native'], /--outfile=native-bridge\.bundle\.js/);
  assert.ok(bridgeEntry.includes("import { argon2id } from 'hash-wasm'"));
  assert.equal(bridgeIsIgnored, true, 'generated bridge is ignored instead of being treated as source');
  assert.match(pwaWorkflow, /npm run build:web/);
  assert.match(pwaWorkflow, /npm run verify:browser/);
  assert.match(html, /Content-Security-Policy/);
  assert.ok(html.includes('الإصدار 1.5.0'));
  assert.ok(html.includes('id="requestStoragePersistence"'));
  assert.ok(app.includes("vault.requestStoragePersistence()"));
  assert.ok(app.includes("updateStorageProtectionStatus()"));
});

test('production CSP enables WebAssembly only and the browser fixture uses the same policy', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const fixture = fs.readFileSync(path.join(root, 'tests/browser/argon2-csp.html'), 'utf8');
  const extract = source => {
    const match = source.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
    assert.ok(match, 'CSP meta tag exists');
    return match[1];
  };
  const productionPolicy = extract(html);
  assert.equal(extract(fixture), productionPolicy);
  assert.match(productionPolicy, /script-src 'self' 'wasm-unsafe-eval'/);
  assert.doesNotMatch(productionPolicy, /(?:^|[\\s;])'unsafe-eval'(?:$|[\\s;])/);
  assert.match(productionPolicy, /object-src 'none'/);
});

test('all first-party JavaScript files pass the Node syntax checker', () => {
  for (const file of ['state-core.js','adhkar-source-core.js','ihya-awrad-core.js','ihya-awrad-ui.js','awrad-core.js','session-core.js','reminder-core.js','native-bridge-entry.mjs','native-reminders.js','app.js','sw.js']) {
    execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
  }
});


test('daily reminder schedule accepts only valid local HH:MM times', () => {
  assert.deepEqual(ReminderCore.parseTime('06:05'), { hour: 6, minute: 5 });
  assert.deepEqual(ReminderCore.parseTime('23:59'), { hour: 23, minute: 59 });
  for (const value of ['6:05', '24:00', '12:60', '', null, 'ab:cd']) {
    assert.equal(ReminderCore.parseTime(value), null, `reject ${String(value)}`);
  }
});

test('reminder and theme mutations commit only the latest state after durable verification', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /async function mutateAppState\(mutator,expectedState\)/);
  assert.match(app, /const next=cloneState\(latest\)/);
  assert.match(app, /const result=stateStore\.save\(next\)/);
  assert.match(app, /if\(!result\.ok\)\{/);
  assert.match(app, /state=result\.state\|\|latest/);
  assert.match(app, /const saved=await mutateAppState\(draft=>\{draft\.reminders=next;\},expected\)/);
  assert.match(app, /const saved=await mutateAppState\(draft=>\{draft\.theme=nextTheme;\},expected\)/);
});

test('browser reminders tolerate a short polling delay but never fire early or late', () => {
  const scheduled = new Date(2026, 11, 5, 6, 0, 0, 0);
  assert.equal(ReminderCore.isWithinReminderWindow(scheduled, '06:00'), true);
  assert.equal(ReminderCore.isWithinReminderWindow(new Date(2026, 11, 5, 6, 1, 59), '06:00'), true);
  assert.equal(ReminderCore.isWithinReminderWindow(new Date(2026, 11, 5, 6, 2, 0), '06:00'), false);
  assert.equal(ReminderCore.isWithinReminderWindow(new Date(2026, 11, 5, 5, 59, 59), '06:00'), false);
  assert.equal(ReminderCore.isWithinReminderWindow(scheduled, '25:00'), false);
  assert.equal(ReminderCore.isWithinReminderWindow(scheduled, '06:00', 0), false);
});

test('native schedule builds exactly two daily reminders with stable IDs and local clock fields', () => {
  const items = ReminderCore.buildDailyNotifications({ enabled: true, morning: '05:30', evening: '18:45' });
  assert.equal(items.length, 2);
  assert.deepEqual(items.map(item => item.id), [ReminderCore.MORNING_ID, ReminderCore.EVENING_ID]);
  assert.deepEqual(items[0].schedule, { on: { hour: 5, minute: 30 }, allowWhileIdle: true });
  assert.deepEqual(items[1].schedule, { on: { hour: 18, minute: 45 }, allowWhileIdle: true });
  assert.equal(items[0].extra.tab, 'daily-adhkar');
  assert.equal(items[1].extra.tab, 'daily-adhkar');
  assert.ok(items.every(item => !('category' in item.extra)));
  assert.ok(items.every(item => item.schedule.allowWhileIdle === true));
  assert.ok(items.every(item => !('at' in item.schedule)));
});

test('disabled native reminders produce an empty schedule and invalid settings throw', () => {
  assert.deepEqual(ReminderCore.buildDailyNotifications({ enabled: false, morning: '06:00', evening: '17:00' }), []);
  assert.throws(() => ReminderCore.buildDailyNotifications({ enabled: true, morning: '25:00', evening: '17:00' }), /Invalid reminder time/);
});

function nativePluginMock(options = {}) {
  const calls = [];
  const pending = new Set(options.pending || []);
  const permission = options.permission || 'granted';
  return {
    calls,
    async checkPermissions() { calls.push(['checkPermissions']); return { display: permission }; },
    async requestPermissions() { calls.push(['requestPermissions']); return { display: options.requestedPermission || 'granted' }; },
    async createChannel(channel) { calls.push(['createChannel', channel]); },
    async schedule(args) {
      calls.push(['schedule', args]);
      for (const item of args.notifications) pending.add(item.id);
    },
    async cancel(args) {
      calls.push(['cancel', args]);
      for (const item of args.notifications) pending.delete(item.id);
    },
    async getPending() { calls.push(['getPending']); return { notifications: [...pending].map(id => ({ id })) }; }
  };
}

test('native schedule requests permission only when asked and verifies scheduled IDs', async () => {
  const plugin = nativePluginMock({ permission: 'prompt' });
  const denied = await ReminderCore.syncNativeReminders(plugin, { enabled: true, morning: '06:00', evening: '17:00' }, { platform: 'android', requestPermission: false });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'permission-denied');
  assert.equal(plugin.calls.some(call => call[0] === 'schedule'), false);

  const plugin2 = nativePluginMock({ permission: 'prompt' });
  const result = await ReminderCore.syncNativeReminders(plugin2, { enabled: true, morning: '06:00', evening: '17:00' }, { platform: 'android', requestPermission: true });
  assert.equal(result.ok, true);
  assert.equal(result.scheduled, 2);
  assert.ok(plugin2.calls.some(call => call[0] === 'requestPermissions'));
  const channelCall = plugin2.calls.find(call => call[0] === 'createChannel');
  assert.ok(channelCall);
  assert.equal(channelCall[1].id, 'wird-reminders-v2');
  assert.equal(channelCall[1].importance, 4);
  assert.equal(channelCall[1].vibration, true);
  assert.equal(channelCall[1].sound, 'wird_chime.wav');
  assert.ok(plugin2.calls.some(call => call[0] === 'getPending'));
});

test('native schedule read-back failure is not reported as success', async () => {
  const plugin = nativePluginMock();
  plugin.getPending = async () => ({ notifications: [] });
  const result = await ReminderCore.syncNativeReminders(plugin, { enabled: true, morning: '06:00', evening: '17:00' }, { platform: 'ios' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'schedule-readback-failed');
});

test('missing pending-notification read-back capability fails closed', async () => {
  const plugin = nativePluginMock();
  plugin.getPending = undefined;
  const enabled = await ReminderCore.syncNativeReminders(plugin, { enabled: true, morning: '06:00', evening: '17:00' }, { platform: 'android' });
  assert.equal(enabled.ok, false);
  assert.equal(enabled.code, 'pending-unavailable');
  const disabled = await ReminderCore.syncNativeReminders(plugin, { enabled: false }, { platform: 'android' });
  assert.equal(disabled.ok, false);
  assert.equal(disabled.code, 'pending-unavailable');
});

test('native disable cancels only Wird-owned reminder IDs and verifies cancellation', async () => {
  const plugin = nativePluginMock({ pending: [ReminderCore.MORNING_ID, ReminderCore.EVENING_ID, 9999] });
  const result = await ReminderCore.syncNativeReminders(plugin, { enabled: false }, { platform: 'android' });
  assert.equal(result.ok, true);
  assert.deepEqual(plugin.calls.find(call => call[0] === 'cancel')[1].notifications, [{ id: ReminderCore.MORNING_ID }, { id: ReminderCore.EVENING_ID }]);
  assert.deepEqual([...await (async () => new Set((await plugin.getPending()).notifications.map(item => item.id)))()], [9999]);
});

test('test notification requires permission and is scheduled ten seconds ahead', async () => {
  const plugin = nativePluginMock({ permission: 'prompt' });
  const base = 1800000000000;
  const result = await ReminderCore.scheduleTestNotification(plugin, 'android', { now: () => base, requestPermission: true });
  assert.equal(result.ok, true);
  assert.equal(result.at.getTime(), base + 10000);
  const scheduled = plugin.calls.find(call => call[0] === 'schedule')[1].notifications[0];
  assert.equal(scheduled.id, ReminderCore.TEST_ID);
  assert.equal(scheduled.schedule.at.getTime(), base + 10000);
});

test('test notification is not reported successful if its pending ID cannot be read back', async () => {
  const plugin = nativePluginMock();
  plugin.getPending = async () => ({ notifications: [] });
  const result = await ReminderCore.scheduleTestNotification(plugin, 'android', { now: () => 1800000000000 });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'test-readback-failed');
});

test('Android alert assets and CI wiring include the monochrome icon and bundled chime', () => {
  const workflow = fs.readFileSync(path.join(root, '..', '.github/workflows/build-android.yml'), 'utf8');
  const sound = fs.readFileSync(path.join(root, 'resources/android/raw/wird_chime.wav'));
  assert.equal(sound.toString('ascii', 0, 4), 'RIFF');
  assert.equal(sound.toString('ascii', 8, 12), 'WAVE');
  assert.match(workflow, /resources\/android\/raw\/wird_chime\.wav/);
  assert.match(workflow, /cp resources\/al-wird-al-latif-alhaddad\.pdf web\/resources\//);
  assert.match(fs.readFileSync(path.join(root, 'reminder-core.js'), 'utf8'), /sound: 'wird_chime\.wav'/);
});

test('app exposes native and browser reminder paths without requesting exact-alarm permissions', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const workflow = fs.readFileSync(path.join(root, '..', '.github/workflows/build-android.yml'), 'utf8');
  const capacitorVersion = pkg.dependencies['@capacitor/core'];
  assert.match(capacitorVersion, /^7\./);
  assert.equal(pkg.dependencies['@capacitor/android'], capacitorVersion);
  assert.equal(pkg.devDependencies['@capacitor/cli'], capacitorVersion);
  assert.match(pkg.dependencies['@capacitor/local-notifications'], /^7\./);
  assert.equal(pkg.overrides.tar, '8.1.3');
  assert.equal(pkg.overrides.glob, '14.0.7');
  assert.equal(pkg.overrides.minimatch, '11.0.10');
  assert.ok(pkg.devDependencies.esbuild);
  assert.match(html, /native-bridge\.bundle\.js/);
  assert.match(app, /restoreNativeReminderSchedules/);
  assert.match(app, /scheduleTest/);
  assert.doesNotMatch(workflow, /SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM/);
  assert.match(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'), /ic_stat_wird/);
  assert.ok(fs.existsSync(path.join(root, 'resources/android/drawable/ic_stat_wird.xml')));
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'), /SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM/);
});

test('HTML document IDs are unique and all referenced first-party assets exist or are generated', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const ids = Array.from(html.matchAll(/\\sid="([^"]+)"/g), match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id attributes are not allowed');
  const refs = Array.from(html.matchAll(/(?:src|href)="(?!https?:|#|data:|mailto:|tel:)([^"?]+)(?:\\?[^" ]*)?"/g), match => match[1]);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const ref of refs) {
    const safePath = path.resolve(root, ref.replace(/^\.\//, ''));
    assert.ok(safePath.startsWith(root + path.sep), `asset path must stay inside project: ${ref}`);
    if (ref === 'native-bridge.bundle.js') {
      assert.ok(pkg.scripts['build:native'].includes('native-bridge-entry.mjs'));
      assert.ok(pkg.scripts['build:native'].includes('--outfile=native-bridge.bundle.js'));
      let ignored = false;
      try {
        execFileSync('git', ['check-ignore', '--quiet', 'source/native-bridge.bundle.js'], { cwd: path.dirname(root) });
        ignored = true;
      } catch (_) {}
      assert.equal(ignored, true, 'generated bridge is deliberately not tracked as source');
      continue;
    }
    assert.ok(fs.existsSync(safePath), `referenced asset exists: ${ref}`);
  }
});
test('active navigation keeps aria-current synchronized with the selected tab', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const switchTab = app.match(/function switchTab\([^)]*\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(switchTab, 'switchTab function exists');
  assert.match(switchTab[1], /button\.setAttribute\('aria-current','page'\)/);
  assert.match(switchTab[1], /button\.removeAttribute\('aria-current'\)/);
  assert.match(switchTab[1], /button\.dataset\.tab===tab/);
});

test('native reminder action is routed to the independent morning/evening adhkar tab', async () => {
  const adapter = fs.readFileSync(path.join(root, 'native-reminders.js'), 'utf8');
  assert.match(adapter, /tab: extra\.tab === 'daily-adhkar' \? 'daily-adhkar' : \(extra\.tab === 'ihya' \? 'ihya' : 'settings'\)/);
  assert.doesNotMatch(adapter, /tab: extra\.tab === 'adhkar'/);
  const reminders = fs.readFileSync(path.join(root, 'reminder-core.js'), 'utf8');
  assert.match(reminders, /extra: \{ app: 'wird', reminder: 'morning', tab: 'daily-adhkar' \}/);
  assert.match(reminders, /extra: \{ app: 'wird', reminder: 'evening', tab: 'daily-adhkar' \}/);
  assert.doesNotMatch(reminders, /tab: 'adhkar'/);
});

test('native notification action listener attaches once across repeated schedule restores', async () => {
  const adapter = fs.readFileSync(path.join(root, 'native-reminders.js'), 'utf8');
  let registrations = 0;
  const window = {
    WirdReminderCore: ReminderCore,
    WirdNativeBridge: {
      isNative: true,
      platform: 'android',
      LocalNotifications: {
        async addListener(eventName) {
          assert.equal(eventName, 'localNotificationActionPerformed');
          registrations++;
        }
      }
    },
    dispatchEvent() {}
  };
  vm.runInNewContext(adapter, { window });
  assert.equal(await window.WirdNativeReminders.attachActionHandler(), true);
  const second = await window.WirdNativeReminders.attachActionHandler();
  assert.equal(second, true);
  assert.equal(registrations, 1);
});


test('state v4 persists personal tracking modes, steps, archive state and daily manual checks', () => {
  const data = sampleState({
    personal: [
      { id: 'p-count', title: 'استغفار', text: '', target: 1000, kind: 'dhikr', mode: 'count', step: 100 },
      { id: 'p-check', title: 'سورة الملك', text: 'قبل النوم', target: 1, kind: 'quran', mode: 'check', step: 1 },
      { id: 'p-old', title: 'ورد مؤرشف', text: '', target: 20, mode: 'count', step: 1, archived: true }
    ],
    personalCounts: { [today]: { 'p-count': 300 } },
    personalDone: { [today]: { 'p-check': true } }
  });
  const result = WirdCore.validateState(data);
  assert.equal(result.valid, true, result.error);
  assert.equal(result.state.personal[0].step, 100);
  assert.equal(result.state.personal[1].mode, 'check');
  assert.equal(result.state.personal[2].archived, true);
  assert.equal(result.state.personalDone[today]['p-check'], true);
});

test('state v4 rejects reserved personal identifiers', () => {
  const invalid = sampleState({
    personal: [{ id: '__proto__', title: 'ورد', text: '', target: 1, kind: 'personal' }]
  });
  assert.equal(WirdCore.validateState(invalid).valid, false);
});

test('state v4 rejects invalid manual markers, impossible dates, unsafe keys and invalid steps', () => {
  assert.equal(WirdCore.validateState(sampleState({ personalDone: { [today]: { 'p-1': 'true' } } })).valid, false);
  assert.equal(WirdCore.validateState(sampleState({ personalDone: { '2026-02-30': { 'p-1': true } } })).valid, false);
  const unsafe = JSON.parse(JSON.stringify(sampleState()));
  unsafe.personalDone = { [today]: JSON.parse('{"__proto__":true}') };
  assert.equal(WirdCore.validateState(unsafe).valid, false);
  assert.equal(WirdCore.validateState(sampleState({
    personal: [{ id: 'p-1', title: 'ورد', text: '', target: 10, mode: 'count', step: 11 }]
  })).valid, false);
});

test('v3 legacy personal awrad retain one-by-one counting after migration', () => {
  const legacy = sampleState({ schemaVersion: 3 });
  delete legacy.personalDone;
  legacy.personal[0] = { id: 'p-1', title: 'استغفار', text: 'أستغفر الله', target: 100, kind: 'dhikr' };
  const result = WirdCore.validateState(legacy);
  assert.equal(result.valid, true);
  assert.equal(result.state.personal[0].mode, 'count');
  assert.equal(result.state.personal[0].step, 1);
  assert.equal(result.state.personalCounts[today]['p-1'], 5);
});

test('manual misbahah adds configured batches and clamps exactly at the target', () => {
  const wird = WirdAwrad.normalizeWird({ id: 'p-1', title: 'الاستغفار', target: 1000, step: 100, mode: 'count' });
  let count = 0;
  for (let i = 0; i < 9; i += 1) count = WirdAwrad.applyBatchDelta(count, 100, 1000);
  assert.equal(count, 900);
  count = WirdAwrad.applyBatchDelta(count, 100, 1000);
  assert.equal(count, 1000);
  assert.equal(WirdAwrad.applyBatchDelta(count, 100, 1000), 1000);
  const progress = WirdAwrad.getProgress(wird, { 'p-1': count }, {});
  assert.equal(progress.autoDone, true);
  assert.equal(progress.done, true);
  assert.equal(progress.remaining, 0);
});

test('misbahah undo never becomes negative and fractional deltas are ignored', () => {
  assert.equal(WirdAwrad.applyBatchDelta(250, -100, 1000), 150);
  assert.equal(WirdAwrad.applyBatchDelta(20, -100, 1000), 0);
  assert.equal(WirdAwrad.applyBatchDelta(10, 1.5, 1000), 10);
});

test('manual completion is independent from partial counter progress', () => {
  const wird = WirdAwrad.normalizeWird({ id: 'p-1', title: 'ورد', target: 100, step: 10, mode: 'count' });
  const partial = { 'p-1': 40 };
  assert.equal(WirdAwrad.isCompleted(wird, partial, { 'p-1': true }), true);
  assert.equal(WirdAwrad.getCount(wird, partial), 40);
  assert.equal(WirdAwrad.isCompleted(wird, partial, {}), false);
});

test('check-only personal wird completes using manual check without a counter', () => {
  const wird = WirdAwrad.normalizeWird({ id: 'p-check', title: 'قراءة الملك', target: 1, mode: 'check' });
  assert.equal(wird.mode, 'check');
  assert.equal(WirdAwrad.isCompleted(wird, {}, {}), false);
  assert.equal(WirdAwrad.isCompleted(wird, {}, { 'p-check': true }), true);
  assert.equal(WirdAwrad.getProgress(wird, {}, { 'p-check': true }).percent, 100);
});

test('daily summary excludes archived entries and history follows selected date', () => {
  const active = WirdAwrad.normalizeWird({ id: 'p-1', title: 'استغفار', target: 10, step: 1, mode: 'count' });
  const archived = WirdAwrad.normalizeWird({ id: 'p-2', title: 'قديم', target: 1, mode: 'check', archived: true });
  assert.deepEqual(WirdAwrad.summarizeDay([active, archived], { 'p-1': 2 }, {}), {
    total: 1, done: 0, remaining: 1
  });
  const history = WirdAwrad.getWirdHistory(active, {
    '2026-12-01': { 'p-1': 10 }, '2026-12-02': { 'p-1': 2 }
  }, {}, '2026-12-02', 7);
  assert.equal(history.length, 7);
  assert.equal(history[5].dateKey, '2026-12-01');
  assert.equal(history[5].status, 'done');
  assert.equal(history[6].dateKey, '2026-12-02');
  assert.equal(history[6].status, 'partial');
});

test('awrad core rejects impossible dates and unsafe IDs', () => {
  assert.equal(WirdAwrad.isDateKey('2026-12-02'), true);
  assert.equal(WirdAwrad.isDateKey('2026-02-30'), false);
  assert.equal(WirdAwrad.normalizeWird({ id: '__proto__', title: 'باطل', target: 1 }), null);
});

test('awrad interface wires date, archive, filters and safe text rendering', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(html, /id="awradSelectedDate"/);
  assert.match(html, /id="awradArchiveToggle"/);
  assert.match(html, /data-awrad-filter="remaining"/);
  assert.match(html, /name="step"/);
  assert.match(app, /list\.replaceChildren\(\)/);
  assert.match(app, /description\.textContent = wird\.text/);
  assert.match(app, /wird-toggle-done/);
  assert.match(app, /wird-delta/);
  assert.match(app, /wird-archive/);
});

test('stopwatch persists elapsed time and resumes without resetting', () => {
  let s = SessionCore.start(SessionCore.createSession(), 1000);
  assert.equal(SessionCore.snapshot(s, 6000).elapsedMs, 5000);
  s = SessionCore.pause(s, 7000);
  assert.equal(s.elapsedMs, 6000);
  s = SessionCore.start(s, 10000);
  assert.equal(SessionCore.snapshot(s, 12000).elapsedMs, 8000);
});
test('countdown freezes at zero after reaching its duration', () => {
  let s = SessionCore.setMode(SessionCore.createSession(), 'countdown');
  s = SessionCore.setTargetMinutes(s, 1);
  s = SessionCore.start(s, 1000);
  const v = SessionCore.snapshot(s, 61000);
  assert.equal(v.remainingMs, 0);
  assert.equal(v.elapsedMs, 60000);
  assert.equal(v.state.status, 'finished');
  assert.equal(v.state.startedAt, null);
});
test('mode and duration cannot be changed during a running or paused session', () => {
  let s = SessionCore.start(SessionCore.createSession(), 1000);
  assert.equal(SessionCore.setMode(s, 'countdown'), null);
  assert.equal(SessionCore.setTargetMinutes(s, 10), null);
  s = SessionCore.pause(s, 2000);
  assert.equal(SessionCore.setMode(s, 'countdown'), null);
  assert.equal(SessionCore.setTargetMinutes(s, 10), null);
  s = SessionCore.reset(s);
  s = SessionCore.setMode(s, 'countdown');
  s = SessionCore.setTargetMinutes(s, 10);
  assert.equal(s.targetSeconds, 600);
  assert.equal(s.status, 'idle');
});
test('manual finish freezes elapsed time before countdown target', () => {
  let s = SessionCore.setMode(SessionCore.createSession(), 'countdown');
  s = SessionCore.setTargetMinutes(s, 10);
  s = SessionCore.start(s, 1000);
  s = SessionCore.finish(s, 61000);
  assert.equal(s.status, 'finished');
  assert.equal(s.elapsedMs, 60000);
  assert.equal(s.startedAt, null);
  assert.equal(SessionCore.snapshot(s, 90000).remainingMs, 540000);
});
test('clock moving backwards never returns a negative duration', () => {
  const s = SessionCore.start(SessionCore.createSession(), 5000);
  assert.equal(SessionCore.snapshot(s, 3000).elapsedMs, 0);
});
test('persisted timer states are validated and durations are formatted', () => {
  const invalid = { ...SessionCore.createSession(), status: 'running', startedAt: null };
  assert.equal(SessionCore.validateSession(invalid).valid, false);
  assert.equal(SessionCore.formatTime(61000), '01:01');
  assert.equal(SessionCore.formatTime(3661000), '01:01:01');
});

test('session elapsed time uses monotonic performance clock and ignores wall-clock jumps', () => {
  let monotonic = 100;
  let wall = 1_800_000_000_000;
  const clock = {
    performance: { now: () => monotonic },
    wallNow: () => wall
  };
  let session = SessionCore.start(SessionCore.createSession(), SessionCore.now(clock));
  monotonic = 1100;
  wall += 86_400_000;
  assert.equal(SessionCore.elapsedAt(session, SessionCore.now(clock)), 1000);
  wall -= 7 * 86_400_000;
  monotonic = 2100;
  assert.equal(SessionCore.elapsedAt(session, SessionCore.now(clock)), 2000);
});

test('monotonic clock regressions never make elapsed time negative', () => {
  const running = SessionCore.start(SessionCore.createSession(), 5000);
  assert.equal(SessionCore.elapsedAt(running, 3000), 0);
  assert.equal(SessionCore.elapsedAt(running, 6000), 1000);
});

test('pause and resume preserve monotonic elapsed checkpoints', () => {
  let session = SessionCore.start(SessionCore.createSession(), 100);
  session = SessionCore.checkpoint(session, 2100);
  assert.equal(session.elapsedMs, 2000);
  assert.equal(session.startedAt, 2100);
  session = SessionCore.pause(session, 3100);
  assert.equal(session.elapsedMs, 3000);
  session = SessionCore.start(session, 9000);
  assert.equal(SessionCore.snapshot(session, 10000).elapsedMs, 4000);
});

test('countdown does not end early when the system wall clock changes', () => {
  let monotonic = 1000;
  let wall = 1_800_000_000_000;
  const clock = { performance: { now: () => monotonic }, wallNow: () => wall };
  let session = SessionCore.setMode(SessionCore.createSession(), 'countdown');
  session = SessionCore.setTargetMinutes(session, 1);
  session = SessionCore.start(session, SessionCore.now(clock));
  wall += 365 * 24 * 60 * 60 * 1000;
  monotonic += 59_000;
  assert.equal(SessionCore.snapshot(session, SessionCore.now(clock)).state.status, 'running');
  wall -= 2 * 365 * 24 * 60 * 60 * 1000;
  monotonic += 1000;
  assert.equal(SessionCore.snapshot(session, SessionCore.now(clock)).state.status, 'finished');
});

test('restoring a running persisted timer pauses at the last measured checkpoint only', () => {
  const persisted = {
    ...SessionCore.createSession({ mode: 'countdown', targetSeconds: 600 }),
    status: 'running',
    elapsedMs: 37_500,
    startedAt: 987_654.25
  };
  const restored = SessionCore.restoreSession(persisted);
  assert.equal(restored.valid, true);
  assert.equal(restored.recovered, true);
  assert.deepEqual(restored.session, {
    ...persisted,
    status: 'paused',
    startedAt: null
  });
  assert.equal(SessionCore.snapshot(restored.session, 9_999_999).elapsedMs, 37_500);
});

test('timer restore rejects malformed persisted values and never uses Date.now as a fallback', () => {
  const bad = SessionCore.restoreSession({ version: 1 });
  assert.equal(bad.valid, false);
  const source = fs.readFileSync(path.join(root, 'session-core.js'), 'utf8');
  assert.doesNotMatch(source, /Date\.now\(/);
  assert.match(source, /performance clock is required/);
});
test('session timer script is loaded before app and restored sessions are paused after process restart', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.ok(html.indexOf('session-core.js') < html.indexOf('app.js'));
  assert.match(sw, /\.\/session-core\.js/);
  assert.match(app, /SessionCore\.restoreSession\(JSON\.parse\(raw\)\)/);
  assert.match(app, /استُعيد المؤقت متوقفًا مؤقتًا عند آخر زمن محفوظ/);
  assert.match(app, /SessionCore\.checkpoint\(sessionTimerState,\s*tick\)/);
});

test('integrated 1.5.0 release metadata and runtime assets stay aligned', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const bridge = fs.readFileSync(path.join(root, 'native-bridge-entry.mjs'), 'utf8');
  const vault = fs.readFileSync(path.join(root, 'secure-vault-core.js'), 'utf8');
  assert.equal(pkg.version, '1.5.0');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.ok(html.indexOf('awrad-core.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('session-core.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('native-bridge.bundle.js') < html.indexOf('secure-vault-core.js'));
  assert.ok(html.indexOf('secure-vault-core.js') < html.indexOf('ihya-awrad-ui.js'));
  assert.ok(html.indexOf('ihya-awrad-ui.js') < html.indexOf('app.js'));
  assert.ok(sw.includes('./awrad-core.js'));
  assert.ok(sw.includes('./session-core.js'));
  assert.ok(sw.includes('./secure-vault-core.js'));
  assert.ok(sw.includes('./native-bridge.bundle.js'));
  assert.ok(bridge.includes("import { argon2id } from 'hash-wasm'"));
  assert.ok(vault.includes("const KDF = 'Argon2id-v1.3'"));
  assert.ok(vault.includes("const CIPHER = 'AES-256-GCM'"));
  assert.ok(app.includes("const SESSION_TIMER_KEY = 'wird.session.timer.v1'"));
  assert.ok(app.includes("vault.createPortableBackup()"));
  assert.ok(app.includes("vault.decodePortableBackup(data)"));
  for (const workflowPath of [
    '.github/workflows/build-android.yml',
    'source/.github/workflows/build-apk.yml',
    '.github/workflows/verify-pwa.yml'
  ]) {
    const workflow = fs.readFileSync(path.join(root, '..', workflowPath), 'utf8');
    assert.match(workflow, /awrad-core\.js/);
    assert.match(workflow, /session-core\.js/);
    assert.match(workflow, /adhkar-source-core\.js/);
    assert.match(workflow, /ihya-awrad-core\.js/);
    assert.match(workflow, /ihya-awrad-ui\.js/);
  }
});

test('a newly added personal wird is focused and scrolled into view after saving', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /card\.dataset\.wirdId = wird\.id/);
  assert.match(app, /card\.tabIndex = -1/);
  assert.match(app, /function revealAddedWird\(id\)/);
  assert.match(app, /card\.scrollIntoView\(\{ behavior: reduceMotion \? 'auto' : 'smooth', block: 'center' \}\)/);
  assert.match(app, /revealAddedWird\(wird\.id\)/);
  assert.match(app, /state\.personal\.length >= 200/);
});

test('manual misbahah batch button has a broad mobile touch target', () => {
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const batch = css.match(/\.batch-btn\s*\{([^}]*)\}/)?.[1] || '';
  const step = css.match(/\.step-btn\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(batch, /width:\s*100%/);
  assert.match(batch, /min-height:\s*78px/);
  assert.match(batch, /font-size:\s*19px/);
  assert.match(step, /min-height:\s*60px/);
  assert.match(css, /\.misbahah-actions\s*\{[^}]*grid-template-columns:\s*repeat\(2,minmax\(0,1fr\)\)/);
});

test('manual count edit accepts ordinary numeric digits', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.ok(app.includes(String.raw`if (!/^\d+$/.test(clean)) {`));
});


test('Quran plan no-op preserves the exact plan, logs and start date', () => {
  const current = sampleState().quran;
  const same = WirdCore.createQuranPlan(current, current.pages, current.days, '2026-12-04');
  assert.equal(same.changed, false);
  assert.equal(same.plan, current);
  assert.deepEqual(same.plan.logs, current.logs);
  assert.equal(same.plan.start, today);

  const changed = WirdCore.createQuranPlan(current, current.pages + 1, current.days, '2026-12-04');
  assert.equal(changed.changed, true);
  assert.equal(changed.plan.start, '2026-12-04');
  assert.deepEqual(changed.plan.logs, {});
});

function transactionalFaultStorage(initial, fault = {}) {
  const map = new Map(Object.entries(initial || {}));
  const writes = [];
  const reads = [];
  let mainReadMismatchUsed = false;
  const storage = {
    writes,
    reads,
    getItem(key) {
      const count = reads.filter(item => item.key === key).length + 1;
      reads.push({ key, count });
      const readFault = (fault.failReads || []).find(item => item.key === key && item.count === count);
      if (readFault) throw new Error('simulated read failure');
      if (fault.mismatchMainReadOnce && key === WirdCore.DEFAULT_KEYS.main &&
          writes.some(item => item.key === key) && !mainReadMismatchUsed) {
        mainReadMismatchUsed = true;
        return '{"not":"the stored main value"}';
      }
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      const count = writes.filter(item => item.key === key).length + 1;
      const rule = (fault.failWrites || []).find(item => item.key === key && item.count === count);
      writes.push({ key, value: String(value), count });
      if (rule && rule.mode === 'mutate-then-throw') {
        map.set(key, String(value));
        throw new Error('simulated write failure after mutation');
      }
      if (rule && rule.mode === 'throw') throw new Error('simulated write failure');
      map.set(key, String(value));
    },
    removeItem(key) {
      const count = writes.filter(item => item.key === key).length + 1;
      writes.push({ key, value: null, count });
      const rule = (fault.failRemoves || []).find(item => item.key === key && item.count === count);
      if (rule) throw new Error('simulated remove failure');
      map.delete(key);
    },
    peek(key) { return map.has(key) ? map.get(key) : null; }
  };
  return storage;
}

function seededTransactionStore(fault) {
  const main = JSON.stringify(sampleState());
  const backup = JSON.stringify(sampleState({ theme: 'dark' }));
  const storage = transactionalFaultStorage({
    [WirdCore.DEFAULT_KEYS.main]: main,
    [WirdCore.DEFAULT_KEYS.backup]: backup
  }, fault);
  const store = storeFor(storage);
  const loaded = store.load(() => sampleState());
  assert.equal(loaded.persistent, true);
  return { storage, store, main, backup };
}

test('save failure with successful rollback verifies exact main and backup bytes', () => {
  const setup = seededTransactionStore({
    failWrites: [{ key: WirdCore.DEFAULT_KEYS.main, count: 1, mode: 'mutate-then-throw' }]
  });
  const result = setup.store.save(sampleState({ theme: 'dark' }));
  assert.equal(result.ok, false);
  assert.equal(result.status, 'save_failed_rolled_back');
  assert.equal(result.rolledBack, true);
  assert.equal(result.rollbackVerified, true);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.main), setup.main);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.backup), setup.backup);
  assert.equal(setup.store.getStatus().persistent, true);
});

test('save failure with unverifiable main restore permanently blocks save and import', () => {
  const setup = seededTransactionStore({
    failWrites: [
      { key: WirdCore.DEFAULT_KEYS.main, count: 1, mode: 'mutate-then-throw' },
      { key: WirdCore.DEFAULT_KEYS.main, count: 2, mode: 'throw' }
    ]
  });
  const result = setup.store.save(sampleState({ theme: 'dark' }));
  assert.equal(result.ok, false);
  assert.equal(result.status, 'save_failed_rollback_unverified');
  assert.equal(result.rollbackVerified, false);
  assert.equal(result.blocked, true);
  assert.equal(setup.store.getStatus().persistent, false);
  const writesBefore = setup.storage.writes.length;
  assert.equal(setup.store.save(sampleState({ theme: 'dark' })).blocked, true);
  assert.equal(setup.store.importState(sampleState({ theme: 'dark' })).blocked, true);
  assert.equal(setup.storage.writes.length, writesBefore);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.backup), setup.backup);
});

test('save failure with unverifiable backup restore blocks all later writes', () => {
  const setup = seededTransactionStore({
    failWrites: [
      { key: WirdCore.DEFAULT_KEYS.main, count: 1, mode: 'mutate-then-throw' },
      { key: WirdCore.DEFAULT_KEYS.backup, count: 2, mode: 'throw' }
    ]
  });
  const result = setup.store.save(sampleState({ theme: 'dark' }));
  assert.equal(result.ok, false);
  assert.equal(result.status, 'save_failed_rollback_unverified');
  assert.equal(result.rollbackDetails.main, true);
  assert.equal(result.rollbackDetails.backup, false);
  assert.equal(setup.store.getStatus().persistent, false);
  const writesBefore = setup.storage.writes.length;
  assert.equal(setup.store.save(sampleState()).blocked, true);
  assert.equal(setup.storage.writes.length, writesBefore);
});

test('apparent successful write with failed read-back is reported as a verified rollback', () => {
  const setup = seededTransactionStore({ mismatchMainReadOnce: true });
  const result = setup.store.save(sampleState({ theme: 'dark' }));
  assert.equal(result.ok, false);
  assert.equal(result.status, 'save_failed_rolled_back');
  assert.equal(result.rollbackVerified, true);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.main), setup.main);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.backup), setup.backup);
});

test('rollback verifies absent keys as null and keeps first-run storage empty after failure', () => {
  const storage = transactionalFaultStorage({}, {
    failWrites: [{ key: WirdCore.DEFAULT_KEYS.main, count: 1, mode: 'mutate-then-throw' }]
  });
  const store = storeFor(storage);
  store.load(() => sampleState());
  const result = store.save(sampleState({ theme: 'dark' }));
  assert.equal(result.status, 'save_failed_rolled_back');
  assert.equal(result.rollbackVerified, true);
  assert.equal(storage.peek(WirdCore.DEFAULT_KEYS.main), null);
  assert.equal(storage.peek(WirdCore.DEFAULT_KEYS.backup), null);
});

test('explicit recovery restores and verifies the exact pre-failure snapshot before lifting block', () => {
  const setup = seededTransactionStore({
    failWrites: [
      { key: WirdCore.DEFAULT_KEYS.main, count: 1, mode: 'mutate-then-throw' },
      { key: WirdCore.DEFAULT_KEYS.main, count: 2, mode: 'throw' }
    ]
  });
  setup.store.save(sampleState({ theme: 'dark' }));
  assert.equal(setup.store.getStatus().persistent, false);
  const recovered = setup.store.recoverPersistence();
  assert.equal(recovered.ok, true);
  assert.equal(recovered.recovered, true);
  assert.equal(setup.store.getStatus().persistent, true);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.main), setup.main);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.backup), setup.backup);
  assert.equal(setup.store.save(sampleState({ theme: 'dark' })).ok, true);
});


test('completion dates accept local today and valid history, reject future dates across state ledgers, and allow a future plan start', () => {
  const local = new Date();
  const dateKey = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  const todayKey = dateKey(local);
  const past = new Date(local); past.setDate(past.getDate() - 1);
  const pastKey = dateKey(past);
  const future = new Date(local); future.setDate(future.getDate() + 1);
  const futureKey = dateKey(future);

  const valid = sampleState({
    dailyCounts: { [pastKey]: { 'legacy:count': 1 }, [todayKey]: { 'today:count': 2 } },
    personalCounts: { [pastKey]: { 'p-1': 3 } },
    personalDone: { [todayKey]: { 'p-1': true } },
    quran: { pages: 604, days: 30, start: futureKey, logs: { [pastKey]: 4, [todayKey]: 2 } },
    muhasabah: { days: { [pastKey]: { completedPeriods: [] } } }
  });
  assert.equal(WirdCore.validateState(valid).valid, true);

  for (const invalid of [
    sampleState({ quran: { pages: 604, days: 30, start: todayKey, logs: { [futureKey]: 1 } } }),
    sampleState({ dailyCounts: { [futureKey]: { 'legacy:count': 1 } } }),
    sampleState({ personalCounts: { [futureKey]: { 'p-1': 1 } } }),
    sampleState({ personalDone: { [futureKey]: { 'p-1': true } } }),
    sampleState({ muhasabah: { days: { [futureKey]: { completedPeriods: [] } } } })
  ]) {
    assert.equal(WirdCore.validateState(invalid).valid, false);
  }
});

test('Quran calendar-day duration is DST-safe and timezone-independent', () => {
  for (const zone of ['America/New_York', 'Asia/Aden', 'Pacific/Auckland']) {
    const output = execFileSync(process.execPath, ['-e',
      "const c=require('./state-core.js');" +
      "const cases=[['2026-03-08','2026-03-09'],['2026-11-01','2026-11-02']];" +
      "process.stdout.write(JSON.stringify(cases.map(([a,b])=>c.getQuranSummary({start:a,logs:{}},b).elapsedDays)));"
    ], {
      cwd: root,
      encoding: 'utf8',
      env: Object.assign({}, process.env, { TZ: zone })
    });
    assert.deepEqual(JSON.parse(output), [1, 1], zone + ' must count calendar days, not elapsed 24-hour periods');
  }
});

test('the full production Ihya catalog validates with all source groups and special Fajr routine', () => {
  const checked = IhyaAwradCore.validateCatalog();
  assert.equal(checked.valid, true);
  assert.equal(checked.idsValid, true);
  assert.equal(checked.refsValid, true);
  assert.equal(checked.refsMapped, true);
  assert.equal(checked.fajrContextValid, true);
  assert.deepEqual(checked.counts, {
    daytime: 7,
    nighttimeRegular: 4,
    sleepSpecial: 1,
    nightRevivalRanks: 7,
    repeatedWords: 10,
    fajrBeforeFard: 2
  });
  assert.deepEqual(IhyaAwradCore.getFirstWirdSpecificRoutine().map(item => item.count), [70, 100]);
  assert.ok(IhyaAwradCore.getFirstWirdSpecificRoutine().every(item => item.context.includes('قبل إقامة الفريضة')));
  assert.equal(IhyaAwradCore.getRepetitionGuidance().tenWordsEachTenTimesTotal, 100);
});

test('production catalog validator rejects duplicate IDs, missing entries and invalid page references', () => {
  const actual = {
    daytime: IhyaAwradCore.getDayWirds(),
    nighttime: IhyaAwradCore.getNightWirds(),
    sleep: IhyaAwradCore.getSleepWird(),
    nightRanks: IhyaAwradCore.getNightRevivalRanks(),
    repeatedWords: IhyaAwradCore.getRepeatedWords(),
    fajrRoutine: IhyaAwradCore.getFirstWirdSpecificRoutine(),
    repetitionGuidance: IhyaAwradCore.getRepetitionGuidance()
  };
  const duplicate = {
    ...actual,
    fajrRoutine: actual.fajrRoutine.map(item => ({ ...item }))
  };
  duplicate.fajrRoutine[0].id = duplicate.daytime[0].id;
  assert.equal(IhyaAwradCore.validateCatalog(duplicate).valid, false);

  const missing = { ...actual, nighttime: actual.nighttime.slice(0, -1) };
  assert.equal(IhyaAwradCore.validateCatalog(missing).valid, false);

  const badReference = {
    ...actual,
    sleep: {
      ...actual.sleep,
      citation: {
        printedPages: [580],
        pdfPages: [126]
      }
    }
  };
  assert.equal(IhyaAwradCore.validateCatalog(badReference).valid, false);

  const badMappedReference = {
    ...actual,
    sleep: {
      ...actual.sleep,
      citation: { printedPages: [504, 513], pdfPages: [51, 59] }
    }
  };
  assert.equal(IhyaAwradCore.validateCatalog(badMappedReference).refsValid, true);
  assert.equal(IhyaAwradCore.validateCatalog(badMappedReference).refsMapped, false);
  assert.equal(IhyaAwradCore.validateCatalog(badMappedReference).valid, false);

  const badGuidanceReference = {
    ...actual,
    repetitionGuidance: {
      ...actual.repetitionGuidance,
      citation: { printedPages: [454], pdfPages: [0] }
    }
  };
  assert.equal(IhyaAwradCore.validateCatalog(badGuidanceReference).valid, false);
});


test('failed snapshot read does not delete prior keys and locks future save/import attempts', () => {
  const setup = seededTransactionStore({
    failReads: [{ key: WirdCore.DEFAULT_KEYS.backup, count: 1 }]
  });
  const beforeMain = setup.storage.peek(WirdCore.DEFAULT_KEYS.main);
  const beforeBackup = setup.storage.peek(WirdCore.DEFAULT_KEYS.backup);
  const writesBefore = setup.storage.writes.length;
  const result = setup.store.save(sampleState({ theme: 'dark' }));
  assert.equal(result.ok, false);
  assert.equal(result.status, 'save_failed_rollback_unverified');
  assert.equal(result.rollbackVerified, false);
  assert.equal(result.blocked, true);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.main), beforeMain);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.backup), beforeBackup);
  assert.equal(setup.storage.writes.length, writesBefore);
  assert.equal(setup.store.getStatus().blocked, true);
  assert.equal(setup.store.save(sampleState()).blocked, true);
  assert.equal(setup.store.importState(sampleState()).blocked, true);
});


test('ordinary save journal restores the exact previous state when a fresh store starts after an unverified rollback', () => {
  const setup = seededTransactionStore({
    failWrites: [
      { key: WirdCore.DEFAULT_KEYS.main, count: 1, mode: 'mutate-then-throw' },
      { key: WirdCore.DEFAULT_KEYS.main, count: 2, mode: 'throw' }
    ]
  });
  const failed = setup.store.save(sampleState({ theme: 'dark' }));
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 'save_failed_rollback_unverified');
  assert.equal(failed.blocked, true);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.saveMarker), 'prepared');
  assert.ok(setup.storage.peek(WirdCore.DEFAULT_KEYS.preSave));

  // Simulate a full app/process restart: only durable storage is shared.
  const restartedStore = storeFor(setup.storage);
  const loaded = restartedStore.load(() => sampleState({ theme: 'dark' }));
  assert.equal(loaded.blocked, false);
  assert.equal(loaded.persistent, true);
  assert.equal(loaded.recovered, true);
  assert.equal(loaded.state.theme, 'light');
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.main), setup.main);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.backup), setup.backup);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.saveMarker), null);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.preSave), null);
});

test('a second cold start can retry durable recovery after the first restart cannot restore storage', () => {
  const setup = seededTransactionStore({
    failWrites: [
      { key: WirdCore.DEFAULT_KEYS.main, count: 1, mode: 'mutate-then-throw' },
      { key: WirdCore.DEFAULT_KEYS.main, count: 2, mode: 'throw' },
      { key: WirdCore.DEFAULT_KEYS.main, count: 3, mode: 'throw' }
    ]
  });
  const failed = setup.store.save(sampleState({ theme: 'dark' }));
  assert.equal(failed.blocked, true);

  const firstRestart = storeFor(setup.storage);
  const blocked = firstRestart.load(() => sampleState({ theme: 'dark' }));
  assert.equal(blocked.blocked, true);
  assert.equal(firstRestart.getStatus().recoverable, true);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.saveMarker), 'prepared');

  const secondRestart = storeFor(setup.storage);
  const recovered = secondRestart.load(() => sampleState({ theme: 'dark' }));
  assert.equal(recovered.blocked, false);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.state.theme, 'light');
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.main), setup.main);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.saveMarker), null);
});

test('manual recovery retries a durable prepared transaction without requiring another reload', () => {
  const setup = seededTransactionStore({
    failWrites: [
      { key: WirdCore.DEFAULT_KEYS.main, count: 1, mode: 'mutate-then-throw' },
      { key: WirdCore.DEFAULT_KEYS.main, count: 2, mode: 'throw' },
      { key: WirdCore.DEFAULT_KEYS.main, count: 3, mode: 'throw' }
    ]
  });
  setup.store.save(sampleState({ theme: 'dark' }));

  const restartedStore = storeFor(setup.storage);
  const blocked = restartedStore.load(() => sampleState({ theme: 'dark' }));
  assert.equal(blocked.blocked, true);

  const recovered = restartedStore.recoverPersistence();
  assert.equal(recovered.ok, true);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.state.theme, 'light');
  assert.equal(restartedStore.getStatus().persistent, true);
  assert.equal(restartedStore.getStatus().recoverable, false);
  assert.equal(setup.storage.peek(WirdCore.DEFAULT_KEYS.saveMarker), null);
});

test('committed save journal keeps the verified new state and only finishes cleanup after restart', () => {
  const previous = JSON.stringify(sampleState({ theme: 'light' }));
  const committed = JSON.stringify(sampleState({ theme: 'dark' }));
  const snapshot = JSON.stringify({ main: previous, backup: previous });
  const storage = transactionalFaultStorage({
    [WirdCore.DEFAULT_KEYS.main]: committed,
    [WirdCore.DEFAULT_KEYS.backup]: previous,
    [WirdCore.DEFAULT_KEYS.preSave]: snapshot,
    [WirdCore.DEFAULT_KEYS.saveMarker]: 'committed'
  });
  const store = storeFor(storage);
  const loaded = store.load(() => sampleState());
  assert.equal(loaded.blocked, false);
  assert.equal(loaded.recovered, true);
  assert.equal(loaded.state.theme, 'dark');
  assert.equal(storage.peek(WirdCore.DEFAULT_KEYS.main), committed);
  assert.equal(storage.peek(WirdCore.DEFAULT_KEYS.saveMarker), null);
  assert.equal(storage.peek(WirdCore.DEFAULT_KEYS.preSave), null);
});

test('prepared save marker with missing snapshot fails closed and does not overwrite either data key', () => {
  const main = JSON.stringify(sampleState({ theme: 'dark' }));
  const backup = JSON.stringify(sampleState({ theme: 'light' }));
  const storage = transactionalFaultStorage({
    [WirdCore.DEFAULT_KEYS.main]: main,
    [WirdCore.DEFAULT_KEYS.backup]: backup,
    [WirdCore.DEFAULT_KEYS.saveMarker]: 'prepared'
  });
  const store = storeFor(storage);
  const loaded = store.load(() => sampleState());
  assert.equal(loaded.blocked, true);
  assert.equal(store.getStatus().persistent, false);
  assert.equal(store.getStatus().recoverable, false);
  assert.equal(storage.peek(WirdCore.DEFAULT_KEYS.main), main);
  assert.equal(storage.peek(WirdCore.DEFAULT_KEYS.backup), backup);
});


test('backup export and import share the same actual 8 MiB file-size boundary', () => {
  assert.equal(WirdCore.MAX_BACKUP_FILE_BYTES, 8 * 1024 * 1024);
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /blob\.size>limit/);
  assert.match(app, /file\.size>limit/);
  assert.match(app, /actualSize>limit/);
});


test('a transaction journal created by another tab is not recovered before acquiring the shared lock', () => {
  const previous = sampleState({ theme: 'light' });
  const next = sampleState({ theme: 'dark' });
  const previousRaw = JSON.stringify(previous);
  const storage = new MemoryStorage({
    [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(next),
    [WirdCore.DEFAULT_KEYS.backup]: previousRaw,
    [WirdCore.DEFAULT_KEYS.preSave]: JSON.stringify({
      main: previousRaw,
      backup: previousRaw
    }),
    [WirdCore.DEFAULT_KEYS.saveMarker]: 'prepared'
  });
  let lockHeld = false;
  const store = WirdCore.createStore(storage, { isLockHeld: () => lockHeld });
  const loaded = store.load(() => sampleState());
  assert.equal(loaded.blocked, true);
  assert.equal(loaded.persistent, false);
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).theme, 'dark',
    'load outside the lock must not roll back or rewrite another tab transaction');
  assert.equal(store.getStatus().recoverable, true);

  lockHeld = true;
  const recovered = store.recoverPersistence();
  assert.equal(recovered.ok, true);
  assert.equal(recovered.recovered, true);
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).theme, 'light');
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.saveMarker), null);
});

test('a committed journal from another tab is finalized only after acquiring the shared lock', () => {
  const previous = sampleState({ theme: 'light' });
  const next = sampleState({ theme: 'dark' });
  const previousRaw = JSON.stringify(previous);
  const storage = new MemoryStorage({
    [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(next),
    [WirdCore.DEFAULT_KEYS.backup]: previousRaw,
    [WirdCore.DEFAULT_KEYS.preSave]: JSON.stringify({
      main: previousRaw,
      backup: previousRaw
    }),
    [WirdCore.DEFAULT_KEYS.saveMarker]: 'committed'
  });
  let lockHeld = false;
  const store = WirdCore.createStore(storage, { isLockHeld: () => lockHeld });
  const loaded = store.load(() => sampleState());
  assert.equal(loaded.blocked, true);
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).theme, 'dark');

  lockHeld = true;
  const recovered = store.recoverPersistence();
  assert.equal(recovered.ok, true);
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).theme, 'dark');
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.saveMarker), null);
});


test('main and Ihya data writes use the same exclusive lock and reject stale full-state saves', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const ihya = fs.readFileSync(path.join(root, 'ihya-awrad-ui.js'), 'utf8');
  assert.match(app, /STORAGE_LOCK_NAME = 'wird-storage-coordinator-v1'/);
  assert.match(app, /navigator\.locks/);
  assert.match(app, /mutateAppState/);
  assert.match(app, /JSON\.stringify\(latest\)!==JSON\.stringify\(expectedState\)/);
  assert.doesNotMatch(app, /function saveState\(/);
  assert.match(app, /sessionTimerStoredRaw/);
  assert.match(ihya, /STORAGE_LOCK_NAME = 'wird-storage-coordinator-v1'/);
  assert.match(ihya, /runJournaledTransaction/);
  assert.match(ihya, /تغير تقدم الإحياء في نافذة أخرى/);
});


test('main state reads remain read-only until the shared storage lock is held', () => {
  const main = JSON.stringify(sampleState({ theme: 'light' }));
  const backup = JSON.stringify(sampleState({ theme: 'dark' }));
  const storage = transactionalFaultStorage({
    [WirdCore.DEFAULT_KEYS.main]: main,
    [WirdCore.DEFAULT_KEYS.backup]: backup
  });
  let lockHeld = false;
  const store = WirdCore.createStore(storage, { isLockHeld: () => lockHeld });
  const loaded = store.load(() => sampleState());
  assert.equal(loaded.blocked, false);
  const writesBefore = storage.writes.length;
  const save = store.save(sampleState({ theme: 'dark' }));
  const imported = store.importState(sampleState({ theme: 'dark' }));
  assert.equal(save.status, 'storage_lock_required');
  assert.equal(imported.status, 'storage_lock_required');
  assert.equal(storage.writes.length, writesBefore);
  lockHeld = true;
  assert.equal(store.save(sampleState({ theme: 'dark' })).ok, true);
});

test('main-store recovery refuses to change transaction data before obtaining the shared lock', () => {
  const previous = sampleState({ theme: 'light' });
  const next = sampleState({ theme: 'dark' });
  const previousRaw = JSON.stringify(previous);
  const storage = transactionalFaultStorage({
    [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(next),
    [WirdCore.DEFAULT_KEYS.backup]: previousRaw,
    [WirdCore.DEFAULT_KEYS.preSave]: JSON.stringify({ main: previousRaw, backup: previousRaw }),
    [WirdCore.DEFAULT_KEYS.saveMarker]: 'prepared'
  });
  let lockHeld = false;
  const store = WirdCore.createStore(storage, { isLockHeld: () => lockHeld });
  const loaded = store.load(() => sampleState());
  assert.equal(loaded.blocked, true);
  const writesBefore = storage.writes.length;
  const denied = store.recoverPersistence();
  assert.equal(denied.ok, false);
  assert.equal(denied.error.includes('قفل التخزين'), true);
  assert.equal(storage.writes.length, writesBefore);
  assert.equal(storage.peek(WirdCore.DEFAULT_KEYS.saveMarker), 'prepared');
  lockHeld = true;
  const recovered = store.recoverPersistence();
  assert.equal(recovered.ok, true);
  assert.equal(JSON.parse(storage.peek(WirdCore.DEFAULT_KEYS.main)).theme, 'light');
});

test('corrupt-main fallback previews the verified backup without writing before lock acquisition', () => {
  const backup = JSON.stringify(sampleState({ theme: 'dark' }));
  const storage = transactionalFaultStorage({
    [WirdCore.DEFAULT_KEYS.main]: '{"broken":',
    [WirdCore.DEFAULT_KEYS.backup]: backup
  });
  let lockHeld = false;
  const store = WirdCore.createStore(storage, { isLockHeld: () => lockHeld });
  const loaded = store.load(() => sampleState());
  assert.equal(loaded.state.theme, 'dark');
  assert.equal(loaded.recovered, true);
  assert.equal(storage.peek(WirdCore.DEFAULT_KEYS.main), '{"broken":');
  assert.equal(storage.writes.length, 0);
  lockHeld = true;
  const repaired = store.load(() => sampleState());
  assert.equal(repaired.state.theme, 'dark');
  const restoredRaw = JSON.parse(storage.peek(WirdCore.DEFAULT_KEYS.main));
  assert.equal(restoredRaw.theme, 'dark');
  assert.deepEqual(restoredRaw.personalCounts, sampleState({ theme: 'dark' }).personalCounts);
});


test('a malformed session-timer record is not overwritten without explicit user confirmation', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /sessionTimerPersistenceBlocked/);
  assert.match(app, /sessionTimerStorageUnreadable/);
  assert.match(app, /ملف المؤقت المحفوظ غير صالح/);
  assert.match(app, /confirm\('ملف المؤقت المحفوظ غير صالح/);
  assert.match(app, /persistSessionTimer\(next, sessionTimerStoredRaw, true\)/);
});

test('session timer writes use the shared lock and compare the stored raw value before commit', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /async function persistSessionTimer\(next, expectedRaw = sessionTimerStoredRaw/);
  assert.match(app, /return withStorageLock\(async\(\)=>/);
  assert.match(app, /if\(currentRaw!==expectedRaw\)/);
  assert.match(app, /storageBackend\.getItem\(SESSION_TIMER_KEY\)!==raw/);
  assert.doesNotMatch(app, /void void tickSessionTimer/);
});


test('backup import re-reads corrupt main state under lock before replacing it', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /const imported=await withStorageLock\(async\(\)=>/);
  assert.match(app, /const latest=stateStore\.load\(defaultState\)/);
  assert.match(app, /if\(latest\.corruptArchiveConflict\)/);
  assert.match(app, /latest\.blocked&&!latest\.corrupt\|\|!latest\.persistent&&!latest\.corrupt/);
  assert.match(app, /setLoadedState\(latest\)/);
});


test('a second distinct corrupt main value is archived without overwriting the first corrupt evidence', () => {
  const first = '{first-corrupt-state';
  const second = '{second-corrupt-state';
  const backup = JSON.stringify(sampleState({ theme: 'dark' }));
  const storage = new MemoryStorage({
    [WirdCore.DEFAULT_KEYS.main]: second,
    [WirdCore.DEFAULT_KEYS.backup]: backup,
    [WirdCore.DEFAULT_KEYS.corrupt]: first
  });
  const loaded = storeFor(storage).load(() => sampleState());
  assert.equal(loaded.recovered, true);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.corrupt), first);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.corruptArchive), second);
  assert.equal(JSON.parse(storage.getItem(WirdCore.DEFAULT_KEYS.main)).theme, 'dark');
});

test('a third distinct corrupt main value is preserved and blocks automatic recovery/import', () => {
  const first = '{first-corrupt-state';
  const second = '{second-corrupt-state';
  const third = '{third-corrupt-state';
  const backup = JSON.stringify(sampleState({ theme: 'dark' }));
  const storage = new MemoryStorage({
    [WirdCore.DEFAULT_KEYS.main]: third,
    [WirdCore.DEFAULT_KEYS.backup]: backup,
    [WirdCore.DEFAULT_KEYS.corrupt]: first,
    [WirdCore.DEFAULT_KEYS.corruptArchive]: second
  });
  const store = storeFor(storage);
  const loaded = store.load(() => sampleState());
  assert.equal(loaded.corrupt, true);
  assert.equal(loaded.corruptArchiveConflict, true);
  assert.equal(loaded.persistent, false);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.main), third);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.backup), backup);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.corrupt), first);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.corruptArchive), second);
  const imported = store.importState(sampleState({ theme: 'light' }));
  assert.equal(imported.ok, false);
  assert.equal(imported.status, 'corrupt_archive_conflict');
});

test('backup import UI refuses to overwrite a third corrupt value when both evidence slots are occupied', () => {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  assert.match(app, /if\(latest\.corruptArchiveConflict\)/);
  assert.match(app, /تعذر أرشفة الحالة التالفة دون استبدال بيانات سابقة/);
});


test('failure to verify a corrupt evidence archive never permits primary recovery overwrite', () => {
  const damaged = '{unarchived-damaged-primary';
  const backup = JSON.stringify(sampleState({ theme: 'dark' }));
  const storage = new MemoryStorage({
    [WirdCore.DEFAULT_KEYS.main]: damaged,
    [WirdCore.DEFAULT_KEYS.backup]: backup
  });
  storage.failWrite = key => key === WirdCore.DEFAULT_KEYS.corrupt;
  const store = storeFor(storage);
  const loaded = store.load(() => sampleState());
  assert.equal(loaded.corruptArchiveConflict, true);
  assert.equal(loaded.persistent, false);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.main), damaged);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.backup), backup);
  assert.equal(storage.getItem(WirdCore.DEFAULT_KEYS.corrupt), null);
});


test('the actual vault password dialog attaches its form before being shown', () => {
  const source = fs.readFileSync(path.join(root, 'secure-vault-core.js'), 'utf8');
  assert.match(source, /form\.append\(title, description, error, actions\);\s*dialog\.appendChild\(form\);\s*const style/);
});

test('backup UI copy matches the encrypted portable export and import behavior', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

  assert.match(html, /النسخة المحمولة التي يصدرها وِرد ملف JSON مشفّر بالكامل/);
  assert.match(html, /Argon2id وAES-256-GCM/);
  assert.match(html, /تتطلب استعادتها عبارة المرور نفسها/);
  assert.match(html, /أما ملفات JSON القديمة فقد تكون غير مشفّرة/);
  assert.match(html, /لا تتوفر وظيفة تراجع يدوي داخل التطبيق/);
  assert.doesNotMatch(html, /ملفات النسخ الحالية JSON غير مشفرة|النسخ المشفرة قيد التنفيذ/);

  assert.match(app, /vault\.createPortableBackup\(\)/);
  assert.match(app, /vault\.decodePortableBackup\(data\)/);
  assert.match(app, /wird-encrypted-vault-backup/);
  assert.match(app, /تحذير: هذه نسخة قديمة غير مشفرة وتحتوي حالة التطبيق فقط/);
  assert.match(app, /بعد نجاح الاستيراد والتحقق منه لا تتوفر وظيفة تراجع يدوي/);
  assert.match(app, /تعذّر إثبات سلامة التراجع فستنتقل الخزنة إلى وضع الحماية/);
});
