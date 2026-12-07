'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const Vault = require('../secure-vault-core.js');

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

class MemoryAdapter {
  constructor() {
    this.primary = null;
    this.rollback = null;
    this.forceConflict = false;
    this.corruptNextPrimaryRead = false;
    this.closed = false;
  }
  async get(key) {
    if (key === 'primary' && this.corruptNextPrimaryRead && this.primary) {
      this.corruptNextPrimaryRead = false;
      const bytes = Buffer.from(this.primary.ciphertext, 'base64');
      bytes[0] ^= 0x01;
      this.primary.ciphertext = bytes.toString('base64');
    }
    const value = key === 'primary' ? this.primary : this.rollback;
    return value ? structuredClone(value) : null;
  }
  async compareAndSet(expectedRevision, nextRecord) {
    if (this.forceConflict) {
      this.forceConflict = false;
      return false;
    }
    const currentRevision = this.primary ? this.primary.revision : 0;
    if (currentRevision !== expectedRevision) return false;
    if (this.primary) this.rollback = structuredClone(this.primary);
    this.primary = structuredClone(nextRecord);
    return true;
  }
  async restoreRollback(expectedRevision) {
    if (!this.primary || this.primary.revision !== expectedRevision || !this.rollback) return false;
    const failed = this.primary;
    this.primary = this.rollback;
    this.rollback = failed;
    return true;
  }
  close() { this.closed = true; }
}

const BACKUP_PHRASE = 'This is a long WERD vault passphrase 2026!';

async function testArgon2idMock(options) {
  testArgon2idMock.lastOptions = options;
  const password = new TextEncoder().encode(options.password.normalize('NFKC'));
  const combined = new Uint8Array(password.length + options.salt.length + 16);
  combined.set(password, 0);
  combined.set(options.salt, password.length);
  const profile = new Uint32Array([
    options.memorySize, options.iterations, options.parallelism, options.hashLength
  ]);
  combined.set(new Uint8Array(profile.buffer), password.length + options.salt.length);
  const digest = new Uint8Array(await webcrypto.subtle.digest('SHA-256', combined));
  const output = new Uint8Array(options.hashLength);
  for (let i = 0; i < output.length; i++) output[i] = digest[i % digest.length];
  return output;
}
testArgon2idMock.lastOptions = null;

function createEnvironment(legacyStorage) {
  return {
    crypto: webcrypto,
    localStorage: legacyStorage,
    navigator: {
      locks: {
        async request(_name, _options, callback) {
          return callback({ name: _name });
        }
      }
    },
    addEventListener() {},
    dispatchEvent() {},
    WirdCore: {
      validateState(value) {
        return value && typeof value === 'object'
          ? { valid: true, state: value }
          : { valid: false, error: 'not an object' };
      }
    },
    WirdSessionCore: {
      restoreSession(value) {
        return value && value.version === 1
          ? { valid: true, session: value }
          : { valid: false, error: 'invalid session' };
      }
    }
  };
}

function createVaultHarness(options = {}) {
  const legacyStorage = options.legacyStorage || new MemoryStorage();
  const adapter = options.adapter || new MemoryAdapter();
  const env = createEnvironment(legacyStorage);
  const passphrases = options.passphrases || {};
  const prompted = [];
  const vault = Vault.createVault({
    env,
    adapter,
    argon2id: options.argon2id || testArgon2idMock,
    autoLock: false,
    requestPassphrase: options.requestPassphrase || (async ({ mode, error }) => {
      prompted.push({ mode, error: error || '' });
      return passphrases[mode] || BACKUP_PHRASE;
    }),
  });
  return { vault, legacyStorage, adapter, env, prompted };
}

