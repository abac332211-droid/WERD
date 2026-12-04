# WERD — Implementation Status

**Integration branch:** `integration/ihya-1.5.0`  
**Current head:** `96e0a7fb60122f757535f7e6c84cefe018292d8c`  
**Main baseline:** `a4e3f4e748f5b0bd539b16b72c87dabb18c56cf7` (unchanged)  
**Review PR:** https://github.com/abac332211-droid/WERD/pull/5 (open, draft, not merged)  
**Status:** Source verification and PWA packaging passed on current head. Android Debug passed on the immediately preceding head; current-head Android run was still in progress at report time. Physical-device and scholarly gates remain open.

## Fixes from the comprehensive audit

- **A-01 Quran plan:** unchanged page/day values are a no-op; they do not write, reset logs or change plan start. Actual plan changes require confirmation.
- **A-02 State store:** exact raw main/backup rollback read-back, explicit rollback status, session write lock when restore cannot be proved, and an explicit recovery method. Mock storage covers write/read faults and absent keys.
- **A-03 Ihya backup size:** unified 8 MiB import/export maximum, checked against actual final Blob size; no silent truncation. Automated round-trip tests include 731 and 10,000 daily records.
- **A-04 Ihya import:** explicit replacement confirmation, separately stored verified pre-import snapshot, post-write verification and a visible undo action. The undo transaction is tested; a dedicated module-reload test remains to be added.
- **A-05 Empty/corrupt storage:** missing key is first run; empty string and malformed JSON are corruption and block writes/exports.
- **A-06 Completion dates:** future completion records rejected for Quran and Ihya; future Quran plan start is still permitted. Calendar-day calculations use date ordinals and are tested across time zones and DST transitions.
- **A-07 Save messages:** Quran UI reports success only after store verification; failure re-renders the persisted state and does not show a success toast.
- **A-08 Service worker:** required and optional App Shell assets split; required failure prevents install and retains the old cache. The automated test simulates failures; real-browser verification remains pending.
- **A-09 PWA workflow:** moved to root `.github/workflows/verify-pwa.yml`; installs/verifies from `source`, builds the browser bridge, creates and validates a ZIP and uploads an artifact.
- **A-10 Timer:** monotonic `performance.now()` for live measurement, one-second nominal checkpoints, and restore-to-paused at the last measured checkpoint. Time while the process is closed is never invented; a delayed or missed checkpoint interval may not be counted.
- **A-11 Catalog and Quran:** production catalog validation and tests for group sizes, IDs, references, special Fajr context, future dates and DST-safe calendar math.

## Latest CI evidence

- [Verify/PWA run 47271931008](https://github.com/abac332211-droid/WERD/actions/runs/47271931008): successful on current head.
- Node tests: **103 passed, 0 failed**.
- SHA-256 manifest: **37/37 verified** against exact PR head.
- PWA ZIP: successfully validated and uploaded as Artifact ID `15811112504`.
- [PWA Artifact](https://github.com/abac332211-droid/WERD/actions/runs/47271931008/artifacts/15811112504).

## Android evidence and limitation

- [Android Debug run 47271712309](https://github.com/abac332211-droid/WERD/actions/runs/47271712309) passed on prior head `ecda223068f846f678b32938d1fca0e6a4bd5084`.
- Artifact ID `15811337169`; APK size 3,922,150 bytes; APK SHA-256 `2e216b5af10420a46f39fdebfe1bff20e8ff737d6fadfc0995f0c2aa87d06cfd`.
- The current-head Android workflow was still running when this status was recorded. The prior APK must not be presented as built from current head.
- Debug is not production-signed.

## Remaining field/scientific gates

1. Install current-head APK on a real Android device; verify RTL, navigation, persistence, import/export and restart.
2. Test notifications after app closure and device reboot.
3. Test PWA in a real browser: offline start, cache upgrade and restored data.
4. Complete independent scholarly review of wording, counts, contexts and page references.
5. Supply the source pages for Kitab al-Da'awat and Kitab al-Taharah from the same Ihya edition.
6. Verify edition, publisher and editor from the book itself; do not infer missing bibliographic metadata.
7. Produce a signed production build.
8. Add an explicit test that reloads the Ihya UI module after a successful import and compares the restored state with persisted bytes.

CI success does not replace physical-device or scholarly review. PR #5 remains draft and must not be merged yet.
