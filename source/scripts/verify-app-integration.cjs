'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium, firefox, webkit } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'";
const PHRASE = 'WERD actual browser integration phrase 2026!';
const WRONG_PHRASE = 'Wrong WERD integration phrase 2026!';
const MARKER_KEY = 'wird.browser.integration.marker';
const MARKER_VALUE = 'portable-backup-original-value';
let dialogSequence = 0;

const CONTENT_TYPES = new Map([
  ['.html','text/html; charset=utf-8'],['.js','text/javascript; charset=utf-8'],
  ['.mjs','text/javascript; charset=utf-8'],['.css','text/css; charset=utf-8'],
  ['.svg','image/svg+xml'],['.webmanifest','application/manifest+json'],
  ['.png','image/png'],['.pdf','application/pdf']
]);

function staticServer() {
  return http.createServer((req,res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname); }
    catch (_) { res.writeHead(400).end('Bad request'); return; }
    if (pathname === '/__test__/csp-eval-check.js') {
      const source = "try { window.__wirdCspEvalResult = window.eval('1 + 1') === 2 ? 'allowed' : 'unexpected'; } catch (error) { window.__wirdCspEvalResult = error && error.name === 'EvalError' ? 'blocked' : 'error:' + String(error); }";
      res.writeHead(200,{
        'Content-Type':'text/javascript; charset=utf-8',
        'Cache-Control':'no-store',
        'Content-Security-Policy':CSP,
        'X-Content-Type-Options':'nosniff'
      });
      res.end(source);
      return;
    }
    const target = path.resolve(ROOT,'.'+pathname);
    if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
      res.writeHead(403).end('Forbidden'); return;
    }
    fs.readFile(target,(error,bytes) => {
      if (error) {
        res.writeHead(error.code === 'ENOENT' ? 404 : 500, {
          'Content-Security-Policy':CSP,'X-Content-Type-Options':'nosniff'
        }).end('Not found');
        return;
      }
      res.writeHead(200,{
        'Content-Type':CONTENT_TYPES.get(path.extname(target)) || 'application/octet-stream',
        'Cache-Control':'no-store','Content-Security-Policy':CSP,
        'X-Content-Type-Options':'nosniff'
      });
      res.end(bytes);
    });
  });
}

