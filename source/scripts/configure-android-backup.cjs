'use strict';
const fs = require('node:fs');
const REQUIRED_APPLICATION_ATTRIBUTES = Object.freeze([
  ['android:allowBackup', 'false'],
  ['android:fullBackupContent', '@xml/backup_rules'],
  ['android:dataExtractionRules', '@xml/data_extraction_rules']
]);
function configureManifest(manifest) {
  if (typeof manifest !== 'string' || !manifest.trim()) throw new TypeError('AndroidManifest.xml content must be a non-empty string.');
  const startMatch = /<application\b/.exec(manifest);
  if (!startMatch) throw new Error('AndroidManifest.xml has no <application> element.');
  const start = startMatch.index;
  const end = manifest.indexOf('>', start);
  if (end < 0) throw new Error('The <application> start tag is incomplete.');
  let tag = manifest.slice(start, end + 1);
  for (const [name, value] of REQUIRED_APPLICATION_ATTRIBUTES) {
    const pattern = new RegExp('\\s+' + name + '\\s*=\\s*"[^"]*"', 'g');
    const matches = tag.match(pattern) || [];
    if (matches.length > 1) throw new Error('Duplicate Android application attribute: ' + name);
    if (matches.length === 1) tag = tag.replace(pattern, ' ' + name + '="' + value + '"');
    else tag = tag.replace(/>$/, ' ' + name + '="' + value + '">');
  }
  for (const [name, value] of REQUIRED_APPLICATION_ATTRIBUTES) {
    if (!tag.includes(name + '="' + value + '"')) throw new Error('Failed to enforce Android application attribute: ' + name);
  }
  return manifest.slice(0, start) + tag + manifest.slice(end + 1);
}
function main() {
  const target = process.argv[2];
  if (!target) throw new Error('Usage: node scripts/configure-android-backup.cjs <AndroidManifest.xml>');
  const source = fs.readFileSync(target, 'utf8');
  const configured = configureManifest(source);
  if (configured !== source) fs.writeFileSync(target, configured, 'utf8');
  process.stdout.write('Applied explicit privacy-first Android backup policy to ' + target + '.\n');
}
if (require.main === module) {
  try { main(); }
  catch (error) { process.stderr.write('[android-backup] ' + error.message + '\n'); process.exitCode = 1; }
}
module.exports = Object.freeze({ configureManifest, REQUIRED_APPLICATION_ATTRIBUTES });
