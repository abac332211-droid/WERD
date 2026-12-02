/* Wird self-review and time-wird model v1.
 * A private reflection aid, not a religious verdict, score, or obligation.
 * The 12 slots are a user-adjustable organizational rendering of Ihya',
 * Kitab Tartib al-Awraad fi al-Awqat, printed pp. 464-465.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WirdMuhasabah = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PERIODS = Object.freeze([
    { id: 'dawn-sunrise', phase: 'day', group: 'ورد النهار 1 من 7', title: 'من الفجر إلى طلوع الشمس', hint: 'الفترة الأولى من أوراد النهار', bookPage: 464 },
    { id: 'sunrise-zawal-1', phase: 'day', group: 'ورد النهار 2 من 7', title: 'من طلوع الشمس إلى الزوال — الأول', hint: 'الفترة الثانية من أوراد النهار', bookPage: 464 },
    { id: 'sunrise-zawal-2', phase: 'day', group: 'ورد النهار 3 من 7', title: 'من طلوع الشمس إلى الزوال — الثاني', hint: 'الفترة الثانية من أوراد النهار', bookPage: 464 },
    { id: 'zawal-asr-1', phase: 'day', group: 'ورد النهار 4 من 7', title: 'من الزوال إلى العصر — الأول', hint: 'الفترة الثالثة من أوراد النهار', bookPage: 464 },
    { id: 'zawal-asr-2', phase: 'day', group: 'ورد النهار 5 من 7', title: 'من الزوال إلى العصر — الثاني', hint: 'الفترة الثالثة من أوراد النهار', bookPage: 464 },
    { id: 'asr-maghrib-1', phase: 'day', group: 'ورد النهار 6 من 7', title: 'من العصر إلى المغرب — الأول', hint: 'الفترة الرابعة من أوراد النهار', bookPage: 464 },
    { id: 'asr-maghrib-2', phase: 'day', group: 'ورد النهار 7 من 7', title: 'من العصر إلى المغرب — الثاني', hint: 'الفترة الرابعة من أوراد النهار', bookPage: 464 },
    { id: 'maghrib-sleep-1', phase: 'night', group: 'ورد الليل 1 من 4', title: 'من المغرب إلى النوم — الأول', hint: 'الفترة الأولى من أوراد الليل', bookPage: 464 },
    { id: 'maghrib-sleep-2', phase: 'night', group: 'ورد الليل 2 من 4', title: 'من المغرب إلى النوم — الثاني', hint: 'الفترة الأولى من أوراد الليل', bookPage: 464 },
    { id: 'last-night-1', phase: 'night', group: 'ورد الليل 3 من 4', title: 'من النصف الأخير من الليل إلى الفجر — الأول', hint: 'الفترة الثانية من أوراد الليل', bookPage: 464 },
    { id: 'last-night-2', phase: 'night', group: 'ورد الليل 4 من 4', title: 'من النصف الأخير من الليل إلى الفجر — الثاني', hint: 'الفترة الثانية من أوراد الليل', bookPage: 464 },
    { id: 'sleep-wird', phase: 'sleep', group: 'ورد النوم', title: 'ورد النوم والأذكار عند الاضطجاع', hint: 'ورد مستقل خاص بالنوم', bookPage: 464 }
  ]);

  const LIMBS = Object.freeze([
    { id: 'العين', title: 'العين', prompt: 'حفظ البصر', group: 'الجوارح' },
    { id: 'الأذن', title: 'الأذن', prompt: 'حفظ السمع', group: 'الجوارح' },
    { id: 'اللسان', title: 'اللسان', prompt: 'حفظ اللسان', group: 'الجوارح' },
    { id: 'البطن', title: 'البطن', prompt: 'تحرّي الحلال', group: 'الجوارح' },
    { id: 'الفرج', title: 'الفرج', prompt: 'العفة والحفظ', group: 'الجوارح' },
    { id: 'اليد', title: 'اليد', prompt: 'استعمال اليد فيما ينفع', group: 'الجوارح' },
    { id: 'الرجل', title: 'الرجل', prompt: 'السعي إلى الخير', group: 'الجوارح' },
    { id: 'القلب', title: 'القلب', prompt: 'مراقبة الخواطر والنية', group: 'الباطن' }
  ]);

  const HOUR_STATES = Object.freeze([
    { id: 'worship', label: 'طاعة أو عمل نافع', short: 'طاعة' },
    { id: 'repair', label: 'أمر يحتاج إصلاحًا', short: 'إصلاح' },
    { id: 'permissible', label: 'مباح أو راحة', short: 'مباح' }
  ]);

  function defaultDay() {
    return {
      intention: '', limbs: [], vigilanceNotes: [], hours: new Array(24).fill(null),
      ledgers: { why: '', how: '', forWhom: '' }, correctionPlan: '', reflection: '',
      completedPeriods: [], commitments: []
    };
  }

  function cycleHour(value) {
    if (value === null || value === undefined) return 'worship';
    if (value === 'worship') return 'repair';
    if (value === 'repair') return 'permissible';
    return null;
  }

  function summarizeDay(day) {
    const item = day || defaultDay();
    const hours = Array.isArray(item.hours) ? item.hours : [];
    const counts = { worship: 0, repair: 0, permissible: 0, unclassified: 0 };
    for (let i = 0; i < 24; i++) {
      const value = hours[i];
      if (Object.prototype.hasOwnProperty.call(counts, value)) counts[value]++;
      else counts.unclassified++;
    }
    const commitments = Array.isArray(item.commitments) ? item.commitments : [];
    return Object.freeze({
      completedPeriods: Array.isArray(item.completedPeriods) ? item.completedPeriods.length : 0,
      totalPeriods: PERIODS.length,
      periodKinds: Object.freeze({
        day: PERIODS.filter(x => x.phase === 'day' && (item.completedPeriods || []).includes(x.id)).length,
        night: PERIODS.filter(x => x.phase === 'night' && (item.completedPeriods || []).includes(x.id)).length,
        sleep: PERIODS.filter(x => x.phase === 'sleep' && (item.completedPeriods || []).includes(x.id)).length
      }),
      hours: Object.freeze(counts),
      commitmentsDone: commitments.filter(x => x && x.done === true).length,
      commitmentsTotal: commitments.length,
      vigilanceNotes: Array.isArray(item.vigilanceNotes) ? item.vigilanceNotes.length : 0
    });
  }

  return Object.freeze({ PERIODS, LIMBS, HOUR_STATES, defaultDay, cycleHour, summarizeDay });
});
