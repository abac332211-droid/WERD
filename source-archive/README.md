# Source archive transfer

The complete 1.3.0 project archive is not yet committed here.

Expected archive:
- File: `wird-1.3.0-project.zip`
- SHA-256: `8fe6d67a957a3b9524cbbcbcbccebc15de1c9b7e4aaed41d9800582dccf4d1f5`
- Encoding for transfer: Base64, split into numbered parts, concatenated in lexical order.

Do not extract or publish any part until all expected parts are present and the archive hash matches. The restore script must fail closed on missing parts or a hash mismatch.
