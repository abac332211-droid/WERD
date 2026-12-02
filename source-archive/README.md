# Source archive

The complete WERD 1.3.0 project archive is committed at the repository root as `wird-1.3.0-project.zip`.

- SHA-256: `8fe6d67a957a3b9524cbbcbcbccebc15de1c9b7e4aaed41d9800582dccf4d1f5`
- The archive contains 32 files, including the application source, regression tests, documentation, PWA assets, Android notification resources, and CI workflows.
- `scripts/restore-source.sh` verifies the external archive hash, checks ZIP integrity, extracts to `source/`, then verifies every entry in `source/SHA256SUMS.txt`.

Do not treat the archive as a verified source checkout until the restore script and source verification workflow have completed successfully.
