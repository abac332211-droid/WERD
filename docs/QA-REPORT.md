# QA Report — WERD 1.5.0 integration candidate

**Branch:** `integration/ihya-1.5.0`  
**Head verified and built:** `9f43bfe53a75b3cfe45ee0383cc339229f9be606`  
**PR #5:** draft, open, not merged.

## CI evidence

| Check | Run | Result |
|---|---:|---|
| Source verification | 47054694078 | Success |
| Regression tests | 47054694078 | 66 passed, 0 failed |
| Syntax checks and browser bridge build | 47054694078 | Success |
| Android Debug build | 47054694061 | Success |
| Android-side verification | 47054694061 | 66 passed, 0 failed |
| Capacitor sync and Gradle assembleDebug | 47054694061 | Success |

## Android artifact inspection

- Artifact: `werd-android-debug-apk`, ID `15694955951`.
- Artifact ZIP SHA-256: `65667d18666da228c50cc3ab227753e3b6e8feaa88eac7a1616616d2f2794ab8`.
- Extracted APK size: 3,915,484 bytes.
- Extracted APK SHA-256: `3fe09682f46cdc4e81cebafd590d799c02bf81af4285505586f1504954cf9415`.
- ZIP integrity check passed.
- APK contains Ihya core/UI, index.html, app.js, styles.css, awrad-core.js, session-core.js and sw.js.
- APK does not contain `assets/public/muhasabah-core.js`.
- [Download artifact](https://github.com/abac332211-droid/WERD/actions/runs/47054694061/artifacts/15694955951)

## Current scope

- Ihya is the only religious-content source displayed in the app.
- The prior external adhkar library and self-accountability screen/module are removed from active UI/runtime/builds.
- Muhasabah is a visual example only; no feature, content or code has been transferred.
- Personal awrad, manual misbahah and session timer from 1.4.1 remain as neutral user tools.
- Legacy state fields are retained only for non-destructive backup migration.
- Ihya progress uses separate localStorage key `wird.ihya-awrad.progress.v1`. Separate storage is not encryption.
- Failed writes require a verified rollback; unreadable or un-restorable progress blocks further writes/imports.

## Pending gates

- Physical Android installation and real-device user-flow testing.
- Browser visual/accessibility smoke tests and offline cache-upgrade testing.
- Notification delivery after process death/reboot.
- Independent scholarly review of transcription and context.
- Complete source pages for references to Kitab al-Da'awat and Kitab al-Taharah before adding missing texts.

A successful CI run is not a device test. A Debug APK is not a production-signed release. PR #5 remains draft and `main` is unchanged.