function seedLegacy() {
  return new MemoryStorage({
    'wird.app.state.v1': JSON.stringify({ schemaVersion: 4, theme: 'dark', privateNote: 'secret-state-marker' }),
    'wird.ihya-awrad.progress.v1': JSON.stringify({ version: 1, days: { '2026-12-06': { completed: ['day-1'] } } }),
    'wird.session.timer.v1': JSON.stringify({ version: 1, mode: 'stopwatch', status: 'paused', targetSeconds: 900, elapsedMs: 12345, startedAt: null }),
    'wird.app.preSave.v1': JSON.stringify({ main: null, backup: null }),
    'unrelated.preference': 'not-owned-by-WERD'
  });
}

test('Argon2id uses the ADR profile and imports a 256-bit AES-GCM key', async () => {
  const salt = new Uint8Array(16).fill(7);
  const key = await Vault.deriveAesKey(BACKUP_PHRASE, salt, { crypto: webcrypto }, testArgon2idMock);
  assert.equal(key.algorithm.name, 'AES-GCM');
  assert.equal(key.algorithm.length, 256);
  assert.deepEqual({
    memorySize: testArgon2idMock.lastOptions.memorySize,
    iterations: testArgon2idMock.lastOptions.iterations,
    parallelism: testArgon2idMock.lastOptions.parallelism,
    hashLength: testArgon2idMock.lastOptions.hashLength
  }, {
    memorySize: 19456,
    iterations: 2,
    parallelism: 1,
    hashLength: 32
  });
});


test('runtime uses real hash-wasm Argon2id rather than the SHA-256 mock', async () => {
  const { argon2id } = await import('hash-wasm');
  let optionsSeen = null, raw = null;
  const provider = async options => { optionsSeen = options; raw = await argon2id(options); return raw; };
  const env = { crypto: webcrypto, WirdNativeBridge: { argon2id: provider } };
  const salt = new Uint8Array(16).fill(9);
  const key = await Vault.deriveAesKey(BACKUP_PHRASE, salt, env);
  assert.equal(key.algorithm.name, 'AES-GCM');
  assert.equal(key.algorithm.length, 256);
  assert.deepEqual({
    memorySize: optionsSeen.memorySize, iterations: optionsSeen.iterations,
    parallelism: optionsSeen.parallelism, hashLength: optionsSeen.hashLength,
    outputType: optionsSeen.outputType
  }, { memorySize: 19456, iterations: 2, parallelism: 1, hashLength: 32, outputType: 'binary' });
  assert.ok(raw instanceof Uint8Array);
  assert.equal(raw.byteLength, 32);
  assert.ok(raw.every(byte => byte === 0));
  const records = new Map([['wird.test.real-argon2', 'verified']]);
  const envelope = await Vault.encryptEnvelope(records, 1, key, salt, env, 'vault', Vault.FORMAT);
  const opened = await Vault.decryptEnvelope(envelope, key, env, 'vault', Vault.FORMAT);
  assert.equal(opened.get('wird.test.real-argon2'), 'verified');
  const wrongKey = await Vault.deriveAesKey('Wrong passphrase for WERD vault', salt, env);
  await assert.rejects(Vault.decryptEnvelope(envelope, wrongKey, env, 'vault', Vault.FORMAT));
});

test('missing Argon2id provider fails closed without deleting legacy records or retrying unlock prompts', async () => {
  const legacy = seedLegacy(), adapter = new MemoryAdapter(), env = createEnvironment(legacy);
  let createPrompts = 0;
  const first = Vault.createVault({ env, adapter, autoLock: false, requestPassphrase: async () => { createPrompts++; return BACKUP_PHRASE; } });
  await assert.rejects(first.ready, /Argon2id/);
  assert.equal(createPrompts, 0);
  assert.notEqual(legacy.getItem('wird.app.state.v1'), null);
  assert.notEqual(legacy.getItem('wird.ihya-awrad.progress.v1'), null);
  assert.equal(legacy.getItem('__wird_vault_migration_v1'), null);
  assert.equal(adapter.primary, null);

  const seed = createVaultHarness({ legacyStorage: new MemoryStorage() });
  await seed.vault.ready;
  let unlockPrompts = 0;
  const reopened = Vault.createVault({
    env: createEnvironment(new MemoryStorage()), adapter: seed.adapter, autoLock: false,
    requestPassphrase: async () => { unlockPrompts++; return BACKUP_PHRASE; }
  });
  await assert.rejects(reopened.ready, /Argon2id/);
  assert.equal(unlockPrompts, 0);
});


