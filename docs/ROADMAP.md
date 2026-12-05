# Roadmap — WERD 1.5.0+

## Product boundary

The only religious-content source is *Ihya Ulum al-Din*, specifically the available excerpt of “Kitab Tartib al-Awrad fi al-Awqat wa Tafsil Ihya al-Layl”. No outside adhkar catalog or devotional source is to be integrated.

The Muhasabah repository is a visual example only. No feature, content, source code, state model or accountability workflow is to be transferred from it.

## Current Ihya scope

- Seven daytime awrad, four ordinary night awrad, and sleep wird separately.
- Ten repeated phrases with flexible repetition guidance as worded in the source.
- Contextual pre-Fajr routine, not generalized to all morning adhkar.
- Seven night revival ranks as descriptive options, never scores.
- Printed-page and PDF-page references for every content record.

## Next phases

| Phase | Deliverable | Acceptance gate |
|---|---|---|
| A | Full source edition identification | Obtain reliable edition title and publishing metadata; do not infer missing fields |
| B | Complete referenced sections | Obtain the relevant *Ihya* pages for Kitab al-Da'awat and Kitab al-Taharah; no substitute sources |
| C | Scholarly transcription review | Review exact words, context, counts and chronology against page images |
| D | Usability refinement | Improve day/night/sleep navigation, search and font controls without adding devotional material |
| E | Personal utilities | Preserve user-authored awrad, misbahah and session timer without attributing them to the author |
| F | Persistence review | Test save failures, rollback failures, corrupted state, import size and actual dates |
| G | Browser/PWA review | Test RTL rendering, keyboard/screen reader access, offline launch and cache upgrade |
| H | Android review | Build Debug APK, inspect its assets, install on a real device and test reminders/restart |
| I | Stable release | Close all source, data, device and documentation gates before merging or publishing |

## Non-negotiable rules

1. A text match does not prove the accompanying count or time.
2. OCR is only a search aid; accepted text must be checked on page images.
3. Do not complete a cited passage from a different book or from memory.
4. Do not invent fixed clock times for zawal, midnight or other time events.
5. Personal counters and user-entered text never imply religious merit or attribution.
6. Retain legacy state only for non-destructive migration; do not render removed features.
7. Do not claim production readiness from CI or a Debug APK alone.
