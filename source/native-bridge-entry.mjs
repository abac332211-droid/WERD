import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { argon2id } from 'hash-wasm';

// Bundled only for PWA/Android release artifacts. The web app deliberately
// calls the native API only when Capacitor reports a native platform.
window.WirdNativeBridge = Object.freeze({
  isNative: Capacitor.isNativePlatform(),
  platform: Capacitor.getPlatform(),
  LocalNotifications,
  argon2id
});
