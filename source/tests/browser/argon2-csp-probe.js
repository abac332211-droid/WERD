'use strict';

(async function runWerdBrowserSecurityProbe() {
  let vault = null;
  const status = document.getElementById('probeStatus');
  const setStage = value => { document.documentElement.dataset.argon2Stage = value; };
  try {
    setStage('checking-csp');
    const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]').content;
    if (!policy.includes("'wasm-unsafe-eval'")) throw new Error('CSP does not allow WebAssembly compilation required by Argon2id.');
    if (/(?:^|[\\s;])'unsafe-eval'(?:$|[\\s;])/.test(policy)) throw new Error('CSP must not enable general unsafe-eval.');

    setStage('compiling-wasm');
    await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));

    let generalEvalBlocked = false;
    try { window.eval('1 + 1'); }
    catch (error) { generalEvalBlocked = error && error.name === 'EvalError'; }
    if (!generalEvalBlocked) throw new Error('CSP did not block general JavaScript string evaluation.');

    const core = window.WirdSecureVaultCore;
    if (!core || !window.WirdNativeBridge || typeof window.WirdNativeBridge.argon2id !== 'function') {
      throw new Error('Generated browser bridge did not expose the real Argon2id provider.');
    }

    setStage('preparing-legacy-records');
    const oldAppState = JSON.stringify({
      schemaVersion: 4,
      theme: 'dark',
      browserMigrationProbe: 'private-migration-marker-2026'
    });
    const oldIhyaProgress = JSON.stringify({ version: 1, days: {} });
    localStorage.clear();
    localStorage.setItem('wird.app.state.v1', oldAppState);
    localStorage.setItem('wird.ihya-awrad.progress.v1', oldIhyaProgress);

    const passphrase = 'WERD browser CSP integration test 2026!';
    vault = core.createVault({
      env: window,
      autoLock: false,
      requestPassphrase: async () => passphrase
    });
    setStage('opening-vault-and-argon2id-migration');
    await vault.ready;

    if (vault.storagePersistence.requested !== false) {
      throw new Error('Startup attempted a persistent-storage permission request; it must be user initiated.');
    }
    setStage('verifying-migrated-records');
    if (!vault.isOpen) throw new Error('Real IndexedDB vault did not open under the production CSP.');
    if (vault.storage.getItem('wird.app.state.v1') !== oldAppState) throw new Error('Legacy application state did not survive encrypted migration.');
    if (vault.storage.getItem('wird.ihya-awrad.progress.v1') !== oldIhyaProgress) throw new Error('Legacy Ihya progress did not survive encrypted migration.');
    if (localStorage.getItem('wird.app.state.v1') !== null ||
        localStorage.getItem('wird.ihya-awrad.progress.v1') !== null ||
        localStorage.getItem('__wird_vault_migration_v1') !== 'complete') {
      throw new Error('Legacy cleanup did not complete after encrypted read-back verification.');
    }

    setStage('verifying-indexeddb-ciphertext');
    const privateValue = 'browser-csp-private-value-argon2-aes-gcm';
    vault.storage.setItem('wird.browser.csp-probe', privateValue);
    if (!(await vault.flush())) throw new Error('Encrypted IndexedDB flush did not verify.');
    await vault.reload();
    if (vault.storage.getItem('wird.browser.csp-probe') !== privateValue) throw new Error('Encrypted IndexedDB read-back failed.');

    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('wird-secure-vault');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not inspect the vault database.'));
    });
    let storedEnvelope;
    try {
      storedEnvelope = await new Promise((resolve, reject) => {
        const transaction = database.transaction('records', 'readonly');
        const request = transaction.objectStore('records').get('primary');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Could not read encrypted envelope.'));
      });
    } finally { database.close(); }
    if (!storedEnvelope || storedEnvelope.cipher !== 'AES-256-GCM' ||
        JSON.stringify(storedEnvelope).includes(privateValue)) {
      throw new Error('IndexedDB did not contain authenticated ciphertext or exposed plaintext.');
    }

    setStage('portable-backup-round-trip');
    const backup = await vault.createPortableBackup();
    const decoded = await vault.decodePortableBackup(backup);
    if (decoded.get('wird.browser.csp-probe') !== privateValue) throw new Error('Encrypted portable backup failed browser round-trip.');

    setStage('lock-and-unlock');
    await vault.lock();
    if (vault.isOpen) throw new Error('Vault lock did not clear the open state.');
    await vault.unlock();
    if (!vault.isOpen || vault.storage.getItem('wird.browser.csp-probe') !== privateValue) {
      throw new Error('Vault did not reopen and recover the same IndexedDB record.');
    }

    setStage('completed');
    document.documentElement.dataset.argon2Status = 'passed';
    document.documentElement.dataset.generalEvalBlocked = String(generalEvalBlocked);
    status.textContent = 'PASS: CSP, Argon2id, AES-GCM, IndexedDB migration, backup round-trip, lock/unlock.';
  } catch (error) {
    setStage('failed');
    document.documentElement.dataset.argon2Status = 'failed';
    status.textContent = 'FAIL: ' + (error && error.stack ? error.stack : String(error));
  } finally {
    if (vault) { try { vault.close(); } catch (_) {} }
  }
})();