async function installHooks(context, config) {
  await context.addInitScript((settings) => {
    const hooks = window.__wirdTestHooks = {
      persistCalls:0,
      fault:null,
      setFault(value) {
        this.fault = value || null;
        if (value) sessionStorage.setItem('__wird_test_fault',value);
        else sessionStorage.removeItem('__wird_test_fault');
      }
    };
    if (sessionStorage.getItem('__wird_test_initialized') !== '1') {
      sessionStorage.setItem('__wird_test_initialized','1');
      if (settings.initialFault) sessionStorage.setItem('__wird_test_fault',settings.initialFault);
    }
    hooks.fault = sessionStorage.getItem('__wird_test_fault') || null;

    if (settings.seedLegacy && localStorage.getItem('__wird_test_seeded') !== '1') {
      const state = {
        schemaVersion:4,theme:'dark',favorites:[],dailyCounts:{},personal:[],
        personalCounts:{},personalDone:{},
        quran:{pages:604,days:30,start:'2026-12-07',logs:{}},
        adhkarSource:'haddad',
        reminders:{enabled:false,morning:'06:00',evening:'17:00',lastSent:{}},
        muhasabah:{days:{}},activeTab:'today',
        browserMigrationMarker:'legacy-state-preserved-across-interrupted-write'
      };
      localStorage.setItem('wird.app.state.v1',JSON.stringify(state));
      localStorage.setItem('wird.ihya-awrad.progress.v1',JSON.stringify({version:1,days:{}}));
      localStorage.setItem('__wird_test_seeded','1');
    }

    // The only permission mock: persist() reports a user-initiated denial.
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      try {
        Object.defineProperty(navigator.storage,'persist',{
          configurable:true,
          value:async function(){ hooks.persistCalls += 1; return false; }
        });
      } catch (_) {
        try {
          Object.defineProperty(Object.getPrototypeOf(navigator.storage),'persist',{
            configurable:true,
            value:async function(){ hooks.persistCalls += 1; return false; }
          });
        } catch (_) {}
      }
    }

    if (!window.IDBDatabase || !window.indexedDB) return;
    const nativeTransaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function() {
      const args = Array.from(arguments);
      const tx = nativeTransaction.apply(this,args);
      const modeArg = args.length > 1 ? args[1] : 'readonly';
      const mode = typeof modeArg === 'string' ? modeArg : (modeArg && modeArg.mode) || 'readonly';
      const getStore = tx.objectStore.bind(tx);
      try {
        Object.defineProperty(tx,'objectStore',{
          configurable:true,
          value:function(name) {
            const store = getStore(name);
            if (name !== 'records') return store;
            const nativePut = store.put.bind(store);
            const nativeGet = store.get.bind(store);
            if (mode === 'readwrite') {
              store.put = function(value,key) {
                let storedValue = value;
                if (key === 'primary' &&
                    (hooks.fault === 'corrupt-primary-after-write' ||
                     hooks.fault === 'corrupt-primary-and-abort-rollback')) {
                  if (value && typeof value.ciphertext === 'string' && value.ciphertext.length) {
                    storedValue = Object.assign({},value);
                    const chars = storedValue.ciphertext.split('');
                    const index = Math.floor(chars.length / 2);
                    chars[index] = chars[index] === 'A' ? 'B' : 'A';
                    storedValue.ciphertext = chars.join('');
                    hooks.setFault(hooks.fault === 'corrupt-primary-and-abort-rollback'
                      ? 'abort-rollback-restore'
                      : null);
                  }
                }
                const request = nativePut(storedValue,key);
                if (key === 'primary' && hooks.fault === 'abort-primary-put') {
                  hooks.setFault(null);
                  queueMicrotask(() => { try { tx.abort(); } catch (_) {} });
                }
                return request;
              };
              store.get = function(key) {
                const request = nativeGet(key);
                if (key === 'rollback' && hooks.fault === 'abort-rollback-restore') {
                  request.addEventListener('success',() => {
                    queueMicrotask(() => {
                      if (hooks.fault !== 'abort-rollback-restore') return;
                      hooks.setFault(null);
                      try { tx.abort(); } catch (_) {}
                    });
                  },{once:true});
                }
                return request;
              };
            }
            return store;
          }
        });
      } catch (_) {}

      return tx;
    };
  },config || {});
}

async function completeVaultDialog(page,phrase) {
  const appeared = await page.waitForFunction(() => {
    const dialogs = Array.from(document.querySelectorAll('dialog.wird-vault-dialog'));
    const dialog = dialogs[dialogs.length - 1];
    return !!dialog && dialog.querySelectorAll('input').length > 0;
  },null,{timeout:10000}).then(() => true).catch(() => false);
  if (!appeared) {
    const state = await page.evaluate(() => ({
      readyState:document.readyState,
      body:(document.body && document.body.innerText || '').slice(0,1800),
      dialogs:Array.from(document.querySelectorAll('dialog')).map(dialog => ({
        className:dialog.className,open:dialog.open,text:dialog.innerText,
        html:dialog.innerHTML.slice(0,1200)
      })),
      vaultPresent:!!window.WirdVault,
      vaultOpen:!!(window.WirdVault && window.WirdVault.isOpen),
      vaultBlocked:!!(window.WirdVault && window.WirdVault.isBlocked),
      idb:!!window.indexedDB,
      locks:!!(navigator.locks && typeof navigator.locks.request === 'function'),
      argon2:!!(window.WirdNativeBridge && typeof window.WirdNativeBridge.argon2id === 'function'),
      appScript:Array.from(document.scripts).map(item => item.src).filter(Boolean),
      testHooks:!!window.__wirdTestHooks
    }));
    throw new Error('Vault password dialog did not initialize: ' + JSON.stringify(state));
  }
  const dialog = page.locator('dialog.wird-vault-dialog').last();
  await dialog.waitFor({state:'visible',timeout:30000});
  const dialogMarker = 'wird-dialog-' + (++dialogSequence);
  await dialog.evaluate((element,marker) => element.setAttribute('data-wird-dialog-test-id',marker),dialogMarker);
  const currentDialog = page.locator('dialog[data-wird-dialog-test-id="' + dialogMarker + '"]');
  const inputs = currentDialog.locator('input');
  const count = await inputs.count();
  const types = await inputs.evaluateAll(items => items.map(input => input.type));
  assert.ok((count === 1 || count === 2) && types.every(type => type === 'password'),
    'Unexpected vault dialog fields: ' + JSON.stringify({count,types}));
  await inputs.nth(0).fill(phrase);
  if (count === 2) await inputs.nth(1).fill(phrase);
  await currentDialog.locator('button[type="submit"]').click();
  await currentDialog.waitFor({state:'detached',timeout:30000});
}

