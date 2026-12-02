# WERD — Implementation Status

**Status:** SOURCE_RESTORED_CI_VERIFIED  
**Target baseline:** WERD 1.3.0  
**Main branch commit after source restoration:** 8d6c95d4a6736fdda2a569b74f51a44a5e2cb42b  
**Original ZIP SHA-256:** 8fe6d67a957a3b9524cbbcbcbccebc15de1c9b7e4aaed41d9800582dccf4d1f5

## Verified repository state

- The exact 1.3.0 archive is committed at the repository root.
- The complete archive source tree is committed under source/; all 32 archive files are present, including both Android notification resources. CI also generated and committed source/package-lock.json.
- scripts/restore-source.sh verifies the archive SHA-256, tests ZIP integrity, extracts to source/, and checks all entries in source/SHA256SUMS.txt.
- GitHub Actions run 46821904256 completed successfully: external hash verification, ZIP integrity, internal file hashes, dependency installation, source verification, 35/35 regression tests, browser-bridge build, and source commit.
- Push/PR verification is now enabled for source changes.
- The Android build workflow now uses the committed source/ tree directly rather than restoring over it.

## Verification results

| Gate | Result | Evidence |
|---|---|---|
| Archive SHA-256 | PASS | Exact expected digest |
| ZIP integrity | PASS | unzip -t |
| Internal source manifest | PASS | 31 file hashes verified |
| JavaScript syntax | PASS | npm run check |
| Regression suite | 35/35 PASS | npm test |
| Full source verification | PASS | npm run verify |
| Browser bridge build | PASS | npm run build:web |
| Source tree on GitHub | PASS | source/ contains all archive files and Android resources |

## Not yet completed

- A real browser/Chromium visual and interaction smoke test.
- A successful GitHub Android build artifact (debug APK).
- Installation and field testing on a physical Android device.
- Notification delivery after process death/reboot and under battery restrictions.
- Full independent review of the current adhkar texts and takhrij.
- Independent verification of prayer-time and astronomical calculations; these are not claimed as implemented.

## Next gates

1. Complete the Android CI build and inspect the APK artifact.
2. Install on a physical Android device; verify permissions, morning/evening scheduling, notification tap navigation, reboot behavior, and battery restrictions.
3. Run browser visual/accessibility checks on representative screen sizes.
4. Complete independent review of texts and their sources before expanding the devotional library.
5. Only then consider a production release or version tag.

## Evidence policy

A source-level test is not a browser test. A successful Gradle build is not a device test. A pending notification is not proof that it fires after process death or reboot. Keep these evidence classes separate.
