# WERD — Implementation Status

**Integration branch:** `integration/ihya-1.5.0`  
**Review PR:** https://github.com/abac332211-droid/WERD/pull/5 (draft, not merged)  
**Verified/build head:** `9f43bfe53a75b3cfe45ee0383cc339229f9be606`  
**Integration base:** 1.4.1 commit `ef87c426e84f2ef177abf026863473188cd2ee8f`  
**Status:** Source CI and Android Debug build passed; physical-device review pending.

## Scope of 1.5.0

- «إحياء علوم الدين» is the only religious-content source displayed in the active app.
- Ihya UI presents seven daytime awrad, four night awrad and a separate sleep wird.
- Ten repeated phrases and flexible repetition guidance are included with page references.
- The pre-Fajr routine is shown only in its specific context.
- Seven night-revival ranks are descriptive, not scores or challenges.
- Printed-page and PDF-page references are attached to content records.
- Prior external adhkar library and self-accountability UI/module are removed from runtime and build packages.
- Muhasabah is only a visual example; no feature, code or content is transferred.
- 1.4.1 personal user-authored awrad, manual misbahah and neutral session timer are retained.

## Data safety and migration

- Main state schema v4 retained.
- Previous favorites, daily counters and self-accountability records remain accepted for non-destructive backup migration only.
- Removed legacy tabs normalize to `today`; their screens are not present in the new UI.
- Ihya progress key: `wird.ihya-awrad.progress.v1`.
- Candidate-state validation and exact write/read-back verification before committing in memory.
- Rollback to previous raw value on write/read-back failure.
- If old progress is unreadable, or rollback cannot be verified, further writes/imports are blocked to avoid overwriting untrusted data.
- Import limit 512 KiB; actual Gregorian dates are validated.

## CI and build evidence

- Verify run #121 / ID `47054694078`: success, 66 tests passed, 0 failed.
- Android run #110 / ID `47054694061`: success, 66 tests passed, Gradle assembleDebug success.
- Artifact `werd-android-debug-apk`, ID `15694955951`.
- APK SHA-256: `3fe09682f46cdc4e81cebafd590d799c02bf81af4285505586f1504954cf9415`.
- Packaged APK has Ihya modules and personal tools; it does not contain the Muhasabah runtime module.

## Remaining gates

1. Install on a physical Android device and test navigation, RTL, persistence, import/export, app restart and reminders.
2. Test PWA offline launch/cache upgrade and browser accessibility.
3. Complete independent scholarly transcription review and source-edition verification.
4. Obtain the cited Ihya pages for Kitab al-Da'awat and Kitab al-Taharah before completing those texts.
5. Keep PR #5 in draft until the gates are closed; do not merge into `main` before review.

CI success is not a physical-device test. A separate localStorage key is not encryption. A Debug APK is not a production-signed release.