test('persistent storage is inspected at startup and requested only by an explicit action', async () => {
  async function openVault(storageManager) {
    const legacyStorage = new MemoryStorage();
    const env = createEnvironment(legacyStorage);
    if (storageManager) env.navigator.storage = storageManager;
    const vault = Vault.createVault({
      env, adapter: new MemoryAdapter(), autoLock: false, argon2id: testArgon2idMock,
      requestPassphrase: async () => BACKUP_PHRASE
    });
    await vault.ready;
    return vault;
  }

  let requests = 0;
  let persisted = false;
  const granted = await openVault({
    async persisted() { return persisted; },
    async persist() { requests += 1; persisted = true; return true; }
  });
  assert.deepEqual(granted.storagePersistence, { supported: true, granted: false, requested: false });
  assert.equal(requests, 0, 'startup must never open a Firefox permission prompt');
  const grantedResult = await granted.requestStoragePersistence();
  assert.deepEqual(grantedResult, { supported: true, granted: true, requested: true });
  assert.equal(requests, 1);
  granted.close();

  const unsupported = await openVault(null);
  assert.deepEqual(unsupported.storagePersistence, { supported: false, granted: false, requested: false });
  assert.deepEqual(await unsupported.requestStoragePersistence(), { supported: false, granted: false, requested: false });
  unsupported.close();

  let deniedRequests = 0;
  const denied = await openVault({
    async persisted() { return false; },
    async persist() { deniedRequests += 1; return false; }
  });
  assert.deepEqual(denied.storagePersistence, { supported: true, granted: false, requested: false });
  assert.equal(deniedRequests, 0);
  const deniedResult = await denied.requestStoragePersistence();
  assert.deepEqual(deniedResult, { supported: true, granted: false, requested: true });
  assert.equal(deniedRequests, 1);
  assert.equal(denied.isOpen, true, 'declining persistence never prevents encrypted use');
  denied.close();

  const errored = await openVault({
    async persisted() { return false; },
    async persist() { throw new Error('permission denied'); }
  });
  assert.deepEqual(await errored.requestStoragePersistence(), { supported: true, granted: false, requested: true });
  assert.equal(errored.isOpen, true);
  errored.close();
});

test('completed migration can be reopened repeatedly without data changes', async () => {
  const legacy = seedLegacy(), first = createVaultHarness({ legacyStorage: legacy });
  await first.vault.ready;
  const expected = first.vault.snapshotRecords();
  const reopened = createVaultHarness({ legacyStorage: legacy, adapter: first.adapter });
  await reopened.vault.ready;
  assert.equal(reopened.vault.isOpen, true);
  assert.deepEqual(reopened.vault.snapshotRecords(), expected);
  assert.equal(legacy.getItem('__wird_vault_migration_v1'), 'complete');
});

test('failed post-write read-back restores the preceding authenticated vault envelope', async () => {
  const { vault, adapter } = createVaultHarness({ legacyStorage: new MemoryStorage() });
  await vault.ready;
  vault.storage.setItem('wird.rollback.sample', 'last-committed');
  assert.equal(await vault.flush(), true);
  const committedRevision = vault.revision;
  vault.storage.setItem('wird.rollback.sample', 'unverified-new-value');
  adapter.corruptNextPrimaryRead = true;
  assert.equal(await vault.flush(), false);
  assert.equal(vault.isBlocked, false);
  assert.equal(vault.revision, committedRevision);
  assert.equal(vault.storage.getItem('wird.rollback.sample'), 'last-committed');
  const stored = await adapter.get('primary');
  const key = await Vault.deriveAesKey(BACKUP_PHRASE, Buffer.from(stored.salt, 'base64'), { crypto: webcrypto }, testArgon2idMock);
  const opened = await Vault.decryptEnvelope(stored, key, { crypto: webcrypto }, 'vault', Vault.FORMAT);
  assert.equal(opened.get('wird.rollback.sample'), 'last-committed');
});


