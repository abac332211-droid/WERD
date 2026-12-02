#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARCHIVE_DIR="$ROOT/source-archive"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

EXPECTED_SHA256="8fe6d67a957a3b9524cbbcbcbccebc15de1c9b7e4aaed41d9800582dccf4d1f5"
EXPECTED_PARTS=23
ZIP="$TMP_DIR/wird-1.3.0-project.zip"

for cmd in base64 unzip sha256sum; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Missing required command: $cmd" >&2; exit 1; }
done

[[ -d "$ARCHIVE_DIR" ]] || { echo "Source archive directory is not committed yet." >&2; exit 1; }
mapfile -t PARTS < <(find "$ARCHIVE_DIR" -maxdepth 1 -type f -name 'wird-1.3.0-project.part-*.b64' | sort)
[[ "${#PARTS[@]}" -eq "$EXPECTED_PARTS" ]] || {
  echo "Expected $EXPECTED_PARTS archive parts; found ${#PARTS[@]}." >&2
  exit 1
}

cat "${PARTS[@]}" | base64 --decode > "$ZIP"
printf '%s  %s\n' "$EXPECTED_SHA256" "$ZIP" | sha256sum --check --status || {
  echo "Archive SHA-256 mismatch. No source files were extracted." >&2
  exit 1
}

mkdir -p "$ROOT/source"
unzip -oq "$ZIP" -d "$ROOT/source"
[[ -f "$ROOT/source/index.html" && -f "$ROOT/source/package.json" ]] || {
  echo "Archive did not contain the expected application entry points." >&2
  exit 1
}
echo "Source restored and SHA-256 verified: $EXPECTED_SHA256"
