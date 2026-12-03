# QA Report — WERD 1.5.0 integration

**Branch:** `integration/ihya-1.5.0`  
**PR:** #5 draft  
**Status:** scope refactor in progress; previous CI evidence is historical and does not validate the current commit.

## Scope change requiring fresh verification

The earlier integration candidate had a live external adhkar library and a self-accountability screen. The current branch removes both from the active interface and runtime:
- external adhkar list and UI removed;
- self-accountability UI and module removed;
- legacy state records retained only for non-destructive migration;
- personal awrad, misbahah and session timer retained as neutral user tools;
- reminders now route to the Ihya section.

## Required reruns

| Check | Status |
|---|---|
| Node syntax checks | Pending current commit |
| Regression tests, including legacy-state retention | Pending current commit |
| Ihya localStorage failure/rollback/corrupt-state tests | Pending current commit |
| Android Gradle Debug build | Pending current commit |
| APK contents inspection (no legacy modules/screens) | Pending current build |
| PWA offline/cache verification | Pending |
| Physical Android installation and user-flow test | Pending |
| Independent scholarly review | Pending |

## Evidence policy

Do not copy the earlier candidate’s passing test counts, APK hash or artifact identifiers into this report as evidence for this scope-refactored branch. After the current workflows complete, record exact commit, run IDs, test totals, artifact ID, APK hash and packaged asset list here.

A successful build is not a device test. A Debug APK is not a production-signed release.
