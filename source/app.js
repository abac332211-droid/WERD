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
  adhkarSource:'haddad',
  reminders:{enabled:false,morning:'06:00',evening:'17:00',lastSent:{}},
  muhasabah:{days:{}}, activeTab:'today'
});
let storageLockHeld = false;
const STORAGE_LOCK_NAME = 'wird-storage-coordinator-v1';
const vault = window.WirdVault;
const storageBackend = vault.storage;
const stateStore = window.WirdCore.createStore(storageBackend, {keys:{main:STORAGE_KEY},isLockHeld:()=>storageLockHeld});
let startupState = null;
let startupBlocked = false;
let startupCorrupt = false;
let startupNotice = '';
let state = defaultState();
let activeTab = state.activeTab || 'today';
let installPrompt = null;
let toastTimer = null;
let reminderCheck = null;
let nativeReminderStatus = '';
const SessionCore = window.WirdSessionCore;
let sessionTimerNotice = '';
let sessionTimerStoredRaw = null;
let sessionTimerNeedsRecoveryPersist = false;
let sessionTimerPersistenceBlocked = false;
let sessionTimerStorageUnreadable = false;
let sessionTimerState = SessionCore.createSession();
let sessionTimerInterval = null;
let awradSelectedDate = todayKey();
let awradFilter = 'all';
let awradShowArchived = false;
let activeAdhkarKind = 'morning';