test('first migration encrypts every WERD key and deletes plaintext only after verified read-back', async () => {
  const legacy = seedLegacy();
  const originalState = legacy.getItem('wird.app.state.v1');
  const originalProgress = legacy.getItem('wird.ihya-awrad.progress.v1');
  const originalTimer = legacy.getItem('wird.session.timer.v1');
  const originalJournal = legacy.getItem('wird.app.preSave.v1');
  const { vault, adapter, prompted } = createVaultHarness({ legacyStorage: legacy });
  await vault.ready;

  assert.equal(vault.isOpen, true);
  assert.equal(adapter.primary.format, 'wird-encrypted-vault');
  assert.equal(adapter.primary.cipher, 'AES-256-GCM');
  assert.equal(adapter.primary.kdf.name, 'Argon2id-v1.3');
  assert.equal(adapter.primary.revision, 1);
  assert.equal(prompted.filter(item => item.mode === 'create').length, 1);

  const serializedEnvelope = JSON.stringify(adapter.primary);
  assert.equal(serializedEnvelope.includes('secret-state-marker'), false);
  assert.equal(serializedEnvelope.includes('2026-12-06'), false);
  assert.equal(vault.storage.getItem('wird.app.state.v1'), originalState);
  assert.equal(vault.storage.getItem('wird.ihya-awrad.progress.v1'), originalProgress);
  assert.equal(vault.storage.getItem('wird.session.timer.v1'), originalTimer);
  assert.equal(vault.storage.getItem('wird.app.preSave.v1'), originalJournal);

  assert.equal(legacy.getItem('wird.app.state.v1'), null);
  assert.equal(legacy.getItem('wird.ihya-awrad.progress.v1'), null);
  assert.equal(legacy.getItem('wird.session.timer.v1'), null);
  assert.equal(legacy.getItem('wird.app.preSave.v1'), null);
  assert.equal(legacy.getItem('unrelated.preference'), 'not-owned-by-WERD');
  assert.equal(legacy.getItem('__wird_vault_migration_v1'), 'complete');
});

test('a failed initial IndexedDB compare-and-set keeps all legacy data and resumes migration', async () => {
  const legacy = seedLegacy();
  const adapter = new MemoryAdapter();
  adapter.forceConflict = true;
  const first = createVaultHarness({ legacyStorage: legacy, adapter });

  await assert.rejects(first.vault.ready, /ظهرت خزنة أخرى أثناء الترحيل/);
  assert.equal(adapter.primary, null);
  assert.notEqual(legacy.getItem('wird.app.state.v1'), null);
  assert.notEqual(legacy.getItem('wird.ihya-awrad.progress.v1'), null);
  assert.equal(legacy.getItem('__wird_vault_migration_v1'), 'prepared');

  const second = createVaultHarness({ legacyStorage: legacy, adapter });
  await second.vault.ready;
  assert.equal(second.vault.isOpen, true);
  assert.equal(adapter.primary.revision, 1);
  assert.equal(legacy.getItem('wird.app.state.v1'), null);
  assert.equal(legacy.getItem('wird.ihya-awrad.progress.v1'), null);
  assert.equal(legacy.getItem('__wird_vault_migration_v1'), 'complete');
});

test('a completed migration marker with a missing IndexedDB vault never creates a blank vault', async () => {
  const legacy = seedLegacy();
  const first = createVaultHarness({ legacyStorage: legacy });
  await first.vault.ready;
  first.adapter.primary = null;

  const second = createVaultHarness({ legacyStorage: legacy, adapter: first.adapter });
  await assert.rejects(second.vault.ready, /علامة اكتمال الخزنة موجودة لكن سجل IndexedDB مفقود/);
  assert.equal(second.adapter.primary, null);
  assert.equal(legacy.getItem('__wird_vault_migration_v1'), 'complete');
});

