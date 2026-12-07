'use strict';

// Keep this probe isolated from the app's normal auto-bootstrap dialog.
// The real vault factory is created explicitly by the browser probe.
window.WirdVault = Object.freeze({});
