'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { configureManifest, REQUIRED_APPLICATION_ATTRIBUTES } = require('../scripts/configure-android-backup.cjs');
const sourceRoot = path.resolve(__dirname, '..');
test('Android manifest explicitly disables backups and declares both generations of rules', () => {
  const manifest = [
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '  <application android:allowBackup="true" android:label="@string/app_name" android:theme="@style/AppTheme">',
    '    <activity android:name=".MainActivity" />',
    '  </application>',
    '</manifest>'
  ].join('\n');
  const configured = configureManifest(manifest);
  for (const [name, value] of REQUIRED_APPLICATION_ATTRIBUTES) assert.ok(configured.includes(name + '="' + value + '"'), name);
  assert.doesNotMatch(configured, /android:allowBackup="true"/);
  assert.ok(configured.includes('android:label="@string/app_name"'));
});
test('Android manifest backup configuration is idempotent and does not duplicate attributes', () => {
  const manifest = '<manifest><application android:allowBackup="true"></application></manifest>';
  const once = configureManifest(manifest);
  assert.equal(configureManifest(once), once);
  for (const [name] of REQUIRED_APPLICATION_ATTRIBUTES) assert.equal(once.split(name).length - 1, 1, name);
});
test('Android manifest policy fails closed when the generated template changes unexpectedly', () => {
  assert.throws(() => configureManifest('<manifest><activity /></manifest>'), /no <application>/);
  assert.throws(() => configureManifest('<manifest><application android:allowBackup="true" android:allowBackup="true"></application></manifest>'), /Duplicate Android application attribute/);
});
test('legacy Android backup rules exclude every app data domain', () => {
  const xml = fs.readFileSync(path.join(sourceRoot, 'resources/android/xml/backup_rules.xml'), 'utf8');
  const domains = ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref'];
  assert.ok(xml.includes('<full-backup-content>'));
  for (const domain of domains) assert.match(xml, new RegExp('<exclude\\s+domain="' + domain + '"\\s+path="\\."\\s*/>'), domain);
});
test('Android 12+ cloud backup and device transfer both exclude every app data domain', () => {
  const xml = fs.readFileSync(path.join(sourceRoot, 'resources/android/xml/data_extraction_rules.xml'), 'utf8');
  const domains = ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref'];
  assert.ok(xml.includes('<data-extraction-rules>'));
  for (const section of ['cloud-backup', 'device-transfer']) {
    const match = xml.match(new RegExp('<' + section + '>([\\s\\S]*?)</' + section + '>'));
    assert.ok(match, section + ' section is required');
    for (const domain of domains) assert.match(match[1], new RegExp('<exclude\\s+domain="' + domain + '"\\s+path="\\."\\s*/>'), section + ': ' + domain);
  }
});
