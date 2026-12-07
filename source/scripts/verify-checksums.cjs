'use strict';

// Verify SHA-256 entries and exact source-tree coverage.
// GitHub pull_request checkouts may be shallow synthetic merges; use the
// exact head SHA from the event payload instead of relying on HEAD parents.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SOURCE_ROOT = path.resolve(__dirname, '..');
const REPOSITORY_ROOT = path.resolve(SOURCE_ROOT, '..');
const MANIFEST_PATH = path.join(SOURCE_ROOT, 'SHA256SUMS.txt');
const MANIFEST_NAME = 'SHA256SUMS.txt';
const IS_PULL_REQUEST = process.env.GITHUB_EVENT_NAME === 'pull_request';

function git(args, options) {
  return execFileSync('git', ['-C', REPOSITORY_ROOT, ...args], Object.assign({
    stdio: ['ignore', 'pipe', 'pipe']
  }, options || {}));
}

function getPullRequestHeadSha() {
  if (!IS_PULL_REQUEST) return null;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath || !fs.existsSync(eventPath)) {
    throw new Error('GITHUB_EVENT_PATH is missing; cannot identify the exact PR head.');
  }
  const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  const sha = event && event.pull_request && event.pull_request.head && event.pull_request.head.sha;
  if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha)) {
    throw new Error('The pull_request event does not contain a valid head SHA.');
  }

  try {
    git(['cat-file', '-e', sha + '^{commit}']);
  } catch (error) {
    // A depth-1 merge checkout may omit the second parent object.
    git(['fetch', '--no-tags', '--depth=1', 'origin', sha]);
    git(['cat-file', '-e', sha + '^{commit}']);
  }
  return sha;
}

const PR_HEAD_SHA = getPullRequestHeadSha();

function sourceFileInventory() {
  try {
    const output = PR_HEAD_SHA
      ? git(['ls-tree', '-r', '--name-only', PR_HEAD_SHA, '--', 'source'], { encoding: 'utf8' })
      : git(['ls-files', '--cached', '--others', '--exclude-standard', '--', 'source'], { encoding: 'utf8' });
    return Array.from(new Set(output.split(/\r?\n/).filter(Boolean)))
      .map((entry) => entry.replace(/^source\//, '').replace(/\\/g, '/'))
      .filter((entry) => entry && entry !== MANIFEST_NAME)
      .sort();
  } catch (error) {
    if (process.argv.includes('--write')) {
      throw new Error('Cannot regenerate checksums without a Git working tree.');
    }
    return null;
  }
}

function safeFilePath(relativePath) {
  if (!relativePath || path.isAbsolute(relativePath) ||
      relativePath.split(/[\\/]/).some((part) => part === '..' || part === '')) {
    throw new Error('Unsafe checksum path: ' + relativePath);
  }
  const absolute = path.resolve(SOURCE_ROOT, relativePath);
  if (!absolute.startsWith(SOURCE_ROOT + path.sep)) {
    throw new Error('Checksum path escapes source directory: ' + relativePath);
  }
  return absolute;
}

function readSourceBytes(relativePath) {
  safeFilePath(relativePath);
  if (PR_HEAD_SHA) {
    return git(['show', PR_HEAD_SHA + ':source/' + relativePath], {
      encoding: null,
      maxBuffer: 32 * 1024 * 1024
    });
  }
  return fs.readFileSync(safeFilePath(relativePath));
}

function digest(relativePath) {
  return crypto.createHash('sha256').update(readSourceBytes(relativePath)).digest('hex');
}

function writeManifest() {
  if (IS_PULL_REQUEST) {
    throw new Error('Do not write a checksum manifest from a pull_request checkout.');
  }
  const files = sourceFileInventory();
  if (!files) throw new Error('Git file inventory is unavailable.');
  const lines = files.map((relativePath) => digest(relativePath) + '  ./' + relativePath);
  fs.writeFileSync(MANIFEST_PATH, lines.join('\n') + '\n', 'utf8');
  process.stdout.write('Wrote ' + lines.length + ' SHA-256 entries to SHA256SUMS.txt.\n');
}

function verifyManifest() {
  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
  const entries = new Map();
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!line.trim()) continue;
    const match = /^([a-f0-9]{64})  \.\/(.+)$/.exec(line);
    if (!match) throw new Error('Malformed checksum line: ' + line);
    const relativePath = match[2];
    safeFilePath(relativePath);
    if (entries.has(relativePath)) throw new Error('Duplicate checksum entry: ' + relativePath);
    entries.set(relativePath, match[1]);
  }

  const failures = [];
  for (const [relativePath, expected] of entries) {
    try {
      const actual = digest(relativePath);
      if (actual !== expected) failures.push(relativePath + ' (hash mismatch; expected ' + expected + ', actual ' + actual + ')');
    } catch (error) {
      failures.push(relativePath + ' (' + error.message + ')');
    }
  }

  const files = sourceFileInventory();
  if (files) {
    const listed = new Set(entries.keys());
    const current = new Set(files);
    for (const relativePath of current) {
      if (!listed.has(relativePath)) failures.push(relativePath + ' (missing from SHA256SUMS.txt)');
    }
    for (const relativePath of listed) {
      if (!current.has(relativePath)) failures.push(relativePath + ' (not present as a source file)');
    }
  }

  if (failures.length) {
    throw new Error('Source checksum verification failed:\n- ' + failures.join('\n- '));
  }
  process.stdout.write('Verified ' + entries.size + ' SHA-256 entries' +
    (PR_HEAD_SHA ? ' against PR head ' + PR_HEAD_SHA : '') + '.\n');
}

try {
  if (process.argv.includes('--write')) writeManifest();
  else verifyManifest();
} catch (error) {
  process.stderr.write('[checksums] ' + error.message + '\n');
  process.exitCode = 1;
}
