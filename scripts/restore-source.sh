#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARCHIVE="$ROOT/wird-1.3.0-project.zip"
SOURCE_DIR="$ROOT/source"
EXPECTED_SHA256="8fe6d67a957a3b9524cbbcbcbccebc15de1c9b7e4aaed41d9800582dccf4d1f5"

for cmd in unzip sha256sum; do
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "Missing required command: $cmd" >&2
    exit 1
  }
done

[[ -f "$ARCHIVE" ]] || {
  echo "Committed source archive is missing: $ARCHIVE" >&2
  exit 1
}

printf '%s  %s\n' "$EXPECTED_SHA256" "$ARCHIVE" | sha256sum --check --status || {
  echo "Archive SHA-256 mismatch. No source files were extracted." >&2
  exit 1
}

unzip -tq "$ARCHIVE" >/dev/null || {
  echo "Archive integrity check failed. No source files were extracted." >&2
  exit 1
}

rm -rf "$SOURCE_DIR"
mkdir -p "$SOURCE_DIR"
unzip -oq "$ARCHIVE" -d "$SOURCE_DIR"

[[ -f "$SOURCE_DIR/index.html" && -f "$SOURCE_DIR/package.json" && -f "$SOURCE_DIR/SHA256SUMS.txt" ]] || {
  echo "Archive did not contain the required application entry points." >&2
  exit 1
}

(
  cd "$SOURCE_DIR"
  sha256sum --check --strict SHA256SUMS.txt
)

echo "Source restored. Archive SHA-256 and all internal file hashes verified."
