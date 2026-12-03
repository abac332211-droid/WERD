# WERD — Implementation Status

**Integration branch:** `integration/ihya-1.5.0`  
**Review PR:** https://github.com/abac332211-droid/WERD/pull/5 (draft)  
**Integration base:** 1.4.1 commit `ef87c426e84f2ef177abf026863473188cd2ee8f`  
**Status:** نطاق المحتوى والواجهة أعيد ضبطه إلى الإحياء وحده؛ تحقق CI وبناء Android على الرأس الجديد قيد الإعادة.

## Scope of 1.5.0

- «إحياء علوم الدين» هو المرجع التعبدي الوحيد المعروض.
- واجهة الإحياء تعرض 7 أوراد نهارية و4 ليلية وورد نوم مستقلًا.
- الكلمات العشر للذكر المكرر وإرشاد التكرار المرن، مع عدادات شخصية لا تفرض هدفًا.
- روتين ما قبل إقامة فريضة الصبح في سياقه المحدد.
- مراتب إحياء الليل السبع بوصفها أوصافًا لا نقاطًا.
- إحالات الصفحات المطبوعة وأرقام صفحات PDF في سجل المحتوى.

## Retained utilities from 1.4.1

- Personal user-authored awrad, manual misbahah, history and archive.
- Neutral session timer.
- Quran reading progress tracker.

These are tools, not imported religious content. User-entered personal awrad are not attributed to the book.

## Removed from active app

- Legacy external adhkar library and its screen.
- Self-accountability screen, event handlers and `muhasabah-core.js`.
- Runtime references to the previous content catalog.

The old `favorites`, `dailyCounts`, and `muhasabah` state fields remain accepted only to read and migrate existing user backups without silently deleting data. Legacy tab IDs normalize to `today`; they do not map to active screens.

## Ihya progress safety

- Separate key: `wird.ihya-awrad.progress.v1`.
- Candidate-state validation and write/read-back verification before memory commit.
- Rollback to previous raw storage on failure.
- If old data cannot be read, or rollback cannot be verified, further writes/imports are blocked to avoid overwriting untrusted data.
- Import limit 512 KiB and actual Gregorian date validation.

## Pending verification gates

1. Re-run source CI and all regression tests on the current branch head.
2. Rebuild Android Debug APK and confirm no legacy modules or screens are packaged.
3. Inspect PWA offline cache and browser UI after update.
4. Install APK on a physical Android device and test navigation, storage, import/export, restart and reminders.
5. Complete scholarly transcription review and obtain cited pages missing from the excerpt where needed.
6. Keep PR #5 in draft; do not merge into `main` until gates are closed.

A passing test suite is not a device test. A successful Gradle build is not a physical installation. A separate localStorage key is not encryption.