async function newAppContext(browser,baseUrl,config) {
  const context = await browser.newContext({acceptDownloads:true});
  await installHooks(context,config || {});
  const page = await context.newPage();
  const errors = [];
  const loaded = [];
  page.on('pageerror',error => errors.push(error.message));
  page.on('response',response => {
    if (response.url().endsWith('/app.js')) loaded.push(response.status());
  });
  const response = await page.goto(baseUrl + '/index.html',{waitUntil:'load',timeout:60000});
  assert.ok(response && response.ok(),'Production index.html did not load.');
  return {context,page,errors,loaded};
}

async function openActualApp(page) {
  await completeVaultDialog(page,PHRASE);
  await page.waitForFunction(() =>
    !!window.WirdVault && window.WirdVault.isOpen === true &&
    !!document.getElementById('backupStatus') &&
    !!document.getElementById('settingsView'),
    null,{timeout:120000});
  await page.locator('[data-tab="settings"]').click();
  await page.waitForFunction(() =>
    /التخزين الدائم/.test(document.getElementById('backupStatus').textContent),
    null,{timeout:30000});
}

async function inspectIdb(page,key) {
  return page.evaluate(async (recordKey) => {
    const database = await new Promise((resolve,reject) => {
      const request = indexedDB.open('wird-secure-vault');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IDB open failed.'));
    });
    try {
      return await new Promise((resolve,reject) => {
        const tx = database.transaction('records','readonly');
        const request = tx.objectStore('records').get(recordKey);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error('IDB read failed.'));
        tx.onabort = () => reject(tx.error || new Error('IDB read transaction aborted.'));
      });
    } finally { database.close(); }
  },key);
}

