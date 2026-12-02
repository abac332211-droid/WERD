#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARCHIVE_DIR="$ROOT/source-archive"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
ZIP="$TMP_DIR/wird-1.3.0-project.zip"
EXPECTED="8fe6d67a957a3b9524cbbcbcbccebc15de1c9b7e4aaed41d9800582dccf4d1f5"

command -v base64 >/dev/null 2>&1 || { echo "base64 is required" >&2; exit 1; }
command -v unzip >/dev/null 2>&1 || { echo "unzip is required" >&2; exit 1; }
command -v sha256sum >/dev/null 2>&1 || { echo "sha256sum is required" >&2; exit 1; }

mapfile -t PARTS < <(find "$ARCHIVE_DIR" -maxdepth 1 -type f -name 'wird-1.3.0-project.part-*.b64' | sort)
[[ "${#PARTS[@]}" -eq 24 ]] || {
  echo "Expected 24 archive parts; found ${#PARTS[@]}." >&2
  exit 1
}
cat "${PARTS[@]}" | base64 --decode > "$ZIP"
printf '%s  %s\n' "$EXPECTED" "$ZIP" | sha256sum --check --status || {
  echo "Archive SHA-256 mismatch. No source files were extracted." >&2
  exit 1
}
mkdir -p "$ROOT/source"
unzip -oq "$ZIP" -d "$ROOT/source"
test -f "$ROOT/source/index.html"
test -f "$ROOT/source/package.json"
echo "Source restored and SHA-256 verified: $EXPECTED"
echo "Project root: $ROOT/source"
