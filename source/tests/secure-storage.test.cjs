'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const SecureStorage = require('../secure-storage-core.js');

class MemoryStorage {
  constructor(seed = {}) {
    this.values = new Map(Object.entries(seed));
  }
  get length() { return this.values.size; }
  key(index) { return Array.from(this.values.keys())[index] ?? null; }
  getItem(key) { return this.values.has(String(key)) ? this.values.get(String(key)) : null; }
  setItem(key, value) { this.values.set(String(key), String(value)); }
  removeItem(key) { this.values.delete(String(key)); }
}

function nativeBackend(initial = null) {
  return {
    data: initial,
    failSave: false,
    async getAll() {
      return { data: this.data };
    },
    async saveAll({ data }) {
      if (this.failSave) throw new Error('simulated durable write failure');
      this.data = data;
      return { ok: true, data };
    }
  };
}

function createNativeStore(options = {}) {
  const legacy = options.legacy || new MemoryStorage();
  const backend = options.backend || nativeBackend();
  const store = SecureStorage.createSecureStorage({
    env: { crypto: webcrypto },
    crypto: webcrypto,
    legacyStorage: legacy,
    nativeBackend: backend
  });
  return { store, legacy, backend };
}

test('Android storage adapter persists all WERD keys and removes legacy values only after verified read-back', async () => {
  const legacy = new MemoryStorage({
    'wird.app.state.v1': JSON.stringify({ schemaVersion: 4, theme: 'dark' }),
    'wird.ihya-awrad.progress.v1': JSON.stringify({ version: 1, days: {} }),
    'wird.session.timer.v1': JSON.stringify({ status: 'idle' }),
    'unrelated.key': 'leave untouched'
  });
  const backend = nativeBackend();
  const { store } = createNativeStore({ legacy, backend });

  await store.ready;

  assert.equal(store.backend, 'android-keystore');
  assert.equal(JSON.parse(backend.data)['wird.app.state.v1'], JSON.stringify({ schemaVersion: 4, theme: 'dark' }));
  assert.equal(JSON.parse(backend.data)['wird.ihya-awrad.progress.v1'], JSON.stringify({ version: 1, days: {} }));
  assert.equal(legacy.getItem('wird.app.state.v1'), null);
  assert.equal(legacy.getItem('wird.ihya-awrad.progress.v1'), null);
  assert.equal(legacy.getItem('wird.session.timer.v1'), null);
  assert.equal(legacy.getItem('unrelated.key'), 'leave untouched');
});

test('native Android without the Keystore plugin fails closed instead of falling back to PWA storage', async () => {
  const legacy = new MemoryStorage({ 'wird.app.state.v1': '{"theme":"dark"}' });
  const store = SecureStorage.createSecureStorage({
    env: { crypto: webcrypto, WirdNativeBridge: { isNative: true, platform: 'android' } },
    crypto: webcrypto,
    legacyStorage: legacy
  });

  await assert.rejects(store.ready, /إضافة التخزين الآمن غير موجودة/);
  assert.equal(store.isOpen, false);
  assert.equal(legacy.getItem('wird.app.state.v1'), '{"theme":"dark"}');
});

test('failed first migration keeps every legacy value and does not report the vault open', async () => {
  const legacy = new MemoryStorage({ 'wird.app.state.v1': '{"schemaVersion":4}' });
  const backend = nativeBackend();
  backend.failSave = true;
  const { store } = createNativeStore({ legacy, backend });

  await assert.rejects(store.ready, /simulated durable write failure/);
  assert.equal(legacy.getItem('wird.app.state.v1'), '{"schemaVersion":4}');
  assert.equal(backend.data, null);
  assert.equal(store.isOpen, false);
});

test('secure Storage facade flushes committed values and rolls memory back after an unverified write', async () => {
  const { store, backend } = createNativeStore();
  await store.ready;

  store.storage.setItem('wird.example.value', 'committed');
  assert.equal(await store.flush(), true);
  assert.equal(JSON.parse(backend.data)['wird.example.value'], 'committed');

  backend.failSave = true;
  store.storage.setItem('wird.example.value', 'uncommitted');
  assert.equal(await store.flush(), false);
  assert.equal(store.isBlocked, true);
  assert.equal(store.storage.getItem('wird.example.value'), 'committed');
  assert.equal(await store.flush(), false);

  backend.failSave = false;
  assert.equal(await store.reload(), true);
  assert.equal(store.isBlocked, false);
  assert.equal(store.storage.getItem('wird.example.value'), 'committed');
});

test('secure facade rejects keys outside WERD namespace', async () => {
  const { store } = createNativeStore();
  await store.ready;
  assert.throws(() => store.storage.setItem('other.app.secret', 'value'), /خارج نطاق التطبيق/);
});

test('portable application and Ihya backups are authenticated and round-trip with the separate passphrase', async () => {
  const passphrase = 'A sufficiently long backup phrase 2026';
  const appPayload = { app: 'wird', formatVersion: 4, state: { theme: 'dark' } };
  const appEnvelope = await SecureStorage.createPortableEnvelope(
    appPayload, 'application-state', passphrase, { crypto: webcrypto }
  );

  assert.equal(appEnvelope.format, 'wird-encrypted-backup');
  assert.equal(appEnvelope.payloadType, 'application-state');
  assert.equal(JSON.stringify(appEnvelope).includes(passphrase), false);
  assert.deepEqual(
    await SecureStorage.openPortableEnvelope(appEnvelope, 'application-state', passphrase, { crypto: webcrypto }),
    appPayload
  );
  await assert.rejects(
    SecureStorage.openPortableEnvelope(appEnvelope, 'application-state', 'An incorrect passphrase 2026', { crypto: webcrypto })
  );
  await assert.rejects(
    SecureStorage.openPortableEnvelope(appEnvelope, 'ihya-progress', passphrase, { crypto: webcrypto }),
    /نوعه لا يطابق/
  );

  const ihyaPayload = { app: 'wird-ihya-awrad', version: 1, progress: { version: 1, days: {} } };
  const ihyaEnvelope = await SecureStorage.createPortableEnvelope(
    ihyaPayload, 'ihya-progress', passphrase, { crypto: webcrypto }
  );
  assert.deepEqual(
    await SecureStorage.openPortableEnvelope(ihyaEnvelope, 'ihya-progress', passphrase, { crypto: webcrypto }),
    ihyaPayload
  );
});

test('portable backup enforces the actual encrypted file size limit and requires a sufficiently long passphrase', async () => {
  await assert.rejects(
    SecureStorage.createPortableEnvelope({ ok: true }, 'application-state', 'short', { crypto: webcrypto }),
    /12 محرفًا/
  );
  await assert.rejects(
    SecureStorage.createPortableEnvelope({ large: 'x'.repeat(7 * 1024 * 1024) }, 'application-state',
      'A sufficiently long backup phrase 2026', { crypto: webcrypto }),
    /8 ميبيبايت/
  );
});
