# WERD — Implementation Status

**Integration branch:** `integration/ihya-1.5.0`  
**Verified application head:** `96e0a7fb60122f757535f7e6c84cefe018292d8c`  
**Branch head after documentation/checksum updates:** `1f23701f24a3b61466d201a12b147a1cc952f816`  
**Main baseline:** `a4e3f4e748f5b0bd539b16b72c87dabb18c56cf7` (unchanged)  
**Review PR:** https://github.com/abac332211-droid/WERD/pull/5 (open, draft, not merged)  
**Status:** Source verification, PWA package and Android Debug build passed on the verified application head. Real-device and scholarly gates remain open.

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
- **A-10 Timer:** monotonic `performance.now()` for live measurement, nominal one-second checkpoints, and restore-to-paused at the last measured checkpoint. Time while the process is closed is never invented; time since the last successful checkpoint may not be counted if the process stops unexpectedly.
- **A-11 Catalog and Quran:** production catalog validation and tests for group sizes, IDs, references, special Fajr context, future dates and DST-safe calendar math.

## Latest verification evidence

- [Verify/PWA run 47271931008](https://github.com/abac332211-droid/WERD/actions/runs/47271931008): successful on application head `96e0a7f`.
- Node tests: **103 passed, 0 failed**.
- SHA-256 manifest: **37/37 verified** against the exact PR head.
- PWA ZIP: passed archive test and uploaded as Artifact ID `15811112504`.
- Inner PWA ZIP SHA-256: `36233b39b28ae5d72e8059f6c4f11ccbf9c19491ebb1f6e7d6540d3d3951789f`.
- [PWA Artifact](https://github.com/abac332211-droid/WERD/actions/runs/47271931008/artifacts/15811112504).

## Android Debug evidence

- [Android Debug run 47271931061](https://github.com/abac332211-droid/WERD/actions/runs/47271931061) passed on the same application head `96e0a7f`.
- Artifact ID `15810982843`; [download artifact](https://github.com/abac332211-droid/WERD/actions/runs/47271931061/artifacts/15810982843).
- Extracted APK: 3,922,216 bytes; SHA-256 `a091d9dc28d3dc508054b52986e9b6838b6db1bac1a163935919eb3e2b37c269`.
- Artifact ZIP: 3,536,959 bytes; SHA-256 `b3a595f893da2f1beec3838dc6a91223e8d14a5d0c0a30b72fdbf340fd06ad76`.
- Both ZIP integrity checks passed. This is a Debug APK, not a signed production release.

## Remaining field/scientific gates

1. Install on a physical Android device; verify RTL, navigation, persistence, import/export and restart.
2. Test notifications after app closure and device reboot.
3. Test PWA in a real browser: offline start, cache upgrade and restored data.
4. Complete independent scholarly review of wording, counts, contexts and page references.
5. Supply the source pages for Kitab al-Da'awat and Kitab al-Taharah from the same Ihya edition.
6. Verify edition, publisher and editor from the book itself; do not infer missing bibliographic metadata.
7. Produce a signed production build.
8. Add an explicit test that reloads the Ihya UI module after a successful import and compares restored state with persisted bytes.

CI success does not replace physical-device or scholarly review. PR #5 remains draft and must not be merged yet.
