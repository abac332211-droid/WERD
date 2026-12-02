# WERD — Implementation Status

**Status:** `SOURCE_TRANSFER_PENDING`  
**Target baseline:** WERD 1.3.0  
**Original ZIP SHA-256:** `8fe6d67a957a3b9524cbbcbcbccebc15de1c9b7e4aaed41d9800582dccf4d1f5`

## Verified repository state

- The GitHub repository exists and uses `main` as its initial working branch.
- Project documentation has been separated under `docs/`.
- A restore script and manual-only GitHub Actions workflows are present as scaffolding.
- Automatic push/PR CI is intentionally disabled until the complete source archive is committed.

## Not yet completed

- The complete 1.3.0 source tree has **not** been committed to this repository.
- No reproducible checkout build has been run from this repository.
- No APK has been built from this repository.
- No Android device notification test has been completed.
- The earlier 35/35 regression result belongs to the prepared local 1.3.0 package; it is not yet a CI result from this Git repository.

## Next gates

1. Commit every source-archive part and its manifest.
2. Run `scripts/restore-source.sh`; it must verify the original ZIP SHA-256 before extraction.
3. Run the regression suite from the restored checkout.
4. Run a browser smoke test and verify all PWA assets resolve.
5. Build the debug APK through the manual Android workflow.
6. Install on a physical Android device; verify permission handling, scheduled morning/evening reminders, notification click navigation, reboot behavior, and battery-restriction behavior.
7. Only then enable push/PR CI and consider a tagged release.

## Evidence policy

A source-level test is not a browser test. A successful Gradle build is not a device test. A scheduled notification shown in a pending list is not proof that it fires on time after process death or reboot. Keep these evidence classes separate.
