/* WERD unified encrypted vault.
 * All persistent user records live in one IndexedDB envelope.
 * Argon2id (WASM) derives an AES-256-GCM key from a user-owned passphrase.
 * No password or raw/derived key is persisted.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WirdSecureVaultCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const APP_ID = 'app.wird.adhkar';
  const FORMAT = 'wird-encrypted-vault';
  const BACKUP_FORMAT = 'wird-encrypted-vault-backup';
  const VERSION = 1;
  const DB_NAME = 'wird-secure-vault';
  const DB_VERSION = 1;
  const OBJECT_STORE = 'records';
  const PRIMARY_KEY = 'primary';
  const ROLLBACK_KEY = 'rollback';
  const MIGRATION_MARKER = '__wird_vault_migration_v1';
  const LOCK_NAME = 'wird-storage-coordinator-v1';
  const KDF = 'Argon2id-v1.3';
  const CIPHER = 'AES-256-GCM';
  const KDF_PROFILE = Object.freeze({
    memorySize: 19456,
    iterations: 2,
    parallelism: 1,
    hashLength: 32
  });
  const SALT_BYTES = 16;
  const IV_BYTES = 12;
  const TAG_BITS = 128;
  const MAX_BACKUP_FILE_BYTES = 8 * 1024 * 1024;
  const MAX_PASSPHRASE_ATTEMPTS = 3;
  const MAX_VAULT_PLAINTEXT_BYTES = 32 * 1024 * 1024;
  const MAX_RECORDS = 20000;
  const encoder = () => new TextEncoder();
  const decoder = () => new TextDecoder('utf-8', { fatal: true });

  function cloneMap(source) {
    return new Map(Array.from(source.entries(), ([key, value]) => [String(key), String(value)]));
  }

  function mapToObject(map) {
    const out = Object.create(null);
    Array.from(map.keys()).sort().forEach(key => { out[key] = map.get(key); });
    return out;
  }

  function objectToMap(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('بنية سجلات الخزنة المشفرة غير صحيحة.');
    }
    const entries = Object.entries(value);
    if (entries.length > MAX_RECORDS) throw new Error('عدد سجلات الخزنة يتجاوز الحد الآمن.');
    const map = new Map();
    for (const [key, item] of entries) {
      if (!key.startsWith('wird.') || typeof item !== 'string') {
        throw new Error('تحتوي الخزنة على مفتاح خارج نطاق وِرد أو قيمة غير نصية.');
      }
      map.set(key, item);
    }
    return map;
  }

  function sameMaps(left, right) {
    if (left.size !== right.size) return false;
    for (const [key, value] of left) if (right.get(key) !== value) return false;
    return true;
  }

  function toBase64(bytes, env) {
    const btoaFn = env && typeof env.btoa === 'function' ? env.btoa.bind(env) :
      (typeof btoa === 'function' ? btoa : null);
    if (btoaFn) {
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
      }
      return btoaFn(binary);
    }
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    throw new Error('ترميز Base64 غير متاح في هذه البيئة.');
  }

  function fromBase64(value, env) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
      throw new Error('ترميز Base64 في الخزنة غير صالح.');
    }
    const atobFn = env && typeof env.atob === 'function' ? env.atob.bind(env) :
      (typeof atob === 'function' ? atob : null);
    if (atobFn) {
      const binary = atobFn(value);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(value, 'base64'));
    throw new Error('فك ترميز Base64 غير متاح في هذه البيئة.');
  }

  function cryptoFor(env) {
    const cryptoObject = env && env.crypto ? env.crypto : (root && root.crypto);
    if (!cryptoObject || !cryptoObject.subtle || typeof cryptoObject.getRandomValues !== 'function') {
      throw new Error('Web Crypto غير متاح؛ لم نقرأ البيانات القديمة أو نغيّرها. افتح وِرد عبر HTTPS أو التطبيق المثبت.');
    }
    return cryptoObject;
  }

  function argon2For(env, injected) {
    const fn = injected || (env && env.WirdNativeBridge && env.WirdNativeBridge.argon2id) ||
      (root && root.WirdNativeBridge && root.WirdNativeBridge.argon2id);
    if (typeof fn !== 'function') {
      throw new Error('مكوّن Argon2id غير متاح؛ لم نستخدم خوارزمية أضعف ولم نفتح الخزنة.');
    }
    return fn;
  }

  async function deriveAesKey(passphrase, salt, env, argon2idFn) {
    if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 1024) {
      throw new Error('عبارة المرور يجب أن تتكون من 12 إلى 1024 محرفًا.');
    }
    const cryptoObject = cryptoFor(env);
    const argon2id = argon2For(env, argon2idFn);
    const normalizedPassword = passphrase.normalize('NFKC');
    const raw = await argon2id({
      password: normalizedPassword,
      salt,
      parallelism: KDF_PROFILE.parallelism,
      iterations: KDF_PROFILE.iterations,
      memorySize: KDF_PROFILE.memorySize,
      hashLength: KDF_PROFILE.hashLength,
      outputType: 'binary'
    });
    if (!(raw instanceof Uint8Array) || raw.byteLength !== KDF_PROFILE.hashLength) {
      throw new Error('أعاد Argon2id مفتاحًا بطول غير متوقع؛ أُوقف التشفير.');
    }
    try {
      return await cryptoObject.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    } finally {
      raw.fill(0);
    }
  }

  function kdfMetadata() {
    return {
      name: KDF,
      memorySize: KDF_PROFILE.memorySize,
      iterations: KDF_PROFILE.iterations,
      parallelism: KDF_PROFILE.parallelism,
      hashLength: KDF_PROFILE.hashLength
    };
  }

  function validateKdf(value) {
    if (!value || value.name !== KDF ||
        value.memorySize !== KDF_PROFILE.memorySize ||
        value.iterations !== KDF_PROFILE.iterations ||
        value.parallelism !== KDF_PROFILE.parallelism ||
        value.hashLength !== KDF_PROFILE.hashLength) {
      throw new Error('معاملات اشتقاق المفتاح غير مدعومة؛ لم نحاول تخمينها أو تخفيضها.');
    }
  }

  function aadFor(record, purpose) {
    return JSON.stringify({
      appId: APP_ID,
      format: record.format,
      version: record.version,
      purpose,
      payloadType: record.payloadType || (purpose === 'vault' ? 'vault-records' : 'complete-vault'),
      revision: record.revision,
      cipher: record.cipher,
      kdf: record.kdf,
      salt: record.salt
    });
  }

  function serializePlaintext(records, revision) {
    const serialized = JSON.stringify({
      appId: APP_ID,
      version: VERSION,
      revision,
      records: mapToObject(records)
    });
    const bytes = encoder().encode(serialized);
    if (bytes.byteLength <= 0 || bytes.byteLength > MAX_VAULT_PLAINTEXT_BYTES) {
      throw new Error('حجم محتوى الخزنة تجاوز الحد الداخلي الآمن.');
    }
    return bytes;
  }

  async function encryptEnvelope(records, revision, key, salt, env, purpose, format) {
    const cryptoObject = cryptoFor(env);
    const envelope = {
      format: format || FORMAT,
      version: VERSION,
      payloadType: purpose === 'vault' ? 'vault-records' : 'complete-vault',
      revision,
      cipher: CIPHER,
      kdf: kdfMetadata(),
      salt: toBase64(salt, env),
      iv: '',
      ciphertext: ''
    };
    const iv = cryptoObject.getRandomValues(new Uint8Array(IV_BYTES));
    envelope.iv = toBase64(iv, env);
    const plain = purpose === 'vault'
      ? serializePlaintext(records, revision)
      : encoder().encode(JSON.stringify({
          appId: APP_ID,
          version: VERSION,
          revision,
          records: mapToObject(records)
        }));
    try {
      const ciphertext = await cryptoObject.subtle.encrypt({
        name: 'AES-GCM',
        iv,
        additionalData: encoder().encode(aadFor(envelope, purpose)),
        tagLength: TAG_BITS
      }, key, plain);
      envelope.ciphertext = toBase64(new Uint8Array(ciphertext), env);
    } finally {
      plain.fill(0);
    }
    return envelope;
  }

  async function decryptEnvelope(envelope, key, env, purpose, expectedFormat) {
    if (!envelope || envelope.format !== (expectedFormat || FORMAT) ||
        envelope.payloadType !== (purpose === 'vault' ? 'vault-records' : 'complete-vault') ||
        envelope.version !== VERSION || !Number.isSafeInteger(envelope.revision) ||
        envelope.revision < 1 || envelope.cipher !== CIPHER) {
      throw new Error('تنسيق الخزنة أو رقم إصدارها غير مدعوم؛ لم نكتب فوقها.');
    }
    validateKdf(envelope.kdf);
    const salt = fromBase64(envelope.salt, env);
    const iv = fromBase64(envelope.iv, env);
    const ciphertext = fromBase64(envelope.ciphertext, env);
    if (salt.byteLength !== SALT_BYTES || iv.byteLength !== IV_BYTES || ciphertext.byteLength < 16) {
      throw new Error('بيانات salt أو IV أو النص المشفر ناقصة أو تالفة.');
    }
    const cryptoObject = cryptoFor(env);
    const plain = await cryptoObject.subtle.decrypt({
      name: 'AES-GCM',
      iv,
      additionalData: encoder().encode(aadFor(envelope, purpose)),
      tagLength: TAG_BITS
    }, key, ciphertext);
    const bytes = new Uint8Array(plain);
    if (bytes.byteLength <= 0 || bytes.byteLength > MAX_VAULT_PLAINTEXT_BYTES) {
      bytes.fill(0);
      throw new Error('حجم البيانات المفكوكة يتجاوز الحد الآمن.');
    }
    try {
      const parsed = JSON.parse(decoder().decode(bytes));
      if (!parsed || parsed.appId !== APP_ID || parsed.version !== VERSION ||
          parsed.revision !== envelope.revision) {
        throw new Error('بيانات الخزنة المفكوكة لا تطابق بيانات المصادقة.');
      }
      return objectToMap(parsed.records);
    } finally {
      bytes.fill(0);
    }
  }

  function validateKnownRecords(records, env) {
    const main = records.get('wird.app.state.v1');
    if (main !== undefined) {
      let parsed;
      try { parsed = JSON.parse(main); }
      catch (_) { throw new Error('الحالة الرئيسية القديمة ليست JSON صالحًا؛ أبقينا المصدر القديم دون تغيير.'); }
      if (env && env.WirdCore && typeof env.WirdCore.validateState === 'function') {
        const checked = env.WirdCore.validateState(parsed);
        if (!checked.valid) throw new Error('فشل التحقق من مخطط الحالة الرئيسية القديمة: ' + checked.error);
      }
    }

    const ihya = records.get('wird.ihya-awrad.progress.v1');
    if (ihya !== undefined) {
      let parsed;
      try { parsed = JSON.parse(ihya); }
      catch (_) { throw new Error('تقدم الإحياء القديم ليس JSON صالحًا؛ أبقينا المصدر القديم دون تغيير.'); }
      if (!parsed || parsed.version !== 1 || !parsed.days || typeof parsed.days !== 'object' || Array.isArray(parsed.days)) {
        throw new Error('مخطط تقدم الإحياء القديم غير صالح؛ أبقينا المصدر القديم دون تغيير.');
      }
    }

    const timer = records.get('wird.session.timer.v1');
    if (timer !== undefined && env && env.WirdSessionCore &&
        typeof env.WirdSessionCore.restoreSession === 'function') {
      let parsed;
      try { parsed = JSON.parse(timer); }
      catch (_) { throw new Error('ملف مؤقت الجلسة القديم ليس JSON صالحًا؛ أبقينا المصدر القديم دون تغيير.'); }
      const checked = env.WirdSessionCore.restoreSession(parsed);
      if (!checked.valid) throw new Error('فشل التحقق من مؤقت الجلسة القديم: ' + checked.error);
    }

    const stateJournal = records.get('wird.app.saveInProgress.v1');
    if (stateJournal !== undefined && !records.has('wird.app.preSave.v1')) {
      throw new Error('توجد معاملة حفظ قديمة بلا لقطة تراجع؛ لم نبدأ الترحيل.');
    }
    const importJournal = records.get('wird.app.importInProgress.v1');
    if (importJournal !== undefined && !records.has('wird.app.preImport.v1')) {
      throw new Error('توجد معاملة استيراد قديمة بلا لقطة تراجع؛ لم نبدأ الترحيل.');
    }
    const ihyaJournal = records.get('wird.ihya-awrad.transactionInProgress.v1');
    if (ihyaJournal !== undefined && !records.has('wird.ihya-awrad.transactionSnapshot.v1')) {
      throw new Error('توجد معاملة إحياء قديمة بلا سجل استرداد؛ لم نبدأ الترحيل.');
    }
    return true;
  }

  function readLegacy(storage) {
    if (!storage) throw new Error('التخزين القديم غير متاح؛ لم نُنشئ خزنة فارغة.');
    const values = new Map();
    const keys = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (typeof key === 'string' && key.startsWith('wird.')) keys.push(key);
    }
    keys.sort().forEach(key => {
      const value = storage.getItem(key);
      if (typeof value === 'string') values.set(key, value);
    });
    return values;
  }

  function removeLegacyVerified(storage, records) {
    const keys = Array.from(records.keys());
    for (const key of keys) {
      if (storage.getItem(key) !== records.get(key)) {
        throw new Error('تغيرت بيانات التخزين القديم أثناء الترحيل؛ أبقينا كل القيم ولم نحذف أي نسخة.');
      }
    }
    for (const key of keys) storage.removeItem(key);
    for (const key of keys) {
      if (storage.getItem(key) !== null) {
        throw new Error('اكتمل تشفير البيانات، لكن تعذر تأكيد تنظيف بعض مفاتيح localStorage. ستُستأنف عملية التنظيف عند الفتح التالي.');
      }
    }
  }

  function makeDialog(env, config) {
    const doc = env && env.document;
    if (!doc || !doc.body) return Promise.reject(new Error('واجهة إدخال عبارة المرور غير متاحة.'));
    return new Promise((resolve, reject) => {
      const dialog = doc.createElement('dialog');
      dialog.className = 'wird-vault-dialog';
      dialog.setAttribute('aria-labelledby', 'wird-vault-title');
      dialog.setAttribute('aria-describedby', 'wird-vault-description');
      const form = doc.createElement('form');
      form.method = 'dialog';

      const title = doc.createElement('h2');
      title.id = 'wird-vault-title';
      title.textContent = config.mode === 'create' ? 'إنشاء خزنة وِرد المشفّرة' :
        (config.mode === 'backup' ? 'تأكيد عبارة مرور الخزنة' : 'فتح خزنة وِرد');
      const description = doc.createElement('p');
      description.id = 'wird-vault-description';
      description.textContent = config.mode === 'create'
        ? 'اختر عبارة مرور طويلة يسهل عليك حفظها ويصعب تخمينها. لا تُحفظ العبارة داخل التطبيق أو النسخة الاحتياطية. فقدانها يعني تعذر فتح بياناتك.'
        : (config.mode === 'backup'
          ? 'أدخل عبارة مرور خزنة وِرد نفسها لتشفير ملف كامل قابل للنقل إلى جهاز آخر.'
          : 'أدخل عبارة المرور التي اخترتها لهذه الخزنة. لا تُحفظ العبارة بعد استخدامها.');
      const error = doc.createElement('p');
      error.className = 'wird-vault-error';
      error.setAttribute('role', 'alert');
      error.textContent = config.error || '';
      const labels = [];
      const inputs = [];
      const addField = (labelText, autocomplete) => {
        const label = doc.createElement('label');
        label.textContent = labelText;
        const input = doc.createElement('input');
        input.type = 'password';
        input.autocomplete = autocomplete;
        input.required = true;
        input.minLength = 12;
        input.maxLength = 1024;
        input.autocapitalize = 'off';
        input.spellcheck = false;
        input.dir = 'ltr';
        label.appendChild(input);
        labels.push(label);
        inputs.push(input);
        form.appendChild(label);
      };
      addField('عبارة المرور', config.mode === 'create' ? 'new-password' : 'current-password');
      if (config.mode === 'create') addField('تأكيد عبارة المرور', 'new-password');

      const actions = doc.createElement('div');
      actions.className = 'wird-vault-actions';
      const submit = doc.createElement('button');
      submit.type = 'submit';
      submit.textContent = config.mode === 'create' ? 'إنشاء الخزنة' :
        (config.mode === 'backup' ? 'متابعة' : 'فتح البيانات');
      const cancel = doc.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'إلغاء';
      cancel.addEventListener('click', () => dialog.close('cancel'));
      actions.append(submit, cancel);
      form.append(title, description, error, actions);
      dialog.appendChild(form);
      const style = doc.createElement('style');
      style.textContent = '.wird-vault-dialog{max-width:min(92vw,460px);width:460px;border:1px solid #cbd5ce;border-radius:18px;padding:24px;background:#fffefa;color:#20382e;font:inherit;box-shadow:0 20px 70px #0004}.wird-vault-dialog::backdrop{background:#10251dcc}.wird-vault-dialog form{display:grid;gap:13px}.wird-vault-dialog h2{font-size:20px;margin:0}.wird-vault-dialog p{font-size:13px;line-height:1.9;margin:0}.wird-vault-dialog label{display:grid;gap:6px;font-size:13px}.wird-vault-dialog input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #9aa99d;border-radius:10px;font:inherit;direction:ltr;text-align:left}.wird-vault-actions{display:flex;gap:8px;justify-content:flex-start}.wird-vault-actions button{padding:10px 16px;border:0;border-radius:10px;background:#174b3b;color:white;font:inherit}.wird-vault-actions button+button{background:#e6ebe6;color:#20382e}.wird-vault-error{color:#a12e20;min-height:1.4em}.wird-vault-dialog input:focus,.wird-vault-actions button:focus{outline:3px solid #c29d54;outline-offset:2px}';
      if (doc.head) doc.head.appendChild(style);
      let finished = false;
      const clean = () => {
        if (dialog.open && typeof dialog.close === 'function') dialog.close();
        dialog.remove();
        style.remove();
      };
      dialog.addEventListener('close', () => {
        if (finished) return;
        finished = true;
        dialog.remove();
        style.remove();
        reject(new Error('أُلغي فتح الخزنة؛ لم تُقرأ البيانات أو تتغير.'));
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        const phrase = inputs[0].value.normalize('NFKC');
        if (phrase.length < 12 || phrase.length > 1024) {
          error.textContent = 'استخدم عبارة مرور من 12 إلى 1024 محرفًا.';
          inputs[0].focus();
          return;
        }
        if (config.mode === 'create' && inputs[1].value.normalize('NFKC') !== phrase) {
          error.textContent = 'عبارتا المرور غير متطابقتين.';
          inputs[1].focus();
          return;
        }
        inputs.forEach(input => { input.value = ''; });
        finished = true;
        clean();
        resolve(phrase);
      });
      doc.body.appendChild(dialog);
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
      inputs[0].focus();
    });
  }

  function createIndexedDbAdapter(env) {
    const idb = env && env.indexedDB;
    if (!idb || typeof idb.open !== 'function') throw new Error('IndexedDB غير متاح؛ أوقفنا فتح الخزنة دون الرجوع إلى localStorage.');
    return new Promise((resolve, reject) => {
      const request = idb.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(OBJECT_STORE)) database.createObjectStore(OBJECT_STORE);
      };
      request.onsuccess = () => {
        const database = request.result;
        resolve({
          async get(key) {
            return new Promise((res, rej) => {
              const tx = database.transaction(OBJECT_STORE, 'readonly');
              const req = tx.objectStore(OBJECT_STORE).get(key);
              req.onsuccess = () => res(req.result || null);
              req.onerror = () => rej(req.error || new Error('تعذرت قراءة سجل الخزنة.'));
              tx.onabort = () => rej(tx.error || new Error('أُلغيت قراءة سجل الخزنة.'));
            });
          },
          async compareAndSet(expectedRevision, nextRecord) {
            return new Promise((res, rej) => {
              const tx = database.transaction(OBJECT_STORE, 'readwrite');
              const store = tx.objectStore(OBJECT_STORE);
              const req = store.get(PRIMARY_KEY);
              let mismatch = false;
              req.onsuccess = () => {
                const current = req.result || null;
                const actualRevision = current ? current.revision : 0;
                if (actualRevision !== expectedRevision) {
                  mismatch = true;
                  try { tx.abort(); } catch (_) {}
                  return;
                }
                if (current) store.put(current, ROLLBACK_KEY);
                store.put(nextRecord, PRIMARY_KEY);
              };
              req.onerror = () => { try { tx.abort(); } catch (_) {} };
              tx.oncomplete = () => res(true);
              tx.onabort = () => mismatch ? res(false) : rej(tx.error || req.error || new Error('أُلغيت معاملة تحديث الخزنة.'));
            });
          },
          async restoreRollback(expectedRevision) {
            return new Promise((res, rej) => {
              const tx = database.transaction(OBJECT_STORE, 'readwrite');
              const store = tx.objectStore(OBJECT_STORE);
              const primaryReq = store.get(PRIMARY_KEY);
              const rollbackReq = store.get(ROLLBACK_KEY);
              let primary = null, rollback = null, primaryReady = false, rollbackReady = false, restored = false;
              const maybeRestore = () => {
                if (!primaryReady || !rollbackReady) return;
                if (!primary || primary.revision !== expectedRevision || !rollback) return;
                store.put(primary, ROLLBACK_KEY);
                store.put(rollback, PRIMARY_KEY);
                restored = true;
              };
              primaryReq.onsuccess = () => { primary = primaryReq.result || null; primaryReady = true; maybeRestore(); };
              rollbackReq.onsuccess = () => { rollback = rollbackReq.result || null; rollbackReady = true; maybeRestore(); };
              primaryReq.onerror = () => { try { tx.abort(); } catch (_) {} };
              rollbackReq.onerror = () => { try { tx.abort(); } catch (_) {} };
              tx.oncomplete = () => res(restored);
              tx.onabort = () => rej(tx.error || new Error('تعذرت معاملة استعادة الخزنة السابقة.'));
            });
          },
          close() { database.close(); }
        });
      };
      request.onerror = () => reject(request.error || new Error('تعذر فتح قاعدة بيانات الخزنة.'));
      request.onblocked = () => reject(new Error('فتح قاعدة بيانات الخزنة محظور بنافذة قديمة؛ أغلق النوافذ الأخرى ثم أعد المحاولة.'));
    });
  }

  function recordsWithinLimit(records) {
    const serialized = JSON.stringify(mapToObject(records));
    const bytes = encoder().encode(serialized);
    if (bytes.byteLength > MAX_VAULT_PLAINTEXT_BYTES) throw new Error('حجم بيانات الخزنة تجاوز الحد الداخلي الآمن.');
    return bytes;
  }

  function createVault(options) {
    const opts = options || {};
    const env = opts.env || root || {};
    const legacyStorage = opts.legacyStorage || (env && env.localStorage);
    const idbAdapterPromise = opts.adapter ? Promise.resolve(opts.adapter) : createIndexedDbAdapter(env);
    const argon2idFn = opts.argon2id || (env && env.WirdNativeBridge && env.WirdNativeBridge.argon2id);
    const promptPhrase = opts.requestPassphrase || ((config) => makeDialog(env, config));

    let adapter = null;
    let records = new Map();
    let committedRecords = new Map();
    let revision = 0;
    let vaultKey = null;
    let vaultSalt = null;
    let dirty = false;
    let blocked = false;
    let initialized = false;
    let migrationCleanupPending = false;
    let idleTimeout = null;
    let lastActivity = Date.now();
    const listeners = [];
    let storagePersistence = Object.freeze({ supported: false, granted: false, requested: false });

    const storage = {
      get length() { return records.size; },
      key(index) { return Array.from(records.keys())[Number(index)] || null; },
      getItem(key) {
        const k = String(key);
        return records.has(k) ? records.get(k) : null;
      },
      setItem(key, value) {
        if (!initialized || blocked || !vaultKey) throw new Error('الخزنة مقفلة أو محظورة؛ لم يُحفظ التغيير.');
        const k = String(key);
        if (!k.startsWith('wird.')) throw new Error('لا يسمح مخزن وِرد بحفظ مفاتيح خارج نطاق التطبيق.');
        const v = String(value);
        if (records.get(k) !== v) {
          records.set(k, v);
          dirty = true;
        }
      },
      removeItem(key) {
        if (!initialized || blocked || !vaultKey) throw new Error('الخزنة مقفلة أو محظورة؛ لم يُحذف السجل.');
        const k = String(key);
        if (records.delete(k)) dirty = true;
      },
      clear() {
        if (!initialized || blocked || !vaultKey) throw new Error('الخزنة مقفلة أو محظورة؛ لم تُمسح السجلات.');
        if (records.size) {
          records.clear();
          dirty = true;
        }
      }
    };

    function getMarker() {
      try { return legacyStorage ? legacyStorage.getItem(MIGRATION_MARKER) : null; }
      catch (_) { throw new Error('تعذرت قراءة علامة ترحيل الخزنة؛ أبقينا البيانات القديمة دون تغيير.'); }
    }

    function setMarker(value) {
      if (!legacyStorage) throw new Error('التخزين المحلي غير متاح لتثبيت علامة الترحيل.');
      legacyStorage.setItem(MIGRATION_MARKER, value);
      if (legacyStorage.getItem(MIGRATION_MARKER) !== value) {
        throw new Error('تعذر تأكيد علامة ترحيل الخزنة؛ أبقينا المصدر القديم.');
      }
    }

    function requireLockManager() {
      const locks = env && env.navigator && env.navigator.locks;
      if (!locks || typeof locks.request !== 'function') {
        throw new Error('هذا المتصفح لا يوفر Web Locks؛ لم نبدأ الترحيل أو نكتب فوق التخزين القديم.');
      }
      return locks;
    }

    async function derive(passphrase, salt) {
      return deriveAesKey(passphrase, salt, env, argon2idFn);
    }

    async function unlockExisting(envelope) {
      cryptoFor(env);
      argon2For(env, argon2idFn);
      let errorMessage = '';
      while (true) {
        const phrase = await promptPhrase({ mode: 'unlock', error: errorMessage });
        try {
          const key = await derive(phrase, fromBase64(envelope.salt, env));
          const opened = await decryptEnvelope(envelope, key, env, 'vault', FORMAT);
          validateKnownRecords(opened, env);
          vaultKey = key;
          vaultSalt = fromBase64(envelope.salt, env);
          records = cloneMap(opened);
          committedRecords = cloneMap(opened);
          revision = envelope.revision;
          initialized = true;
          blocked = false;
          return;
        } catch (_) {
          errorMessage = 'تعذر فتح الخزنة. قد تكون عبارة المرور غير صحيحة أو أن سجل الخزنة تالف. لم نغيّر البيانات.';
        }
      }
    }

    function checkLegacySubset(legacy, encryptedRecords) {
      for (const [key, value] of legacy) {
        if (encryptedRecords.get(key) !== value) {
          throw new Error('وجدنا نسخة قديمة لا تطابق الخزنة المشفّرة؛ أوقفنا التشغيل ولم نحذف أي بيانات.');
        }
      }
    }

    function cleanupLegacy(legacy, encryptedRecords) {
      if (!legacyStorage) {
        if (legacy.size) throw new Error('تعذر الوصول إلى المصدر القديم لتنظيفه بعد التحقق.');
        return;
      }
      const latestLegacy = readLegacy(legacyStorage);
      checkLegacySubset(latestLegacy, encryptedRecords);
      removeLegacyVerified(legacyStorage, latestLegacy);
      if (readLegacy(legacyStorage).size !== 0) {
        throw new Error('ظهرت مفاتيح قديمة جديدة أثناء التنظيف؛ أبقينا علامة الترحيل غير مكتملة وسنتحقق مجددًا قبل أي حذف.');
      }
      setMarker('complete');
      migrationCleanupPending = false;
    }

    async function buildInitialVault(legacy, marker) {
      validateKnownRecords(legacy, env);
      cryptoFor(env);
      argon2For(env, argon2idFn);
      const phrase = await promptPhrase({ mode: 'create' });
      const salt = cryptoFor(env).getRandomValues(new Uint8Array(SALT_BYTES));
      const key = await derive(phrase, salt);
      const first = await encryptEnvelope(legacy, 1, key, salt, env, 'vault', FORMAT);
      if (marker !== 'prepared') setMarker('prepared');
      const created = await adapter.compareAndSet(0, first);
      if (!created) throw new Error('ظهرت خزنة أخرى أثناء الترحيل؛ لم نستبدلها.');
      const readBack = await adapter.get(PRIMARY_KEY);
      if (!readBack) throw new Error('تعذرت قراءة الخزنة بعد الكتابة؛ بقيت بيانات localStorage.');
      const opened = await decryptEnvelope(readBack, key, env, 'vault', FORMAT);
      validateKnownRecords(opened, env);
      if (!sameMaps(legacy, opened)) {
        throw new Error('لم تتطابق بيانات الخزنة مع المصدر بعد فك التشفير؛ بقيت البيانات القديمة.');
      }
      vaultKey = key;
      vaultSalt = salt;
      records = cloneMap(opened);
      committedRecords = cloneMap(opened);
      revision = readBack.revision;
      cleanupLegacy(legacy, opened);
      initialized = true;
      blocked = false;
    }

    async function initializeUnderLock() {
      adapter = await idbAdapterPromise;
      const marker = getMarker();
      const envelope = await adapter.get(PRIMARY_KEY);
      const legacy = readLegacy(legacyStorage);

      if (envelope) {
        await unlockExisting(envelope);
        if (marker === 'complete' && legacy.size === 0) return;
        cleanupLegacy(legacy, records);
        return;
      }

      if (marker === 'complete') {
        throw new Error('علامة اكتمال الخزنة موجودة لكن سجل IndexedDB مفقود؛ لم ننشئ خزنة فارغة ولم نغيّر أي بيانات.');
      }
      await buildInitialVault(legacy, marker);
    }

    async function readStoragePersistence() {
      const manager = env && env.navigator && env.navigator.storage;
      if (!manager || typeof manager.persist !== 'function') {
        return Object.freeze({ supported: false, granted: false, requested: false });
      }
      try {
        const alreadyPersisted = typeof manager.persisted === 'function' && await manager.persisted();
        return Object.freeze({ supported: true, granted: alreadyPersisted === true, requested: false });
      } catch (_) {
        return Object.freeze({ supported: true, granted: false, requested: false });
      }
    }

    async function requestStoragePersistence() {
      if (!initialized || !vaultKey || blocked) {
        throw new Error('افتح الخزنة قبل طلب حماية التخزين الدائم.');
      }
      const manager = env && env.navigator && env.navigator.storage;
      if (!manager || typeof manager.persist !== 'function') {
        storagePersistence = Object.freeze({ supported: false, granted: false, requested: false });
        return storagePersistence;
      }
      try {
        const requested = await manager.persist();
        const confirmed = typeof manager.persisted === 'function' ? await manager.persisted() : requested === true;
        storagePersistence = Object.freeze({
          supported: true,
          granted: requested === true || confirmed === true,
          requested: true
        });
      } catch (_) {
        storagePersistence = Object.freeze({ supported: true, granted: false, requested: true });
      }
      return storagePersistence;
    }

    async function initialize() {
      // persisted() only reads the current mode. Do not call persist() here:
      // Firefox may display a permission prompt and leave that promise pending.
      storagePersistence = await readStoragePersistence();
      const locks = requireLockManager();
      await locks.request(LOCK_NAME, { mode: 'exclusive' }, async () => {
        await initializeUnderLock();
      });
      installIdleLock();
      return true;
    }

    async function reload() {
      if (!initialized || !vaultKey) throw new Error('الخزنة غير مفتوحة.');
      const envelope = await adapter.get(PRIMARY_KEY);
      if (!envelope) {
        blocked = true;
        throw new Error('اختفى سجل الخزنة المشفرة؛ لم ننشئ مخزنًا فارغًا.');
      }
      const opened = await decryptEnvelope(envelope, vaultKey, env, 'vault', FORMAT);
      validateKnownRecords(opened, env);
      records = cloneMap(opened);
      committedRecords = cloneMap(opened);
      revision = envelope.revision;
      dirty = false;
      blocked = false;
      return true;
    }

    async function flush() {
      if (!initialized || !vaultKey) return false;
      if (!dirty) return true;
      const candidate = cloneMap(records);
      const previousRevision = revision;
      const nextRevision = previousRevision + 1;
      let primaryWritten = false;
      try {
        recordsWithinLimit(candidate);
        const envelope = await encryptEnvelope(candidate, nextRevision, vaultKey, vaultSalt, env, 'vault', FORMAT);
        const stored = await adapter.compareAndSet(previousRevision, envelope);
        if (!stored) throw new Error('vault revision conflict');
        primaryWritten = true;
        const verifyEnvelope = await adapter.get(PRIMARY_KEY);
        if (!verifyEnvelope || verifyEnvelope.revision !== nextRevision) {
          throw new Error('vault revision read-back mismatch');
        }
        const verified = await decryptEnvelope(verifyEnvelope, vaultKey, env, 'vault', FORMAT);
        validateKnownRecords(verified, env);
        if (!sameMaps(candidate, verified)) throw new Error('vault read-back content mismatch');
        committedRecords = candidate;
        records = cloneMap(candidate);
        revision = nextRevision;
        dirty = false;
        blocked = false;
        emitCommitted();
        return true;
      } catch (error) {
        if (primaryWritten && adapter && typeof adapter.restoreRollback === 'function') {
          try {
            const restored = await adapter.restoreRollback(nextRevision);
            if (restored) {
              const rollbackEnvelope = await adapter.get(PRIMARY_KEY);
              if (!rollbackEnvelope || rollbackEnvelope.revision !== previousRevision) throw new Error('rollback revision mismatch');
              const rollbackRecords = await decryptEnvelope(rollbackEnvelope, vaultKey, env, 'vault', FORMAT);
              validateKnownRecords(rollbackRecords, env);
              if (!sameMaps(committedRecords, rollbackRecords)) throw new Error('rollback content mismatch');
              records = cloneMap(rollbackRecords);
              committedRecords = cloneMap(rollbackRecords);
              revision = previousRevision;
              dirty = false;
              blocked = false;
              return false;
            }
          } catch (_) {}
        }
        records = cloneMap(committedRecords);
        dirty = false;
        blocked = true;
        return false;
      }
    }

    function emitCommitted() {
      if (env && typeof env.dispatchEvent === 'function' && typeof env.CustomEvent === 'function') {
        env.dispatchEvent(new env.CustomEvent('wird:vault-committed'));
      }
      if (env && typeof env.BroadcastChannel === 'function') {
        try {
          const channel = new env.BroadcastChannel('wird-secure-vault-v1');
          channel.postMessage({ type: 'committed', revision });
          channel.close();
        } catch (_) {}
      }
    }

    function installIdleLock() {
      if (opts.autoLock === false || !env || typeof env.addEventListener !== 'function') return;
      const idleMs = Number.isSafeInteger(opts.idleTimeoutMs) ? opts.idleTimeoutMs : 15 * 60 * 1000;
      const activity = () => { lastActivity = Date.now(); };
      ['pointerdown', 'keydown', 'touchstart', 'click'].forEach(name => {
        env.addEventListener && env.addEventListener(name, activity, { passive: true });
      });
      const interval = setInterval(async () => {
        if (!initialized || !vaultKey || Date.now() - lastActivity < idleMs) return;
        try {
          const locks = requireLockManager();
          await locks.request(LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, async lock => {
            if (!lock) return;
            if (dirty && !(await flush())) return;
            vaultKey = null;
            vaultSalt = null;
            records = new Map();
            committedRecords = new Map();
            initialized = false;
            clearInterval(interval);
            if (env && env.location && typeof env.location.reload === 'function') env.location.reload();
          });
        } catch (_) {
          // Remain unlocked if a safe flush/lock cannot be obtained.
        }
      }, Math.min(30000, Math.max(5000, Math.floor(idleMs / 6))));
      listeners.push(() => clearInterval(interval));
    }

    async function lock() {
      const locks = requireLockManager();
      let didLock = false;
      await locks.request(LOCK_NAME, { mode: 'exclusive' }, async () => {
        if (!initialized || !vaultKey) { didLock = true; return; }
        if (dirty && !(await flush())) throw new Error('تعذر تثبيت آخر تعديل؛ أبقينا الخزنة مفتوحة.');
        vaultKey = null;
        vaultSalt = null;
        records = new Map();
        committedRecords = new Map();
        dirty = false;
        initialized = false;
        blocked = false;
        didLock = true;
      });
      return didLock;
    }

    async function unlock() {
      const locks = requireLockManager();
      await locks.request(LOCK_NAME, { mode: 'exclusive' }, async () => {
        if (initialized && vaultKey && !blocked) return;
        adapter = await idbAdapterPromise;
        const envelope = await adapter.get(PRIMARY_KEY);
        if (!envelope) throw new Error('لا يوجد غلاف خزنة محفوظ لفتحه؛ لم ننشئ خزنة فارغة.');
        await unlockExisting(envelope);
      });
      return true;
    }

    async function createPortableBackup() {
      if (!initialized || !vaultKey || blocked) throw new Error('افتح الخزنة قبل إنشاء نسخة احتياطية.');
      const phrase = await promptPhrase({ mode: 'backup' });
      const salt = cryptoFor(env).getRandomValues(new Uint8Array(SALT_BYTES));
      const key = await derive(phrase, salt);
      const envelope = await encryptEnvelope(cloneMap(records), revision, key, salt, env, 'backup', BACKUP_FORMAT);
      envelope.payloadType = 'complete-vault';
      const serialized = JSON.stringify(envelope);
      const bytes = encoder().encode(serialized);
      if (bytes.byteLength <= 0 || bytes.byteLength > MAX_BACKUP_FILE_BYTES) {
        throw new Error('حجم ملف النسخة المشفرة يتجاوز 8 ميبيبايت؛ قلّل حجم البيانات ثم أعد التصدير.');
      }
      return envelope;
    }

    async function decodePortableBackup(envelope) {
      cryptoFor(env);
      argon2For(env, argon2idFn);
      if (!envelope || envelope.payloadType !== 'complete-vault') {
        throw new Error('ملف النسخة ليس نسخة خزنة كاملة قابلة للنقل.');
      }
      const fileSize = encoder().encode(JSON.stringify(envelope)).byteLength;
      if (fileSize <= 0 || fileSize > MAX_BACKUP_FILE_BYTES) throw new Error('حجم النسخة المشفرة يتجاوز 8 ميبيبايت.');
      let errorMessage = '';
      for (let attempt = 0; attempt < MAX_PASSPHRASE_ATTEMPTS; attempt += 1) {
        const phrase = await promptPhrase({ mode: 'unlock', error: errorMessage });
        try {
          const key = await derive(phrase, fromBase64(envelope.salt, env));
          const opened = await decryptEnvelope(envelope, key, env, 'backup', BACKUP_FORMAT);
          validateKnownRecords(opened, env);
          return opened;
        } catch (_) {
          errorMessage = 'لم تُفتح النسخة. قد تكون عبارة المرور غير صحيحة أو الملف تالفًا.';
        }
      }
      throw new Error('تعذرت المصادقة على ملف النسخة بعد ثلاث محاولات؛ لم نستبدل أي بيانات.');
    }

    async function replaceRecords(nextRecords) {
      if (!initialized || !vaultKey || blocked) throw new Error('افتح الخزنة قبل استبدال البيانات.');
      const normalized = nextRecords instanceof Map ? cloneMap(nextRecords) : objectToMap(nextRecords);
      validateKnownRecords(normalized, env);
      records = normalized;
      dirty = true;
      return true;
    }

    const ready = initialize();

    return Object.freeze({
      ready,
      storage,
      get revision() { return revision; },
      get isOpen() { return initialized && !!vaultKey && !blocked; },
      get isBlocked() { return blocked; },
      get migrationCleanupPending() { return migrationCleanupPending; },
      get storagePersistence() { return storagePersistence; },
      requestStoragePersistence,
      reload,
      flush,
      lock,
      unlock,
      snapshotRecords: () => cloneMap(records),
      createPortableBackup,
      decodePortableBackup,
      replaceRecords,
      close() {
        listeners.forEach(fn => fn());
        if (adapter && typeof adapter.close === 'function') adapter.close();
        initialized = false;
        vaultKey = null;
        vaultSalt = null;
        records = new Map();
        committedRecords = new Map();
      }
    });
  }

  const api = Object.freeze({
    APP_ID, FORMAT, BACKUP_FORMAT, VERSION, LOCK_NAME, KDF, CIPHER,
    KDF_PROFILE, SALT_BYTES, IV_BYTES, MAX_BACKUP_FILE_BYTES, MAX_VAULT_PLAINTEXT_BYTES,
    createVault, deriveAesKey, encryptEnvelope, decryptEnvelope, objectToMap, mapToObject
  });

  if (root && root.document && !root.WirdVault) {
    const showFailure = error => {
      const doc = root.document;
      if (!doc || !doc.body) return;
      const panel = doc.createElement('section');
      panel.setAttribute('role', 'alert');
      panel.setAttribute('aria-live', 'assertive');
      panel.style.cssText = 'max-width:620px;margin:12vh auto;padding:24px;border:1px solid #b45309;border-radius:16px;background:#fffefa;color:#263c31;direction:rtl;line-height:1.9;font-family:inherit;';
      const heading = doc.createElement('h1');
      heading.textContent = 'تعذر فتح خزنة وِرد الآمنة';
      const detail = doc.createElement('p');
      detail.textContent = (error && error.message ? error.message : 'حدث خطأ غير متوقع.') +
        ' لم تُحذف البيانات القديمة ولم تُستبدل. لا تمسح بيانات التطبيق أو المتصفح؛ عالج السبب ثم أعد المحاولة.';
      panel.append(heading, detail);
      doc.body.replaceChildren(panel);
    };
    try {
      const vault = api.createVault({ env: root });
      root.WirdVault = vault;
      vault.ready.catch(showFailure);
    } catch (error) {
      const failed = Promise.reject(error);
      failed.catch(showFailure);
      root.WirdVault = {
        ready: failed,
        storage: {
          getItem() { return null; },
          setItem() { throw error; },
          removeItem() { throw error; }
        },
        get isOpen() { return false; },
        get isBlocked() { return true; },
        async reload() { throw error; },
        async flush() { return false; },
        async replaceRecords() { throw error; }
      };
    }
  }

  return api;
});