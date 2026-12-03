# WERD — Implementation Status

**Integration branch:** `integration/ihya-1.5.0`  
**Review PR:** https://github.com/abac332211-droid/WERD/pull/5 (draft, open, not merged)  
**Verified/build source head:** `876cfde52935bbe494f6faf0b524c5a96b38ea95`  
**Integration base:** 1.4.1 commit `ef87c426e84f2ef177abf026863473188cd2ee8f`  
**Status:** Source CI and Android Debug build passed; physical-device review pending.

## Scope of 1.5.0

- «إحياء علوم الدين» is the only religious-content source displayed in the active app.
- Ihya UI presents seven daytime awrad, four night awrad and a separate sleep wird.
- Ten repeated phrases and flexible repetition guidance are included with page references.
- The pre-Fajr routine is shown only in its specific context.
- Seven night-revival ranks are descriptive, not scores or challenges.
- Printed-page and PDF-page references are attached to content records.
- The prior 32-card external adhkar library is removed from the active UI and runtime catalog.
- The self-accountability screen and runtime module are removed; legacy data fields remain only for non-destructive migration compatibility.
- Muhasabah is a visual example only; no feature, code or content is transferred.
- 1.4.1 personal user-authored awrad, manual misbahah, neutral session timer and Quran page tracking remain.

## Data safety and migration

- Main state schema v4 retained.
- Previous favorites, daily counters and self-accountability records remain accepted for non-destructive backup migration only.
- Removed legacy tabs normalize to `today`; their screens are not present in the new UI.
- Ihya progress key: `wird.ihya-awrad.progress.v1`.
- Candidate-state validation and exact write/read-back verification before committing in memory.
- Rollback to previous raw value on write/read-back failure.
- If progress is unreadable or rollback cannot be verified, further writes/imports/exports are blocked to avoid overwriting or exporting misleading empty data.
- Import limit 512 KiB; actual Gregorian dates are validated.
- Up to 10,000 daily records are accepted; larger inputs are rejected rather than silently truncating older history.
- SHA-256 verification covers 38 source files and is part of `npm run verify`.

## CI and Android build evidence

- Verify run #131 / ID `47061056787`: success, **69 tests passed, 0 failed**, 38/38 source checksums verified.
- Android run #120 / ID `47061056819`: success, Capacitor sync and Gradle assembleDebug succeeded.
- Artifact: `werd-android-debug-apk`, ID `15696118746`.
- Extracted APK size: 3,915,674 bytes.
- APK SHA-256: `70efd76b3d2f43842a888562c20bf8215afce55d7992ee2763e1ae3db45cce01`.
- APK contains Ihya core/UI and current app shell; it does not contain `assets/public/muhasabah-core.js`.
- Artifact and APK ZIP integrity checks passed.

## Remaining gates

1. Install on a physical Android device and test navigation, RTL, persistence, import/export, app restart and reminders.
2. Test PWA offline launch/cache upgrade and browser accessibility.
3. Test notification delivery after process death and device reboot.
4. Complete independent scholarly transcription/context review and source-edition verification.
5. Obtain the cited Ihya pages for Kitab al-Da'awat and Kitab al-Taharah before completing those texts.
6. Keep PR #5 in draft until these gates are closed; do not merge into `main` before review.

CI success is not a physical-device test. A separate localStorage key is not encryption. A Debug APK is not a production-signed release.