test('a conflicting CAS write is rejected, rolls back memory and can reload the committed revision', async () => {
  const { vault, adapter } = createVaultHarness({ legacyStorage: new MemoryStorage() });
  await vault.ready;
  vault.storage.setItem('wird.private.test', 'must-not-be-reported-saved');

  adapter.forceConflict = true;
  assert.equal(await vault.flush(), false);
  assert.equal(vault.isBlocked, true);
  assert.equal(vault.storage.getItem('wird.private.test'), null);

  assert.equal(await vault.reload(), true);
  assert.equal(vault.isBlocked, false);
  assert.equal(vault.storage.getItem('wird.private.test'), null);
  assert.equal(vault.revision, 1);
});

test('portable full-vault backup round-trips and does not contain plaintext records', async () => {
  const legacy = seedLegacy();
  const { vault, prompted } = createVaultHarness({ legacyStorage: legacy });
  await vault.ready;

  const backup = await vault.createPortableBackup();
  const file = JSON.stringify(backup);
  assert.equal(backup.format, 'wird-encrypted-vault-backup');
  assert.equal(backup.payloadType, 'complete-vault');
  assert.equal(backup.kdf.name, 'Argon2id-v1.3');
  assert.equal(backup.cipher, 'AES-256-GCM');
  assert.equal(file.includes('secret-state-marker'), false);
  assert.equal(file.includes('privateNote'), false);
  assert.equal(file.includes(BACKUP_PHRASE), false);

  const restored = await vault.decodePortableBackup(backup);
  assert.equal(restored.get('wird.app.state.v1'), JSON.stringify({
    schemaVersion: 4, theme: 'dark', privateNote: 'secret-state-marker'
  }));
  assert.equal(restored.has('wird.ihya-awrad.progress.v1'), true);
  assert.equal(restored.has('wird.session.timer.v1'), true);
  assert.equal(prompted.some(item => item.mode === 'backup'), true);
  assert.equal(prompted.some(item => item.mode === 'unlock'), true);
});

test('portable backup uses fresh salt and IV and authenticates metadata and ciphertext', async () => {
  const { vault, env } = createVaultHarness({ legacyStorage: new MemoryStorage() });
  await vault.ready;
  const first = await vault.createPortableBackup();
  const second = await vault.createPortableBackup();

  assert.notEqual(first.salt, second.salt);
  assert.notEqual(first.iv, second.iv);

  const key = await Vault.deriveAesKey(
    BACKUP_PHRASE,
    new Uint8Array(Buffer.from(first.salt, 'base64')),
    env,
    testArgon2idMock
  );
  const tampered = structuredClone(first);
  tampered.revision += 1;
  await assert.rejects(
    Vault.decryptEnvelope(tampered, key, env, 'backup', Vault.BACKUP_FORMAT)
  );

  const alteredCiphertext = structuredClone(first);
  const bytes = Buffer.from(alteredCiphertext.ciphertext, 'base64');
  bytes[0] ^= 0x01;
  alteredCiphertext.ciphertext = bytes.toString('base64');
  await assert.rejects(
    Vault.decryptEnvelope(alteredCiphertext, key, env, 'backup', Vault.BACKUP_FORMAT)
  );
});

test('portable backup size and passphrase bounds are enforced using actual serialized bytes', async () => {
  await assert.rejects(
    Vault.deriveAesKey('short', new Uint8Array(16), { crypto: webcrypto }, testArgon2idMock),
    /12 إلى 1024/
  );
  const large = new Map([['wird.large', 'x'.repeat(7 * 1024 * 1024)]]);
  const { vault } = createVaultHarness({ legacyStorage: new MemoryStorage() });
  await vault.ready;
  await vault.replaceRecords(large);
  assert.equal(await vault.flush(), true);
  assert.equal(vault.isBlocked, false);
  await assert.rejects(vault.createPortableBackup(), /حجم ملف النسخة المشفرة يتجاوز 8 ميبيبايت/);
  assert.equal(vault.storage.getItem('wird.large').length, 7 * 1024 * 1024);
});