async function testActualAppBackup(browser,baseUrl) {
  const opened = await newAppContext(browser,baseUrl,{});
  const page = opened.page;
  const confirmations = [];
  page.on('dialog',async dialog => {
    confirmations.push(dialog.message());
    if (dialog.type() === 'confirm') await dialog.accept();
    else await dialog.dismiss();
  });
  await openActualApp(page);
  assert.ok(opened.loaded.includes(200),'Actual app.js must load.');
  await page.addScriptTag({url:baseUrl + '/__test__/csp-eval-check.js'});
  const production = await page.evaluate(() => {
    const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
    return {
      csp:meta && meta.content,
      argon2:!!(window.WirdNativeBridge && typeof window.WirdNativeBridge.argon2id === 'function'),
      core:!!window.WirdSecureVaultCore,
      evalBlocked:window.__wirdCspEvalResult === 'blocked',
      evalResult:window.__wirdCspEvalResult || null,
      persistCalls:window.__wirdTestHooks.persistCalls
    };
  });
  assert.ok(production.csp && production.csp.includes("'wasm-unsafe-eval'"));
  assert.equal(production.csp.includes("'unsafe-eval'"),false);
  assert.equal(production.argon2,true,'Real Argon2id provider is required.');
  assert.equal(production.core,true);
  assert.equal(production.evalBlocked,true);
  assert.equal(production.persistCalls,0,'Startup must not call persist().');
  assert.match(await page.locator('#backupStatus').textContent(),/التخزين الدائم/);

  const permission = await page.evaluate(() => ({
    supported:typeof navigator.storage.persist === 'function',
    calls:window.__wirdTestHooks.persistCalls
  }));
  if (permission.supported) {
    assert.equal(await page.locator('#requestStoragePersistence').isVisible(),true);
    await page.locator('#requestStoragePersistence').click();
    await page.waitForFunction(() => window.__wirdTestHooks.persistCalls === 1);
    await page.waitForFunction(() => window.WirdVault.storagePersistence.requested === true);
    assert.deepEqual(await page.evaluate(() => ({
      calls:window.__wirdTestHooks.persistCalls,
      requested:window.WirdVault.storagePersistence.requested,
      granted:window.WirdVault.storagePersistence.granted,
      open:window.WirdVault.isOpen
    })),{calls:1,requested:true,granted:false,open:true});
    assert.match(await page.locator('#backupStatus').textContent(),/لم يمنح المتصفح حماية التخزين الدائم/);
  } else {
    assert.equal(await page.locator('#requestStoragePersistence').isVisible(),false);
    assert.match(await page.locator('#backupStatus').textContent(),/لا يتيح هذا المتصفح طلب حماية التخزين الدائم/);
  }

  await page.evaluate(async ({key,value}) => {
    window.WirdVault.storage.setItem(key,value);
    if (!(await window.WirdVault.flush())) throw new Error('Initial test record failed to flush.');
  },{key:MARKER_KEY,value:MARKER_VALUE});

  const downloadPromise = page.waitForEvent('download');
  await page.locator('#exportData').click();
  await completeVaultDialog(page,PHRASE);
  const download = await downloadPromise;
  const backupPath = path.join(os.tmpdir(),'werd-backup-' + process.pid + '-' + Date.now() + '.json');
  await download.saveAs(backupPath);
  const serialized = fs.readFileSync(backupPath,'utf8');
  const backup = JSON.parse(serialized);
  assert.equal(backup.format,'wird-encrypted-vault-backup');
  assert.equal(backup.payloadType,'complete-vault');
  assert.equal(backup.cipher,'AES-256-GCM');
  assert.equal(backup.kdf.name,'Argon2id-v1.3');
  assert.equal(serialized.includes(MARKER_VALUE),false);
  assert.match(await page.locator('#backupStatus').textContent(),/نسخة مشفرة كاملة/);

  // Failed import after the real IDB write transaction begins must preserve the
  // last committed vault; the browser aborts an actual transaction.
  await page.evaluate(async (key) => {
    window.WirdVault.storage.setItem(key,'before-failed-import');
    if (!(await window.WirdVault.flush())) throw new Error('Could not prepare failed-import marker.');
    window.__wirdTestHooks.setFault('abort-primary-put');
  },MARKER_KEY);
  await page.locator('#importData').setInputFiles(backupPath);
  await completeVaultDialog(page,PHRASE);
  await page.waitForFunction(() =>
    document.getElementById('toast').textContent.includes('تعذر تثبيت المعاملة المشفرة'),
    null,{timeout:60000});
  assert.equal(await page.evaluate(key => window.WirdVault.storage.getItem(key),MARKER_KEY),
    'before-failed-import','Failed database commit during import must retain the pre-import value.');

  // Successful import of the downloaded encrypted payload restores the data.
  await page.locator('#importData').setInputFiles(backupPath);
  await completeVaultDialog(page,PHRASE);
  await page.waitForFunction(() =>
    document.getElementById('backupStatus').textContent.includes('تم استيراد الخزنة الكاملة'),
    null,{timeout:60000});
  assert.ok(confirmations.some(message => message.includes('لا تتوفر وظيفة تراجع يدوي داخل التطبيق')));
  assert.equal(await page.evaluate(key => window.WirdVault.storage.getItem(key),MARKER_KEY),MARKER_VALUE);

  await page.evaluate(async (key) => {
    window.WirdVault.storage.setItem(key,'keep-this-value-after-rejected-import');
    if (!(await window.WirdVault.flush())) throw new Error('Could not write bad-import guard value.');
  },MARKER_KEY);
  await page.locator('#importData').setInputFiles(backupPath);
  for (let i=0;i<3;i++) await completeVaultDialog(page,WRONG_PHRASE);
  await page.waitForFunction(() => document.getElementById('backupStatus').textContent.includes('تعذر الاستيراد'),null,{timeout:60000});
  assert.equal(await page.evaluate(key => window.WirdVault.storage.getItem(key),MARKER_KEY),
    'keep-this-value-after-rejected-import');

  const corrupted = Object.assign({},backup);
  const chars = corrupted.ciphertext.split('');
  const index = Math.floor(chars.length/2);
  chars[index] = chars[index] === 'A' ? 'B' : 'A';
  corrupted.ciphertext = chars.join('');
  const corruptPath = path.join(os.tmpdir(),'werd-corrupt-' + process.pid + '-' + Date.now() + '.json');
  fs.writeFileSync(corruptPath,JSON.stringify(corrupted));
  await page.locator('#importData').setInputFiles(corruptPath);
  for (let i=0;i<3;i++) await completeVaultDialog(page,PHRASE);
  await page.waitForFunction(() => document.getElementById('backupStatus').textContent.includes('تعذر الاستيراد'),null,{timeout:60000});
  assert.equal(await page.evaluate(key => window.WirdVault.storage.getItem(key),MARKER_KEY),
    'keep-this-value-after-rejected-import');

  const legacyBackup = await page.evaluate(() => window.WirdCore.createBackup({
    schemaVersion:4,theme:'light',favorites:[],dailyCounts:{},personal:[],
    personalCounts:{},personalDone:{},
    quran:{pages:604,days:30,start:'2026-12-07',logs:{}},
    adhkarSource:'haddad',
    reminders:{enabled:false,morning:'06:00',evening:'17:00',lastSent:{}},
    muhasabah:{days:{}},activeTab:'today'
  },'2026-12-07T00:00:00.000Z'));
  const legacyPath = path.join(os.tmpdir(),'werd-legacy-' + process.pid + '.json');
  fs.writeFileSync(legacyPath,JSON.stringify(legacyBackup));
  await page.locator('#importData').setInputFiles(legacyPath);
  await page.waitForFunction(() =>
    document.getElementById('backupStatus').textContent.includes('استُوردت النسخة القديمة غير المشفرة'),
    null,{timeout:60000});
  assert.ok(confirmations.some(message => message.includes('تحذير: هذه نسخة قديمة غير مشفرة')));
  assert.equal(await page.evaluate(key => window.WirdVault.storage.getItem(key),MARKER_KEY),
    'keep-this-value-after-rejected-import');

  await page.evaluate(async () => { await window.WirdVault.lock(); });
  assert.equal(await page.evaluate(() => window.WirdVault.isOpen),false);
  await page.evaluate(() => {
    window.__wirdUnlock = window.WirdVault.unlock();
    window.__wirdUnlock.catch(() => {});
  });
  await completeVaultDialog(page,PHRASE);
  await page.evaluate(async () => { await window.__wirdUnlock; });
  assert.equal(await page.evaluate(key => window.WirdVault.storage.getItem(key),MARKER_KEY),
    'keep-this-value-after-rejected-import');
  assert.equal(opened.errors.length,0,'Actual application raised uncaught page errors.');
  await opened.context.close();
  fs.rmSync(backupPath,{force:true});
  fs.rmSync(corruptPath,{force:true});
  fs.rmSync(legacyPath,{force:true});
}

