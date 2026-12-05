/* Wird reminder core — platform-neutral schedule construction and orchestration. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WirdReminderCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MORNING_ID = 8101;
  const EVENING_ID = 8102;
  const TEST_ID = 8199;
  const CHANNEL_ID = 'wird-reminders-v2';
  const MANAGED_IDS = Object.freeze([MORNING_ID, EVENING_ID]);

  function parseTime(value) {
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
    const [hour, minute] = value.split(':').map(Number);
    return { hour, minute };
  }

  function isWithinReminderWindow(now, value, windowMinutes) {
    const time = parseTime(value);
    const width = windowMinutes === undefined ? 2 : windowMinutes;
    if (!time || !(now instanceof Date) || !Number.isFinite(now.getTime()) ||
        !Number.isSafeInteger(width) || width < 1 || width > 10) return false;
    const scheduled = new Date(now.getFullYear(), now.getMonth(), now.getDate(), time.hour, time.minute, 0, 0);
    const elapsed = now.getTime() - scheduled.getTime();
    return elapsed >= 0 && elapsed < width * 60 * 1000;
  }

  function buildDailyNotifications(settings) {
    if (!settings || settings.enabled !== true) return [];
    const morning = parseTime(settings.morning);
    const evening = parseTime(settings.evening);
    if (!morning || !evening) throw new TypeError('Invalid reminder time');

    return [
      {
        id: MORNING_ID,
        title: 'حان وقت أذكار الصباح',
        body: 'افتح الورد اللطيف واقرأ صيغة الصباح مباشرة في وِرد.',
        schedule: { on: morning, allowWhileIdle: true },
        channelId: CHANNEL_ID,
        extra: { app: 'wird', reminder: 'morning', tab: 'daily-adhkar' }
      },
      {
        id: EVENING_ID,
        title: 'حان وقت أذكار المساء',
        body: 'افتح الورد اللطيف واقرأ صيغة المساء مباشرة في وِرد.',
        schedule: { on: evening, allowWhileIdle: true },
        channelId: CHANNEL_ID,
        extra: { app: 'wird', reminder: 'evening', tab: 'daily-adhkar' }
      }
    ];
  }

  function managedDescriptors() {
    return MANAGED_IDS.map(id => ({ id }));
  }

  async function getGrantedPermission(plugin, requestPermission) {
    if (!plugin || typeof plugin.checkPermissions !== 'function') {
      return { granted: false, state: 'plugin-unavailable' };
    }
    let result = await plugin.checkPermissions();
    if (result && result.display === 'granted') return { granted: true, state: 'granted' };
    if (!requestPermission || typeof plugin.requestPermissions !== 'function') {
      return { granted: false, state: result && result.display ? result.display : 'unknown' };
    }
    result = await plugin.requestPermissions();
    return { granted: !!(result && result.display === 'granted'), state: result && result.display ? result.display : 'unknown' };
  }

  async function readPendingIds(plugin) {
    if (typeof plugin.getPending !== 'function') return null;
    const result = await plugin.getPending();
    const list = result && Array.isArray(result.notifications) ? result.notifications : [];
    return new Set(list.map(item => item && item.id).filter(Number.isInteger));
  }

  async function syncNativeReminders(plugin, settings, options) {
    const opts = options || {};
    if (!plugin) return { ok: false, code: 'plugin-unavailable' };

    if (settings && settings.enabled === true) {
      const permission = await getGrantedPermission(plugin, !!opts.requestPermission);
      if (!permission.granted) return { ok: false, code: 'permission-denied', permission: permission.state };

      if (opts.platform === 'android' && typeof plugin.createChannel === 'function') {
        await plugin.createChannel({
          id: CHANNEL_ID,
          name: 'تذكيرات أذكار الصباح والمساء',
          description: 'تنبيه إلى أذكار الصباح والمساء من المصدر المختار',
          importance: 4,
          visibility: 0,
          vibration: true,
          sound: 'wird_chime.wav'
        });
      }

      const notifications = buildDailyNotifications(settings);
      await plugin.schedule({ notifications });

      const pending = await readPendingIds(plugin);
      if (!pending) return { ok: false, code: 'pending-unavailable', scheduled: notifications.length };
      if (notifications.some(item => !pending.has(item.id))) {
        return { ok: false, code: 'schedule-readback-failed', scheduled: notifications.length };
      }
      return { ok: true, code: 'scheduled', scheduled: notifications.length };
    }

    await plugin.cancel({ notifications: managedDescriptors() });
    const pending = await readPendingIds(plugin);
    if (!pending) return { ok: false, code: 'pending-unavailable' };
    if (MANAGED_IDS.some(id => pending.has(id))) {
      return { ok: false, code: 'cancel-readback-failed' };
    }
    return { ok: true, code: 'cancelled', scheduled: 0 };
  }

  async function scheduleTestNotification(plugin, platform, options) {
    const opts = options || {};
    if (!plugin) return { ok: false, code: 'plugin-unavailable' };
    const permission = await getGrantedPermission(plugin, opts.requestPermission !== false);
    if (!permission.granted) return { ok: false, code: 'permission-denied', permission: permission.state };
    if (platform === 'android' && typeof plugin.createChannel === 'function') {
      await plugin.createChannel({
        id: CHANNEL_ID,
        name: 'تذكيرات أذكار الصباح والمساء',
        description: 'تنبيه إلى أذكار الصباح والمساء من المصدر المختار',
        importance: 4,
        visibility: 0,
        vibration: true,
        sound: 'wird_chime.wav'
      });
    }
    const at = new Date((opts.now ? opts.now() : Date.now()) + 10000);
    await plugin.schedule({ notifications: [{
      id: TEST_ID,
      title: 'إشعار تجريبي من وِرد',
      body: 'نجح إعداد الإشعارات على هذا الجهاز.',
      schedule: { at },
      channelId: CHANNEL_ID,
      extra: { app: 'wird', reminder: 'test', tab: 'settings' }
    }] });
    const pending = await readPendingIds(plugin);
    if (!pending) return { ok: false, code: 'pending-unavailable', at };
    if (!pending.has(TEST_ID)) return { ok: false, code: 'test-readback-failed', at };
    return { ok: true, code: 'test-scheduled', at };
  }

  return Object.freeze({
    MORNING_ID, EVENING_ID, TEST_ID, CHANNEL_ID, MANAGED_IDS,
    parseTime, isWithinReminderWindow, buildDailyNotifications, managedDescriptors,
    syncNativeReminders, scheduleTestNotification
  });
});
