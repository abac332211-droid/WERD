/* Native Capacitor Local Notifications adapter. Safe to load in a normal browser. */
(function (root) {
  'use strict';
  const Core = root.WirdReminderCore;

  function bridge() {
    const value = root.WirdNativeBridge;
    if (!value || value.isNative !== true || !value.LocalNotifications) return null;
    return value;
  }

  let actionHandlerAttached = false;
  let actionHandlerPending = null;

  async function sync(settings, options) {
    const native = bridge();
    if (!native || !Core) return { ok: false, code: 'not-native' };
    return Core.syncNativeReminders(native.LocalNotifications, settings, {
      platform: native.platform,
      requestPermission: !!(options && options.requestPermission)
    });
  }

  async function scheduleTest(options) {
    const native = bridge();
    if (!native || !Core) return { ok: false, code: 'not-native' };
    return Core.scheduleTestNotification(native.LocalNotifications, native.platform, options);
  }

  function isNative() { return !!bridge(); }
  function platform() { const native = bridge(); return native ? native.platform : 'web'; }

  async function attachActionHandler() {
    const native = bridge();
    if (!native || typeof native.LocalNotifications.addListener !== 'function') return false;
    if (actionHandlerAttached) return true;
    if (actionHandlerPending) return actionHandlerPending;
    actionHandlerPending = Promise.resolve()
      .then(() => native.LocalNotifications.addListener('localNotificationActionPerformed', event => {
        const extra = event && event.notification && event.notification.extra;
        if (!extra || extra.app !== 'wird') return;
        root.dispatchEvent(new CustomEvent('wird:native-notification-action', { detail: {
          tab: extra.tab === 'adhkar' ? 'adhkar' : 'settings',
          category: extra.category === 'morning' || extra.category === 'evening' ? extra.category : null,
          reminder: typeof extra.reminder === 'string' ? extra.reminder : ''
        }}));
      }))
      .then(() => { actionHandlerAttached = true; return true; })
      .catch(() => false)
      .finally(() => { actionHandlerPending = null; });
    return actionHandlerPending;
  }

  root.WirdNativeReminders = Object.freeze({ isNative, platform, sync, scheduleTest, attachActionHandler });
})(typeof window !== 'undefined' ? window : globalThis);