function cloneState(value){return JSON.parse(JSON.stringify(value));}
function setLoadedState(loaded){
  state=loaded.state;
  startupBlocked=!!loaded.blocked;
  startupCorrupt=!!loaded.corrupt;
  startupNotice=loaded.notice||'';
}
async function withStorageLock(callback,ifAvailable=false){
  const locks=window.navigator&&window.navigator.locks;
  if(!locks||typeof locks.request!=='function'){
    showToast('تعذر ضمان منع تعارض النوافذ في هذا المتصفح؛ لم ننفذ أي كتابة.');
    return false;
  }
  try{
    return await locks.request(STORAGE_LOCK_NAME,{mode:'exclusive',ifAvailable},async lock=>{
      if(!lock){showToast('توجد عملية حفظ في نافذة أخرى؛ لم ننفذ التغيير. أعد المحاولة بعد انتهائها.');return false;}
      storageLockHeld=true;
      try{
        await vault.reload();
        const result=await callback();
        if(!await vault.flush()){
          try{
            await vault.reload();
            const latest=stateStore.load(defaultState);
            setLoadedState(latest);
            activeTab=state.activeTab||'today';
            sessionTimerState=restoreSessionTimer();
            render();
          }catch(_){}
          showToast('تعذر تثبيت المعاملة المشفرة في IndexedDB؛ أُعيد العرض إلى آخر حالة مؤكدة ولم نعلن نجاح التغيير.');
          return false;
        }
        return result;
      }finally{storageLockHeld=false;}
    });
  }catch(error){
    showToast('تعذر الحصول على قفل التخزين المشترك أو إعادة قراءة الخزنة؛ لم ننفذ أي كتابة.');
    return false;
  }
}
function recoverStoreUnderLock(){
  const status=stateStore.getStatus();
  if(status.blocked){
    if(!status.recoverable)return {ok:false,error:'لا توجد معاملة قابلة للاسترداد بصورة آمنة.'};
    const recovery=stateStore.recoverPersistence();
    if(!recovery.ok)return {ok:false,error:recovery.error||'تعذّر استرداد المعاملة السابقة.'};
  }
  return {ok:true};
}
function loadLatestStateUnderLock(){
  const recovery=recoverStoreUnderLock();
  if(!recovery.ok)return {ok:false,error:recovery.error};
  const loaded=stateStore.load(defaultState);
  if(loaded.blocked||loaded.corrupt||!loaded.persistent){
    setLoadedState(loaded);
    render();
    return {ok:false,error:loaded.notice||'التخزين غير متاح أو يحتاج استردادًا.'};
  }
  return {ok:true,loaded};
}
async function mutateAppState(mutator,expectedState){
  return withStorageLock(async()=>{
    const current=loadLatestStateUnderLock();
    if(!current.ok){
      showToast('أُوقف التعديل حفاظًا على بياناتك: '+current.error);
      renderSettings();
      return false;
    }
    const latest=current.loaded.state;
    if(expectedState&&JSON.stringify(latest)!==JSON.stringify(expectedState)){
      setLoadedState(current.loaded);
      render();
      showToast('تغيّرت البيانات في نافذة أخرى؛ حدّثنا العرض ولم نكتب فوق التغيير. أعد العملية عند الحاجة.');
      return false;
    }
    const next=cloneState(latest);
    try{mutator(next,latest);}
    catch(error){showToast('تعذر تطبيق التعديل: '+error.message);return false;}
    const result=stateStore.save(next);
    if(!result.ok){
      state=result.state||latest;
      startupBlocked=!!result.blocked;
      if(result.blocked||result.rolledBack===false){
        startupNotice='فشل التحقق من تراجع عملية الحفظ؛ أُوقفت الكتابة حتى إعادة الاسترداد.';
      }
      render();
      showToast(result.rolledBack===false||result.blocked
        ?'تعذّر تأكيد سلامة التراجع؛ أُوقفت الكتابة حفاظًا على بياناتك.'
        :'تعذر حفظ التغيير؛ أُبقيت آخر حالة سليمة.');
      return false;
    }
    state=result.state;
    startupBlocked=false;startupCorrupt=false;startupNotice='';
    return true;
  });
}
async function refreshStoreFromAnotherWindow(){
  return withStorageLock(async()=>{
    const current=loadLatestStateUnderLock();
    if(!current.ok)return false;
    setLoadedState(current.loaded);
    render();
    return true;
  },true);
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
  renderAdhkar();
  renderPersonal();
  renderSessionTimer();
  renderSettings();
  const dateNode=document.getElementById('todayDate');
  if(dateNode)dateNode.textContent=dateLabel();
  switchTab(activeTab,false);
}
function switchTab(tab,persist=true){
  const valid=['today','daily-adhkar','awrad','ihya','settings'];
  if(!valid.includes(tab))tab='today';
  activeTab=tab;
  document.querySelectorAll('.view').forEach(view=>view.classList.toggle('active',view.id===`${tab}View`));
  document.querySelectorAll('.nav-item').forEach(button=>{
    const active=button.dataset.tab===tab;
    button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  if(persist){history.replaceState(null,'',`#${tab}`);window.scrollTo({top:0,behavior:'smooth'});}
  if(tab==='daily-adhkar')renderAdhkar();
  if(tab==='ihya'&&window.WirdIhyaAwrad)window.WirdIhyaAwrad.render();
}
function renderToday(){
  const personalSummary=WirdAwrad.summarizeDay(
    state.personal,state.personalCounts[todayKey()],state.personalDone[todayKey()]
  );
  const personalCount=document.getElementById('personalCount');
  if(personalCount)personalCount.textContent=`${personalSummary.done} / ${personalSummary.total}`;
  if(window.WirdIhyaAwrad)window.WirdIhyaAwrad.updateDashboard();
}
function renderAdhkar(){
  const core=window.WirdAdhkarSourceCore;
  const list=document.getElementById('adhkarTextList');
  if(!core||!list)return;
  const reading=core.getReading(activeAdhkarKind);
  document.getElementById('adhkarSourceTitle').textContent=core.SOURCE.title;
  document.getElementById('adhkarSourceSummary').textContent=reading.description;
  document.getElementById('adhkarReadingHeading').textContent=reading.title;
  document.querySelectorAll('[data-adhkar-kind]').forEach(button=>{
    const active=button.dataset.adhkarKind===reading.kind;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',active?'true':'false');
  });
  list.replaceChildren();
  reading.sections.forEach(section=>{
    const group=document.createElement('section');group.className='adhkar-reading-section';
    const heading=document.createElement('h3');heading.className='adhkar-section-title';heading.textContent=section.title;group.appendChild(heading);
    section.items.forEach(item=>{
      const card=document.createElement('article');card.className='adhkar-reading-item';
      const number=document.createElement('span');number.className='adhkar-item-number';number.textContent='الفقرة '+item.number;
      const text=document.createElement('p');text.className='adhkar-arabic-text';text.lang='ar';text.dir='rtl';text.textContent=item.text;
      card.append(number,text);
      if(item.count){const count=document.createElement('small');count.className='adhkar-repeat-count';count.textContent='العدد في المتن: '+item.count;card.appendChild(count);}
      group.appendChild(card);
    });
    list.appendChild(group);
  });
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

async function commitAwradChange(mutator, message) {
  const expected=cloneState(state);
  const saved=await mutateAppState(mutator,expected);
  if(!saved){renderPersonal();renderToday();return false;}
  renderPersonal();renderToday();
  if(message)showToast(message);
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

async function handleAwradAction(action, id, deltaValue) {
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
    await commitAwradChange(next => {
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
    await commitAwradChange(next => {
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
    await commitAwradChange(next => {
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
    await commitAwradChange(next => {
      next.personal[index].title = title;
      next.personal[index].text = description.trim();
    }, 'تم تحديث الاسم والوصف دون المساس بالسجل.');
    return;
  }

  if (action === 'wird-archive' || action === 'wird-restore') {
    await commitAwradChange(next => {
      next.personal[index].archived = action === 'wird-archive';
    }, action === 'wird-archive' ? 'أُرشف الورد مع الاحتفاظ بسجله.' : 'أُعيد الورد إلى القائمة.');
    return;
  }

  if (action === 'wird-delete-permanent') {
    if (!wird.archived || !confirm('سيُحذف هذا الورد نهائيًا مع سجلاته اليومية السابقة. لا يمكن التراجع. هل تتابع؟')) return;
    await commitAwradChange(next => {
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
  let raw;
  try {
    raw = storageBackend.getItem(SESSION_TIMER_KEY);
    sessionTimerStoredRaw = raw;
  } catch (_) {
    sessionTimerPersistenceBlocked = true;
    sessionTimerStorageUnreadable = true;
    sessionTimerNotice = 'تعذّرت قراءة ملف المؤقت من التخزين؛ لم نكتب فوقه. أعد المحاولة بعد إتاحة التخزين.';
    return SessionCore.createSession();
  }
  if (raw === null) {
    sessionTimerPersistenceBlocked = false;
    sessionTimerStorageUnreadable = false;
    return SessionCore.createSession();
  }
  try {
    const checked = SessionCore.restoreSession(JSON.parse(raw));
    if (!checked.valid) throw new Error(checked.error || 'invalid timer state');
    sessionTimerPersistenceBlocked = false;
    sessionTimerStorageUnreadable = false;
    if (checked.recovered) {
      sessionTimerNotice = 'استُعيد المؤقت متوقفًا مؤقتًا عند آخر زمن محفوظ؛ لم نحتسب وقت إغلاق التطبيق أو إعادة تشغيله.';
      sessionTimerNeedsRecoveryPersist = true;
    }
    return checked.session;
  } catch (_) {
    sessionTimerPersistenceBlocked = true;
    sessionTimerStorageUnreadable = false;
    sessionTimerNotice = 'ملف المؤقت المحفوظ غير صالح؛ أوقفنا الكتابة فوقه. استخدم «إعادة تهيئة ملف المؤقت» بعد مراجعة التنبيه إن كنت تقبل استبدال الملف غير القابل للقراءة.';
    return SessionCore.createSession();
  }
}
async function persistSessionTimer(next, expectedRaw = sessionTimerStoredRaw, allowCorruptReset = false) {
  const checked = SessionCore.validateSession(next);
  if (!checked.valid) return false;
  const raw = JSON.stringify(checked.session);
  return withStorageLock(async()=>{
    let readSucceeded=false;
    try{
      const currentRaw=storageBackend.getItem(SESSION_TIMER_KEY);
      readSucceeded=true;
      sessionTimerStorageUnreadable=false;
      if(currentRaw!==expectedRaw){
        sessionTimerStoredRaw=currentRaw;
        if(currentRaw===null){
          sessionTimerState=SessionCore.createSession();
          sessionTimerPersistenceBlocked=false;
        } else {
          const refreshed=SessionCore.restoreSession(JSON.parse(currentRaw));
          if(!refreshed.valid){
            sessionTimerPersistenceBlocked=true;
            sessionTimerNotice='تغير ملف المؤقت في نافذة أخرى وتعذر التحقق منه؛ لم نكتب فوقه.';
            renderSessionTimer();return false;
          }
          sessionTimerPersistenceBlocked=false;
          sessionTimerState=refreshed.session;
          if(refreshed.recovered)sessionTimerNeedsRecoveryPersist=true;
        }
        sessionTimerNotice='تغيّرت حالة المؤقت في نافذة أخرى؛ حدّثنا العرض ولم نكتب فوق التحديث الآخر.';
        renderSessionTimer();syncSessionTimerTicker();
        return false;
      }
      if(sessionTimerPersistenceBlocked && !allowCorruptReset){
        sessionTimerNotice='حُظر تعديل المؤقت لأن ملفه المحفوظ غير صالح؛ راجع خيار إعادة التهيئة المؤكد.';
        renderSessionTimer();return false;
      }
      storageBackend.setItem(SESSION_TIMER_KEY,raw);
      if(storageBackend.getItem(SESSION_TIMER_KEY)!==raw)throw new Error('timer read-back mismatch');
      sessionTimerStoredRaw=raw;
      sessionTimerPersistenceBlocked=false;
      sessionTimerStorageUnreadable=false;
      return true;
    }catch(error){
      sessionTimerPersistenceBlocked=true;
      sessionTimerStorageUnreadable=!readSucceeded;
      sessionTimerNotice='تعذّر حفظ المؤقت والتحقق منه على هذا الجهاز؛ لم نعلن نجاح التغيير أو نكتب فوق قيمة غير مقروءة.';
      renderSessionTimer();return false;
    }
  });
}
async function refreshSessionTimerFromAnotherWindow(){
  return withStorageLock(async()=>{
    try{
      const raw=storageBackend.getItem(SESSION_TIMER_KEY);
      sessionTimerStorageUnreadable=false;
      if(raw===sessionTimerStoredRaw){
        if(raw===null)sessionTimerPersistenceBlocked=false;
        return true;
      }
      sessionTimerStoredRaw=raw;
      if(raw===null){
        sessionTimerState=SessionCore.createSession();
        sessionTimerPersistenceBlocked=false;
      } else {
        const checked=SessionCore.restoreSession(JSON.parse(raw));
        if(!checked.valid){
          sessionTimerPersistenceBlocked=true;
          throw new Error(checked.error);
        }
        sessionTimerPersistenceBlocked=false;
        sessionTimerState=checked.session;
        if(checked.recovered)sessionTimerNeedsRecoveryPersist=true;
      }
      sessionTimerNotice='تم تحديث المؤقت من نافذة أخرى.';
      renderSessionTimer();syncSessionTimerTicker();
      return true;
    }catch(error){
      sessionTimerPersistenceBlocked=true;
      sessionTimerStorageUnreadable=!!(error && /localStorage|storage|access/i.test(error.message || ''));
      sessionTimerNotice='تغير ملف المؤقت في نافذة أخرى وتعذر التحقق منه؛ لم نكتب فوقه. ' + (sessionTimerStorageUnreadable ? 'تحقق من إتاحة التخزين.' : 'يمكن إعادة تهيئته بعد تأكيد الاستبدال.');
      renderSessionTimer();return false;
    }
  },true).then(async refreshed=>{
    if(refreshed&&sessionTimerNeedsRecoveryPersist){
      sessionTimerNeedsRecoveryPersist=false;
      const expected=sessionTimerStoredRaw;
      if(!await persistSessionTimer(sessionTimerState,expected))sessionTimerNeedsRecoveryPersist=true;
    }
    return refreshed;
  });
}
function syncSessionTimerTicker() {
  if (sessionTimerState.status === 'running') {
    if (!sessionTimerInterval) sessionTimerInterval = setInterval(() => void tickSessionTimer(true), 1000);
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
  const timerBlocked = sessionTimerPersistenceBlocked;
  duration.value = String(current.targetSeconds / 60); duration.disabled = timerBlocked || current.mode !== 'countdown' || runningOrPaused;
  document.querySelectorAll('[data-session-timer-mode]').forEach(button => {
    button.setAttribute('aria-pressed', button.dataset.sessionTimerMode === current.mode ? 'true' : 'false');
    button.disabled = timerBlocked || runningOrPaused;
  });
  start.disabled = timerBlocked || current.status === 'running' || current.status === 'finished';
  start.textContent = current.status === 'paused' ? 'استئناف' : 'ابدأ الجلسة';
  pause.disabled = timerBlocked || current.status !== 'running';
  finish.disabled = timerBlocked || (current.status !== 'running' && current.status !== 'paused');
  reset.disabled = sessionTimerStorageUnreadable ||
    (current.status === 'idle' && !(timerBlocked && !sessionTimerStorageUnreadable));
  if (timerBlocked && !sessionTimerStorageUnreadable) reset.textContent = 'إعادة تهيئة ملف المؤقت';
  else reset.textContent = 'إعادة الضبط';
  if (sessionTimerNotice) status.textContent = sessionTimerNotice;
  else if (current.status === 'running') status.textContent = current.mode === 'countdown' ? 'الجلسة جارية؛ يتناقص الوقت المحدد.' : 'الجلسة جارية؛ يُحسب الوقت منذ البدء.';
  else if (current.status === 'paused') status.textContent = 'المؤقت متوقف مؤقتًا. يمكنك استئناف الجلسة.';
  else if (current.status === 'finished') status.textContent = current.mode === 'countdown' && view.remainingMs === 0 ? 'انتهى الوقت المحدد للجلسة.' : 'أُنهِيت الجلسة. يمكنك إعادة الضبط لبدء جلسة أخرى.';
  else status.textContent = 'اختر الوضع المناسب وابدأ متى تهيأت.';
}
async function commitSessionTimer(next, notice) {
  const checked = SessionCore.validateSession(next);
  if (!checked.valid) { showToast('تعذّر تحديث المؤقت بسبب حالة غير صالحة.'); return false; }
  const expectedRaw=sessionTimerStoredRaw;
  if (!await persistSessionTimer(checked.session,expectedRaw)) return false;
  sessionTimerState = checked.session; sessionTimerNotice = notice || '';
  renderSessionTimer(); syncSessionTimerTicker(); return true;
}
async function tickSessionTimer(announce) {
  const tick = SessionCore.now();
  const view = SessionCore.snapshot(sessionTimerState, tick);
  if (view.state.status !== sessionTimerState.status) {
    const wasRunning = sessionTimerState.status === 'running';
    const next=view.state;
    const saved=await persistSessionTimer(next,sessionTimerStoredRaw);
    if(saved){
      sessionTimerState=next;
      sessionTimerNotice='انتهى الوقت المحدد للجلسة.';
      if(announce&&wasRunning&&next.mode==='countdown'&&view.remainingMs===0)showToast('انتهى الوقت المحدد للجلسة.');
      syncSessionTimerTicker();
    }
  } else if (sessionTimerState.status === 'running') {
    const checkpoint=SessionCore.checkpoint(sessionTimerState,tick);
    if(checkpoint){
      const saved=await persistSessionTimer(checkpoint,sessionTimerStoredRaw);
      if(saved)sessionTimerState=checkpoint;
    }
  }
  renderSessionTimer(SessionCore.snapshot(sessionTimerState,SessionCore.now()));
}
async function startSessionTimer() {
  const next = SessionCore.start(sessionTimerState, SessionCore.now());
  if (!next) return showToast('أعد ضبط الجلسة المنتهية قبل البدء من جديد.');
  return commitSessionTimer(next, '');
}
async function pauseSessionTimer() {
  const next = SessionCore.pause(sessionTimerState, SessionCore.now());
  if (next) return commitSessionTimer(next, 'المؤقت متوقف مؤقتًا. يمكنك استئنافه.');
}
async function finishSessionTimer() {
  const next = SessionCore.finish(sessionTimerState, SessionCore.now());
  if (next && await commitSessionTimer(next, 'أُنهِيت الجلسة. لا تُسجل مدتها تلقائيًا.')) showToast('تم إنهاء الجلسة.');
}
async function resetSessionTimer() {
  if (sessionTimerPersistenceBlocked) {
    if (sessionTimerStorageUnreadable) {
      showToast('لم يُقرأ ملف المؤقت من التخزين؛ أعد المحاولة بعد إتاحة التخزين.');
      return false;
    }
    if (!confirm('ملف المؤقت المحفوظ غير صالح. ستستبدله بجلسة فارغة جديدة ولن يمكن استعادة محتواه غير الصالح من داخل التطبيق. هل تؤكد إعادة التهيئة؟')) return false;
    const next = SessionCore.createSession();
    if (!await persistSessionTimer(next, sessionTimerStoredRaw, true)) return false;
    sessionTimerState = next;
    sessionTimerNotice = 'أُعيدت تهيئة ملف المؤقت بعد تأكيدك، وتحققنا من حفظ الحالة الجديدة.';
    renderSessionTimer(); syncSessionTimerTicker();
    return true;
  }
  return commitSessionTimer(SessionCore.reset(sessionTimerState), '');
}
async function changeSessionTimerMode(mode) {
  const next = SessionCore.setMode(sessionTimerState, mode);
  if (!next) return showToast('أوقف الجلسة وأنهِها أو أعد ضبطها قبل تغيير الوضع.');
  return commitSessionTimer(next, '');
}
async function changeSessionTimerDuration(value) {
  const next = SessionCore.setTargetMinutes(sessionTimerState, Number(value));
  if (!next) { renderSessionTimer(); return showToast('اختر مدة صحيحة وأوقف الجلسة قبل تعديلها.'); }
  return commitSessionTimer(next, '');
}

function renderSettings(){
  document.getElementById('reminderEnabled').checked=!!state.reminders.enabled;
  document.getElementById('morningTime').value=state.reminders.morning||'06:00';
  document.getElementById('eveningTime').value=state.reminders.evening||'17:00';
  const nativeMode=!!(window.WirdNativeReminders&&window.WirdNativeReminders.isNative());
  document.getElementById('reminderStatus').textContent=state.reminders.enabled
    ? (nativeMode ? (nativeReminderStatus || 'جارٍ التحقق من تذكيرات أذكار الصباح والمساء على الجهاز…') : 'التذكير يعمل عند بقاء صفحة التطبيق نشطة؛ لا يعمل بعد إغلاق المتصفح.')
    : 'التذكير غير مفعّل.';
  if(startupNotice){document.getElementById('backupStatus').textContent=startupNotice;document.getElementById('backupStatus').classList.add('integrity-warning');}
  if(startupBlocked){document.getElementById('backupStatus').textContent='وضع حماية: توجد عملية استرداد متوقفة لم تُحسم. احتفظ ببيانات المتصفح ولا تمسحها.';}
  else if(startupCorrupt){document.getElementById('backupStatus').textContent='تنبيه سلامة: تعذّر التحقق من الحفظ المحلي. يمكنك استيراد نسخة احتياطية سليمة؛ لن نكتب فوق البيانات التالفة قبل نجاح الاستيراد.';}
  const retryButton=document.getElementById('retryStorageRecovery');
  if(retryButton)retryButton.hidden=!(startupBlocked&&stateStore.getStatus().recoverable);
}
async function maybeRemind(){
  // Native Android/iOS reminders are scheduled by the operating system.
  if(window.WirdNativeReminders&&window.WirdNativeReminders.isNative())return;
  if(!state.reminders.enabled || document.visibilityState!=='visible' || !('Notification' in window) || Notification.permission!=='granted')return;
  const now=new Date(), today=todayKey();
  for(const kind of ['morning','evening']){
    const expected=cloneState(state);
    if(!expected.reminders.enabled ||
       !window.WirdReminderCore.isWithinReminderWindow(now,expected.reminders[kind]) ||
       expected.reminders.lastSent?.[kind]===today)continue;
    const reminder=window.WirdAdhkarSourceCore.getReminder(kind,expected.adhkarSource);
    const saved=await mutateAppState(draft=>{
      draft.reminders.lastSent={...(draft.reminders.lastSent||{}),[kind]:today};
    },expected);
    // Persist the sent marker before creating a notification. The shared lock
    // and expected-state check prevent two tabs from sending the same reminder.
    if(!saved)return;
    try{new Notification(reminder.title,{body:reminder.body,icon:'icon.svg'});}
    catch(error){showToast('تعذّر إظهار الإشعار؛ سُجلت محاولة اليوم لمنع تكراره.');}
  }
}
async function saveReminders(){
  const enabled=document.getElementById('reminderEnabled').checked;
  const morning=document.getElementById('morningTime').value;
  const evening=document.getElementById('eveningTime').value;
  if(!window.WirdReminderCore.parseTime(morning)||!window.WirdReminderCore.parseTime(evening)){
    showToast('تحقق من وقتَي الصباح والمساء.');return;
  }
  const expected=cloneState(state);
  const previous=cloneState(state.reminders);
  const next={...previous,enabled,morning,evening};
  const nativeMode=!!(window.WirdNativeReminders&&window.WirdNativeReminders.isNative());

  if(nativeMode){
    nativeReminderStatus='جارٍ ضبط تذكيرات الجهاز…';renderSettings();
    let result;
    try{result=await window.WirdNativeReminders.sync(next,{requestPermission:enabled});}
    catch(error){
      try{await window.WirdNativeReminders.sync(state.reminders,{requestPermission:false});}catch(_){}
      nativeReminderStatus='تعذّر ضبط إشعارات الجهاز: '+(error&&error.message?error.message:'خطأ غير معروف');
      renderSettings();showToast('لم تُحفظ التذكيرات؛ تعذّر ضبط إشعارات الجهاز.');return;
    }
    if(!result.ok){
      if(result.code!=='permission-denied'){
        try{await window.WirdNativeReminders.sync(state.reminders,{requestPermission:false});}catch(_){}
      }
      const messages={
        'permission-denied':'لم يُمنح إذن الإشعارات. لم تتغير إعداداتك.',
        'schedule-readback-failed':'لم يؤكد النظام حفظ كل التذكيرات؛ لم نعتمد الإعداد الجديد.',
        'cancel-readback-failed':'لم نتأكد من إلغاء جميع التذكيرات؛ راجع إعدادات الإشعارات.',
        'plugin-unavailable':'إضافة الإشعارات غير موجودة في نسخة Android هذه.',
        'pending-unavailable':'تعذّر فحص قائمة التنبيهات المجدولة على الجهاز.'
      };
      nativeReminderStatus=messages[result.code]||'لم تكتمل مزامنة التذكيرات.';
      renderSettings();showToast(nativeReminderStatus);return;
    }
    const saved=await mutateAppState(draft=>{draft.reminders=next;},expected);
    if(!saved){
      try{await window.WirdNativeReminders.sync(state.reminders,{requestPermission:false});}catch(_){}
      nativeReminderStatus='تغيرت البيانات أو تعذر حفظ الإعداد محليًا؛ أُعيدت جدولة الإعداد المحفوظ قدر الإمكان.';
      renderSettings();return;
    }
    nativeReminderStatus=enabled
      ? 'جُدولت تذكيرات أذكار الصباح والمساء على الجهاز. قد يؤخرها وضع توفير الطاقة أو قيود النظام؛ لم نطلب صلاحية المنبهات الدقيقة.'
      : 'أُلغيت تذكيرات أذكار الصباح والمساء المجدولة على الجهاز.';
    clearInterval(reminderCheck);renderSettings();
    showToast(enabled?'تمت جدولة تذكيرات الصباح والمساء على الجهاز.':'تم إيقاف تذكيرات الصباح والمساء.');return;
  }

  if(enabled){
    if(!('Notification' in window)){showToast('متصفحك لا يدعم إشعارات النظام.');return;}
    const permission=await Notification.requestPermission();
    if(permission!=='granted'){showToast('لم يتم السماح بالإشعارات؛ لم يُفعّل التذكير.');return;}
  }
  const saved=await mutateAppState(draft=>{draft.reminders=next;},expected);
  if(!saved){renderSettings();return;}
  clearInterval(reminderCheck);
  if(enabled){void maybeRemind();reminderCheck=setInterval(()=>void maybeRemind(),15000);}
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
      ? (state.reminders.enabled?'تذكيرات أذكار الصباح والمساء مجدولة على الجهاز. قد يؤخرها وضع توفير الطاقة أو قيود النظام.':'لا توجد تذكيرات من وِرد مجدولة على الجهاز.')
      : (result.code==='permission-denied'?'إذن الإشعارات غير ممنوح؛ فعّله من إعدادات الجهاز.':'تعذّر التحقق من التذكيرات المجدولة؛ افتح الإعدادات وأعد حفظها.');
  }catch(_){nativeReminderStatus='تعذّر التحقق من التذكيرات؛ أعد حفظ الإعدادات بعد التحقق من صلاحية الإشعارات.';}
  renderSettings();
}

async function exportBackup(){
  let envelope=null;
  const prepared=await withStorageLock(async()=>{
    const current=loadLatestStateUnderLock();
    if(!current.ok){
      document.getElementById('backupStatus').textContent='لم تُتحقق سلامة الحالة المحفوظة؛ لم ننشئ نسخة قد تبدو كاملة. '+current.error;
      return false;
    }
    setLoadedState(current.loaded);
    try{
      // One portable encrypted image includes app state, Ihya progress,
      // timer state, and recovery journals.
      envelope=await vault.createPortableBackup();
      return true;
    }catch(error){
      document.getElementById('backupStatus').textContent='تعذر إنشاء النسخة المشفرة الكاملة: '+error.message;
      return false;
    }
  });
  if(!prepared||!envelope)return false;
  try{
    const serialized=JSON.stringify(envelope);
    const blob=new Blob([serialized],{type:'application/json'});
    const limit=window.WirdSecureVaultCore.MAX_BACKUP_FILE_BYTES;
    if(!Number.isFinite(blob.size)||blob.size<=0||blob.size>limit){
      document.getElementById('backupStatus').textContent='تعذر التصدير: الحجم الفعلي للخزنة المشفرة يتجاوز 8 ميبيبايت؛ لم يُنشأ ملف ناقص.';
      return false;
    }
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=`wird-encrypted-vault-${todayKey()}.json`;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    document.getElementById('backupStatus').textContent='أُنشئت نسخة مشفرة كاملة من وِرد تشمل الحالة والتقدم والمؤقت وسجلات الاسترداد. استخدم عبارة مرور الخزنة نفسها عند استعادتها على جهاز آخر.';
    return true;
  }catch(error){
    document.getElementById('backupStatus').textContent='تعذر تجهيز ملف النسخة المشفرة: '+error.message;
    return false;
  }
}
async function importBackup(file){
  if(!file)return;
  const limit=window.WirdSecureVaultCore.MAX_BACKUP_FILE_BYTES;
  if(!Number.isFinite(file.size)||file.size<=0||file.size>limit){
    document.getElementById('backupStatus').textContent='يجب أن يكون حجم ملف النسخة الفعلي أكبر من صفر ولا يتجاوز 8 ميبيبايت.';
    document.getElementById('importData').value='';
    return;
  }
  const reader=new FileReader();
  reader.onload=async()=>{
    try{
      const text=String(reader.result==null?'':reader.result);
      const actualSize=new Blob([text]).size;
      if(actualSize!==file.size||actualSize<=0||actualSize>limit)throw new Error('حجم محتوى الملف المقروء لا يطابق حجمه الفعلي أو يتجاوز 8 ميبيبايت.');
      const data=JSON.parse(text);

      if(data&&data.format==='wird-encrypted-vault-backup'){
        const importedRecords=await vault.decodePortableBackup(data);
        if(!confirm('هذه نسخة مشفرة كاملة من وِرد، وستستبدل الحالة والتقدم والمؤقت وسجلات الاسترداد الحالية. إذا فشل التحقق المباشر بعد الكتابة فسيحاول التطبيق التراجع تلقائيًا إلى سجل الخزنة السابق. وإذا تعذّر إثبات سلامة التراجع فستنتقل الخزنة إلى وضع الحماية وتُوقف الكتابة. بعد نجاح الاستيراد والتحقق منه لا تتوفر وظيفة تراجع يدوي داخل التطبيق. احتفظ بنسخة مستقلة قبل المتابعة. هل تتابع؟'))return;
        const imported=await withStorageLock(async()=>{
          await vault.replaceRecords(importedRecords);
          const latest=stateStore.load(defaultState);
          if(latest.blocked||latest.corrupt||!latest.persistent){
            setLoadedState(latest);
            document.getElementById('backupStatus').textContent=latest.notice||'تعذر التحقق من بيانات النسخة قبل اعتمادها.';
            return false;
          }
          setLoadedState(latest);
          startupBlocked=false;startupCorrupt=false;startupNotice='';
          activeTab=state.activeTab||'today';
          sessionTimerState=restoreSessionTimer();
          render();
          return true;
        });
        if(!imported)return false;
        document.getElementById('backupStatus').textContent='تم استيراد الخزنة الكاملة وفك تشفيرها والتحقق من القراءة الراجعة. أُدرجت بيانات التطبيق والإحياء والمؤقت.';
        if(window.WirdNativeReminders&&window.WirdNativeReminders.isNative())void restoreNativeReminderSchedules();
        showToast('تم استيراد الخزنة المشفرة والتحقق منها.');
        return true;
      }

      // Backward compatibility: old state-only JSON backups remain importable,
      // but are explicitly identified as plaintext and never exported again.
      const checked=window.WirdCore.validateBackup(data);
      if(!checked.valid)throw new Error(checked.error||'بيانات النسخة غير صالحة');
      if(!confirm('تحذير: هذه نسخة قديمة غير مشفرة وتحتوي حالة التطبيق فقط، ولا تشمل تقدم الإحياء أو المؤقت. تجنب مشاركتها أو حفظها في مكان عام. هل تريد استيرادها داخل الخزنة المشفرة الحالية؟'))return;
      const imported=await withStorageLock(async()=>{
        const storeStatus=stateStore.getStatus();
        if(storeStatus.blocked&&!storeStatus.recoverable&&!startupCorrupt){
          document.getElementById('backupStatus').textContent='الاستيراد متوقف؛ توجد معاملة استرداد غير قابلة للتحقق. احتفظ بالبيانات الحالية.';
          return false;
        }
        if(storeStatus.blocked&&storeStatus.recoverable){
          const recovery=stateStore.recoverPersistence();
          if(!recovery.ok){
            document.getElementById('backupStatus').textContent='تعذرت إعادة محاولة الاسترداد: '+recovery.error;
            return false;
          }
        }
        const latest=stateStore.load(defaultState);
        if(latest.corruptArchiveConflict){
          setLoadedState(latest);
          document.getElementById('backupStatus').textContent=latest.notice||'تعذر أرشفة الحالة التالفة دون استبدال بيانات سابقة.';
          return false;
        }
        if(latest.blocked&&!latest.corrupt||!latest.persistent&&!latest.corrupt){
          setLoadedState(latest);
          document.getElementById('backupStatus').textContent='تعذر التحقق من التخزين قبل الاستيراد؛ لم نغيّر البيانات.';
          return false;
        }
        setLoadedState(latest);
        const result=stateStore.importState(checked.state);
        if(!result.ok){
          document.getElementById('backupStatus').textContent=result.rolledBack
            ?'فشل الاستيراد وأُعيدت الحالة السابقة بعد التحقق.'
            :'فشل الاستيراد؛ تعذر تأكيد التراجع. بقيت الخزنة في وضع الحماية.';
          return false;
        }
        state=result.state;startupNotice='';startupCorrupt=false;startupBlocked=false;
        activeTab=state.activeTab||'today';
        render();
        return true;
      });
      if(imported){
        document.getElementById('backupStatus').textContent='استُوردت النسخة القديمة غير المشفرة إلى الخزنة الجديدة، مع الإبقاء على تقدم الإحياء والمؤقت الحاليين.';
        showToast('تم استيراد حالة التطبيق القديمة إلى الخزنة المشفرة.');
      }
      return imported;
    }catch(error){
      document.getElementById('backupStatus').textContent='تعذر الاستيراد: '+error.message;
      return false;
    }finally{
      document.getElementById('importData').value='';
    }
  };
  reader.onerror=()=>{document.getElementById('backupStatus').textContent='تعذرت قراءة ملف النسخة.';document.getElementById('importData').value='';};
  reader.readAsText(file);
}

function updateStorageProtectionStatus(){
  const protection=vault.storagePersistence;
  const status=document.getElementById('backupStatus');
  const button=document.getElementById('requestStoragePersistence');
  if(button)button.hidden=!protection.supported||protection.granted;
  if(status){
    status.textContent=protection.granted
      ?'حماية التخزين الدائم مفعّلة لهذا الموقع وفق إفادة المتصفح. احتفظ مع ذلك بنسخة مشفرة خارج الجهاز.'
      :protection.supported
        ?(protection.requested
          ?'لم يمنح المتصفح حماية التخزين الدائم. أبقِ نسخة مشفرة خارج الجهاز؛ وقد يظل التخزين معرضًا للإخلاء.'
          :'التخزين الدائم غير مفعّل حاليًا. يمكنك طلب الحماية؛ قد يعرض Firefox نافذة إذن. احتفظ بنسخة مشفرة خارج الجهاز.')
        :'لا يتيح هذا المتصفح طلب حماية التخزين الدائم. أبقِ نسخة مشفرة خارج الجهاز.';
  }
}

async function bootWirdApp(){
  await vault.ready;
  updateStorageProtectionStatus();
  const booted=await withStorageLock(async()=>{
    startupState=stateStore.load(defaultState);
    setLoadedState(startupState);
    activeTab=state.activeTab||'today';
    sessionTimerState=restoreSessionTimer();
    return true;
  });
  if(!booted||!vault.isOpen)throw new Error('تعذر فتح الخزنة داخل قفل التخزين المشترك.');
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

document.getElementById('themeToggle').addEventListener('click',async()=>{
  const expected=cloneState(state);
  const nextTheme=expected.theme==='dark'?'light':'dark';
  const saved=await mutateAppState(draft=>{draft.theme=nextTheme;},expected);
  if(saved)document.body.classList.toggle('dark',state.theme==='dark');
  else render();
});
function revealAddedWird(id) {
  const card = Array.from(document.querySelectorAll('.awrad-card'))
    .find(item => item.dataset.wirdId === id);
  if (!card) return;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  card.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  try { card.focus({ preventScroll: true }); }
  catch (_) { card.focus(); }
}

document.getElementById('addWirdForm').addEventListener('submit',async event=>{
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
  const saved=await commitAwradChange(next=>{next.personal.unshift(wird);},'أُضيف الورد إلى قائمتك.');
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
document.querySelectorAll('[data-adhkar-kind]').forEach(button=>button.addEventListener('click',()=>{
  const next=button.dataset.adhkarKind;
  if(next!=='morning'&&next!=='evening')return;
  activeAdhkarKind=next;
  renderAdhkar();
}));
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
  if(detail.tab==='daily-adhkar'){activeAdhkarKind=detail.reminder==='evening'?'evening':'morning';switchTab('daily-adhkar');}
  else if(detail.tab==='ihya')switchTab('ihya');
  else switchTab('settings');
});
document.getElementById('retryStorageRecovery').addEventListener('click',async()=>{
  await withStorageLock(async()=>{
    const result=stateStore.recoverPersistence();
    if(!result.ok){document.getElementById('backupStatus').textContent='تعذرت إعادة محاولة الاسترداد: '+result.error;return false;}
    const latest=stateStore.load(defaultState);
    if(latest.blocked||latest.corrupt||!latest.persistent){
      setLoadedState(latest);
      document.getElementById('backupStatus').textContent=latest.notice||'لم يكتمل التحقق من الاسترداد.';
      render();return false;
    }
    setLoadedState(latest);startupBlocked=false;startupCorrupt=false;
    startupNotice='استُعيدت آخر حالة سليمة بعد التحقق من سجل المعاملة الدائم.';
    document.getElementById('backupStatus').classList.remove('integrity-warning');
    render();showToast('اكتمل استرداد البيانات والتحقق منها.');
    return true;
  });
});
document.getElementById('requestStoragePersistence').addEventListener('click',async()=>{
  const button=document.getElementById('requestStoragePersistence');
  button.disabled=true;
  document.getElementById('backupStatus').textContent='ينتظر وِرد قرار المتصفح؛ قد تظهر نافذة إذن منفصلة. لا تغلق التطبيق أثناء ذلك.';
  try{
    await vault.requestStoragePersistence();
    updateStorageProtectionStatus();
    if(vault.storagePersistence.granted)showToast('تم تفعيل حماية التخزين الدائم وفق إفادة المتصفح.');
  }catch(error){
    document.getElementById('backupStatus').textContent='تعذر طلب حماية التخزين الدائم: '+error.message+' احتفظ بنسخة مشفرة خارج الجهاز.';
  }finally{
    button.disabled=false;
    button.hidden=!vault.storagePersistence.supported||vault.storagePersistence.granted;
  }
});
document.getElementById('exportData').addEventListener('click',exportBackup);
document.getElementById('importData').addEventListener('change',e=>importBackup(e.target.files[0]));

window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;const b=document.getElementById('installButton');b.hidden=false;});
document.getElementById('installButton').addEventListener('click',async()=>{if(!installPrompt){showToast('من قائمة المتصفح اختر «إضافة إلى الشاشة الرئيسية».');return;}installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;document.getElementById('installButton').hidden=true;});
window.addEventListener('appinstalled',()=>showToast('تم تثبيت وِرد على جهازك.'));
window.addEventListener('hashchange',()=>switchTab(location.hash.replace('#',''),false));
window.addEventListener('focus', () => { void refreshStoreFromAnotherWindow(); void maybeRemind(); void tickSessionTimer(false); syncSessionTimerTicker(); });
document.addEventListener('visibilitychange', () => { void refreshStoreFromAnotherWindow(); void maybeRemind(); tickSessionTimer(false); syncSessionTimerTicker(); });
window.addEventListener('wird:vault-committed',()=>{void refreshStoreFromAnotherWindow();void refreshSessionTimerFromAnotherWindow();});

// تسجيل التخزين المؤقت للعمل دون اتصال عند تشغيل التطبيق عبر HTTPS أو localhost.
if('serviceWorker' in navigator && (location.protocol==='https:'||location.hostname==='localhost')){
  window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
}

if(window.WirdNativeReminders&&window.WirdNativeReminders.isNative()){void restoreNativeReminderSchedules();}
else if(state.reminders.enabled && 'Notification' in window && Notification.permission==='granted') reminderCheck=setInterval(()=>void maybeRemind(),15000);
const initialTab=location.hash.replace('#','')||activeTab;
render();switchTab(initialTab,false);
if(sessionTimerNeedsRecoveryPersist){sessionTimerNeedsRecoveryPersist=false;const expected=sessionTimerStoredRaw;void persistSessionTimer(sessionTimerState,expected).then(saved=>{if(!saved)sessionTimerNeedsRecoveryPersist=true;});}
if(startupBlocked&&stateStore.getStatus().recoverable){
  void withStorageLock(async()=>{
    const recovery=stateStore.recoverPersistence();
    if(!recovery.ok)return false;
    const latest=stateStore.load(defaultState);
    if(latest.blocked||latest.corrupt||!latest.persistent){setLoadedState(latest);render();return false;}
    setLoadedState(latest);renderSettings();render();
    showToast('اكتمل الاسترداد التلقائي بعد الحصول على قفل التخزين المشترك.');
    return true;
  },true);
}
void tickSessionTimer(false);syncSessionTimerTicker();
if(startupNotice) setTimeout(()=>showToast(startupNotice),350);

}

function showVaultBootFailure(error){
  const panel=document.createElement('section');
  panel.setAttribute('role','alert');
  panel.setAttribute('aria-live','assertive');
  panel.style.cssText='max-width:620px;margin:12vh auto;padding:24px;border:1px solid #b45309;border-radius:16px;background:#fffefa;color:#263c31;direction:rtl;line-height:1.9;font-family:inherit;';
  const heading=document.createElement('h1');
  heading.textContent='تعذر تهيئة تطبيق وِرد';
  const detail=document.createElement('p');
  detail.textContent=(error&&error.message?error.message:'حدث خطأ غير متوقع.')+' لم تُحذف بياناتك ولم تُستبدل. لا تمسح بيانات التطبيق أو المتصفح؛ عالج السبب ثم أعد التحميل.';
  panel.append(heading,detail);
  document.body.replaceChildren(panel);
}
void bootWirdApp().catch(showVaultBootFailure);
