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
  assert.match(app, /const valid=\['today','quran','awrad','ihya','settings'\]/);
});

test('legacy removed tab IDs migrate to today while keeping historical user data', () => {
  for (const legacyTab of ['adhkar', 'muhasabah']) {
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
  for (const asset of ['./index.html', './app.js', './state-core.js', './ihya-awrad-core.js', './ihya-awrad-ui.js']) {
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

test('PWA packages the Ihya-centered app without legacy Hisn or Muhasabah screens', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

  assert.equal(pkg.version, '1.5.0');
  assert.ok(sw.includes(`wird-shell-v${pkg.version}`));
  assert.equal(manifest.lang, 'ar');
  assert.equal(manifest.dir, 'rtl');
  assert.ok(html.indexOf('state-core.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('ihya-awrad-core.js') < html.indexOf('ihya-awrad-ui.js'));
  assert.ok(html.indexOf('ihya-awrad-ui.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('awrad-core.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('session-core.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('reminder-core.js') < html.indexOf('native-bridge.bundle.js'));
  assert.ok(html.indexOf('native-bridge.bundle.js') < html.indexOf('native-reminders.js'));
  assert.ok(html.indexOf('native-reminders.js') < html.indexOf('app.js'));

  assert.match(html, /id="ihyaView"/);
  assert.match(html, /data-tab="ihya"/);
  assert.match(html, /id="ihyaDayList"/);
  assert.match(html, /id="ihyaNightRanks"/);
  assert.match(html, /id="sessionTimerDisplay"/);
  assert.doesNotMatch(html, /id="adhkarView"|id="muhasabahView"|data-tab="adhkar"|data-tab="muhasabah"/);
  assert.doesNotMatch(html, /حصن المسلم|مكتبة الأذكار السابقة|محاسبة النفس/);
  assert.doesNotMatch(html, /muhasabah-core\.js|qurancomplex\.gov\.sa/);
  assert.doesNotMatch(app, /\bDHIKR\b|HISN_URL|WirdMuhasabah|renderMuhasabah|QURAN_COMPLEX_URL/);
  assert.ok(sw.includes('./ihya-awrad-core.js'));
  assert.ok(sw.includes('./ihya-awrad-ui.js'));

  for (const asset of ['./index.html','./styles.css','./state-core.js','./ihya-awrad-core.js','./ihya-awrad-ui.js','./awrad-core.js','./session-core.js','./reminder-core.js','./native-bridge.bundle.js','./native-reminders.js','./app.js','./manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png']) {
    assert.ok(fs.existsSync(path.join(root, asset.replace(/^\.\//, ''))), `asset exists: ${asset}`);
    assert.ok(sw.includes(asset), `asset is precached: ${asset}`);
  }
  assert.match(html, /Content-Security-Policy/);
  assert.ok(html.includes('الإصدار 1.5.0'));
});

test('all first-party JavaScript files pass the Node syntax checker', () => {
  for (const file of ['state-core.js','ihya-awrad-core.js','ihya-awrad-ui.js','awrad-core.js','session-core.js','reminder-core.js','native-bridge-entry.mjs','native-bridge.bundle.js','native-reminders.js','app.js','sw.js']) {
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

test('native schedule builds exactly two daily reminders with stable IDs and local clock fields', () => {
  const items = ReminderCore.buildDailyNotifications({ enabled: true, morning: '05:30', evening: '18:45' });
  assert.equal(items.length, 2);
  assert.deepEqual(items.map(item => item.id), [ReminderCore.MORNING_ID, ReminderCore.EVENING_ID]);
  assert.deepEqual(items[0].schedule, { on: { hour: 5, minute: 30 }, allowWhileIdle: true });
  assert.deepEqual(items[1].schedule, { on: { hour: 18, minute: 45 }, allowWhileIdle: true });
  assert.equal(items[0].extra.tab, 'ihya');
  assert.equal(items[1].extra.tab, 'ihya');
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
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/build-apk.yml'), 'utf8');
  const sound = fs.readFileSync(path.join(root, 'resources/android/raw/wird_chime.wav'));
  assert.equal(sound.toString('ascii', 0, 4), 'RIFF');
  assert.equal(sound.toString('ascii', 8, 12), 'WAVE');
  assert.match(workflow, /resources\/android\/raw\/wird_chime\.wav/);
  assert.match(fs.readFileSync(path.join(root, 'reminder-core.js'), 'utf8'), /sound: 'wird_chime\.wav'/);
});

test('app exposes native and browser reminder paths without requesting exact-alarm permissions', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/build-apk.yml'), 'utf8');
  assert.ok(pkg.dependencies['@capacitor/local-notifications'].startsWith('^6.'));
  assert.ok(pkg.devDependencies.esbuild);
  assert.match(html, /native-bridge\.bundle\.js/);
  assert.match(app, /restoreNativeReminderSchedules/);
  assert.match(app, /scheduleTest/);
  assert.doesNotMatch(workflow, /SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM/);
  assert.match(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'), /ic_stat_wird/);
  assert.ok(fs.existsSync(path.join(root, 'resources/android/drawable/ic_stat_wird.xml')));
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'), /SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM/);
});

test('HTML document IDs are unique and all referenced first-party assets exist', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'duplicate HTML id attributes are not allowed');
  const refs = Array.from(html.matchAll(/(?:src|href)="(?!https?:|#|data:|mailto:|tel:)([^"?]+)(?:\?[^" ]*)?"/g), match => match[1]);
  for (const ref of refs) {
    const safePath = path.resolve(root, ref.replace(/^\.\//, ''));
    assert.ok(safePath.startsWith(root + path.sep), `asset path must stay inside project: ${ref}`);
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

test('native reminder action is routed only to the Ihya tab', async () => {
  const adapter = fs.readFileSync(path.join(root, 'native-reminders.js'), 'utf8');
  assert.match(adapter, /tab: extra\.tab === 'ihya' \? 'ihya' : 'settings'/);
  assert.doesNotMatch(adapter, /tab: extra\.tab === 'adhkar'/);
  const reminders = fs.readFileSync(path.join(root, 'reminder-core.js'), 'utf8');
  assert.match(reminders, /extra: \{ app: 'wird', reminder: 'morning', tab: 'ihya' \}/);
  assert.match(reminders, /extra: \{ app: 'wird', reminder: 'evening', tab: 'ihya' \}/);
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
  assert.match(app, /SessionCore\.checkpoint\(sessionTimerState, tick\)/);
});

test('integrated 1.5.0 release metadata and runtime assets stay aligned', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.equal(pkg.version, '1.5.0');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.ok(html.indexOf('awrad-core.js') < html.indexOf('app.js'));
  assert.ok(html.indexOf('session-core.js') < html.indexOf('app.js'));
  assert.ok(sw.includes('./awrad-core.js'));
  assert.ok(sw.includes('./session-core.js'));
  assert.ok(app.includes("const SESSION_TIMER_KEY = 'wird.session.timer.v1'"));
  assert.match(app, /بصيغة الإصدار 4/);
  for (const workflowPath of [
    '.github/workflows/build-android.yml',
    'source/.github/workflows/build-apk.yml',
    '.github/workflows/verify-pwa.yml'
  ]) {
    const workflow = fs.readFileSync(path.join(root, '..', workflowPath), 'utf8');
    assert.match(workflow, /awrad-core\.js/);
    assert.match(workflow, /session-core\.js/);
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

  const badGuidanceReference = {
    ...actual,
    repetitionGuidance: {
      ...actual.repetitionGuidance,
      citation: { printedPages: [454], pdfPages: [0] }
    }
  };
  assert.equal(IhyaAwradCore.validateCatalog(badGuidanceReference).valid, false);
});


function extractAppFunction(name) {
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const match = app.match(new RegExp('^function ' + name + '\\([^\\n]*\\)\\s*\\{[\\s\\S]*?^\\}', 'm'));
  assert.ok(match, 'app function exists: ' + name);
  return match[0];
}

function createQuranUiHarness(storage, confirmResult = true) {
  const stateStore = storeFor(storage);
  const loaded = stateStore.load(() => sampleState());
  assert.equal(loaded.persistent, true);
  const original = JSON.parse(JSON.stringify(loaded.state));
  let state = JSON.parse(JSON.stringify(loaded.state));
  const messages = [];
  const calls = { quran: 0, today: 0, settings: 0, confirms: 0 };
  const planPages = { value: state.quran.pages };
  const planDays = { value: state.quran.days };
  const context = {
    state,
    stateStore,
    startupBlocked: false,
    startupCorrupt: false,
    todayKey: () => '2026-12-04',
    showToast: message => messages.push(message),
    renderQuran: () => { calls.quran += 1; },
    renderToday: () => { calls.today += 1; },
    renderSettings: () => { calls.settings += 1; },
    confirm: () => { calls.confirms += 1; return confirmResult; },
    document: {
      getElementById(id) {
        if (id === 'planPages') return planPages;
        if (id === 'planDays') return planDays;
        return null;
      }
    },
    window: { WirdCore },
    Number,
    JSON,
    Math,
    Object
  };
  vm.runInNewContext([
    extractAppFunction('saveState'),
    extractAppFunction('savePages'),
    extractAppFunction('addPages'),
    extractAppFunction('savePlan')
  ].join('\n\n'), context);
  return {
    context,
    original,
    messages,
    calls,
    planPages,
    planDays,
    stateStore: context.stateStore,
    get state() { return context.state; },
    raw() { return storage.getItem(WirdCore.DEFAULT_KEYS.main); }
  };
}

test('Quran UI saving unchanged plan does not write, clear logs or reset the start date', () => {
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(sampleState()) });
  const app = createQuranUiHarness(storage);
  const before = app.raw();
  const writesBefore = storage.map.size;
  app.context.savePlan();
  assert.equal(app.calls.confirms, 0);
  assert.equal(app.raw(), before);
  assert.deepEqual(app.state.quran.logs, app.original.quran.logs);
  assert.equal(app.state.quran.start, app.original.quran.start);
  assert.match(app.messages.at(-1), /الخطة لم تتغير/);
  assert.equal(storage.map.size, writesBefore);
});

test('Quran UI cancelling a changed plan leaves every saved value untouched', () => {
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(sampleState()) });
  const app = createQuranUiHarness(storage, false);
  const before = app.raw();
  app.planPages.value = String(app.original.quran.pages + 1);
  app.context.savePlan();
  assert.equal(app.calls.confirms, 1);
  assert.equal(app.raw(), before);
  assert.deepEqual(app.state, app.original);
  assert.equal(app.messages.length, 0);
});

test('Quran UI confirms a changed plan, resets only the plan ledger and announces one success', () => {
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(sampleState()) });
  const app = createQuranUiHarness(storage, true);
  app.planPages.value = String(app.original.quran.pages + 1);
  app.context.savePlan();
  const saved = JSON.parse(app.raw());
  assert.equal(saved.quran.pages, app.original.quran.pages + 1);
  assert.equal(saved.quran.days, app.original.quran.days);
  assert.equal(saved.quran.start, '2026-12-04');
  assert.deepEqual(saved.quran.logs, {});
  assert.equal(app.calls.confirms, 1);
  assert.equal(app.messages.filter(message => /حُفظت خطة الختمة الجديدة/.test(message)).length, 1);
  assert.equal(app.messages.length, 1);
  assert.equal(app.state.quran.start, '2026-12-04');
});

test('Quran page save success reports one success only after the verified write', () => {
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(sampleState()) });
  const app = createQuranUiHarness(storage);
  app.context.savePages(22);
  assert.equal(JSON.parse(app.raw()).quran.logs['2026-12-04'], 22);
  assert.equal(app.messages.filter(message => /تم حفظ قراءة اليوم/.test(message)).length, 1);
  assert.equal(app.calls.quran, 1);
  assert.equal(app.calls.today, 1);
});

test('Quran page and counter UI failures show no success and render the previous saved state', () => {
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(sampleState()) }, key => key === WirdCore.DEFAULT_KEYS.main);
  const app = createQuranUiHarness(storage);
  app.context.savePages(37);
  assert.equal(JSON.parse(app.raw()).quran.logs['2026-12-02'], 12);
  assert.equal(app.state.quran.logs['2026-12-04'], undefined);
  assert.doesNotMatch(app.messages.join(' '), /تم حفظ قراءة اليوم/);
  assert.equal(app.calls.quran, 1);
  assert.equal(app.calls.today, 1);

  app.context.addPages(1);
  assert.equal(app.state.quran.logs['2026-12-04'], 1);
  assert.equal(JSON.parse(app.raw()).quran.logs['2026-12-04'], 1);
  assert.doesNotMatch(app.messages.join(' '), /تم حفظ قراءة اليوم/);
  assert.equal(app.calls.quran, 2);
  assert.equal(app.calls.today, 2);
});

test('Quran plan storage failure after confirmation never announces a successful plan save', () => {
  const storage = new MemoryStorage({ [WirdCore.DEFAULT_KEYS.main]: JSON.stringify(sampleState()) }, key => key === WirdCore.DEFAULT_KEYS.main);
  const app = createQuranUiHarness(storage, true);
  const before = app.raw();
  app.planPages.value = String(app.original.quran.pages + 1);
  app.context.savePlan();
  assert.equal(app.raw(), before);
  assert.deepEqual(JSON.parse(JSON.stringify(app.state.quran)), app.original.quran);
  assert.doesNotMatch(app.messages.join(' '), /حُفظت خطة الختمة الجديدة/);
  assert.equal(app.calls.quran, 1);
  assert.equal(app.calls.today, 1);
});

test('Quran UI displays a durable warning and blocks writes after an unverified rollback', () => {
  const main = JSON.stringify(sampleState());
  const backup = JSON.stringify(sampleState({ theme: 'dark' }));
  const storage = transactionalFaultStorage({
    [WirdCore.DEFAULT_KEYS.main]: main,
    [WirdCore.DEFAULT_KEYS.backup]: backup
  }, {
    failWrites: [
      { key: WirdCore.DEFAULT_KEYS.main, count: 1, mode: 'mutate-then-throw' },
      { key: WirdCore.DEFAULT_KEYS.main, count: 2, mode: 'throw' }
    ]
  });
  const app = createQuranUiHarness(storage);
  app.context.savePages(41);
  assert.equal(app.context.startupBlocked, true);
  assert.doesNotMatch(app.messages.join(' '), /تم حفظ قراءة اليوم/);
  assert.match(app.messages.join(' '), /أُوقفت الكتابة|تعذّر تأكيد التراجع/);
  const before = storage.writes.length;
  app.context.addPages(1);
  assert.equal(storage.writes.length, before);
  assert.equal(app.context.startupBlocked, true);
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
