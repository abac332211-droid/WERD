/* Ihya awrad catalog.
 * Content source: Ihya' 'Ulum al-Din, Kitab Tartib al-Awrad fi al-Awqat wa Tafsil Ihya' al-Layl.
 * This module contains source-verified structure and transcribed phrases only.
 * OCR drafts are never exposed from this module.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.IhyaAwradCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SOURCE = Object.freeze({
    book: 'إحياء علوم الدين',
    section: 'كتاب ترتيب الأوراد في الأوقات وتفصيل إحياء الليل',
    file: 'إحياء علوم الدين_2-455-579.pdf',
    excerptPrintedPages: Object.freeze([455, 579]),
    pdfPageCount: 125,
    printedPageOffset: 454,
    pdfDistribution: 'not-included-pending-rights-verification',
    editionMetadata: 'بيانات الطبعة والناشر والمحقق غير مثبتة في بيانات ملف PDF المرفوع.',
    contentRule: 'لا يُنسب محتوى تعبدي إلى هذا المقتطف إلا مع موضعه في الإحياء ومراجعته على صورة الصفحة.'
  });

  function ref(printedPages, pdfPages, note) {
    return Object.freeze({
      printedPages: Object.freeze(printedPages.slice()),
      pdfPages: Object.freeze(pdfPages.slice()),
      note: note || ''
    });
  }

  const DAY_WIRDS = Object.freeze([
    Object.freeze({
      id: 'day-dawn-to-sunrise',
      order: 1,
      title: 'من طلوع الصبح إلى طلوع الشمس',
      startEvent: 'طلوع الصبح',
      endEvent: 'طلوع الشمس',
      summary: 'الاستيقاظ والذكر والطهارة وسنة الفجر والفريضة، ثم الجلوس للذكر إلى الشروق.',
      practices: Object.freeze([
        'أدعية الاستيقاظ التي أحال فيها المؤلف إلى كتاب الدعوات.',
        'الوضوء وسنن الطهارة، مع إحالة المؤلف إلى كتاب الطهارة.',
        'ركعتا سنة الصبح، ثم الفريضة.',
        'الجلوس بعد الفريضة إلى طلوع الشمس.',
        'أربعة أنواع بعد الصلاة: الدعاء، والذكر المكرر، وقراءة القرآن، والتفكر.'
      ]),
      citation: ref([465, 474], [11, 20],
        'عنوان «بيان أوراد النهار» في ص465 زيادة من اللجنة العلمية بحسب الحاشية.')
    }),
    Object.freeze({
      id: 'day-sunrise-to-dhuha',
      order: 2,
      title: 'من طلوع الشمس إلى ضحوة النهار',
      startEvent: 'طلوع الشمس',
      endEvent: 'ضحوة النهار',
      endDefinition: 'منتصف ما بين طلوع الشمس والزوال.',
      approximateDuration: 'نحو ثلاث ساعات من النهار إذا فُرض النهار اثنتي عشرة ساعة، كما في النص.',
      summary: 'يتحدث هذا الورد عن صلاة الضحى وما يتصل بارتفاع الشمس وسعة الوقت.',
      practices: Object.freeze([
        'ركعتا الإشراق في أول وقت الإذن بالصلاة.',
        'زيادة صلاة الضحى بحسب ارتفاع الشمس وسعة الوقت كما وصف المؤلف.'
      ]),
      citation: ref([485, 486], [31, 32])
    }),
    Object.freeze({
      id: 'day-dhuha-to-zawal',
      order: 3,
      title: 'من ضحوة النهار إلى الزوال',
      startEvent: 'ضحوة النهار',
      endEvent: 'الزوال',
      summary: 'فترة تتسع لأعمال المعاش والكسب وتدبير الحاجات، وتتغير باختلاف أحوال الشخص.',
      practices: Object.freeze([
        'الكسب وتدبير المعاش وقضاء الحاجات لمن كانت هذه حاله.',
        'لا يعرضها المؤلف بوصفها فترة ذكر متواصل لكل الناس.'
      ]),
      citation: ref([487, 489], [33, 35])
    }),
    Object.freeze({
      id: 'day-zawal-to-dhuhr-end',
      order: 4,
      title: 'ما بين الزوال إلى الفراغ من صلاة الظهر وراتبته',
      startEvent: 'الزوال',
      endEvent: 'الفراغ من صلاة الظهر وراتبته',
      summary: 'وصفه المؤلف بأنه أقصر أوراد النهار وأفضلها.',
      practices: Object.freeze([
        'التهيؤ قبل الزوال والتوجه إلى الصلاة.',
        'الصلاة وما يتصل بها وفق وصف المؤلف في هذا الموضع.'
      ]),
      citation: ref([490, 491], [36, 37])
    }),
    Object.freeze({
      id: 'day-after-dhuhr-to-asr',
      order: 5,
      title: 'ما بعد الظهر إلى العصر',
      startEvent: 'بعد صلاة الظهر',
      endEvent: 'دخول العصر',
      summary: 'ذكر وصلاة واعتكاف وانتظار للصلاة، مع فسحة لقضاء حاجات اليوم.',
      practices: Object.freeze([
        'ما ذكره المؤلف من النوافل بعد الظهر.',
        'الاعتكاف والذكر وانتظار الصلاة، أو قضاء الحاجات.'
      ]),
      citation: ref([492, 493], [38, 39])
    }),
    Object.freeze({
      id: 'day-asr-to-yellowing',
      order: 6,
      title: 'إذا دخل وقت العصر',
      startEvent: 'دخول وقت العصر',
      endEvent: 'اصفرار الشمس',
      summary: 'الصلاة والذكر والقراءة والدعاء والتفكر حتى اصفرار الشمس.',
      practices: Object.freeze([
        'أربع ركعات بين الأذان والإقامة كما ورد في وصف هذا الورد.',
        'صلاة الفريضة.',
        'الأقسام الأربعة المذكورة في الورد الأول: الدعاء والذكر والقراءة والتفكر.'
      ]),
      citation: ref([494, 495], [40, 41])
    }),
    Object.freeze({
      id: 'day-yellowing-to-sunset',
      order: 7,
      title: 'إذا اصفرت الشمس',
      startEvent: 'اصفرار الشمس',
      endEvent: 'غروب الشمس',
      summary: 'الذكر والاستغفار والتسبيح إلى الغروب، وعند الغروب تنتهي أوراد النهار.',
      practices: Object.freeze([
        'القراءة التي ذكرها المؤلف قبل الغروب.',
        'الاستغفار والذكر والتسبيح.',
        'الدعاء عند سماع أذان المغرب.'
      ]),
      citation: ref([496, 497], [42, 43])
    })
  ]);

  // The introduction counts four ordinary night awrad plus a distinct sleep wird.
  // The detailed sequence calls the sleep section "الورد الثالث", then labels the
  // later portions "الورد الرابع" and "الورد الخامس". Keep the sleep routine distinct.
  const NIGHT_WIRDS = Object.freeze([
    Object.freeze({
      id: 'night-sunset-to-twilight',
      groupOrder: 1,
      title: 'من غروب الشمس إلى غيبوبة الشفق',
      startEvent: 'غروب الشمس',
      endEvent: 'غيبوبة الشفق / دخول وقت العشاء الأخيرة',
      summary: 'صلاة المغرب وإحياء ما بين العشاءين.',
      citation: ref([498, 499], [44, 45])
    }),
    Object.freeze({
      id: 'night-isha-to-bedtime',
      groupOrder: 2,
      title: 'من دخول وقت العشاء الأخيرة إلى حد نوم الناس',
      startEvent: 'دخول وقت العشاء الأخيرة',
      endEvent: 'وقت نوم الناس',
      summary: 'صلاة العشاء وما يتصل بها من قراءة وقيام ووتر بحسب عادة الشخص.',
      citation: ref([499, 502], [45, 48])
    }),
    Object.freeze({
      id: 'night-after-midpoint-to-last-sixth',
      groupOrder: 3,
      title: 'من مضي النصف الأول من الليل إلى بقاء سدس الليل',
      startEvent: 'مضي النصف الأول من الليل',
      endEvent: 'بقاء سدس الليل',
      detailedBookLabel: 'الورد الرابع',
      summary: 'القيام في جوف الليل والتهجد والذكر والدعاء.',
      citation: ref([514, 518], [60, 64])
    }),
    Object.freeze({
      id: 'night-last-sixth-to-fajr',
      groupOrder: 4,
      title: 'السدس الأخير من الليل إلى طلوع الفجر',
      startEvent: 'بقاء السدس الأخير من الليل',
      endEvent: 'طلوع الفجر',
      detailedBookLabel: 'الورد الخامس',
      summary: 'وقت السحر؛ يذكر المؤلف الاستغفار والقيام والسحور عند خوف طلوع الفجر.',
      citation: ref([519, 520], [65, 66])
    })
  ]);

  const SLEEP_WIRD = Object.freeze({
    id: 'sleep-wird',
    title: 'ورد النوم',
    detailedBookLabel: 'الورد الثالث: النوم',
    startEvent: 'عند إرادة النوم',
    endEvent: 'الاستيقاظ',
    summary: 'ورد خاص بالأذكار والأدعية وآداب النوم والتهيؤ للاستيقاظ والقيام.',
    citation: ref([504, 513], [50, 59],
      'المقدمة في ص464 تسميه الورد الخامس المستقل؛ والتفصيل الزمني يسميه الورد الثالث.')
  });

  const NIGHT_REVIVAL_RANKS = Object.freeze([
    Object.freeze({
      id: 'night-rank-1', rank: 1, title: 'إحياء كل الليل',
      summary: 'مرتبة خاصة بمن تفرغوا للعبادة وصار قيام الليل لهم حياة القلوب.',
      citation: ref([568], [114])
    }),
    Object.freeze({
      id: 'night-rank-2', rank: 2, title: 'قيام نصف الليل',
      summary: 'ينام الثلث الأول والسدس الأخير ليقع القيام في وسط الليل.',
      citation: ref([569], [115])
    }),
    Object.freeze({
      id: 'night-rank-3', rank: 3, title: 'قيام ثلث الليل',
      summary: 'يذكر النص نوم النصف الأول والسدس الأخير.',
      citation: ref([569], [115])
    }),
    Object.freeze({
      id: 'night-rank-4', rank: 4, title: 'قيام سدس الليل أو خمسه',
      summary: 'ويذكر أن أفضله أن يكون في النصف الأخير وقبل السدس الأخير.',
      citation: ref([570], [116])
    }),
    Object.freeze({
      id: 'night-rank-5', rank: 5, title: 'ألا يراعي التقدير',
      summary: 'يقوم إذا انتبه، ويرجع إلى النوم إذا غلبه، بلا التزام مقدار ثابت.',
      citation: ref([571], [117])
    }),
    Object.freeze({
      id: 'night-rank-6', rank: 6, title: 'أقل القيام',
      summary: 'مقدار أربع ركعات أو ركعتين؛ فإن تعذرت الطهارة جلس مستقبل القبلة مشتغلًا بالذكر والدعاء.',
      citation: ref([573], [119])
    }),
    Object.freeze({
      id: 'night-rank-7', rank: 7, title: 'إحياء طرفي الليل',
      summary: 'إذا تعذر القيام في وسط الليل، فلا يهمل إحياء ما بين العشاءين والورد بعد العشاء، ثم يقوم قبل الصبح وقت السحر، ويقوم بطرفي الليل.',
      citation: ref([573], [119])
    })
  ]);

  const REPEATED_WORDS = Object.freeze([
    'لا إله إلا الله وحده لا شريك له، له الملك وله الحمد، يحيي ويميت، وهو حي لا يموت، بيده الخير، وهو على كل شيء قدير',
    'سبحان الله، والحمد لله، ولا إله إلا الله، والله أكبر، ولا حول ولا قوة إلا بالله العلي العظيم',
    'سبوح قدوس رب الملائكة والروح',
    'سبحان الله العظيم وبحمده',
    'أستغفر الله الذي لا إله إلا هو الحي القيوم وأسأله التوبة',
    'اللهم لا مانع لما أعطيت، ولا معطي لما منعت، ولا ينفع ذا الجد منك الجد',
    'لا إله إلا الله الملك الحق المبين',
    'باسم الله الذي لا يضر مع اسمه شيء في الأرض ولا في السماء وهو السميع العليم',
    'اللهم صل على محمد عبدك ونبيك ورسولك النبي الأمي وعلى آل محمد',
    'أعوذ بالله السميع العليم من الشيطان الرجيم، اللهم إني أعوذ بك من همزات الشياطين وأعوذ بك رب أن يحضرون'
  ].map((text, index) => Object.freeze({
    id: 'ihya-repeated-word-' + (index + 1),
    order: index + 1,
    text,
    kind: 'dhikr',
    attribution: 'أورده الغزالي ضمن الكلمات العشر للذكر المكرر في كتاب ترتيب الأوراد.',
    citation: ref([471, 473], [17, 19])
  })));

  const REPETITION_GUIDANCE = Object.freeze({
    minimum: Object.freeze([3, 7]),
    middle: 10,
    upper: Object.freeze([70, 100]),
    tenWordsEachTenTimesTotal: 100,
    guidance: 'يراعي القارئ فراغه وسعة وقته؛ ويذكر المؤلف فضل المداومة على القليل وعدم الانقطاع.',
    citation: ref([471, 474], [17, 20]),
    kind: 'flexible-guidance-not-obligation'
  });

  const FIRST_WIRD_SPECIFIC_ROUTINE = Object.freeze([
    Object.freeze({
      id: 'fajr-before-fard-istighfar',
      text: 'أستغفر الله الذي لا إله إلا هو الحي القيوم وأتوب إليه',
      count: 70,
      context: 'بعد ركعتي سنة الفجر وقبل إقامة الفريضة، بحسب ترتيب هذا الموضع.',
      citation: ref([469], [15])
    }),
    Object.freeze({
      id: 'fajr-before-fard-tasbih',
      text: 'سبحان الله، والحمد لله، ولا إله إلا الله، والله أكبر',
      count: 100,
      context: 'بعد ركعتي سنة الفجر وقبل إقامة الفريضة، بحسب ترتيب هذا الموضع.',
      citation: ref([469], [15])
    })
  ]);

  function getSourceCitation(item) {
    if (!item || !item.citation) return null;
    const c = item.citation;
    return SOURCE.book + '، ' + SOURCE.section +
      '، ص' + c.printedPages.join('–') +
      ' (PDF ' + c.pdfPages.join('–') + ')' +
      (c.note ? '؛ ' + c.note : '');
  }

  function getDayWirds() { return DAY_WIRDS.slice(); }
  function getNightWirds() { return NIGHT_WIRDS.slice(); }
  function getSleepWird() { return SLEEP_WIRD; }
  function getNightRevivalRanks() { return NIGHT_REVIVAL_RANKS.slice(); }
  function getRepeatedWords() { return REPEATED_WORDS.slice(); }
  function getRepetitionGuidance() { return REPETITION_GUIDANCE; }
  function getFirstWirdSpecificRoutine() { return FIRST_WIRD_SPECIFIC_ROUTINE.slice(); }
  function getWirdById(id) {
    return DAY_WIRDS.concat(NIGHT_WIRDS, [SLEEP_WIRD]).find(item => item.id === id) || null;
  }

  function validateCatalog(candidate) {
    // No argument means the actual production catalog. The optional shape is
    // used only to prove that duplicate/missing source data fails validation.
    const data = candidate || {
      daytime: DAY_WIRDS,
      nighttime: NIGHT_WIRDS,
      sleep: SLEEP_WIRD,
      nightRanks: NIGHT_REVIVAL_RANKS,
      repeatedWords: REPEATED_WORDS,
      fajrRoutine: FIRST_WIRD_SPECIFIC_ROUTINE,
      repetitionGuidance: REPETITION_GUIDANCE
    };
    const arraysValid = Array.isArray(data.daytime) && Array.isArray(data.nighttime) &&
      Array.isArray(data.nightRanks) && Array.isArray(data.repeatedWords) &&
      Array.isArray(data.fajrRoutine) && data.sleep && typeof data.sleep === 'object';
    if (!arraysValid) {
      return { valid: false, counts: Object.freeze({}), refsValid: false };
    }

    const allItems = data.daytime.concat(data.nighttime, [data.sleep], data.nightRanks,
      data.repeatedWords, data.fajrRoutine);
    const ids = allItems.map(item => item && item.id);
    const uniqueIds = new Set(ids);
    const refsValid = allItems.every(item =>
      item && item.citation &&
      Array.isArray(item.citation.printedPages) &&
      Array.isArray(item.citation.pdfPages) &&
      item.citation.printedPages.length > 0 &&
      item.citation.pdfPages.length > 0 &&
      item.citation.printedPages.every(page => Number.isInteger(page) &&
        page >= SOURCE.excerptPrintedPages[0] && page <= SOURCE.excerptPrintedPages[1]) &&
      item.citation.pdfPages.every(page => Number.isInteger(page) &&
        page >= 1 && page <= SOURCE.pdfPageCount)
    );
    // The reviewed excerpt uses one fixed offset: printed page 455 is PDF page 1.
    // Validate each pair, not just each page range, so plausible but misaligned citations fail.
    const refsMapped = refsValid && allItems.every(item =>
      item.citation.printedPages.length === item.citation.pdfPages.length &&
      item.citation.printedPages.every((page, index) =>
        item.citation.pdfPages[index] === page - SOURCE.printedPageOffset)
    );
    const ordered = (items, key) => items.every((item, index) => item[key] === index + 1);
    const fajrContextValid = data.fajrRoutine.length === 2 &&
      data.fajrRoutine.every(item => Number.isInteger(item.count) && item.count > 0 &&
        typeof item.context === 'string' && item.context.includes('قبل إقامة الفريضة'));
    const guidance = data.repetitionGuidance;
    const guidanceCitation = guidance && guidance.citation;
    const guidanceCitationValid = !!guidanceCitation &&
      Array.isArray(guidanceCitation.printedPages) &&
      Array.isArray(guidanceCitation.pdfPages) &&
      guidanceCitation.printedPages.length > 0 &&
      guidanceCitation.pdfPages.length > 0 &&
      guidanceCitation.printedPages.every(page => Number.isInteger(page) &&
        page >= SOURCE.excerptPrintedPages[0] && page <= SOURCE.excerptPrintedPages[1]) &&
      guidanceCitation.pdfPages.every(page => Number.isInteger(page) &&
        page >= 1 && page <= SOURCE.pdfPageCount);
    const guidanceValid = !!guidance && guidance.kind === 'flexible-guidance-not-obligation' &&
      Array.isArray(guidance.minimum) && guidance.minimum.length === 2 &&
      guidance.minimum.every(value => Number.isInteger(value) && value > 0) &&
      guidance.middle === 10 && Array.isArray(guidance.upper) &&
      guidance.upper.length === 2 && guidance.upper.every(value => Number.isInteger(value) && value > 0) &&
      guidance.tenWordsEachTenTimesTotal === 100 && guidanceCitationValid;
    const counts = Object.freeze({
      daytime: data.daytime.length,
      nighttimeRegular: data.nighttime.length,
      sleepSpecial: 1,
      nightRevivalRanks: data.nightRanks.length,
      repeatedWords: data.repeatedWords.length,
      fajrBeforeFard: data.fajrRoutine.length
    });
    const idsValid = ids.every(id => typeof id === 'string' && id.length > 0) &&
      ids.length === uniqueIds.size;
    const valid = idsValid && refsValid && refsMapped && ordered(data.daytime, 'order') &&
      ordered(data.nighttime, 'groupOrder') && ordered(data.repeatedWords, 'order') &&
      data.daytime.length === 7 && data.nighttime.length === 4 &&
      data.sleep.id === 'sleep-wird' && data.nightRanks.length === 7 &&
      data.nightRanks.every((item, index) => item.rank === index + 1) &&
      data.repeatedWords.length === 10 && fajrContextValid && guidanceValid;
    return { valid, counts, refsValid, refsMapped, idsValid, fajrContextValid, guidanceValid };
  }

  return Object.freeze({
    SOURCE,
    DAY_WIRDS,
    NIGHT_WIRDS,
    SLEEP_WIRD,
    NIGHT_REVIVAL_RANKS,
    REPEATED_WORDS,
    REPETITION_GUIDANCE,
    FIRST_WIRD_SPECIFIC_ROUTINE,
    getSourceCitation,
    getDayWirds,
    getNightWirds,
    getSleepWird,
    getNightRevivalRanks,
    getRepeatedWords,
    getRepetitionGuidance,
    getFirstWirdSpecificRoutine,
    getWirdById,
    validateCatalog
  });
});
