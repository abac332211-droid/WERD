'use strict';

const STORAGE_KEY = 'wird.app.state.v1';
const SESSION_TIMER_KEY = 'wird.session.timer.v1';
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
};
const defaultState = () => ({
  schemaVersion:4, theme:'light', favorites:[], dailyCounts:{}, personal:[], personalCounts:{}, personalDone:{},
  quran:{pages:604,days:30,start:todayKey(),logs:{}},
  reminders:{enabled:false,morning:'06:00',evening:'17:00',lastSent:{}},
  muhasabah:{days:{}}, activeTab:'today'
});
const unavailableStorage = {
  getItem(){throw new Error('localStorage unavailable');},
  setItem(){throw new Error('localStorage unavailable');},
  removeItem(){throw new Error('localStorage unavailable');}
};
let storageBackend;
try { storageBackend = window.localStorage; } catch (_) { storageBackend = unavailableStorage; }
const stateStore = window.WirdCore.createStore(storageBackend, {keys:{main:STORAGE_KEY}});
const startupState = stateStore.load(defaultState);
let startupBlocked = !!startupState.blocked;
let startupCorrupt = !!startupState.corrupt;
let startupNotice = startupState.notice || '';
let state = startupState.state;
let installPrompt = null;
let toastTimer = null;
let reminderCheck = null;
let nativeReminderStatus = '';
const SessionCore = window.WirdSessionCore;
let sessionTimerNotice = '';
let sessionTimerState = restoreSessionTimer();
let sessionTimerInterval = null;
let awradSelectedDate = todayKey();
let awradFilter = 'all';
let awradShowArchived = false;

