# WERD — Implementation Status

**Status:** INTEGRATION_1.5.0_CANDIDATE — CI PENDING  
**Main baseline:** WERD 1.3.0  
**Integration branch:** integration/ihya-1.5.0  
**Integration base:** PR #4 head ef87c426e84f2ef177abf026863473188cd2ee8f  
**Source feature:** PR #3 feature/ihya-awrad-foundation (selective port; not a branch merge)

## Integrated scope

- Retains the latest PR #4 v1.4.1 personal awrad, misbahah, session timer, state schema v4 and existing regression suite.
- Adds the standalone Ihya domain and UI modules with source citations, seven daytime awrad, four night awrad, an independent sleep wird, ten repeated phrases, the contextual pre-Fajr routine, and seven descriptive night-revival ranks.
- Keeps the old 32-card collection under the explicit name «مكتبة الأذكار السابقة» and keeps its attribution separate from the Ihya content.
- Keeps Ihya progress under its own localStorage key: wird.ihya-awrad.progress.v1; this is a separate key, not encryption or a separate physical storage device.
- Adds transactional candidate updates, exact write/read-back verification, rollback attempts, calendar-date validation, a 512 KiB import limit and dedicated regression tests.
- Adds Ihya files to HTML load order, Service Worker app shell, Android asset copies and PWA packaging.
- Updates package version and PWA cache name to 1.5.0.

## Verification state

- Existing PR #4 CI results prove the prior 1.4.1 base only; they do not prove this 1.5.0 candidate.
- New verification and Android build runs for this branch are pending.
- The test suite includes the existing integration regression tests plus the new tests/ihya-awrad-ui.test.cjs transactional tests.

## Not completed

- New GitHub Actions verification and Android build for the final branch head.
- Physical Android installation and real-device interaction.
- Browser visual/accessibility smoke testing.
- Notification delivery testing after app process death/reboot and under battery restrictions.
- Independent scholarly review of all devotional content and full source-edition verification.
- Production signing and release packaging.
- Merge into main.

## Acceptance gates

1. All current-head CI jobs pass, including syntax checks, regression tests, PWA packaging and Android Debug build.
2. Inspect the exact generated APK artifact and ensure Ihya modules are present in packaged web assets.
3. Test navigation, RTL, progress persistence, import/export, app restart, offline cache upgrade and notifications on a physical device.
4. Conduct independent scholarly review of source transcription, context and references.
5. Keep the PR in draft until these checks are complete.

## Evidence policy

A passing Node test suite is not a browser test. A successful Gradle build is not a device test. A separate localStorage key is not encryption. A Debug APK is not a production-signed release.