async function testInterruptedMigration(browser,baseUrl) {
  const opened = await newAppContext(browser,baseUrl,{
    seedLegacy:true,initialFault:'abort-primary-put'
  });
  const page = opened.page;
  await completeVaultDialog(page,PHRASE);
  await page.waitForFunction(() =>
    document.body.textContent.includes('تعذر تهيئة تطبيق وِرد') ||
    document.body.textContent.includes('تعذر فتح خزنة وِرد الآمنة'),
    null,{timeout:60000});
  const before = await page.evaluate(() => ({
    state:localStorage.getItem('wird.app.state.v1'),
    progress:localStorage.getItem('wird.ihya-awrad.progress.v1'),
    marker:localStorage.getItem('__wird_vault_migration_v1'),
    fault:window.__wirdTestHooks.fault
  }));
  assert.ok(before.state && before.progress,'Legacy values must survive a failed actual IDB migration transaction.');
  assert.equal(before.marker,'prepared');
  assert.equal(before.fault,null);
  await page.reload({waitUntil:'load'});
  await completeVaultDialog(page,PHRASE);
  await page.waitForFunction(() => window.WirdVault && window.WirdVault.isOpen,null,{timeout:120000});
  const after = await page.evaluate(() => ({
    state:window.WirdVault.storage.getItem('wird.app.state.v1'),
    progress:window.WirdVault.storage.getItem('wird.ihya-awrad.progress.v1'),
    legacyState:localStorage.getItem('wird.app.state.v1'),
    legacyProgress:localStorage.getItem('wird.ihya-awrad.progress.v1'),
    marker:localStorage.getItem('__wird_vault_migration_v1')
  }));
  assert.ok(after.state && after.progress);
  assert.equal(after.legacyState,null);
  assert.equal(after.legacyProgress,null);
  assert.equal(after.marker,'complete');
  assert.ok(after.state.includes('legacy-state-preserved-across-interrupted-write'));
  assert.equal(opened.errors.length,0,'Unexpected application page errors during real IndexedDB fault tests: ' + JSON.stringify(opened.errors));
  await opened.context.close();
}

