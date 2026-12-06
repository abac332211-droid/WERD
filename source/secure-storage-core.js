/* WERD secure storage v1.
 * Synchronous Storage-compatible facade backed by an encrypted durable store.
 * Android: AES-256-GCM key held by Android Keystore through a Capacitor plugin.
 * PWA: AES-256-GCM in IndexedDB, unlocked with a PBKDF2-derived passphrase key.
 * Existing localStorage values are migrated only after encrypted read-back succeeds.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WirdSecureStorageCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const DB_NAME = 'wird-secure-storage';
  const DB_VERSION = 1;
  const STORE_NAME = 'vault';
  const VAULT_KEY = 'primary';
  const PWA_VAULT_MARKER = 'wird.secure.vault.initialized.v1';
  const FORMAT = 'wird-secure-vault';
  const PORTABLE_FORMAT = 'wird-encrypted-backup';
  const VERSION = 1;
  const KDF_ITERATIONS = 600000;
  const MAX_STORE_BYTES = 32 * 1024 * 1024;
  const MAX_PORTABLE_BYTES = 8 * 1024 * 1024;
  const AAD = 'app.wird.adhkar|secure-storage|v1';
  const PBKDF2_HASH = 'SHA-256';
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
      throw new Error('صيغة مخزن البيانات المشفر غير صحيحة.');
    }
    const entries = Object.entries(value);
    if (entries.length > 20000) throw new Error('عدد مفاتيح التخزين يتجاوز الحد الآمن.');
    const map = new Map();
    for (const [key, item] of entries) {
      if (!key.startsWith('wird.') || typeof item !== 'string') {
        throw new Error('اكتُشفت قيمة تخزين خارج النطاق أو غير نصية.');
      }
      map.set(key, item);
    }
    return map;
  }

  function equalMaps(left, right) {
    if (left.size !== right.size) return false;
    for (const [key, value] of left) if (right.get(key) !== value) return false;
    return true;
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(binary);
  }

  function base64ToBytes(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
      throw new Error('حقل التشفير يحتوي على ترميز غير صالح.');
    }
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function getCrypto(env) {
    const cryptoObject = env && env.crypto ? env.crypto : (root && root.crypto);
    if (!cryptoObject || !cryptoObject.subtle || typeof cryptoObject.getRandomValues !== 'function') {
      throw new Error('التشفير الآمن غير متاح في هذه البيئة. افتح وِرد عبر HTTPS أو التطبيق المثبت.');
    }
    return cryptoObject;
  }

  async function deriveKey(passphrase, salt, env, iterations) {
    if (typeof passphrase !== 'string' || passphrase.length < 12) {
      throw new Error('عبارة المرور يجب أن تتكون من 12 محرفًا على الأقل.');
    }
    const cryptoObject = getCrypto(env);
    const material = await cryptoObject.subtle.importKey(
      'raw', encoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']
    );
    return cryptoObject.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations, hash: PBKDF2_HASH },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptBytes(plainBytes, key, cryptoObject, aad) {
    const iv = cryptoObject.getRandomValues(new Uint8Array(12));
    const cipher = await cryptoObject.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder().encode(aad || AAD), tagLength: 128 },
      key,
      plainBytes
    );
    return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(cipher)) };
  }

  async function decryptBytes(envelope, key, cryptoObject, aad) {
    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.ciphertext);
    if (iv.length !== 12 || ciphertext.length < 16) throw new Error('بيانات الخزنة المشفرة ناقصة أو تالفة.');
    const plain = await cryptoObject.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: encoder().encode(aad || AAD), tagLength: 128 },
      key,
      ciphertext
    );
    return new Uint8Array(plain);
  }

  async function createPortableEnvelope(payload, payloadType, passphrase, env) {
    if (!['application-state', 'ihya-progress'].includes(payloadType)) throw new Error('نوع النسخة الاحتياطية غير مدعوم.');
    const cryptoObject = getCrypto(env);
    const salt = cryptoObject.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(passphrase, salt, env, KDF_ITERATIONS);
    const serialized = JSON.stringify(payload);
    const plain = encoder().encode(serialized);
    if (plain.byteLength <= 0 || plain.byteLength > MAX_PORTABLE_BYTES) {
      throw new Error('حجم النسخة الاحتياطية الفعلي يجب ألا يتجاوز 8 ميبيبايت.');
    }
    const encrypted = await encryptBytes(plain, key, cryptoObject, PORTABLE_FORMAT + '|' + payloadType + '|v1');
    const envelope = {
      format: PORTABLE_FORMAT,
      version: VERSION,
      payloadType,
      cipher: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA-256',
      iterations: KDF_ITERATIONS,
      salt: bytesToBase64(salt),
      iv: encrypted.iv,
      ciphertext: encrypted.ciphertext,
      createdAt: new Date().toISOString()
    };
    if (encoder().encode(JSON.stringify(envelope)).byteLength > MAX_PORTABLE_BYTES) {
      throw new Error('حجم ملف النسخة المشفرة الفعلي يتجاوز 8 ميبيبايت؛ قلّل حجم النسخة ثم أعد التصدير.');
    }
    return envelope;
  }

  async function openPortableEnvelope(envelope, expectedType, passphrase, env) {
    if (encoder().encode(JSON.stringify(envelope || {})).byteLength > MAX_PORTABLE_BYTES) {
      throw new Error('حجم ملف النسخة المشفرة يتجاوز 8 ميبيبايت.');
    }
    if (!envelope || envelope.format !== PORTABLE_FORMAT || envelope.version !== VERSION ||
        envelope.cipher !== 'AES-256-GCM' || envelope.kdf !== 'PBKDF2-SHA-256' ||
        envelope.iterations !== KDF_ITERATIONS || envelope.payloadType !== expectedType) {
      throw new Error('ملف النسخة المشفرة غير متوافق أو نوعه لا يطابق موضع الاستيراد.');
    }
    const cryptoObject = getCrypto(env);
    const salt = base64ToBytes(envelope.salt);
    if (salt.length !== 16) throw new Error('ملف النسخة المشفرة يحتوي على salt غير صالح.');
    const key = await deriveKey(passphrase, salt, env, envelope.iterations);
    const plain = await decryptBytes(envelope, key, cryptoObject, PORTABLE_FORMAT + '|' + expectedType + '|v1');
    if (plain.byteLength <= 0 || plain.byteLength > MAX_PORTABLE_BYTES) {
      throw new Error('حجم محتوى النسخة بعد فك التشفير يتجاوز 8 ميبيبايت.');
    }
    return JSON.parse(decoder().decode(plain));
  }

  function askPassphrase(isNewVault, env, initialError, purpose) {
    const doc = env && env.document ? env.document : (root && root.document);
    if (!doc || !doc.body) return Promise.reject(new Error('لا يمكن عرض شاشة فتح الخزنة في هذه البيئة.'));
    return new Promise((resolve, reject) => {
      const dialog = doc.createElement('dialog');
      dialog.className = 'wird-secure-dialog';
      dialog.setAttribute('aria-labelledby', 'wird-secure-title');
      dialog.setAttribute('aria-describedby', 'wird-secure-description');
      const form = doc.createElement('form');
      form.method = 'dialog';
      const title = doc.createElement('h2');
      title.id = 'wird-secure-title';
      const portable = purpose === 'portable';
      title.textContent = portable
        ? (isNewVault ? 'تشفير نسخة وِرد الاحتياطية' : 'فتح النسخة الاحتياطية المشفّرة')
        : (isNewVault ? 'إنشاء خزنة وِرد المشفّرة' : 'فتح خزنة وِرد');
      const description = doc.createElement('p');
      description.id = 'wird-secure-description';
      description.textContent = portable
        ? (isNewVault
          ? 'أنشئ عبارة مرور مستقلة عن عبارة خزنة هذا الجهاز. ستُستخدم لتشفير ملف النسخة الاحتياطية؛ احتفظ بها في مكان آمن، فلا يمكن فتح الملف دونها.'
          : 'أدخل عبارة المرور التي استُخدمت لتشفير ملف النسخة الاحتياطية. لا تُحفظ عبارة المرور بعد فك التشفير.')
        : (isNewVault
          ? 'اختر عبارة مرور طويلة يصعب تخمينها. تُستخدم لتشفير بيانات هذا المتصفح ولا تُحفظ في التطبيق. لا يمكن استعادة البيانات إذا فُقدت العبارة.'
          : 'أدخل عبارة المرور لفتح بياناتك المشفّرة على هذا المتصفح. لا تُحفظ عبارة المرور بعد فتح الخزنة.');
      const label = doc.createElement('label');
      label.textContent = 'عبارة المرور';
      const password = doc.createElement('input');
      password.type = 'password';
      password.autocomplete = isNewVault ? 'new-password' : 'current-password';
      password.required = true;
      password.minLength = 12;
      password.maxLength = 1024;
      password.autocapitalize = 'off';
      password.spellcheck = false;
      label.appendChild(password);
      let confirmInput = null;
      if (isNewVault) {
        const confirmLabel = doc.createElement('label');
        confirmLabel.textContent = 'تأكيد عبارة المرور';
        confirmInput = doc.createElement('input');
        confirmInput.type = 'password';
        confirmInput.autocomplete = 'new-password';
        confirmInput.required = true;
        confirmInput.minLength = 12;
        confirmInput.maxLength = 1024;
        confirmInput.autocapitalize = 'off';
        confirmInput.spellcheck = false;
        confirmLabel.appendChild(confirmInput);
        form.appendChild(confirmLabel);
      }
      const error = doc.createElement('p');
      error.textContent = initialError || '';
      error.className = 'wird-secure-error';
      error.setAttribute('role', 'alert');
      const buttons = doc.createElement('div');
      buttons.className = 'wird-secure-actions';
      const submit = doc.createElement('button');
      submit.type = 'submit';
      submit.textContent = portable
        ? (isNewVault ? 'تشفير النسخة' : 'فتح النسخة')
        : (isNewVault ? 'إنشاء الخزنة' : 'فتح البيانات');
      const cancel = doc.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'إلغاء';
      cancel.addEventListener('click', () => { dialog.close('cancel'); });
      buttons.append(submit, cancel);
      form.append(title, description, label, error, buttons);
      if (confirmInput) form.insertBefore(confirmInput.parentNode, error);
      dialog.appendChild(form);
      const style = doc.createElement('style');
      style.textContent = '.wird-secure-dialog{max-width:min(92vw,440px);width:440px;border:1px solid #cbd5ce;border-radius:18px;padding:24px;background:#fffefa;color:#20382e;font:inherit;box-shadow:0 20px 70px #0004}.wird-secure-dialog::backdrop{background:#10251dcc}.wird-secure-dialog form{display:grid;gap:13px}.wird-secure-dialog h2{font-size:20px;margin:0}.wird-secure-dialog p{font-size:13px;line-height:1.9;margin:0}.wird-secure-dialog label{display:grid;gap:6px;font-size:13px}.wird-secure-dialog input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #9aa99d;border-radius:10px;font:inherit;direction:ltr;text-align:left}.wird-secure-actions{display:flex;gap:8px;justify-content:flex-start}.wird-secure-actions button{padding:10px 16px;border:0;border-radius:10px;background:#174b3b;color:white;font:inherit}.wird-secure-actions button+button{background:#e6ebe6;color:#20382e}.wird-secure-error{color:#a12e20;min-height:1.4em}.wird-secure-dialog input:focus,.wird-secure-actions button:focus{outline:3px solid #c29d54;outline-offset:2px}';
      doc.head.appendChild(style);
      let done = false;
      const finish = value => {
        if (done) return;
        done = true;
        if (dialog.open && typeof dialog.close === 'function') dialog.close();
        dialog.remove();
        style.remove();
        resolve(value);
      };
      dialog.addEventListener('close', () => {
        if (!done) {
          done = true;
          dialog.remove();
          style.remove();
          reject(new Error('أُغلق طلب فتح الخزنة؛ لم تُقرأ البيانات أو تُغيّر.'));
        }
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        const value = password.value;
        if (value.length < 12) { error.textContent = 'استخدم 12 محرفًا على الأقل.'; password.focus(); return; }
        if (confirmInput && confirmInput.value !== value) {
          error.textContent = 'عبارتا المرور غير متطابقتين.';
          confirmInput.focus();
          return;
        }
        password.value = '';
        if (confirmInput) confirmInput.value = '';
        finish(value);
      });
      doc.body.appendChild(dialog);
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
      password.focus();
    });
  }

  function createSecureStorage(options) {
    const opts = options || {};
    const env = opts.env || root || {};
    const cryptoObject = opts.crypto || (env && env.crypto);
    const idb = opts.indexedDB || (env && env.indexedDB);
    const legacyStorage = opts.legacyStorage || (env && env.localStorage);
    const isNativePlatform = !!(opts.nativeBackend || (env && env.WirdNativeBridge &&
      env.WirdNativeBridge.isNative === true));
    const nativeBackend = opts.nativeBackend || (isNativePlatform && env && env.WirdNativeBridge
      ? env.WirdNativeBridge.SecureStorage
      : null);
    let data = new Map();
    let committed = new Map();
    let dirty = false;
    let blocked = false;
    let opened = false;
    let backend = 'pending';
    let db = null;
    let vaultKey = null;
    let committedEnvelope = null;
    let channel = null;
    let readyError = null;

    const storage = {
      get length() { return data.size; },
      key(index) { return Array.from(data.keys())[Number(index)] || null; },
      getItem(key) { const k = String(key); return data.has(k) ? data.get(k) : null; },
      setItem(key, value) {
        const k = String(key);
        if (!k.startsWith('wird.')) throw new Error('لا يسمح مخزن وِرد بحفظ مفاتيح خارج نطاق التطبيق.');
        data.set(k, String(value));
        dirty = true;
      },
      removeItem(key) {
        const k = String(key);
        if (data.delete(k)) dirty = true;
      },
      clear() {
        if (data.size) { data.clear(); dirty = true; }
      }
    };

    function readLegacy() {
      if (!legacyStorage) throw new Error('التخزين السابق غير متاح للترحيل.');
      const values = new Map();
      const keys = [];
      for (let i = 0; i < legacyStorage.length; i++) {
        const key = legacyStorage.key(i);
        if (typeof key === 'string' && key.startsWith('wird.') && key !== PWA_VAULT_MARKER) keys.push(key);
      }
      keys.forEach(key => {
        const value = legacyStorage.getItem(key);
        if (typeof value === 'string') values.set(key, value);
      });
      return values;
    }

    function removeLegacyAfterVerified(expected) {
      if (!legacyStorage) return;
      for (const [key, value] of expected) {
        if (legacyStorage.getItem(key) !== value) {
          throw new Error('تغيرت بيانات الإصدار السابق أثناء الترحيل؛ أبقينا النسخ الأصلية ولم نحذفها.');
        }
      }
      for (const [key] of expected) legacyStorage.removeItem(key);
      for (const [key] of expected) {
        if (legacyStorage.getItem(key) !== null) {
          throw new Error('تم حفظ الخزنة المشفّرة لكن تعذر تأكيد حذف نسخة التخزين القديمة.');
        }
      }
    }

    function verifyLegacyCovered(legacy, encryptedData) {
      for (const [key, value] of legacy) {
        if (encryptedData.get(key) !== value) {
          throw new Error('وجدنا بيانات قديمة لا تطابق الخزنة المشفرة؛ أوقفنا التشغيل ولم نحذف أي نسخة.');
        }
      }
    }

    function ensurePwaVaultMarker() {
      if (!legacyStorage) throw new Error('تعذر تثبيت علامة حماية خزنة PWA.');
      const current = legacyStorage.getItem(PWA_VAULT_MARKER);
      if (current !== null && current !== '1') {
        throw new Error('علامة خزنة PWA غير معروفة؛ لم نُنشئ مخزنًا بديلًا.');
      }
      legacyStorage.setItem(PWA_VAULT_MARKER, '1');
      if (legacyStorage.getItem(PWA_VAULT_MARKER) !== '1') {
        throw new Error('تعذر تأكيد علامة وجود خزنة PWA المشفرة.');
      }
    }

    function serializeMap(map) {
      const serialized = JSON.stringify(mapToObject(map));
      const size = encoder().encode(serialized).byteLength;
      if (size > MAX_STORE_BYTES) throw new Error('حجم بيانات التطبيق المشفرة تجاوز الحد الآمن البالغ 32 ميبيبايت.');
      return serialized;
    }

    function openDatabase() {
      if (!idb || typeof idb.open !== 'function') return Promise.reject(new Error('IndexedDB غير متاح؛ لا يمكن إنشاء خزنة PWA آمنة.'));
      return new Promise((resolve, reject) => {
        const request = idb.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME);
        };
        request.onsuccess = () => { db = request.result; resolve(db); };
        request.onerror = () => reject(request.error || new Error('تعذر فتح مخزن IndexedDB.'));
        request.onblocked = () => reject(new Error('فتح الخزنة محظور بسبب نافذة أخرى؛ أغلق النوافذ القديمة ثم أعد المحاولة.'));
      });
    }

    function idbGet() {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const request = tx.objectStore(STORE_NAME).get(VAULT_KEY);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error('تعذر قراءة سجل الخزنة.'));
        tx.onabort = () => reject(tx.error || new Error('أُلغيت قراءة الخزنة.'));
      });
    }

    function idbPut(value) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        if (value === null) tx.objectStore(STORE_NAME).delete(VAULT_KEY);
        else tx.objectStore(STORE_NAME).put(value, VAULT_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error('فشل حفظ الخزنة المشفرة.'));
        tx.onabort = () => reject(tx.error || new Error('أُلغيت معاملة حفظ الخزنة.'));
      });
    }

    async function encryptVault(map) {
      const cryptoApi = getCrypto({ crypto: cryptoObject || env.crypto });
      if (!vaultKey) throw new Error('الخزنة غير مفتوحة؛ لا يمكن تشفير البيانات.');
      const serialized = serializeMap(map);
      const encrypted = await encryptBytes(encoder().encode(serialized), vaultKey, cryptoApi, AAD);
      return {
        format: FORMAT,
        version: VERSION,
        cipher: 'AES-256-GCM',
        kdf: 'PBKDF2-SHA-256',
        iterations: KDF_ITERATIONS,
        salt: vaultSalt,
        iv: encrypted.iv,
        ciphertext: encrypted.ciphertext
      };
    }

    let vaultSalt = null;

    async function decryptVault(envelope, passphrase) {
      if (!envelope || envelope.format !== FORMAT || envelope.version !== VERSION ||
          envelope.cipher !== 'AES-256-GCM' || envelope.kdf !== 'PBKDF2-SHA-256' ||
          envelope.iterations !== KDF_ITERATIONS) {
        throw new Error('بنية الخزنة غير متوافقة؛ لم نكتب فوقها.');
      }
      const salt = base64ToBytes(envelope.salt);
      if (salt.length !== 16) throw new Error('ملف الخزنة يحتوي على salt غير صالح.');
      const cryptoApi = getCrypto({ crypto: cryptoObject || env.crypto });
      const key = await deriveKey(passphrase, salt, { crypto: cryptoApi }, envelope.iterations);
      const bytes = await decryptBytes(envelope, key, cryptoApi, AAD);
      const text = decoder().decode(bytes);
      const map = objectToMap(JSON.parse(text));
      bytes.fill(0);
      return { key, salt, map, text };
    }

    async function requestAndUnlock(envelope, creating) {
      if (!envelope) {
        const passphrase = await askPassphrase(true, env);
        const salt = getCrypto({ crypto: cryptoObject || env.crypto }).getRandomValues(new Uint8Array(16));
        const key = await deriveKey(passphrase, salt, { crypto: cryptoObject || env.crypto }, KDF_ITERATIONS);
        vaultKey = key;
        vaultSalt = salt;
        return new Map();
      }
      let previousError = '';
      while (true) {
        const passphrase = await askPassphrase(false, env, previousError);
        try {
          const openedVault = await decryptVault(envelope, passphrase);
          vaultKey = openedVault.key;
          vaultSalt = base64ToBytes(envelope.salt);
          return openedVault.map;
        } catch (error) {
          previousError = 'تعذر فتح الخزنة. قد تكون عبارة المرور غير صحيحة أو ملف الخزنة تالفًا. لم نغيّر البيانات.';
          if (creating) throw error;
        }
      }
    }

    async function initializeNative() {
      if (!nativeBackend || typeof nativeBackend.getAll !== 'function' || typeof nativeBackend.saveAll !== 'function') {
        throw new Error('إضافة التخزين الآمن غير موجودة في نسخة Android. أوقفنا تشغيل التطبيق بدل الرجوع إلى التخزين المكشوف.');
      }
      backend = 'android-keystore';
      let result = await nativeBackend.getAll();
      if (!result || !(result.data === null || typeof result.data === 'string')) {
        throw new Error('استجابة مخزن Android المشفر غير صحيحة.');
      }
      if (result.data !== null) {
        const parsed = JSON.parse(result.data);
        data = objectToMap(parsed);
        const legacy = readLegacy();
        verifyLegacyCovered(legacy, data);
        committed = cloneMap(data);
        removeLegacyAfterVerified(legacy);
        opened = true;
        return;
      }
      const legacy = readLegacy();
      data = cloneMap(legacy);
      committed = new Map();
      if (legacy.size) {
        const serialized = serializeMap(data);
        await nativeBackend.saveAll({ data: serialized });
        const verified = await nativeBackend.getAll();
        if (!verified || verified.data !== serialized) throw new Error('لم تتطابق قراءة Android المشفرة الراجعة؛ بقيت بيانات الإصدار السابق كما هي.');
        committed = cloneMap(data);
        removeLegacyAfterVerified(legacy);
      }
      opened = true;
    }

    async function initializePwa() {
      if (!(env && env.isSecureContext) && !(env && env.location && env.location.hostname === 'localhost')) {
        throw new Error('يتطلب تشفير PWA سياقًا آمنًا عبر HTTPS أو localhost. لم نقرأ البيانات القديمة أو نعدّلها.');
      }
      await openDatabase();
      backend = 'pwa-indexeddb';
      const envelope = await idbGet();
      if (envelope) {
        const openedMap = await requestAndUnlock(envelope, false);
        const legacy = readLegacy();
        verifyLegacyCovered(legacy, openedMap);
        data = cloneMap(openedMap);
        committed = cloneMap(data);
        committedEnvelope = envelope;
        ensurePwaVaultMarker();
        removeLegacyAfterVerified(legacy);
        opened = true;
        return;
      }

      if (legacyStorage && legacyStorage.getItem(PWA_VAULT_MARKER) === '1') {
        throw new Error('علامة خزنة PWA موجودة لكن سجل IndexedDB المشفر مفقود. لم ننشئ خزنة فارغة ولم نغيّر البيانات القديمة.');
      }
      const legacy = readLegacy();
      let passphrase = await askPassphrase(true, env);
      const cryptoApi = getCrypto({ crypto: cryptoObject || env.crypto });
      vaultSalt = cryptoApi.getRandomValues(new Uint8Array(16));
      vaultKey = await deriveKey(passphrase, vaultSalt, { crypto: cryptoApi }, KDF_ITERATIONS);
      passphrase = null;
      const initial = cloneMap(legacy);
      const record = await encryptVault(initial);
      const recordText = JSON.stringify(record);
      await idbPut(record);
      const readBack = await idbGet();
      if (!readBack || JSON.stringify(readBack) !== recordText) {
        await idbPut(null);
        throw new Error('فشل التحقق من تخزين الخزنة الجديدة؛ بقيت بيانات الإصدار السابق كما هي.');
      }
      const verified = await decryptVaultWithCurrentKey(readBack);
      if (!equalMaps(verified.map, initial)) {
        await idbPut(null);
        throw new Error('فشل التحقق من محتويات الخزنة الجديدة؛ بقيت بيانات الإصدار السابق كما هي.');
      }
      data = cloneMap(initial);
      committed = cloneMap(initial);
      committedEnvelope = readBack;
      ensurePwaVaultMarker();
      removeLegacyAfterVerified(legacy);
      opened = true;
    }

    async function initialize() {
      try {
        if (isNativePlatform) await initializeNative();
        else await initializePwa();
        if (env && env.BroadcastChannel) {
          channel = new env.BroadcastChannel('wird-secure-storage-v1');
          channel.onmessage = event => {
            if (!event.data || event.data.type !== 'committed') return;
            // Consumers reacquire the shared Web Lock before calling reload().
            // Never mutate a tab's in-memory view in response to an unlocked event.
            if (env.dispatchEvent && typeof env.CustomEvent === 'function') {
              env.dispatchEvent(new env.CustomEvent('wird:secure-storage-updated'));
            }
          };
        }
        return true;
      } catch (error) {
        readyError = error;
        throw error;
      }
    }

    async function reload() {
      if (!opened) throw new Error('الخزنة غير مفتوحة.');
      if (backend === 'android-keystore') {
        const result = await nativeBackend.getAll();
        if (!result || !(result.data === null || typeof result.data === 'string')) throw new Error('تعذر إعادة قراءة الخزنة من Android.');
        data = result.data === null ? new Map() : objectToMap(JSON.parse(result.data));
      } else {
        const envelope = await idbGet();
        if (!envelope) throw new Error('اختفت الخزنة المشفرة من IndexedDB؛ لم ننشئ مخزنًا فارغًا.');
        const plain = await decryptVaultWithCurrentKey(envelope);
        data = plain.map;
        committedEnvelope = envelope;
      }
      committed = cloneMap(data);
      dirty = false;
      blocked = false;
      return true;
    }

    async function decryptVaultWithCurrentKey(envelope) {
      const cryptoApi = getCrypto({ crypto: cryptoObject || env.crypto });
      if (!vaultKey) throw new Error('مفتاح فتح الخزنة غير متاح.');
      const bytes = await decryptBytes(envelope, vaultKey, cryptoApi, AAD);
      const text = decoder().decode(bytes);
      return { map: objectToMap(JSON.parse(text)), text };
    }

    async function flush() {
      if (!opened || readyError || blocked) return false;
      if (!dirty) return true;
      const candidate = cloneMap(data);
      let serialized;
      try { serialized = serializeMap(candidate); }
      catch (_) { data = cloneMap(committed); dirty = false; return false; }
      try {
        if (backend === 'android-keystore') {
          await nativeBackend.saveAll({ data: serialized });
          const actual = await nativeBackend.getAll();
          if (!actual || actual.data !== serialized) throw new Error('Android encrypted read-back mismatch.');
        } else {
          const record = await encryptVault(candidate);
          const recordText = JSON.stringify(record);
          const previous = committedEnvelope;
          await idbPut(record);
          const readBack = await idbGet();
          if (!readBack || JSON.stringify(readBack) !== recordText) throw new Error('IndexedDB encrypted record mismatch.');
          const verified = await decryptVaultWithCurrentKey(readBack);
          if (!equalMaps(verified.map, candidate)) throw new Error('IndexedDB decrypted read-back mismatch.');
          committedEnvelope = readBack;
          if (!previous && !committedEnvelope) throw new Error('No durable vault record.');
        }
        committed = candidate;
        dirty = false;
        blocked = false;
        if (channel) channel.postMessage({ type: 'committed', at: Date.now() });
        if (env && env.dispatchEvent && typeof env.CustomEvent === 'function') {
          env.dispatchEvent(new env.CustomEvent('wird:secure-storage-updated'));
        }
        return true;
      } catch (_) {
        data = cloneMap(committed);
        dirty = false;
        blocked = true;
        if (backend === 'pwa-indexeddb' && committedEnvelope) {
          try { await idbPut(committedEnvelope); } catch (_) { /* preserve the error state; next read will verify */ }
        }
        return false;
      }
    }

    const ready = initialize();

    return Object.freeze({
      storage,
      ready,
      get backend() { return backend; },
      get isOpen() { return opened; },
      get isBlocked() { return blocked; },
      get lastError() { return readyError; },
      get dirty() { return dirty; },
      flush,
      reload,
      exportPortable: createPortableEnvelope,
      importPortable: openPortableEnvelope,
      requestBackupPassphrase(mode) {
        if (mode !== 'create' && mode !== 'unlock') return Promise.reject(new Error('وضع طلب عبارة مرور النسخة غير صالح.'));
        return askPassphrase(mode === 'create', env, '', 'portable');
      },
      close() {
        if (channel) channel.close();
        if (db) db.close();
        opened = false;
      }
    });
  }

  const api = Object.freeze({
    FORMAT,
    VERSION,
    KDF_ITERATIONS,
    MAX_STORE_BYTES,
    MAX_PORTABLE_BYTES,
    createSecureStorage,
    createPortableEnvelope,
    openPortableEnvelope
  });

  // Browser/Capacitor entry point. Node tests import the factory without
  // creating a browser vault or prompting for a passphrase.
  if (root && root.document && !root.WirdSecureStorage) {
    const instance = createSecureStorage({ env: root });
    root.WirdSecureStorage = instance;
    // Consumers await this promise; attaching a handler also avoids an
    // unhandled-rejection warning while the UI is still initializing.
    instance.ready.catch(() => {});
  }

  return api;
});