test('vault lock flushes pending records and unlock restores the same records', async () => {
  const { vault, prompted } = createVaultHarness({ legacyStorage: new MemoryStorage() });
  await vault.ready;
  vault.storage.setItem('wird.lifecycle.marker', 'preserved-across-lock');
  assert.equal(await vault.lock(), true);
  assert.equal(vault.isOpen, false);
  assert.throws(() => vault.storage.setItem('wird.lifecycle.marker', 'must-not-write-while-locked'), /مقفلة/);
  assert.equal(vault.storage.getItem('wird.lifecycle.marker'), null);
  assert.equal(await vault.unlock(), true);
  assert.equal(vault.isOpen, true);
  assert.equal(vault.storage.getItem('wird.lifecycle.marker'), 'preserved-across-lock');
  assert.ok(prompted.some(entry => entry.mode === 'unlock'));
});

test('missing IndexedDB initialization fails closed and preserves the plaintext source', () => {
  const legacy = seedLegacy();
  const env = createEnvironment(legacy);
  assert.throws(() => Vault.createVault({ env, autoLock: false }), /IndexedDB غير متاح/);
  assert.notEqual(legacy.getItem('wird.app.state.v1'), null);
  assert.notEqual(legacy.getItem('wird.ihya-awrad.progress.v1'), null);
  assert.equal(legacy.getItem('__wird_vault_migration_v1'), null);
});

test('wrong backup passphrase and tampered backup fail after bounded retries without replacing records', async () => {
  let wrongAttempts = 0;
  const wrong = createVaultHarness({
    legacyStorage: new MemoryStorage(),
    requestPassphrase: async ({ mode }) => {
      if (mode === 'unlock') { wrongAttempts += 1; return 'Incorrect backup passphrase 2026!'; }
      return BACKUP_PHRASE;
    }
  });
  await wrong.vault.ready;
  const validBackup = await wrong.vault.createPortableBackup();
  const beforeWrong = wrong.vault.snapshotRecords();
  await assert.rejects(wrong.vault.decodePortableBackup(validBackup), /ثلاث محاولات/);
  assert.equal(wrongAttempts, 3);
  assert.deepEqual(wrong.vault.snapshotRecords(), beforeWrong);

  const tamperedHarness = createVaultHarness({ legacyStorage: new MemoryStorage() });
  await tamperedHarness.vault.ready;
  const backup = await tamperedHarness.vault.createPortableBackup();
  const changed = structuredClone(backup);
  const bytes = Buffer.from(changed.ciphertext, 'base64');
  bytes[bytes.length - 1] ^= 0x01;
  changed.ciphertext = bytes.toString('base64');
  const beforeTamper = tamperedHarness.vault.snapshotRecords();
  await assert.rejects(tamperedHarness.vault.decodePortableBackup(changed), /ثلاث محاولات/);
  assert.deepEqual(tamperedHarness.vault.snapshotRecords(), beforeTamper);
});


test('missing Web Locks fails closed before reading or deleting legacy records', async () => {
  const legacy = seedLegacy();
  const adapter = new MemoryAdapter();
  const env = createEnvironment(legacy);
  delete env.navigator;
  const vault = Vault.createVault({
    env,
    adapter,
    argon2id: testArgon2idMock,
    autoLock: false,
    requestPassphrase: async () => BACKUP_PHRASE
  });
  await assert.rejects(vault.ready, /لا يوفر Web Locks/);
  assert.notEqual(legacy.getItem('wird.app.state.v1'), null);
  assert.notEqual(legacy.getItem('wird.ihya-awrad.progress.v1'), null);
  assert.equal(legacy.getItem('__wird_vault_migration_v1'), null);
});
