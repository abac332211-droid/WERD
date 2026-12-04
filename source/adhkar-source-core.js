(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WirdAdhkarSourceCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DEFAULT_SOURCE = 'haddad';
  const SOURCES = Object.freeze({
    haddad: Object.freeze({
      id: 'haddad',
      title: 'الورد اللطيف للإمام عبد الله بن علوي الحداد',
      summary: 'ورد مختصر للصباح والمساء، يجمع آيات وأدعية وأذكارًا مرتبة في صيغة واحدة.',
      morningUrl: 'https://www.mashraba.org/read/wird-latif',
      eveningUrl: 'https://www.mashraba.org/read/wird-latif',
      bookUrl: 'https://www.awrad.online/522/%D8%A7%D9%84%D9%88%D8%B1%D8%AF-%D8%A7%D9%84%D9%84%D8%B7%D9%8A%D9%81-%D9%84%D9%84%D8%A7%D9%85%D8%A7%D9%85-%D8%A7%D9%84%D8%AD%D8%AF%D8%A7%D8%AF/',
      bookLabel: 'فتح نص الورد اللطيف',
      note: 'هذا رابط تفريغ إلكتروني يصرّح ناشره بأن العربية نُقلت من صور طبعة حديثة، وأنه لم يراجع مخطوطًا. لذلك لا نثبت ألفاظه أو أعداده داخل التطبيق قبل مقابلة طبعة محددة.'
    }),
    nawawi: Object.freeze({
      id: 'nawawi',
      title: 'كتاب الأذكار للإمام يحيى بن شرف النووي',
      summary: 'باب ما يقال عند الصباح وعند المساء من كتاب الأذكار.',
      morningUrl: 'https://d1.islamhouse.com/data/ar/ih_books/single_01/ar_AnNawawia_Supplications.pdf#page=176',
      eveningUrl: 'https://d1.islamhouse.com/data/ar/ih_books/single_01/ar_AnNawawia_Supplications.pdf#page=176',
      bookUrl: 'https://islamhouse.com/ar/books/2431/',
      bookLabel: 'صفحة الكتاب وبيانات الطبعة',
      note: 'صفحة IslamHouse تعرّف بالكتاب للإمام النووي، وتعرض المراجع والناشر وفهرس باب أذكار الصباح والمساء. رابط PDF يفتح عند الصفحة المطبوعة 176؛ تبقى مقابلة النص على طبعة يعتمدها المشروع مطلوبة قبل تضمينه داخل التطبيق.'
    })
  });
  function isSourceId(value) {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SOURCES, value);
  }
  function getSource(value) {
    return SOURCES[isSourceId(value) ? value : DEFAULT_SOURCE];
  }
  function getReminder(kind, sourceId) {
    const source = getSource(sourceId);
    const morning = kind === 'morning';
    return Object.freeze({
      title: morning ? 'حان وقت أذكار الصباح' : 'حان وقت أذكار المساء',
      body: 'مرجعك المختار: ' + source.title + '. افتح قسم الأذكار في وِرد.'
    });
  }
  return Object.freeze({ DEFAULT_SOURCE, SOURCES, isSourceId, getSource, getReminder });
});
