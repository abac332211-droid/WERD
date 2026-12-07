'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium, firefox, webkit } = require('playwright');

const SOURCE_ROOT = path.resolve(__dirname, '..');
const FIXTURE_PATH = '/tests/browser/argon2-csp.html';
const TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.webmanifest', 'application/manifest+json']
]);

function createStaticServer() {
  return http.createServer((request, response) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname); }
    catch (_) { response.writeHead(400).end('Bad request'); return; }
    const target = path.resolve(SOURCE_ROOT, '.' + pathname);
    if (target !== SOURCE_ROOT && !target.startsWith(SOURCE_ROOT + path.sep)) {
      response.writeHead(403).end('Forbidden');
      return;
    }
    fs.readFile(target, (error, bytes) => {
      if (error) { response.writeHead(error.code === 'ENOENT' ? 404 : 500).end('Not found'); return; }
      response.writeHead(200, {
        'Content-Type': TYPES.get(path.extname(target)) || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      response.end(bytes);
    });
  });
}

async function run() {
  if (!fs.existsSync(path.join(SOURCE_ROOT, 'native-bridge.bundle.js'))) {
    throw new Error('Run npm run build:web before browser verification; generated native-bridge.bundle.js is missing.');
  }
  const server = createStaticServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = 'http://127.0.0.1:' + server.address().port + FIXTURE_PATH;
  const engines = [['Chromium', chromium], ['Firefox', firefox], ['WebKit', webkit]];
  const failures = [];

  try {
    for (const [name, engine] of engines) {
      let browser;
      let page = null;
      try {
        browser = await engine.launch({ headless: true });
        const context = await browser.newContext();
        page = await context.newPage();
        const pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        const response = await page.goto(url, { waitUntil: 'load' });
        if (!response || !response.ok()) throw new Error('Browser fixture HTTP load failed.');
        await page.waitForFunction(() =>
          document.documentElement.dataset.argon2Status === 'passed' ||
          document.documentElement.dataset.argon2Status === 'failed',
          null,
          { timeout: 90000 }
        );
        const result = await page.evaluate(() => ({
          status: document.documentElement.dataset.argon2Status,
          generalEvalBlocked: document.documentElement.dataset.generalEvalBlocked,
          message: document.getElementById('probeStatus').textContent
        }));
        if (result.status !== 'passed' || result.generalEvalBlocked !== 'true' || pageErrors.length) {
          throw new Error(result.message + (pageErrors.length ? '\nPage errors: ' + pageErrors.join('\n') : ''));
        }
        process.stdout.write(name + ': PASS — CSP, Argon2id, AES-GCM, IndexedDB migration, portable backup and lock/unlock.\n');
        await context.close();
      } catch (error) {
        let stage = 'page-unavailable';
        if (page) {
          try { stage = await page.evaluate(() => document.documentElement.dataset.argon2Stage || 'probe-not-started'); }
          catch (_) {}
        }
        failures.push(name + ' [last probe stage: ' + stage + ']: ' +
          (error && error.stack ? error.stack : String(error)));
      } finally {
        if (browser) await browser.close().catch(() => {});
      }
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }

  if (failures.length) throw new Error('Real-browser security verification failed:\n' + failures.join('\n\n'));
  process.stdout.write('Verified all 3 browser engines.\n');
}

run().catch(error => {
  process.stderr.write('[browser-csp] ' + (error && error.stack ? error.stack : String(error)) + '\n');
  process.exitCode = 1;
});