function saveState(){
  if(startupBlocked || startupCorrupt || !stateStore.getStatus().persistent){
    showToast('الحفظ متوقف حفاظًا على بيانات الاسترداد؛ احتفظ ببيانات المتصفح ولا تمسحها.');
    return false;
  }
  const result=stateStore.save(state);
  if(!result.ok){
    if(result.state) state=result.state;
    if(result.rolledBack===false || result.blocked){
      startupBlocked=true;
      startupNotice='فشل التحقق من استعادة الحالة السابقة بعد تعذر الحفظ؛ أُوقفت الكتابة في هذه الجلسة حفاظًا على البيانات. احتفظ ببيانات المتصفح ولا تمسحها.';
      renderSettings();
    }
    showToast(result.rolledBack===false
      ? 'تعذّر تأكيد التراجع؛ أُوقفت الكتابة حفاظًا على بياناتك.'
      : 'تعذّر التحقق من الحفظ؛ أُبقيت آخر حالة سليمة.');
    return false;
  }
  state=result.state;
  return true;
}
function escapeHTML(value){
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function showToast(message){
  const el = document.getElementById('toast');
  el.textContent = message; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(()=>el.classList.remove('show'),2300);
}
function dateLabel(){
  return new Intl.DateTimeFormat('ar-YE',{weekday:'long',year:'numeric',month:'long',day:'numeric'}).format(new Date());
}
function render(){
  document.body.classList.toggle('dark',state.theme==='dark');
  renderToday();
  renderQuran();
  renderPersonal();
  renderSessionTimer();
  renderSettings();
  const dateNode=document.getElementById('todayDate');
  if(dateNode)dateNode.textContent=dateLabel();
  switchTab(state.activeTab,false);
}
function switchTab(tab,persist=true){
  const valid=['today','quran','awrad','ihya','settings'];
  if(!valid.includes(tab))tab='today';
  state.activeTab=tab;
  document.querySelectorAll('.view').forEach(view=>view.classList.toggle('active',view.id===`${tab}View`));
  document.querySelectorAll('.nav-item').forEach(button=>{
    const active=button.dataset.tab===tab;
    button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  saveState();
  if(persist){history.replaceState(null,'',`#${tab}`);window.scrollTo({top:0,behavior:'smooth'});}
  if(tab==='ihya'&&window.WirdIhyaAwrad)window.WirdIhyaAwrad.render();
}
function renderToday(){
  const plan=state.quran;
  const goal=Math.ceil(plan.pages/Math.max(1,plan.days));
  const read=plan.logs[todayKey()]||0;
  const quranProgress=document.getElementById('todayQuranProgress');
  if(quranProgress)quranProgress.textContent=`${read} / ${goal}`;
  const personalSummary=WirdAwrad.summarizeDay(
    state.personal,state.personalCounts[todayKey()],state.personalDone[todayKey()]
  );
  const personalCount=document.getElementById('personalCount');
  if(personalCount)personalCount.textContent=`${personalSummary.done} / ${personalSummary.total}`;
  if(window.WirdIhyaAwrad)window.WirdIhyaAwrad.updateDashboard();
}
function renderQuran(){
  const q=state.quran;
  const summary=window.WirdCore.getQuranSummary(q,todayKey());
  const total=summary.total, today=summary.today, elapsed=summary.elapsedDays;
  const daysLeft=Math.max(0,q.days-elapsed); const target=Math.ceil(q.pages/Math.max(1,q.days));
  document.getElementById('quranTotalRead').textContent=total;
  document.getElementById('quranTotalPages').textContent=q.pages;
  document.getElementById('quranOverallBar').style.width=`${Math.min(100,total/Math.max(1,q.pages)*100)}%`;
  document.getElementById('quranRemaining').textContent=Math.max(0,q.pages-total);
  document.getElementById('quranDailyTarget').textContent=target;
  document.getElementById('quranDaysLeft').textContent=daysLeft;
  document.getElementById('quranTodayRead').textContent=today;
  document.getElementById('quranDaysLabel').textContent=`خطة ${q.days} يومًا`;
  document.getElementById('planPages').value=q.pages;
  document.getElementById('planDays').value=q.days;
  document.getElementById('quranCustomPages').value='';
  document.getElementById('planResult').textContent=`هدفك المقترح: ${target} صفحة يوميًا تقريبًا. يمكنك الزيادة أو التقليل حسب وقتك.`;
  document.getElementById('quranTodayMessage').textContent=today>=target?'بلغت هدفك اليومي أو تجاوزته، أحسنت.':`بقي ${Math.max(0,target-today)} صفحة لإكمال هدف اليوم.`;
}
function awradButton(label, className, action, id, extra = {}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  if (action) button.dataset.action = action;
  if (id) button.dataset.id = id;
  for (const [key, value] of Object.entries(extra)) button.dataset[key] = String(value);
  return button;
}

function awradDayMaps(dateKey) {
  return {
    counts: state.personalCounts[dateKey] || {},
    done: state.personalDone[dateKey] || {}
  };
}

function commitAwradChange(mutator, message) {
  const previous = state;
  const next = JSON.parse(JSON.stringify(state));
  mutator(next);
  state = next;
  if (!saveState()) {
    state = previous;
    renderPersonal();
    renderToday();
    return false;
  }
  renderPersonal();
  renderToday();
  if (message) showToast(message);
  return true;
}

function renderPersonal() {
  const active = state.personal.filter(item => item.archived !== true);
  const maps = awradDayMaps(awradSelectedDate);
  const summary = WirdAwrad.summarizeDay(active, maps.counts, maps.done);
  const countEl = document.getElementById('awradCount');
  const summaryEl = document.getElementById('awradDaySummaryText');
  const barEl = document.getElementById('awradDayBar');
  const list = document.getElementById('personalList');
  const dateInput = document.getElementById('awradSelectedDate');
  const drawer = document.getElementById('addWirdDrawer');
  const archiveToggle = document.getElementById('awradArchiveToggle');
  if (!list) return;

  if (dateInput) {
    dateInput.max = todayKey();
    if (dateInput.value !== awradSelectedDate) dateInput.value = awradSelectedDate;
  }
  if (countEl) countEl.textContent = String(summary.total);
  if (summaryEl) {
    const dateText = awradSelectedDate === todayKey()
      ? 'اليوم'
      : new Intl.DateTimeFormat('ar-YE', { year: 'numeric', month: 'long', day: 'numeric' })
          .format(new Date(awradSelectedDate + 'T12:00:00'));
    summaryEl.textContent = summary.total === 0
      ? 'أضف أورادك الشخصية لتبدأ متابعة إنجازك'
      : `أتممت ${summary.done} من ${summary.total} ${dateText}`;
  }
  if (barEl) {
    const percent = summary.total ? Math.round(summary.done / summary.total * 100) : 0;
    barEl.style.width = `${percent}%`;
    barEl.parentElement?.setAttribute('aria-valuenow', String(percent));
  }
  if (drawer && active.length === 0) drawer.open = true;
  if (archiveToggle) {
    const archivedCount = state.personal.filter(item => item.archived === true).length;
    archiveToggle.textContent = awradShowArchived
      ? `العودة إلى أورادي (${active.length})`
      : `الأرشيف (${archivedCount})`;
    archiveToggle.setAttribute('aria-pressed', String(awradShowArchived));
    archiveToggle.disabled = archivedCount === 0 && !awradShowArchived;
  }

  list.replaceChildren();
  const visible = state.personal.filter(item => (item.archived === true) === awradShowArchived);
  const filtered = visible.filter(item => {
    const completed = WirdAwrad.isCompleted(item, maps.counts, maps.done);
    if (awradFilter === 'done') return completed;
    if (awradFilter === 'remaining') return !completed;
    return true;
  });
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = awradShowArchived
      ? 'لا توجد أوراد مؤرشفة.'
      : (active.length === 0
        ? 'لم تضف أورادًا بعد. ابدأ من نموذج «إضافة ورد جديد».'
        : 'لا توجد أوراد ضمن هذا الفلتر.');
    list.appendChild(empty);
    return;
  }

  const kindLabels = { personal: 'شخصي', quran: 'قراءة قرآنية', dua: 'دعاء', dhikr: 'ذكر' };
  for (const raw of filtered) {
    const wird = WirdAwrad.normalizeWird(raw);
    if (!wird) continue;
    const progress = WirdAwrad.getProgress(wird, maps.counts, maps.done);
    const card = document.createElement('article');
    card.className = `personal-card awrad-card${progress.done ? ' is-done' : ''}`;
    card.dataset.wirdId = wird.id;
    card.tabIndex = -1;

    const header = document.createElement('div');
    header.className = 'personal-header';
    const check = awradButton(
      progress.done ? '✓' : '○',
      `wird-check-btn${progress.done ? ' checked' : ''}`,
      'wird-toggle-done',
      wird.id
    );
    check.setAttribute('aria-pressed', String(progress.done));
    check.setAttribute('aria-label', progress.autoDone
      ? `اكتمل عدد ${wird.title}`
      : (progress.manualDone ? `إلغاء التأشير عن ${wird.title}` : `تأشير إتمام ${wird.title}`));
    if (progress.autoDone || wird.archived) check.disabled = true;

    const main = document.createElement('div');
    main.className = 'personal-main';
    const top = document.createElement('div');
    top.className = 'personal-top';
    const title = document.createElement('h3');
    title.textContent = wird.title;
    const kind = document.createElement('span');
    kind.className = 'personal-kind';
    kind.textContent = kindLabels[wird.kind] || 'شخصي';
    top.append(title, kind);
    main.appendChild(top);
    if (wird.text) {
      const description = document.createElement('p');
      description.className = 'awrad-description';
      description.textContent = wird.text;
      main.appendChild(description);
    }

    const meta = document.createElement('div');
    meta.className = 'personal-meta-row';
    if (progress.done) {
      const tag = document.createElement('span');
      tag.className = 'wird-done-tag';
      tag.textContent = progress.autoDone ? '✓ اكتمل العدد' : '✓ تم التأشير يدويًا';
      meta.appendChild(tag);
    } else {
      const detail = document.createElement('span');
      detail.textContent = wird.mode === 'count'
        ? `المتبقي ${progress.remaining.toLocaleString('ar-EG')} · نحو ${progress.remainingBatches.toLocaleString('ar-EG')} دفعة`
        : 'بانتظار التأشير عند الإتمام';
      meta.appendChild(detail);
    }
    main.appendChild(meta);
    header.append(check, main);
    card.appendChild(header);

    if (wird.mode === 'count') {
      const meter = document.createElement('div');
      meter.className = 'wird-meter';
      const labels = document.createElement('div');
      labels.className = 'wird-meter-labels';
      const current = document.createElement('strong');
      current.textContent = `${progress.count.toLocaleString('ar-EG')} / ${progress.target.toLocaleString('ar-EG')}`;
      const percent = document.createElement('span');
      percent.textContent = `${progress.percent}%`;
      labels.append(current, percent);

      const track = document.createElement('div');
      track.className = 'wird-meter-track';
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', `تقدم ${wird.title}`);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', String(progress.target));
      track.setAttribute('aria-valuenow', String(progress.count));
      const fill = document.createElement('span');
      fill.style.width = `${progress.percent}%`;
      track.appendChild(fill);
      meter.append(labels, track);
      card.appendChild(meter);

      const actions = document.createElement('div');
      actions.className = 'misbahah-actions';
      const batch = Math.min(progress.step, progress.remaining);
      const batchLabel = progress.step > 1
        ? `+ ${batch.toLocaleString('ar-EG')} (${batch === progress.step ? 'مسبحة' : 'إتمام'})`
        : '+ 1';
      const plus = awradButton(batchLabel, 'batch-btn', 'wird-delta', wird.id, { delta: batch });
      plus.disabled = progress.done || wird.archived;
      plus.setAttribute('aria-label', `إضافة ${batch} إلى ${wird.title}`);
      actions.appendChild(plus);

      if (progress.step > 1) {
        const one = awradButton('+ 1', 'step-btn', 'wird-delta', wird.id, { delta: 1 });
        one.disabled = progress.done || wird.archived;
        actions.appendChild(one);
      }

      const undo = Math.min(progress.step, progress.count);
      const minus = awradButton(`− ${undo.toLocaleString('ar-EG')}`, 'step-btn', 'wird-delta', wird.id, { delta: -undo });
      minus.disabled = undo === 0 || wird.archived;
      minus.setAttribute('aria-label', `التراجع عن ${undo} من ${wird.title}`);
      actions.appendChild(minus);

      const editCount = awradButton('تعديل العدد', 'reset-btn', 'wird-set-count', wird.id);
      editCount.disabled = wird.archived;
      actions.appendChild(editCount);
      card.appendChild(actions);
    }

    const historyRow = document.createElement('div');
    historyRow.className = 'wird-history-strip';
    const historyLabel = document.createElement('span');
    historyLabel.textContent = 'آخر 7 أيام';
    const dots = document.createElement('div');
    dots.className = 'history-dots';
    dots.setAttribute('aria-label', 'سجل آخر سبعة أيام من الأقدم إلى الأحدث');
    const history = WirdAwrad.getWirdHistory(
      wird, state.personalCounts, state.personalDone, awradSelectedDate, 7
    );
    for (const day of history) {
      const dot = document.createElement('span');
      dot.className = `history-dot ${day.status}`;
      const status = day.status === 'done'
        ? 'مكتمل'
        : (day.status === 'partial' ? `جزئي: ${day.count}` : 'غير مسجل');
      dot.title = `${day.dateKey}: ${status}`;
      dot.setAttribute('aria-label', dot.title);
      dots.appendChild(dot);
    }

    const manage = document.createElement('div');
    manage.className = 'awrad-manage-actions';
    if (wird.archived) {
      manage.append(
        awradButton('استعادة', 'step-btn', 'wird-restore', wird.id),
        awradButton('حذف نهائي', 'delete-btn', 'wird-delete-permanent', wird.id)
      );
    } else {
      manage.append(
        awradButton('تعديل الاسم والوصف', 'step-btn', 'wird-edit', wird.id),
        awradButton('أرشفة', 'delete-btn', 'wird-archive', wird.id)
      );
    }
    historyRow.append(historyLabel, dots, manage);
    card.appendChild(historyRow);
    list.appendChild(card);
  }
}

function handleAwradAction(action, id, deltaValue) {
  const index = state.personal.findIndex(item => item.id === id);
  if (index < 0) return;
  const wird = WirdAwrad.normalizeWird(state.personal[index]);
  if (!wird) return;
  const maps = awradDayMaps(awradSelectedDate);

  if (action === 'wird-delta') {
    if (wird.archived || wird.mode !== 'count') return;
    const delta = Number(deltaValue);
    if (!Number.isSafeInteger(delta) || delta === 0) return;
    if (delta > 0 && WirdAwrad.isCompleted(wird, maps.counts, maps.done)) return;
    const count = WirdAwrad.applyBatchDelta(
      WirdAwrad.getCount(wird, maps.counts), delta, wird.target
    );
    commitAwradChange(next => {
      next.personalCounts[awradSelectedDate] ||= {};
      if (count === 0) delete next.personalCounts[awradSelectedDate][id];
      else next.personalCounts[awradSelectedDate][id] = count;
      if (Object.keys(next.personalCounts[awradSelectedDate]).length === 0) {
        delete next.personalCounts[awradSelectedDate];
      }
    }, count === wird.target ? 'اكتمل العدد المستهدف، تقبّل الله منك.' : 'سُجّلت الدفعة.');
    return;
  }

  if (action === 'wird-toggle-done') {
    if (wird.archived) return;
    const manuallyDone = maps.done[id] === true;
    if (!manuallyDone && wird.mode === 'count' && maps.counts[id] >= wird.target) return;
    commitAwradChange(next => {
      next.personalDone[awradSelectedDate] ||= {};
      if (manuallyDone) delete next.personalDone[awradSelectedDate][id];
      else next.personalDone[awradSelectedDate][id] = true;
      if (Object.keys(next.personalDone[awradSelectedDate]).length === 0) {
        delete next.personalDone[awradSelectedDate];
      }
    }, manuallyDone ? 'أُلغي التأشير اليدوي وبقي العدد كما هو.' : 'سُجّل إتمام الورد يدويًا.');
    return;
  }

  if (action === 'wird-set-count') {
    if (wird.archived || wird.mode !== 'count') return;
    const raw = window.prompt(
      `أدخل عدد «${wird.title}» من 0 إلى ${wird.target}:`,
      String(WirdAwrad.getCount(wird, maps.counts))
    );
    if (raw === null) return;
    const clean = raw.trim();
    if (!/^\d+$/.test(clean)) {
      showToast('أدخل عددًا صحيحًا دون كسور أو رموز.');
      return;
    }
    const count = Number(clean);
    if (!Number.isSafeInteger(count) || count < 0 || count > wird.target) {
      showToast(`العدد يجب أن يكون بين 0 و${wird.target}.`);
      return;
    }
    commitAwradChange(next => {
      next.personalCounts[awradSelectedDate] ||= {};
      if (count === 0) delete next.personalCounts[awradSelectedDate][id];
      else next.personalCounts[awradSelectedDate][id] = count;
      if (Object.keys(next.personalCounts[awradSelectedDate]).length === 0) {
        delete next.personalCounts[awradSelectedDate];
      }
    }, 'تم تعديل العدد وحفظه.');
    return;
  }

  if (action === 'wird-edit') {
    if (wird.archived) return;
    const titleInput = window.prompt('اسم الورد:', wird.title);
    if (titleInput === null) return;
    const title = titleInput.trim();
    if (!title || title.length > 60) {
      showToast('اسم الورد مطلوب وبحد أقصى 60 حرفًا.');
      return;
    }
    const description = window.prompt('النص أو الوصف (يمكن تركه فارغًا):', wird.text);
    if (description === null) return;
    if (description.length > 600) {
      showToast('الوصف يتجاوز 600 حرف.');
      return;
    }
    commitAwradChange(next => {
      next.personal[index].title = title;
      next.personal[index].text = description.trim();
    }, 'تم تحديث الاسم والوصف دون المساس بالسجل.');
    return;
  }

  if (action === 'wird-archive' || action === 'wird-restore') {
    commitAwradChange(next => {
      next.personal[index].archived = action === 'wird-archive';
    }, action === 'wird-archive' ? 'أُرشف الورد مع الاحتفاظ بسجله.' : 'أُعيد الورد إلى القائمة.');
    return;
  }

  if (action === 'wird-delete-permanent') {
    if (!wird.archived || !confirm('سيُحذف هذا الورد نهائيًا مع سجلاته اليومية السابقة. لا يمكن التراجع. هل تتابع؟')) return;
    commitAwradChange(next => {
      next.personal = next.personal.filter(item => item.id !== id);
      for (const field of ['personalCounts', 'personalDone']) {
        for (const dateKey of Object.keys(next[field])) {
          delete next[field][dateKey][id];
          if (Object.keys(next[field][dateKey]).length === 0) delete next[field][dateKey];
        }
      }
    }, 'حُذف الورد وسجله نهائيًا.');
  }
}
function restoreSessionTimer() {
  try {
    const raw = storageBackend.getItem(SESSION_TIMER_KEY);
    if (!raw) return SessionCore.createSession();
    const checked = SessionCore.restoreSession(JSON.parse(raw));
    if (checked.valid) {
      if (checked.recovered) {
        sessionTimerNotice = 'استُعيد المؤقت متوقفًا مؤقتًا عند آخر زمن محفوظ؛ لم نحتسب وقت إغلاق التطبيق أو إعادة تشغيله.';
        if (!persistSessionTimer(checked.session)) {
          sessionTimerNotice += ' تعذّر تثبيت حالة الاستعادة على الجهاز.';
        }
      }
      return checked.session;
    }
    sessionTimerNotice = 'تعذّرت استعادة حالة المؤقت المحفوظة؛ يمكنك بدء جلسة جديدة.';
  } catch (_) { sessionTimerNotice = 'تعذّر الوصول إلى تخزين المؤقت على هذا الجهاز.'; }
  return SessionCore.createSession();
}
function persistSessionTimer(next) {
  const checked = SessionCore.validateSession(next);
  if (!checked.valid) return false;
  const raw = JSON.stringify(checked.session);
  try { storageBackend.setItem(SESSION_TIMER_KEY, raw); return storageBackend.getItem(SESSION_TIMER_KEY) === raw; }
  catch (_) { return false; }
}
function syncSessionTimerTicker() {
  if (sessionTimerState.status === 'running') {
    if (!sessionTimerInterval) sessionTimerInterval = setInterval(() => tickSessionTimer(true), 1000);
  } else if (sessionTimerInterval) { clearInterval(sessionTimerInterval); sessionTimerInterval = null; }
}
function renderSessionTimer(snapshot) {
  const view = snapshot || SessionCore.snapshot(sessionTimerState, SessionCore.now()), current = view.state;
  const runningOrPaused = current.status === 'running' || current.status === 'paused';
  const display = document.getElementById('sessionTimerDisplay'), status = document.getElementById('sessionTimerStatus');
  const start = document.getElementById('sessionTimerStart'), pause = document.getElementById('sessionTimerPause');
  const finish = document.getElementById('sessionTimerFinish'), reset = document.getElementById('sessionTimerReset');
  const duration = document.getElementById('sessionTimerDuration');
  if (!display || !status || !start || !pause || !finish || !reset || !duration) return;
  const showingCountdown = current.mode === 'countdown' && current.status !== 'finished';
  display.textContent = SessionCore.formatTime(showingCountdown ? view.remainingMs : view.elapsedMs);
  display.classList.toggle('is-finished', current.status === 'finished');
  duration.value = String(current.targetSeconds / 60); duration.disabled = current.mode !== 'countdown' || runningOrPaused;
  document.querySelectorAll('[data-session-timer-mode]').forEach(button => {
    button.setAttribute('aria-pressed', button.dataset.sessionTimerMode === current.mode ? 'true' : 'false');
    button.disabled = runningOrPaused;
  });
  start.disabled = current.status === 'running' || current.status === 'finished';
  start.textContent = current.status === 'paused' ? 'استئناف' : 'ابدأ الجلسة';
  pause.disabled = current.status !== 'running';
  finish.disabled = current.status !== 'running' && current.status !== 'paused';
  reset.disabled = current.status === 'idle';
  if (sessionTimerNotice) status.textContent = sessionTimerNotice;
  else if (current.status === 'running') status.textContent = current.mode === 'countdown' ? 'الجلسة جارية؛ يتناقص الوقت المحدد.' : 'الجلسة جارية؛ يُحسب الوقت منذ البدء.';
  else if (current.status === 'paused') status.textContent = 'المؤقت متوقف مؤقتًا. يمكنك استئناف الجلسة.';
  else if (current.status === 'finished') status.textContent = current.mode === 'countdown' && view.remainingMs === 0 ? 'انتهى الوقت المحدد للجلسة.' : 'أُنهِيت الجلسة. يمكنك إعادة الضبط لبدء جلسة أخرى.';
  else status.textContent = 'اختر الوضع المناسب وابدأ متى تهيأت.';
}
function commitSessionTimer(next, notice) {
  const checked = SessionCore.validateSession(next);
  if (!checked.valid) { showToast('تعذّر تحديث المؤقت بسبب حالة غير صالحة.'); return false; }
  if (!persistSessionTimer(checked.session)) {
    sessionTimerNotice = 'تعذّر حفظ المؤقت على هذا الجهاز. تحقق من مساحة التخزين قبل متابعة الجلسة.';
    renderSessionTimer(); return false;
  }
  sessionTimerState = checked.session; sessionTimerNotice = notice || '';
  renderSessionTimer(); syncSessionTimerTicker(); return true;
}
function tickSessionTimer(announce) {
  const tick = SessionCore.now();
  const view = SessionCore.snapshot(sessionTimerState, tick);
  if (view.state.status !== sessionTimerState.status) {
    const wasRunning = sessionTimerState.status === 'running';
    sessionTimerState = view.state;
    const saved = persistSessionTimer(sessionTimerState);
    sessionTimerNotice = saved ? 'انتهى الوقت المحدد للجلسة.' : 'انتهى الوقت، لكن تعذّر حفظ حالة انتهاء المؤقت على الجهاز.';
    if (announce && wasRunning && view.state.mode === 'countdown' && view.remainingMs === 0) showToast('انتهى الوقت المحدد للجلسة.');
    syncSessionTimerTicker();
  } else if (sessionTimerState.status === 'running') {
    const checkpoint = SessionCore.checkpoint(sessionTimerState, tick);
    if (checkpoint) {
      sessionTimerState = checkpoint;
      if (!persistSessionTimer(checkpoint)) {
        sessionTimerNotice = 'تعذّر حفظ آخر نقطة زمنية للمؤقت؛ قد لا يُستعاد الجزء الأخير من الجلسة بعد إغلاق التطبيق.';
      }
    }
  }
  renderSessionTimer(SessionCore.snapshot(sessionTimerState, tick));
}
function startSessionTimer() {
  const next = SessionCore.start(sessionTimerState, SessionCore.now());
  if (!next) return showToast('أعد ضبط الجلسة المنتهية قبل البدء من جديد.');
  commitSessionTimer(next, '');
}
function pauseSessionTimer() {
  const next = SessionCore.pause(sessionTimerState, SessionCore.now());
  if (next) commitSessionTimer(next, 'المؤقت متوقف مؤقتًا. يمكنك استئنافه.');
}
function finishSessionTimer() {
  const next = SessionCore.finish(sessionTimerState, SessionCore.now());
  if (next && commitSessionTimer(next, 'أُنهِيت الجلسة. لا تُسجل مدتها تلقائيًا.')) showToast('تم إنهاء الجلسة.');
}
function resetSessionTimer() { commitSessionTimer(SessionCore.reset(sessionTimerState), ''); }
function changeSessionTimerMode(mode) {
  const next = SessionCore.setMode(sessionTimerState, mode);
  if (!next) return showToast('أوقف الجلسة وأنهِها أو أعد ضبطها قبل تغيير الوضع.');
  commitSessionTimer(next, '');
}
function changeSessionTimerDuration(value) {
  const next = SessionCore.setTargetMinutes(sessionTimerState, Number(value));
  if (!next) { renderSessionTimer(); return showToast('اختر مدة صحيحة وأوقف الجلسة قبل تعديلها.'); }
  commitSessionTimer(next, '');
}

function renderSettings(){
  document.getElementById('reminderEnabled').checked=!!state.reminders.enabled;
  document.getElementById('morningTime').value=state.reminders.morning||'06:00';
  document.getElementById('eveningTime').value=state.reminders.evening||'17:00';
  const nativeMode=!!(window.WirdNativeReminders&&window.WirdNativeReminders.isNative());
  document.getElementById('reminderStatus').textContent=state.reminders.enabled
    ? (nativeMode ? (nativeReminderStatus || 'جارٍ التحقق من التذكيرات المجدولة على الجهاز…') : 'التذكير يعمل عند بقاء صفحة التطبيق نشطة؛ لا يعمل بعد إغلاق المتصفح.')
    : 'التذكير غير مفعّل.';
  if(startupNotice){document.getElementById('backupStatus').textContent=startupNotice;document.getElementById('backupStatus').classList.add('integrity-warning');}
  if(startupBlocked){document.getElementById('backupStatus').textContent='وضع حماية: توجد عملية استرداد متوقفة لم تُحسم. احتفظ ببيانات المتصفح ولا تمسحها.';}
  else if(startupCorrupt){document.getElementById('backupStatus').textContent='تنبيه سلامة: تعذّر التحقق من الحفظ المحلي. يمكنك استيراد نسخة احتياطية سليمة؛ لن نكتب فوق البيانات التالفة قبل نجاح الاستيراد.';}
}
function addPages(amount){
  const q=state.quran; const current=q.logs[todayKey()]||0; q.logs[todayKey()]=Math.max(0,Math.min(2000,current+amount));
  if(!saveState()){renderQuran();renderToday();return;}
  renderQuran();renderToday();
}
function savePages(value){
  const n=Number(value); if(!Number.isInteger(n)||n<0||n>2000){showToast('أدخل عددًا صحيحًا بين 0 و2000.');return;}
  state.quran.logs[todayKey()]=n;
  if(!saveState()){renderQuran();renderToday();return;}
  renderQuran();renderToday();showToast('تم حفظ قراءة اليوم.');
}
function savePlan(){
  const pages=Number(document.getElementById('planPages').value), days=Number(document.getElementById('planDays').value);
  if(!Number.isInteger(pages)||pages<1||pages>2000||!Number.isInteger(days)||days<1||days>365){showToast('تحقق من عدد الصفحات والأيام.');return;}
  const change=window.WirdCore.createQuranPlan(state.quran,pages,days,todayKey());
  if(!change.changed){
    showToast('الخطة لم تتغير؛ احتفظنا بسجل القراءة الحالي.');
    return;
  }
  if(!confirm('تغيير الخطة سيبدأ خطة جديدة؛ لن ينتقل سجل القراءة السابق إلى الخطة الجديدة. هل تتابع؟'))return;
  state.quran=change.plan;
  if(!saveState()){renderQuran();renderToday();return;}
  renderQuran();renderToday();showToast('حُفظت خطة الختمة الجديدة.');
}
function maybeRemind(){
  // Native Android/iOS reminders are scheduled by the operating system.
  // Do not create a second browser notification for the same reminder.
  if(window.WirdNativeReminders&&window.WirdNativeReminders.isNative())return;
  if(!state.reminders.enabled || document.visibilityState!=='visible' || !('Notification' in window) || Notification.permission!=='granted')return;
  const now=new Date(); const hh=String(now.getHours()).padStart(2,'0'), mm=String(now.getMinutes()).padStart(2,'0'); const time=`${hh}:${mm}`;
  const today=todayKey();
  for(const kind of ['morning','evening']){
    if(time===state.reminders[kind] && state.reminders.lastSent?.[kind]!==today){
      try{
        new Notification(kind==='morning'?'حان وقت أوراد النهار من الإحياء':'حان وقت أوراد الليل من الإحياء',{body:'افتح قسم أوراد الإحياء وتابع ترتيب الوقت كما ورد في الكتاب.',icon:'icon.svg'});
        state.reminders.lastSent=state.reminders.lastSent||{};
        state.reminders.lastSent[kind]=today;
        saveState();
      }catch(error){showToast('تعذّر إظهار الإشعار؛ تحقق من إذن المتصفح.');}
    }
  }
}
async function saveReminders(){
  const enabled=document.getElementById('reminderEnabled').checked;
  const morning=document.getElementById('morningTime').value;
  const evening=document.getElementById('eveningTime').value;
  if(!window.WirdReminderCore.parseTime(morning)||!window.WirdReminderCore.parseTime(evening)){
    showToast('تحقق من وقتَي الصباح والمساء.');return;
  }
  const previous={...state.reminders,lastSent:{...(state.reminders.lastSent||{})}};
  const next={...previous,enabled,morning,evening};
  const nativeMode=!!(window.WirdNativeReminders&&window.WirdNativeReminders.isNative());

  if(nativeMode){
    nativeReminderStatus='جارٍ ضبط تذكيرات الجهاز…';renderSettings();
    let result;
    try{
      result=await window.WirdNativeReminders.sync(next,{requestPermission:enabled});
    }catch(error){
      try{await window.WirdNativeReminders.sync(previous,{requestPermission:false});}catch(_){}
      nativeReminderStatus='تعذّر ضبط إشعارات الجهاز: '+(error&&error.message?error.message:'خطأ غير معروف');renderSettings();
      showToast('لم تُحفظ التذكيرات؛ تعذّر ضبط إشعارات الجهاز.');return;
    }
    if(!result.ok){
      if(result.code!=='permission-denied'){
        try{await window.WirdNativeReminders.sync(previous,{requestPermission:false});}catch(_){}
      }
      const messages={
        'permission-denied':'لم يُمنح إذن الإشعارات. لم تتغير إعداداتك.',
        'schedule-readback-failed':'لم يؤكد النظام حفظ كل التذكيرات؛ لم نعتمد الإعداد الجديد.',
        'cancel-readback-failed':'لم نتأكد من إلغاء جميع التذكيرات؛ راجع إعدادات الإشعارات.',
        'plugin-unavailable':'إضافة الإشعارات غير موجودة في نسخة Android هذه.',
        'pending-unavailable':'تعذّر فحص قائمة التنبيهات المجدولة على الجهاز.'
      };
      nativeReminderStatus=messages[result.code]||'لم تكتمل مزامنة التذكيرات.';renderSettings();showToast(nativeReminderStatus);return;
    }
    state.reminders=next;
    if(!saveState()){
      try{await window.WirdNativeReminders.sync(previous,{requestPermission:false});}catch(_){}
      nativeReminderStatus='تعذّر حفظ الإعدادات محليًا؛ أُعيدت جدولة الإعداد السابق قدر الإمكان.';renderSettings();return;
    }
    
    nativeReminderStatus=enabled
      ? 'جُدولت تذكيرات أوراد النهار والليل من الإحياء على الجهاز. قد يؤخرها وضع توفير الطاقة أو قيود النظام؛ لم نطلب صلاحية المنبهات الدقيقة.'
      : 'أُلغيت تذكيرات الإحياء المجدولة على الجهاز.';
    clearInterval(reminderCheck);renderSettings();
    showToast(enabled?'تمت جدولة التذكيرات على الجهاز.':'تم إيقاف تذكيرات الإحياء.');return;
  }

  if(enabled){
    if(!('Notification' in window)){showToast('متصفحك لا يدعم إشعارات النظام.');return;}
    const permission=await Notification.requestPermission();
    if(permission!=='granted'){showToast('لم يتم السماح بالإشعارات؛ لم يُفعّل التذكير.');return;}
  }
  state.reminders=next;
  if(!saveState())return;
  clearInterval(reminderCheck);
  if(enabled){maybeRemind();reminderCheck=setInterval(maybeRemind,15000);}
  renderSettings();
  showToast(enabled?'تم تفعيل التذكير أثناء استخدام التطبيق.':'تم إيقاف التذكير.');
}

async function sendTestReminder(){
  const nativeMode=!!(window.WirdNativeReminders&&window.WirdNativeReminders.isNative());
  if(nativeMode){
    const button=document.getElementById('testReminder');button.disabled=true;
    try{
      const result=await window.WirdNativeReminders.scheduleTest({requestPermission:true});
      if(!result.ok){
        const messages={'permission-denied':'لم يُمنح إذن الإشعارات.','pending-unavailable':'تعذّر التحقق من قائمة الإشعارات على الجهاز.','test-readback-failed':'لم يؤكد النظام تسجيل الإشعار التجريبي.'};
        showToast(messages[result.code]||'تعذّر جدولة الإشعار التجريبي.');return;
      }
      showToast('جُدول إشعار تجريبي بعد نحو 10 ثوانٍ.');
    }catch(error){showToast('تعذّر جدولة الإشعار: '+(error&&error.message?error.message:'خطأ غير معروف'));}
    finally{button.disabled=false;}
    return;
  }
  if(!('Notification' in window)){showToast('هذا المتصفح لا يدعم إشعارات النظام.');return;}
  let permission=Notification.permission;
  if(permission==='default')permission=await Notification.requestPermission();
  if(permission!=='granted'){showToast('اسمح بالإشعارات من إعدادات المتصفح أولًا.');return;}
  try{new Notification('إشعار تجريبي من وِرد',{body:'نجح إعداد الإشعارات أثناء بقاء التطبيق مفتوحًا.',icon:'icon.svg'});showToast('أُرسل الإشعار التجريبي.');}
  catch(error){showToast('تعذّر عرض الإشعار التجريبي.');}
}

async function restoreNativeReminderSchedules(){
  if(!window.WirdNativeReminders||!window.WirdNativeReminders.isNative())return;
  await window.WirdNativeReminders.attachActionHandler().catch(()=>false);
  // If storage integrity is uncertain, leave OS schedules untouched until the user restores data.
  if(startupBlocked||startupCorrupt){nativeReminderStatus='لم نغيّر التذكيرات المحفوظة على الجهاز لأن سلامة بيانات التطبيق تحتاج مراجعة.';renderSettings();return;}
  nativeReminderStatus='جارٍ التحقق من التذكيرات المحفوظة…';renderSettings();
  try{
    const result=await window.WirdNativeReminders.sync(state.reminders,{requestPermission:false});
    nativeReminderStatus=result.ok
      ? (state.reminders.enabled?'تذكيرات الصباح والمساء مجدولة على الجهاز. قد يؤخرها وضع توفير الطاقة أو قيود النظام.':'لا توجد تذكيرات من وِرد مجدولة على الجهاز.')
      : (result.code==='permission-denied'?'إذن الإشعارات غير ممنوح؛ فعّله من إعدادات الجهاز.':'تعذّر التحقق من التذكيرات المجدولة؛ افتح الإعدادات وأعد حفظها.');
  }catch(_){nativeReminderStatus='تعذّر التحقق من التذكيرات؛ أعد حفظ الإعدادات بعد التحقق من صلاحية الإشعارات.';}
  renderSettings();
}

function exportBackup(){
  if(startupBlocked || startupCorrupt){document.getElementById('backupStatus').textContent='لم تُتحقق سلامة الحالة المعروضة؛ لم ننشئ نسخة قد توهم بأنها تحتوي بياناتك السابقة. استورد نسخة سليمة أولًا.';return;}
  try{
    const payload=window.WirdCore.createBackup(state,new Date().toISOString());
    const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=`wird-backup-${todayKey()}.json`;document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    document.getElementById('backupStatus').textContent='أُنشئت نسخة احتياطية بصيغة الإصدار 4.';
  }catch(error){document.getElementById('backupStatus').textContent='تعذر إنشاء نسخة: '+error.message;}
}
function importBackup(file){
  if(!file)return;
  if(file.size>5*1024*1024){document.getElementById('backupStatus').textContent='حجم ملف النسخة يتجاوز الحد الآمن (5 ميغابايت).';document.getElementById('importData').value='';return;}
  if(startupBlocked){document.getElementById('backupStatus').textContent='الاستيراد متوقف لأن عملية استرداد سابقة تحتاج مراجعة؛ لا تكتب فوق بياناتها.';document.getElementById('importData').value='';return;}
  const reader=new FileReader();
  reader.onload=()=>{
    try{
      const data=JSON.parse(reader.result);
      const checked=window.WirdCore.validateBackup(data);
      if(!checked.valid)throw new Error(checked.error||'بيانات النسخة غير صالحة');
      if(!confirm('سيُستبدل التقدم والأوراد الحالية بمحتوى النسخة المستوردة. تُنشأ نقطة رجوع ويُتحقق من الحفظ قبل اعتمادها. هل تتابع؟'))return;
      const result=stateStore.importState(checked.state);
      if(!result.ok){
        document.getElementById('backupStatus').textContent=result.rolledBack?'فشل الاستيراد وأُعيدت الحالة السابقة بعد التحقق.':'فشل الاستيراد؛ تعذّر تأكيد التراجع. احتفظ ببيانات المتصفح ولا تمسحها.';
        return;
      }
      state=result.state;startupNotice='';startupCorrupt=false;startupBlocked=false;render();document.getElementById('backupStatus').textContent='تم الاستيراد والتحقق من القراءة الراجعة. '+(checked.migrated?'حُدّثت بنية النسخة القديمة.':'');if(window.WirdNativeReminders&&window.WirdNativeReminders.isNative())void restoreNativeReminderSchedules();showToast('تم استيراد النسخة والتحقق منها.');
    }catch(error){document.getElementById('backupStatus').textContent='تعذر الاستيراد: '+error.message;}
    finally{document.getElementById('importData').value='';}
  };
  reader.onerror=()=>{document.getElementById('backupStatus').textContent='تعذرت قراءة الملف المحدد.';document.getElementById('importData').value='';};
  reader.readAsText(file);
}

// التنقل والأحداث

document.addEventListener('click',event=>{
  const tab=event.target.closest('[data-tab]');
  if(tab){event.preventDefault();switchTab(tab.dataset.tab);return;}
  const filter=event.target.closest('[data-awrad-filter]');
  if(filter){
    awradFilter=filter.dataset.awradFilter;
    document.querySelectorAll('[data-awrad-filter]').forEach(button=>{
      const active=button.dataset.awradFilter===awradFilter;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
    renderPersonal();return;
  }
  const archive=event.target.closest('#awradArchiveToggle');
  if(archive){
    awradShowArchived=!awradShowArchived;awradFilter='all';
    document.querySelectorAll('[data-awrad-filter]').forEach(button=>{
      const active=button.dataset.awradFilter==='all';
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
    renderPersonal();return;
  }
  const preset=event.target.closest('[data-step]');
  if(preset){
    const field=document.getElementById('wirdStepInput');
    if(field){
      field.value=preset.dataset.step;
      document.querySelectorAll('[data-step]').forEach(button=>button.classList.toggle('active',button===preset));
    }
    return;
  }
  const action=event.target.closest('[data-action]');
  if(!action)return;
  const id=action.dataset.id;
  switch(action.dataset.action){
    case 'quran-plus':addPages(1);break;
    case 'quran-minus':addPages(-1);break;
    case 'wird-delta':
    case 'wird-toggle-done':
    case 'wird-set-count':
    case 'wird-edit':
    case 'wird-archive':
    case 'wird-restore':
    case 'wird-delete-permanent':
      handleAwradAction(action.dataset.action,id,action.dataset.delta);break;
  }
});

document.getElementById('themeToggle').addEventListener('click',()=>{state.theme=state.theme==='dark'?'light':'dark';saveState();document.body.classList.toggle('dark',state.theme==='dark');});
function revealAddedWird(id) {
  const card = Array.from(document.querySelectorAll('.awrad-card'))
    .find(item => item.dataset.wirdId === id);
  if (!card) return;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  card.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  try { card.focus({ preventScroll: true }); }
  catch (_) { card.focus(); }
}

document.getElementById('addWirdForm').addEventListener('submit',event=>{
  event.preventDefault();
  const formElement = event.currentTarget;
  const form=new FormData(formElement);
  const title=String(form.get('title')||'').trim();
  const text=String(form.get('text')||'').trim();
  const mode=String(form.get('mode')||'count');
  const kind=String(form.get('kind')||'personal');
  if(!title||title.length>60||text.length>600){showToast('تحقق من اسم الورد والوصف.');return;}
  if(state.personal.length >= 200){showToast('وصلت إلى الحد الأقصى وهو 200 ورد. احذف وردًا قديمًا قبل إضافة آخر.');return;}
  if(!['count','check'].includes(mode)||!['personal','quran','dua','dhikr'].includes(kind)){showToast('طريقة المتابعة أو التصنيف غير صالح.');return;}
  const target=mode==='check'?1:Number(form.get('target'));
  const step=mode==='check'?1:Number(form.get('step'));
  if(mode==='count'&&(!Number.isSafeInteger(target)||target<1||target>WirdAwrad.MAX_TARGET||!Number.isSafeInteger(step)||step<1||step>WirdAwrad.MAX_STEP)){
    showToast('تحقق من العدد المستهدف وحجم الدفعة.');return;
  }
  const wird={
    id:'p-'+Date.now()+'-'+Math.random().toString(36).slice(2,8),
    title,text,kind,mode,target,step:mode==='check'?1:Math.min(step,target),archived:false
  };
  if(!WirdAwrad.normalizeWird(wird)){showToast('تعذر اعتماد بيانات الورد؛ راجع الاسم والعدد.');return;}
  const saved=commitAwradChange(next=>{next.personal.unshift(wird);},'أُضيف الورد إلى قائمتك.');
  if(saved){
    formElement.reset();
    formElement.elements.mode.value='count';
    formElement.elements.target.value=1000;
    formElement.elements.step.value=100;
    document.getElementById('wirdTargetInput').disabled=false;
    document.getElementById('wirdStepInput').disabled=false;
    document.getElementById('wirdCountFields').hidden=false;
    document.getElementById('beadPresets').hidden=false;
    document.getElementById('addWirdDrawer').open=false;
    document.querySelectorAll('[data-step]').forEach(button=>button.classList.toggle('active',button.dataset.step==='100'));
    awradShowArchived=false;awradFilter='all';renderPersonal();
    revealAddedWird(wird.id);
  }
});
document.getElementById('wirdModeSelect').addEventListener('change',event=>{
  const counting=event.currentTarget.value==='count';
  document.getElementById('wirdCountFields').hidden=!counting;
  document.getElementById('beadPresets').hidden=!counting;
  document.getElementById('wirdTargetInput').disabled=!counting;
  document.getElementById('wirdStepInput').disabled=!counting;
});
document.getElementById('awradSelectedDate').addEventListener('change',event=>{
  const selected=event.currentTarget.value;
  if(!WirdAwrad.isDateKey(selected)||selected>todayKey()){
    event.currentTarget.value=awradSelectedDate;
    showToast('اختر تاريخًا صحيحًا لا يتجاوز اليوم.');return;
  }
  awradSelectedDate=selected;renderPersonal();
});
document.getElementById('quranSavePages').addEventListener('click',()=>{const v=document.getElementById('quranCustomPages').value;if(v.trim()===''){showToast('أدخل عدد الصفحات أولًا.');return;}savePages(v);});
document.getElementById('quranCustomPages').addEventListener('keydown',e=>{if(e.key==='Enter'){if(e.currentTarget.value.trim()===''){showToast('أدخل عدد الصفحات أولًا.');return;}savePages(e.currentTarget.value);}});
document.getElementById('saveQuranPlan').addEventListener('click',savePlan);
document.getElementById('resetQuranPlan').addEventListener('click',()=>{
  if(!confirm('ستبدأ خطة جديدة من 604 صفحات خلال 30 يومًا وسيُصفّر سجل الختمة الحالي. هل تتابع؟'))return;
  state.quran={pages:604,days:30,start:todayKey(),logs:{}};
  if(!saveState()){renderQuran();renderToday();return;}
  renderQuran();renderToday();showToast('تمت إعادة ضبط الخطة.');
});
document.getElementById('saveReminders').addEventListener('click',saveReminders);
document.querySelectorAll('[data-session-timer-mode]').forEach(button => button.addEventListener('click', () => changeSessionTimerMode(button.dataset.sessionTimerMode)));
document.getElementById('sessionTimerDuration').addEventListener('change', event => changeSessionTimerDuration(event.target.value));
document.getElementById('sessionTimerStart').addEventListener('click', startSessionTimer);
document.getElementById('sessionTimerPause').addEventListener('click', pauseSessionTimer);
document.getElementById('sessionTimerFinish').addEventListener('click', finishSessionTimer);
document.getElementById('sessionTimerReset').addEventListener('click', resetSessionTimer);
document.getElementById('testReminder').addEventListener('click',sendTestReminder);
window.addEventListener('wird:native-notification-action',event=>{
  const detail=event.detail||{};
  if(detail.tab==='ihya')switchTab('ihya');
  else switchTab('settings');
});
document.getElementById('exportData').addEventListener('click',exportBackup);
document.getElementById('importData').addEventListener('change',e=>importBackup(e.target.files[0]));

window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;const b=document.getElementById('installButton');b.hidden=false;});
document.getElementById('installButton').addEventListener('click',async()=>{if(!installPrompt){showToast('من قائمة المتصفح اختر «إضافة إلى الشاشة الرئيسية».');return;}installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;document.getElementById('installButton').hidden=true;});
window.addEventListener('appinstalled',()=>showToast('تم تثبيت وِرد على جهازك.'));
window.addEventListener('hashchange',()=>switchTab(location.hash.replace('#',''),false));
window.addEventListener('focus', () => { maybeRemind(); tickSessionTimer(false); syncSessionTimerTicker(); });
document.addEventListener('visibilitychange', () => { maybeRemind(); tickSessionTimer(false); syncSessionTimerTicker(); });
window.addEventListener('focus',maybeRemind);
document.addEventListener('visibilitychange',maybeRemind);

// تسجيل التخزين المؤقت للعمل دون اتصال عند تشغيل التطبيق عبر HTTPS أو localhost.
if('serviceWorker' in navigator && (location.protocol==='https:'||location.hostname==='localhost')){
  window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
}

if(window.WirdNativeReminders&&window.WirdNativeReminders.isNative()){void restoreNativeReminderSchedules();}
else if(state.reminders.enabled && 'Notification' in window && Notification.permission==='granted') reminderCheck=setInterval(maybeRemind,15000);
const initialTab=location.hash.replace('#','')||state.activeTab;
render();switchTab(initialTab,false);
tickSessionTimer(false);syncSessionTimerTicker();
if(startupNotice) setTimeout(()=>showToast(startupNotice),350);
