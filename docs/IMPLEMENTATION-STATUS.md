# WERD — Implementation Status

**Status:** INTEGRATION_1.5.0_CANDIDATE — CI PASS; DEVICE REVIEW PENDING  
**Integration branch:** integration/ihya-1.5.0  
**Current tested code head:** 6a456c1cd895c46f09f8e20eee38faebf1af167c  
**Integration base:** PR #4 head ef87c426e84f2ef177abf026863473188cd2ee8f  
**Source feature:** PR #3 feature/ihya-awrad-foundation (selective port; not a branch merge)  
**Review PR:** https://github.com/abac332211-droid/WERD/pull/5 (draft)

## Integrated scope

- Retains PR #4 v1.4.1 personal awrad, manual misbahah, session timer, state schema v4 and regression suite.
- Adds standalone Ihya content and UI: seven daytime awrad, four night awrad, independent sleep wird, ten repeated phrases, contextual pre-Fajr routine, seven descriptive night-revival ranks.
- Keeps the old 32-card collection under «مكتبة الأذكار السابقة», with attribution distinct from Ihya.
- Uses a separate progress key: wird.ihya-awrad.progress.v1. This is a separate localStorage key, not encryption.
- Adds candidate-state updates, exact write/read-back verification, rollback attempts, actual calendar-date validation, 512 KiB import cap and dedicated tests.
- Adds Ihya files to HTML load order, Service Worker, Android asset copies and PWA packaging.
- Updates app/package/cache version to 1.5.0 and source checksum manifest.

## CI evidence for tested code head

- Verify run 47048793232: successful; 67 tests passed, 0 failed; syntax check and browser bridge bundle passed.
- Android run 47048793205: successful; 67 tests passed, 0 failed; Capacitor sync and Gradle assembleDebug succeeded.
- Artifact ID 15690988735: werd-android-debug-apk, 3,546,283 bytes ZIP.
- Extracted app-debug.apk: 3,931,865 bytes; SHA-256 c4c79ecb1611a3b6bd4425c61c431a5a931727bcfbc21753f27925f0059e938b.
- APK archive inspection confirmed both Ihya JS modules and the updated index.html and sw.js are packaged.
- Full evidence is recorded in docs/QA-REPORT.md.

## Not completed

- Physical Android installation and real-device interaction.
- Browser visual/accessibility smoke testing beyond source assertions.
- Offline/cache upgrade and notification delivery after app process death/reboot.
- Independent scholarly review and complete source-edition verification.
- Production signing and release packaging.
- Merge into main.

## Acceptance gates

1. CI and Android Debug build passed for the tested code head.
2. Inspect the generated APK artifact and confirm Ihya assets: completed.
3. Test navigation, RTL, persistence, import/export, restart, offline cache upgrade and notifications on a physical device: pending.
4. Independently review source transcription, context and references: pending.
5. Keep PR #5 in draft until the remaining gates are completed.

## Evidence policy

A passing Node test suite is not a device test. A successful Gradle build is not a physical installation. A separate localStorage key is not encryption. A Debug APK is not a production-signed release.