async function testRealIdbWriteReadbackAndRollback(browser,baseUrl) {
  const opened = await newAppContext(browser,baseUrl,{});
  const page = opened.page;
  await openActualApp(page);
  const key = 'wird.browser.rollback.marker';

  await page.evaluate(async (recordKey) => {
    window.WirdVault.storage.setItem(recordKey,'last-committed-value');
    if (!(await window.WirdVault.flush())) throw new Error('Initial real IndexedDB write failed.');
  },key);

  await page.evaluate(async (recordKey) => {
    window.WirdVault.storage.setItem(recordKey,'uncommitted-candidate');
    window.__wirdTestHooks.setFault('abort-primary-put');
    if (await window.WirdVault.flush() !== false || !window.WirdVault.isBlocked) {
      throw new Error('Aborted real write did not enter fail-closed state.');
    }
  },key);
  await page.evaluate(async () => { await window.WirdVault.reload(); });
  assert.equal(await page.evaluate(recordKey => window.WirdVault.storage.getItem(recordKey),key),
    'last-committed-value');

  await page.evaluate(async (recordKey) => {
    window.WirdVault.storage.setItem(recordKey,'verified-rollback-target');
    if (!(await window.WirdVault.flush())) throw new Error('Could not store rollback target.');
    window.WirdVault.storage.setItem(recordKey,'candidate-with-bad-readback');
    window.__wirdTestHooks.setFault('corrupt-primary-after-write');
    const saved = await window.WirdVault.flush();
    if (saved !== false || window.WirdVault.isBlocked) {
      throw new Error('Verified rollback did not complete after read-back authentication failure: ' +
        JSON.stringify({saved,blocked:window.WirdVault.isBlocked,
          memoryValue:window.WirdVault.storage.getItem(recordKey),
          injectedFault:window.__wirdTestHooks.fault}));
    }
  },key);
  assert.equal(await page.evaluate(recordKey => window.WirdVault.storage.getItem(recordKey),key),
    'verified-rollback-target');
  const restored = await inspectIdb(page,'primary');
  assert.ok(restored && restored.revision >= 1);

  await page.evaluate(async (recordKey) => {
    window.WirdVault.storage.setItem(recordKey,'last-verifiable-value');
    if (!(await window.WirdVault.flush())) throw new Error('Could not update rollback evidence.');
    window.WirdVault.storage.setItem(recordKey,'unverifiable-candidate');
    window.__wirdTestHooks.setFault('corrupt-primary-and-abort-rollback');
    if (await window.WirdVault.flush() !== false || !window.WirdVault.isBlocked) {
      throw new Error('Unverifiable rollback did not activate protection mode.');
    }
    let refused = false;
    try { window.WirdVault.storage.setItem(recordKey,'write-after-protection'); }
    catch (_) { refused = true; }
    if (!refused) throw new Error('Protected vault accepted a subsequent write.');
  },key);
  const evidence = await page.evaluate(async ({recordKey,phrase}) => {
    const database = await new Promise((resolve,reject) => {
      const request = indexedDB.open('wird-secure-vault');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Cannot inspect rollback evidence.'));
    });
    let envelope;
    try {
      envelope = await new Promise((resolve,reject) => {
        const tx = database.transaction('records','readonly');
        const request = tx.objectStore('records').get('rollback');
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error('Cannot read rollback slot.'));
      });
    } finally { database.close(); }
    if (!envelope) throw new Error('Previous authenticated rollback record is missing.');
    const salt = Uint8Array.from(atob(envelope.salt),c => c.charCodeAt(0));
    const keyMaterial = await window.WirdSecureVaultCore.deriveAesKey(phrase,salt,window);
    const oldRecords = await window.WirdSecureVaultCore.decryptEnvelope(
      envelope,keyMaterial,window,'vault',window.WirdSecureVaultCore.FORMAT
    );
    return {value:oldRecords.get(recordKey),blocked:window.WirdVault.isBlocked};
  },{recordKey:key,phrase:PHRASE});
  // A second successful flush committed last-verifiable-value before the
  // intentionally failed candidate write, so that is the rollback record
  // which must remain decryptable when the subsequent rollback aborts.
  assert.equal(evidence.value,'last-verifiable-value');
  assert.equal(evidence.blocked,true);
  assert.equal(opened.errors.length,0,'Unexpected application page errors in this IndexedDB suite: ' + JSON.stringify(opened.errors));
  await opened.context.close();
}

async function testTwoRealTabs(browser,baseUrl) {
  const context = await browser.newContext();
  await installHooks(context,{});
  const a = await context.newPage();
  const b = await context.newPage();
  const errors = [];
  a.on('pageerror',e => errors.push(e.message));
  b.on('pageerror',e => errors.push(e.message));
  await a.goto(baseUrl + '/index.html',{waitUntil:'load',timeout:60000});
  await completeVaultDialog(a,PHRASE);
  await a.waitForFunction(() => window.WirdVault && window.WirdVault.isOpen,null,{timeout:120000});
  await b.goto(baseUrl + '/index.html',{waitUntil:'load',timeout:60000});
  await completeVaultDialog(b,PHRASE);
  await b.waitForFunction(() => window.WirdVault && window.WirdVault.isOpen,null,{timeout:120000});
  const results = await Promise.all([
    a.evaluate(async () => {
      window.WirdVault.storage.setItem('wird.browser.tab-a','value-a');
      return window.WirdVault.flush();
    }),
    b.evaluate(async () => {
      window.WirdVault.storage.setItem('wird.browser.tab-b','value-b');
      return window.WirdVault.flush();
    })
  ]);
  assert.notEqual(results[0],results[1],'A real IndexedDB revision CAS must allow only one conflicting writer.');
  const left = await a.evaluate(async () => {
    await window.WirdVault.reload();
    return [window.WirdVault.storage.getItem('wird.browser.tab-a'),window.WirdVault.storage.getItem('wird.browser.tab-b')];
  });
  const right = await b.evaluate(async () => {
    await window.WirdVault.reload();
    return [window.WirdVault.storage.getItem('wird.browser.tab-a'),window.WirdVault.storage.getItem('wird.browser.tab-b')];
  });
  assert.deepEqual(left,right);
  assert.notEqual(Boolean(left[0]),Boolean(left[1]));
  assert.equal(errors.length,0);
  await context.close();
}

async function runBrowser(name,engine,baseUrl) {
  const browser = await engine.launch({headless:true});
  try {
    const suites = [
      ['actual app, CSP, persistence, encrypted backup/import and lock/unlock',testActualAppBackup],
      ['interrupted real IndexedDB migration and safe retry',testInterruptedMigration],
      ['real IndexedDB write/read-back failures and verified/unverified rollback',testRealIdbWriteReadbackAndRollback],
      ['two-tab IndexedDB compare-and-set conflict',testTwoRealTabs]
    ];
    for (const [label,fn] of suites) {
      await fn(browser,baseUrl);
      process.stdout.write(name + ': PASS — ' + label + '\n');
    }
  } finally { await browser.close(); }
}

async function run() {
  if (!fs.existsSync(path.join(ROOT,'native-bridge.bundle.js'))) {
    throw new Error('Build the real browser Argon2id bridge before running integration tests.');
  }
  const server = staticServer();
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const [name,engine] of [['Chromium',chromium],['Firefox',firefox],['WebKit',webkit]]) {
      await runBrowser(name,engine,baseUrl);
    }
    process.stdout.write('PASS — production app verified in Chromium, Firefox and WebKit (4 suites per engine).\n');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(error => {
  process.stderr.write('[app-integration] ' + (error && error.stack ? error.stack : String(error)) + '\n');
  process.exitCode = 1;
});
