import {defaultAcademicCalendar,universityTerms,universityEventTypes} from './academic-default.js';
import { items,sections,sectionGroups,palettes,rewards,successReward,storeArt,defaultAppearance,glassRange,durations,referralPoints,specialties,noteIcons } from './catalog.js?v=20261212-8';
import { readReferralInvite,telegramInviteUrl } from './invite.js';
import {UNIVERSITY_GROUPS_DATA,normalizeGroupLink} from './university-directory.js?v=3';
import {gpaPage,setupGpaCalculator} from './gpa.js?v=1';
let directorySearch='';
let directoryCategory=null;
let groupLinks={}, customUniversityGroups=[], groupLinksRequest=0;
let pinnedStorageKey, pinnedItems=[];

const telegramLaunch = /(?:^#|[&?])tgWebApp/.test(location.hash) || new URLSearchParams(location.search).has('tgWebAppStartParam')
  || sessionStorage.getItem('__telegram__initParams');
if (telegramLaunch && !window.Telegram?.WebApp) {
  await new Promise(resolve => {
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-web-app.js';
    script.onload = script.onerror = resolve;
    document.head.append(script);
  });
}
const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.disableClosingConfirmation?.();
if (tg?.initData) {
  tg.expand();
  const inset = () => {
    for (const edge of ['top','bottom']) {
      const system = tg.safeAreaInset?.[edge] || 0;
      const content = tg.contentSafeAreaInset?.[edge] || 0;
      document.documentElement.style.setProperty('--tg-'+edge,Math.max(system,content)+'px');
    }
  };
  tg.onEvent('safeAreaChanged',inset);
  tg.onEvent('contentSafeAreaChanged',inset);
  inset();
}
const page = document.querySelector('#page');
const dialog = document.querySelector('#dialog');
const notice = document.querySelector('#notice');
dialog.addEventListener('close',()=>{
  document.documentElement.style.setProperty('--glass-transparency',(profile?.appearance?.transparency ?? glassRange.defaultValue)+'%');
});
const launch = {startParam:tg?.initDataUnsafe?.start_param,hash:location.hash,search:location.search};
const invite = null;
let referralLaunch = readReferralInvite(launch);
const icon = (name) => '<i aria-hidden="true" data-icon="'+name+'" style="--icon:url(/icons/'+name+'.svg)"></i>';
setupGpaCalculator(page,icon);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (v) => Number(v || 0).toLocaleString('en-US');
const remainingTime=(value,now=Date.now())=>{const minutes=Math.max(0,Math.ceil((value-now)/60000));const days=Math.floor(minutes/1440);const hours=Math.floor((minutes%1440)/60);const rest=minutes%60;return [days&&num(days)+' يوم',hours&&num(hours)+' ساعة',!days&&!hours&&num(rest)+' دقيقة'].filter(Boolean).join(' و ');};
let room, socket, user, profile, bot, shortName, clockOffset = 0, chosen = 5, tab = 'dashboard', category = 0, pact = '', inviteDismissed = false;
let viewKey, noticeTimeout, revisited;
let preparingInvite = false;
let expiryTimer;

let purchaseBusy = false;
let activityDay;
let adminData, adminSearch = '', adminBusy = false, blocked = '';
let appointmentsData=null,appointmentsBusy=false;
let calendarCursor=null,calendarSelected=null;
let visualUpdatePending = false;
let tourIndex=-1,tourPositionTimer;
const guestId = sessionStorage.getItem('methaq-guest') || Array.from(crypto.getRandomValues(new Uint8Array(18)), b=>b.toString(16).padStart(2,'0')).join('');
sessionStorage.setItem('methaq-guest',guestId);
const name = new URLSearchParams(location.search).get('name') || 'ضيف ميثاق';

function toast(message) {
  clearTimeout(noticeTimeout);
  notice.innerHTML=`<button type="button" class="notice-close" aria-label="إغلاق التنبيه">×</button><span class="notice-icon">${icon('circle-check')}</span><span class="notice-message"></span><span class="notice-progress" aria-hidden="true"></span>`;
  notice.querySelector('.notice-message').textContent=message;
  notice.classList.remove('is-held');
  noticeRemaining=3000;
  armNotice();
}
let noticeRemaining=3000,noticeStarted=0;
function clearNotice(){clearTimeout(noticeTimeout);notice.innerHTML='';notice.classList.remove('is-held');}
function armNotice(){noticeStarted=performance.now();notice.style.setProperty('--notice-duration',noticeRemaining+'ms');noticeTimeout=setTimeout(clearNotice,noticeRemaining);}
notice.addEventListener('pointerdown',event=>{
  if(!notice.textContent||event.target.closest('.notice-close'))return;
  noticeRemaining=Math.max(0,noticeRemaining-(performance.now()-noticeStarted));
  clearTimeout(noticeTimeout);notice.classList.add('is-held');notice.setPointerCapture?.(event.pointerId);
});
const resumeNotice=()=>{if(!notice.classList.contains('is-held')||!notice.textContent)return;notice.classList.remove('is-held');armNotice();};
notice.addEventListener('pointerup',resumeNotice);notice.addEventListener('pointercancel',resumeNotice);
notice.addEventListener('click',event=>{if(event.target.closest('.notice-close'))clearNotice();});
const tourSteps=[
  {selector:'.student-profile',title:'حسابك في ميثاق',text:'هنا تظهر صورتك وتحديثات مهامك.'},
  {selector:'.home-timer',title:'حدّد وقت التركيز',text:'حرّك مقبض الدائرة لتحديد المدة، أو اختر ٥ دقائق من الاختيارات السريعة للتجربة.'},
  {selector:'[data-action="startSolo"]',title:'ابدأ المؤقت',text:'بعد تحديد المدة، اضغط ابدأ التركيز.'},
  {selector:'.dock [data-tab="appointments"]',title:'مواعيدك وملاحظاتك',text:'أضف الاختبارات والتسليمات، واكتب ملاحظاتك من التبويب الثاني.'},
  {selector:'.dock [data-tab="chapters"]',title:'مذاكرة الشابترات',text:'افتح مقررًا، وعلّم على كل شابتر تنتهي منه عشان تتابع تقدّمك.'}
];
const tourStorageKey=()=>`methaq.tour.v1.${user?.id||guestId}`;
function positionTour(){
  const layer=document.querySelector('.tour-layer');
  const target=document.querySelector(tourSteps[tourIndex]?.selector);
  if(!layer||!target)return;
  const rect=target.getBoundingClientRect();
  const highlight=layer.querySelector('.tour-highlight');
  Object.assign(highlight.style,{left:Math.max(6,rect.left-6)+'px',top:Math.max(6,rect.top-6)+'px',width:Math.min(innerWidth-12,rect.width+12)+'px',height:Math.min(innerHeight-12,rect.height+12)+'px'});
  const card=layer.querySelector('.tour-card');
  const width=Math.min(350,innerWidth-28);
  card.style.width=width+'px';
  card.style.left=Math.max(14,Math.min(innerWidth-width-14,rect.left+rect.width/2-width/2))+'px';
  const height=card.offsetHeight;
  const below=innerHeight-rect.bottom;
  card.style.top=(below>=height+24?Math.min(innerHeight-height-14,rect.bottom+16):Math.max(14,rect.top-height-16))+'px';
  card.classList.toggle('points-up',below>=height+24);
}
function showTourStep(){
  const step=tourSteps[tourIndex];
  const target=document.querySelector(step?.selector);
  if(!step||!target)return endTour(true);
  let layer=document.querySelector('.tour-layer');
  if(!layer){layer=document.createElement('div');layer.className='tour-layer';document.body.append(layer);}
  const last=tourIndex===tourSteps.length-1;
  layer.innerHTML=`<div class="tour-highlight"></div><section class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title"><button type="button" class="tour-close" data-action="tourSkip" aria-label="تخطي الجولة">×</button><small>${num(tourIndex+1)} من ${num(tourSteps.length)}</small><h2 id="tour-title">${step.title}</h2><p>${step.text}</p><div class="tour-progress">${tourSteps.map((_,index)=>`<i class="${index<=tourIndex?'done':''}"></i>`).join('')}</div><div class="tour-actions">${tourIndex?'<button type="button" class="plain" data-action="tourPrevious">السابق</button>':'<button type="button" class="plain" data-action="tourSkip">تخطي الجولة</button>'}<button type="button" class="primary" data-action="tourNext">${last?'ابدأ الآن':'التالي'}</button></div></section>`;
  target.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center',inline:'center'});
  clearTimeout(tourPositionTimer);tourPositionTimer=setTimeout(positionTour,260);
}
function startTour(){
  if(room?.phase==='active')return toast('الجولة متاحة بعد انتهاء جلسة التركيز.');
  if(dialog.open)dialog.close();
  tab='home';tourIndex=0;render(true);
  requestAnimationFrame(showTourStep);
}
function endTour(save=true){
  document.querySelector('.tour-layer')?.remove();tourIndex=-1;clearTimeout(tourPositionTimer);
  if(save){
    if(profile)profile.tourSeen=true;
    try{localStorage.setItem(tourStorageKey(),'done');}catch{/* Private mode. */}
    if(socket?.connected)socket.emit('completeTour',{},()=>{});
  }
  showSoloSwipeGuide();
}
function maybeStartTour(){
  let completed=Boolean(profile?.tourSeen);try{completed ||= localStorage.getItem(tourStorageKey())==='done';}catch{/* Private mode. */}
  const mobile=matchMedia('(max-width:720px)').matches;
  if(mobile&&!completed&&!room&&!blocked)setTimeout(()=>!room&&tourIndex<0&&startTour(),700);
}
addEventListener('resize',()=>tourIndex>=0&&positionTour());
addEventListener('scroll',()=>tourIndex>=0&&requestAnimationFrame(positionTour),{passive:true});
function emit(event,payload={}) {
  if (!socket?.connected) return;
  socket.timeout(12000).emit(event,payload,(error,response) => {
    if (response?.error) toast(response.error);
    else if (error) return;
    else if (['buy','equip','protect'].includes(event)) toast('تم تحديث مخزونك.');
    else if (event==='customPalette') toast('تم حفظ ألوانك.');
    else if (event==='appearance') toast('تم حفظ المظهر.');
    else if (event==='directInvite') toast('أُرسلت الدعوة داخل ميثاق.');
    else if (event==='resetAppearance') toast('عاد المظهر إلى الإعداد الافتراضي.');
    else if (event==='claimReferral') toast('تمت إضافة 100 نقطة لك ولصديقك.');
  });
}
function avatar(person) {
  const classes = 'avatar'+(person?.equipped?.frame ? ' gold-frame':'')+'';
  const photo = person?.photo;
  return photo && /^https:\/\//i.test(photo)
    ? '<img class="'+classes+'" src="'+esc(photo)+'" alt="" referrerpolicy="no-referrer">'
    : '<span class="'+classes+'" aria-hidden="true">'+(esc(person?.name?.[0]) || icon('user-round'))+'</span>';
}
function updateAccountHighlight(advance=false) {
  const control=document.querySelector('.account-highlight');
  if (!control) return;
  if (advance && (document.hidden || control.matches(':focus-visible') ||
      (matchMedia('(hover: hover)').matches && control.matches(':hover')))) return;
  const now=serverNow();
  const nextAppointment=(appointmentsData||[]).reduce((closest,item)=>{
    const dueAt=Number(item.due_at);
    if (item.completed || !Number.isFinite(dueAt) || dueAt<now) return closest;
    return !closest || dueAt<Number(closest.due_at)?item:closest;
  },null);
  const chaptersLeft=chapterSubjects.reduce((total,subject)=>total+Math.max(0,subject.chapters.length-subject.checked.length),0);
  const notesLeft=(textNotes||[]).filter(note=>!note.done).length;
  const highlights=[];
  if (nextAppointment) {
    const day=appointmentDayKey(nextAppointment.due_at);
    const when=day===appointmentDayKey(now)?' · اليوم':day===appointmentDayKey(now+86400000)?' · بكرة':'';
    highlights.push({target:'appointments',text:`أقرب موعد: ${nextAppointment.title}${when}`});
  }
  if (!nextAppointment) {
    const overdue=(appointmentsData||[]).filter(item=>!item.completed && Number(item.due_at)<now).length;
    if (overdue) highlights.push({target:'appointments',text:`مواعيد تحتاج متابعة: ${num(overdue)}`});
  }
  if (chaptersLeft) highlights.push({target:'chapters',text:`الشابترات المتبقية: ${num(chaptersLeft)}`});
  if (notesLeft) highlights.push({target:'notes',text:`ملاحظات غير منجزة: ${num(notesLeft)}`});
  if (appointmentsData?.every(item=>item.completed)) {
    highlights.push({target:'appointments',text:'أنجزت كل مواعيدك'});
  }
  highlights.push(
    {target:'chapters',text:'أضف الآن شابترات لمذاكرتك'},
    {target:'appointments',text:'أضف موعدك عشان ما يفوتك'},
    {target:'notes',text:'دوّن مهامك وتابع إنجازها'}
  );
  control.hidden=Boolean(blocked || room?.phase==='active');
  if (control.hidden) return;
  const label=control.querySelector('.account-highlight-label');
  const current=highlights.findIndex(item=>item.target===control.dataset.tab && item.text===label.textContent);
  const index=advance?(current+1)%highlights.length:Math.max(0,current);
  const {target,text}=highlights[index];
  if (label.textContent===text && control.dataset.tab===target) return;
  control.dataset.tab=target;
  control.title=text;
  control.removeAttribute('aria-current');
  label.textContent=text;
  if (advance && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    label.animate?.([{transform:'translateY(100%)'},{transform:'translateY(0)'}],{duration:340,easing:'cubic-bezier(.22,1,.36,1)'});
  }
}
function account() {
  const accountElement = document.querySelector('#account');
  const equipped = profile?.equipped;
  const content = `${avatar({...user,equipped})}<div class="account-profile-copy">
    <button type="button" class="account-highlight" hidden><span class="account-highlight-badge" aria-hidden="true">!</span><span class="account-highlight-window"><span class="account-highlight-label"></span></span></button>
  </div>`;
  if (accountElement.dataset.content !== content) {
    accountElement.innerHTML = content;
    accountElement.dataset.content = content;
  }
  updateAccountHighlight();
}
const button = (action,label,type='secondary',symbol='',value='') => `<button type="button" class="${type}" data-action="${action}" data-value="${value}">${symbol ? icon(symbol):''}${label}</button>`;
const heading = (title,caption='') => `<div class="heading"><div class="heading-copy"><h1>${title}</h1>${caption?'<p>'+caption+'</p>':''}</div></div>`;
const isInvite = () => invite && !inviteDismissed && (!room || revisited);

const breakDuration=minutes=>minutes<=25?5:minutes<=50?10:minutes<=90?12:minutes<=120?15:20;
const dialProgress = (minutes) => minutes<=25 ? Math.max(0,minutes) : Math.min(100,25+(minutes-25)*75/155);
// The selectable 5–180 minute range is one clockwise revolution.
const durationDialProgress = (minutes) => Math.max(0,Math.min(100,(Number(minutes)-5)*100/175));
function decorationStyle() {
  const key = profile?.equipped?.decoration;
  return specialties[key] ? 'data-decoration="'+key+'" style="--decoration:'+storeArt[key]+'"' : '';
}
function decorationIcon() {
  const key = profile?.equipped?.decoration;
  return specialties[key] ? '<span class="decoration-art" aria-hidden="true">'+icon(items[key][3])+'</span>' : '';
}
const dialHandlePosition=progress=>{const angle=progress*3.6*Math.PI/180;return `left:${50+48*Math.sin(angle)}%;top:${50-48*Math.cos(angle)}%`;};
function dial(text,label,progress=0,interactive=false,solo=false) {
  return `<div class="orbit"><div class="dial ${interactive?'interactive-dial':''}" style="--progress:${progress}" ${interactive?'role="slider" aria-label="مدة الجلسة" aria-valuemin="5" aria-valuemax="180" aria-valuenow="'+chosen+'" tabindex="0"':''}>${interactive?`<span class="dial-handle" style="${dialHandlePosition(progress)}" aria-hidden="true"></span>`:''}<div class="dial-content">${icon(interactive||solo?'timer':'lock-keyhole')}<strong class="digits" id="${solo?'solo-clock':'digits'}" dir="ltr">${text}</strong>${label?`<small id="${solo?'solo-status':'dial-label'}">${label}</small>`:''}</div>
    ${solo?`<div class="solo-dial-trigger" role="group" tabindex="0" aria-label="خيارات مؤقت التركيز" aria-keyshortcuts="ArrowRight ArrowLeft Escape" aria-controls="solo-dial-controls" aria-describedby="solo-timer-hint"></div>
      <div id="solo-dial-controls" class="solo-dial-controls" data-reveal="${soloControl}" ${soloControl?'':'hidden'}>
        ${button('pauseSolo',soloSession.pausedMs===undefined?'إيقاف مؤقت':'استئناف','solo-dial-action '+(soloSession.pausedMs===undefined?'solo-action-pause':'solo-action-resume'),soloSession.pausedMs===undefined?'circle-pause':'circle-play')}
        ${button('endSolo','إيقاف','solo-dial-action solo-action-cancel','circle-stop')}
      </div>`:''}</div>
  ${interactive||solo?'':`<span class="satellite one">${icon('user-round')}</span><span class="satellite two">${icon('user-round')}</span>`}</div>`;
}
const pinnedItemTypes={chapter:'مقرر',note:'ملاحظة',group:'قروب'};
const pinnedSections={chapter:'المذاكرة',note:'ملاحظاتي',group:'قروبات الجامعة',appointment:'مواعيدي',academic:'تقويم الجامعة'};
let activeDashboardPin;
function getPinnedItems() {
  const key='methaq.pins.'+(user?.id??tg?.initDataUnsafe?.user?.id??'guest:'+guestId);
  if (key!==pinnedStorageKey) {
    pinnedStorageKey=key;
    activeDashboardPin=undefined;
    try {
      const saved=JSON.parse(localStorage.getItem(key));
      pinnedItems=Array.isArray(saved)?saved.filter(item=>item&&Object.hasOwn(pinnedSections,item.kind)&&typeof item.id==='string'):[];
    } catch { pinnedItems=[]; }
  }
  return pinnedItems;
}
function pinControl(kind,id,title=pinnedItemTypes[kind]??'موعد',swipe=false) {
  const pinned=getPinnedItems().some(item=>item.kind===kind&&item.id===id);
  const label=`${pinned?'إلغاء التثبيت':'تثبيت'} · ${esc(title)}`;
  return `<button type="button" class="pin-control${swipe?' swipe-pin-control':''}" data-action="togglePin" data-kind="${kind}" data-value="${esc(id)}"
    aria-pressed="${pinned}" aria-label="${label}" title="${label}">${icon(pinned?'pin-off':'pin')}</button>`;
}
function findUniversityGroup(id) {
  return customUniversityGroups.find(group=>group.id===id) || Object.values(UNIVERSITY_GROUPS_DATA)
    .flatMap(category=>category.sections.flatMap(section=>section.entries)).find(group=>group.id===id);
}
function pinnedItemDetails({kind,id}) {
  if (kind==='chapter') {
    const subject=chapterSubjects.find(item=>item.id===id);
    return subject&&{title:subject.name,symbol:'book-open',action:'openChapterSubject'};
  }
  if (kind==='note') {
    const note=textNotes?.find(item=>item.id===id);
    return note&&{title:note.body.replace(/\s+/g,' ').slice(0,120),symbol:Object.hasOwn(noteIcons,note.icon)?note.icon:'notebook-pen',action:'openPinnedNote'};
  }
  if (kind==='appointment'||kind==='academic') {
    const event=(kind==='appointment'?appointmentsData:academicData.events)?.find(item=>item.id===id);
    return event&&{title:event.title,symbol:kind==='appointment'?'calendar-clock':'calendar-days',
      action:kind==='appointment'?'openPinnedAppointment':'openPinnedAcademic'};
  }
  const group=findUniversityGroup(id);
  return group&&{title:group.title,symbol:'users',action:'openPinnedGroup',link:normalizeGroupLink(groupLinks[id])};
}
function dashboardPins() {
  const items=getPinnedItems().map(item=>({item,details:pinnedItemDetails(item)})).filter(entry=>entry.details);
  if (!items.length) return '';
  const count=items.length;
  const active=Math.max(0,items.findIndex(({item})=>`${item.kind}:${item.id}`===activeDashboardPin));
  const rows=items.map(({item,details},index)=>{
    const depth=(index-active+count)%count;
    const {title,symbol,action,link}=details;
    const content=`<span class="dashboard-pin-icon">${icon(symbol)}</span>
      <span class="dashboard-pin-copy"><small>${pinnedSections[item.kind]}</small>
      <bdi class="dashboard-pin-name">${esc(title)}</bdi></span>${link?icon('external-link'):''}`;
    return `<li data-pin-key="${item.kind}:${esc(item.id)}" data-depth="${depth}" ${depth?'inert':''}>${link?`<a class="dashboard-pin-open" href="${esc(link)}" target="_blank" rel="noopener noreferrer" draggable="false">${content}</a>`:
      `<button type="button" class="dashboard-pin-open" data-action="${action}" data-value="${esc(item.id)}">${content}</button>`}${pinControl(item.kind,item.id,title)}</li>`;
  }).join('');
  return `<section class="dashboard-pins" aria-labelledby="dashboard-pins-title">
    <header class="dashboard-pins-header">
      <h2 id="dashboard-pins-title">المثبّتات</h2>
      ${count>1?`<div class="dashboard-pin-navigation">
        <button type="button" data-action="cycleDashboardPin" data-value="-1" aria-label="المثبّت السابق" aria-controls="dashboard-pin-stack">${icon('chevron-right')}</button>
        <span class="dashboard-pin-position" role="status" dir="ltr">${num(active+1)} / ${num(count)}</span>
        <button type="button" data-action="cycleDashboardPin" data-value="1" aria-label="المثبّت التالي" aria-controls="dashboard-pin-stack">${icon('chevron-left')}</button>
      </div>`:''}
    </header>
    <ul class="dashboard-pin-stack" id="dashboard-pin-stack" role="list" data-index="${active}" data-layers="${Math.min(3,count)}">${rows}</ul>
  </section>`;
}
function layerDashboardPins(stack,active,direction=1) {
  const count=stack.children.length;
  Array.from(stack.children).forEach((card,index)=>{
    const depth=((index-active)*direction+count)%count;
    card.dataset.depth=depth;
    card.inert=depth!==0;
  });
}
function moveDashboardPin(stack,direction) {
  if (!stack?.isConnected||stack.children.length<2) return;
  const count=stack.children.length;
  const active=(Number(stack.dataset.index)+direction+count)%count;
  activeDashboardPin=stack.children[active].dataset.pinKey;
  stack.dataset.index=active;
  layerDashboardPins(stack,active);
  stack.previousElementSibling.querySelector('.dashboard-pin-position').textContent=`${num(active+1)} / ${num(count)}`;
}
function savePinnedItems(next) {
  try {
    localStorage.setItem(pinnedStorageKey,JSON.stringify(next));
    pinnedItems=next;
    return true;
  } catch { toast('تعذّر حفظ العناصر المثبّتة على هذا الجهاز.'); return false; }
}
function removePin(kind,id) {
  const items=getPinnedItems();
  const remaining=items.filter(item=>item.kind!==kind||item.id!==id);
  if (remaining.length!==items.length) savePinnedItems(remaining);
}
function togglePinnedItem(control) {
  const {kind,value:id}=control.dataset;
  if (!Object.hasOwn(pinnedSections,kind)) return;
  const items=getPinnedItems();
  const pinned=items.some(item=>item.kind===kind&&item.id===id);
  if (!pinned&&!pinnedItemDetails({kind,id})) return;
  const next=pinned?items.filter(item=>item.kind!==kind||item.id!==id):[{kind,id},...items];
  if (!savePinnedItems(next)) return;
  const stack=control.closest('.dashboard-pin-stack');
  if (stack&&stack.children.length>1) moveDashboardPin(stack,1);
  render(true);
  const replacement=stack?page.querySelector('.dashboard-pin-stack [data-depth="0"] .pin-control'):
    page.querySelector(`[data-action="togglePin"][data-kind="${kind}"][data-value="${CSS.escape(id)}"]`)
      ?.parentElement.querySelector('.swipe-front[tabindex],.directory-row');
  replacement?.focus({preventScroll:true});
  toast(pinned?'تم إلغاء التثبيت.':'تم التثبيت في الرئيسية.');
}
function dashboard() {
  const service = (target, symbol, label) => `<button type="button" data-tab="${target}">
    <span class="dashboard-shortcut-icon">${icon(symbol)}</span><strong>${label}</strong>
  </button>`;
  return `<div class="inner focus-home student-dashboard">
    <section class="dashboard-hero" ${decorationStyle()} aria-label="خدمات طلاب جامعة نجران">
      ${decorationIcon()}
      <div class="dashboard-intro">
        <div class="dashboard-greeting">أهلًا، <bdi>${esc(user?.name || 'ضيف ميثاق')}</bdi> 👋</div>
        <h1>مساحتك الدراسية</h1>
        <p>جامعة نجران</p>
        ${profile?.starter_examples && chapterSubjects.some(subject=>subject.id==='starter-study')
          ? '<p>جرّب ميثاق من مهامي والمقرر التجريبي في المذاكرة.</p>' : ''}
      </div>
    </section>
    ${dashboardPins()}
    <nav class="dashboard-shortcuts" aria-label="اختصارات ميثاق">
        ${service('chapters','book-open','المذاكرة')}
        ${service('university','calendar-days','تقويم الجامعة')}
        ${service('appointments','calendar-clock','مواعيدي وملاحظاتي')}
        ${service('home','timer','مؤقت التركيز')}
    </nav>
    <nav class="directory-entries" aria-label="أقسام إضافية">
      ${directoryRow('calculator','حساب المعدل','الفصلي والتراكمي','data-tab="gpa"')}
      ${directoryRow('users','قروبات الجامعة','','data-tab="groups"')}
    </nav>
  </div>`;
}
let soloSession;
let soloControl='';
let soloSwipe;
function revealSoloControl(action) {
  if (action==='pause' && soloRemainingMs()===0) return;
  const trigger=page.querySelector('.solo-dial-trigger');
  const controls=page.querySelector('#solo-dial-controls');
  if (!trigger || !controls) return;
  soloControl=action;
  controls.dataset.reveal=action;
  controls.hidden=!action;
}
function soloRemainingMs() {
  return Math.max(0,soloSession.pausedMs??soloSession.endsAt-Date.now());
}
function clearSoloSession() {
  soloSession=null;
  soloControl='';
  soloSwipe=null;
  saveSoloSession();
}
function saveSoloSession() {
  const key = 'methaq.solo.' + (tg?.initDataUnsafe?.user?.id ?? guestId);
  try {
    if (soloSession) localStorage.setItem(key,JSON.stringify(soloSession));
    else localStorage.removeItem(key);
  } catch { /* Storage may be unavailable. */ }
}
try {
  const saved = JSON.parse(localStorage.getItem('methaq.solo.' + (tg?.initDataUnsafe?.user?.id ?? guestId)));
  if (Number.isFinite(saved?.endsAt)) {
    const durationMs=Number.isFinite(saved.durationMs)&&saved.durationMs>0?saved.durationMs:Math.max(60000,saved.endsAt-Date.now());
    soloSession={...saved,durationMs};
    chosen=Math.max(5,Math.min(180,Math.round(durationMs/300000)*5));
  }
} catch { /* Leave the timer idle if storage is unavailable. */ }
const maxStudyChapters = 100;
const chapterStudyKey = 'methaq.chapter-study.' + (tg?.initDataUnsafe?.user?.id ?? 'local');
const validChapterCount = count => Number.isInteger(count) && count>=1 && count<=maxStudyChapters;
const chapterFolderColors = {
  theme: ['لون الثيم',''],
  blue: ['أزرق','#4387e5'],
  green: ['أخضر','#30966d'],
  purple: ['بنفسجي','#9462ce'],
  rose: ['وردي','#d25c85'],
  amber: ['عنبر','#cf8a34'],
  teal: ['فيروزي','#2b9aab']
};
const chapterFolderColorKey = value => Object.hasOwn(chapterFolderColors,value) ? value : 'theme';
let chapterStudy;
let chapterSubjects=[];
let addingChapterSubject=false;
let chapterStudyInitialized=false;
try {
  const saved = JSON.parse(localStorage.getItem(chapterStudyKey));
  if (Array.isArray(saved?.subjects)) {
    chapterSubjects=saved.subjects;
    chapterStudyInitialized=true;
  } else if (validChapterCount(saved?.total)) {
    const checked = Array.isArray(saved.checked)
      ? [...new Set(saved.checked.filter(chapter=>Number.isInteger(chapter) && chapter>=1 && chapter<=saved.total))]
      : Array.from({length:Number.isInteger(saved.completed)?Math.max(0,Math.min(saved.total,saved.completed)):0},(_,i)=>i+1);
    const reviews = Array.isArray(saved.reviews)
      ? saved.reviews.filter(item=>item && typeof item.text==='string' && typeof item.done==='boolean').slice(0,maxStudyChapters*2)
      : [];
    chapterSubjects=[{
      id:'legacy', name:'خطة المذاكرة السابقة',
      chapters:Array.from({length:saved.total},(_,index)=>index+1),checked,reviews
    }];
    chapterStudyInitialized=true;
  }
} catch { /* Start without saved progress if storage is unavailable. */ }

function addStarterChapterSubject() {
  if (chapterStudyInitialized || chapterSubjects.length) return;
  chapterStudyInitialized=true;
  chapterSubjects.push({
    id:'starter-study',name:'مقرر تجريبي · مهارات المذاكرة',
    chapters:[1,2,3],checked:[1],color:'blue'
  });
  try {
    localStorage.setItem(chapterStudyKey,JSON.stringify({subjects:chapterSubjects}));
  } catch { /* The starter subject is still available for this visit. */ }
}

function updateChapterStudy(next,focus='#chapter-study-heading') {
  const index=chapterSubjects.findIndex(subject=>subject.id===next.id);
  if (index===-1) chapterSubjects.push(next);
  else chapterSubjects[index]=next;
  chapterStudy=next;
  addingChapterSubject=false;
  try {
    localStorage.setItem(chapterStudyKey,JSON.stringify({subjects:chapterSubjects}));
  } catch { toast('تعذّر حفظ التقدم على هذا الجهاز.'); }
  render(true);
  page.querySelector(focus)?.focus({preventScroll:true});
}

function taskProgress(completed,total,label) {
  const percent=total?Math.round(completed/total*100):0;
  return `<div class="task-progress" role="status">
    <strong class="task-progress-percent" dir="ltr">${percent}%</strong>
    <span class="bodycopy">${num(completed)} من أصل ${num(total)}</span>
  </div>${animatedProgress(completed,total,label)}`;
}

function chapterStudyCard() {
  const {chapters,checked}=chapterStudy;
  const total=chapters.length;
  const completed=checked.length;
  return `<section class="panel stack chapter-study" aria-labelledby="chapter-study-heading">
    <h2 id="chapter-study-heading" tabindex="-1">المذاكرة</h2>
    ${taskProgress(completed,total,'تقدّم مذاكرة الشابترات')}
    ${total?`<div class="chapter-checklist task-glass-list">
        ${chapters.map(chapter=>`<label class="chapter-check-row">
          <span>الشابتر ${num(chapter)}</span>
          ${styledCheckbox(`data-chapter-check="${chapter}" ${checked.includes(chapter)?'checked':''}`)}
        </label>`).join('')}
      </div>
`:'<p class="bodycopy">ما فيه شابترات مذاكرة في هذه المادة.</p>'}
  </section>`;
}

function parseChapterList(value) {
  const normalized=value.trim().replace(/[٠-٩۰-۹]/g,digit=>String(digit.charCodeAt(0)%16));
  if (!normalized) return [];
  const chapters=new Set();
  for (const part of normalized.split(/[,،]/)) {
    const match=part.trim().match(/^(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?$/);
    if (!match) return null;
    const start=Number(match[1]);
    const end=Number(match[2] ?? start);
    if (!validChapterCount(start) || !validChapterCount(end) || end<start) return null;
    for (let chapter=start;chapter<=end;chapter++) chapters.add(chapter);
  }
  return [...chapters].sort((a,b)=>a-b);
}
let subjectSwipe;
const revealedSwipeSelector='.chapter-subject-swipe:is(.is-revealed,.is-pin-revealed)';
function revealRowAction(row,state) {
  page.querySelector(revealedSwipeSelector)?.classList.remove('is-revealed','is-pin-revealed');
  if (state) row.classList.add(state);
}
function swipeDeleteHint(text='اسحب العنصر لليمين لإظهار زر الحذف.') {
  return `<p class="swipe-delete-hint">${icon('move-right')}<span>${text}</span></p>`;
}
function swipePinHint(withDelete=false) {
  return `<p class="swipe-delete-hint">${icon(withDelete?'move-horizontal':'move-left')}
    <span>${withDelete?'اسحب لليمين للحذف، ولليسار للتثبيت.':'اسحب لليسار لإظهار زر التثبيت.'}</span></p>`;
}
function swipeRow(content,id,{remove,kind}={}) {
  return `<div class="chapter-subject-swipe">
    ${remove?`<button type="button" class="chapter-subject-delete" data-action="${remove[0]}" data-value="${esc(id)}" aria-label="${esc(remove[1])}">${icon('trash-2')}</button>`:''}
    ${kind?pinControl(kind,id,undefined,true):''}
    ${content}
  </div>`;
}
function swipeDelete(content,action,value,label,kind) {
  return swipeRow(content,value,{remove:[action,label],kind});
}
function chapterFolderColorPicker(value) {
  const selected=chapterFolderColorKey(value);
  return `<fieldset class="chapter-folder-colors"><legend>لون المجلد</legend>
    ${Object.entries(chapterFolderColors).map(([key,[label,color]])=>`<label>
      <input type="radio" name="folderColor" value="${key}" ${key===selected?'checked':''}>
      <span class="chapter-folder-option">
        <span class="chapter-folder-swatch" style="--folder-color:${color||'var(--accent)'}">${icon('check')}</span>
        ${label}
      </span>
    </label>`).join('')}
  </fieldset>`;
}
function chaptersPage() {
  if (chapterStudy) return `<div class="inner focus-home">
    <div class="chapter-subject-header">
      ${swipeDelete(`<div class="swipe-front" tabindex="0">${heading(esc(chapterStudy.name))}</div>`,'confirmDeleteChapterSubject',chapterStudy.id,'حذف المقرر','chapter')}
      <button type="button" class="secondary chapter-folder-edit" data-action="editChapterFolderColor" aria-haspopup="dialog">${icon('palette')} لون المجلد</button>
    </div>
    ${swipePinHint(true)}
    ${chapterStudyCard()}
  </div>`;
  return `<div class="inner stack focus-home">${heading('مذاكرة الشابترات','أضف موادك وحدّد شابترات المذاكرة، وتابع تقدّمك في كل مادة.')}
    ${addingChapterSubject?`<form id="chapter-study-form" class="panel stack">
      <h2>مادة جديدة</h2>
      <label class="field">اسم المادة<input name="subject" maxlength="80" required></label>
      <label class="field">شابترات المذاكرة<input name="study" aria-describedby="chapter-list-help" dir="ltr" maxlength="500" placeholder="1-5, 8"></label>
      <p class="bodycopy" id="chapter-list-help">اكتب أرقام الشابترات من 1 إلى 100. افصل بينها بفاصلة أو استخدم شرطة لتحديد نطاق.</p>
      ${chapterFolderColorPicker()}
      <p class="bodycopy" role="alert" id="chapter-form-error"></p>
      <button type="submit" class="primary wide">${icon('play')} ابدأ</button>
    </form>`:button('addChapterSubject','أضف مادة','primary wide','plus')}
    ${chapterSubjects.length?swipePinHint(true):''}
    <div class="directory-entries">${chapterSubjects.map(subject=>{
      const [,color]=chapterFolderColors[chapterFolderColorKey(subject.color)];
      const tint=color?` data-folder-tint style="--folder-color:${color}"`:'';
      return swipeDelete(directoryRow('folder',subject.name,`مذاكرة ${num(subject.checked.length)}/${num(subject.chapters.length)}`,
        `data-action="openChapterSubject" data-value="${esc(subject.id)}"${tint}`),
        'confirmDeleteChapterSubject',subject.id,`حذف مقرر ${subject.name}`,'chapter');
    }).join('')}</div>
  </div>`;
}
dialog.addEventListener('submit',event=>{
  const form=event.target;
  if (form.id!=='chapter-folder-color-form') return;
  event.preventDefault();
  if (!chapterStudy || form.dataset.subject!==chapterStudy.id) return;
  const color=chapterFolderColorKey(form.elements.folderColor.value);
  dialog.close();
  updateChapterStudy({...chapterStudy,color},'[data-action="editChapterFolderColor"]');
});
const seenSoloSwipeGuides=new Set();
function showSoloSwipeGuide() {
  if (tab!=='home'||blocked||dialog.open||tourIndex>=0) return;
  const timer=page.querySelector('.home-timer');
  const hint=timer?.querySelector('#solo-timer-hint');
  const orbit=timer?.querySelector('.orbit');
  if (!hint||!orbit) return;
  const key='methaq.solo-swipe-guide.'+(tg?.initDataUnsafe?.user?.id??'local');
  if (seenSoloSwipeGuides.has(key)) return;
  try {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key,'seen');
  } catch { /* Keep it once per visit when storage is unavailable. */ }
  seenSoloSwipeGuides.add(key);
  const guide=document.createElement('div');
  guide.className='solo-swipe-guide';
  guide.innerHTML=`<strong>أثناء العدّ، اسحب الساعة</strong>
    <div class="solo-swipe-directions">
      <span class="solo-guide-right">${icon('arrow-right')} يمين للإيقاف</span>
      <span class="solo-guide-left">${icon('arrow-left')} يسار للإيقاف المؤقت</span>
    </div>`;
  hint.before(guide);
  const motion=!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const demonstration=motion?orbit.animate?.([
    {transform:'translateX(0)',offset:0},
    {transform:'translateX(16px)',offset:.23},
    {transform:'translateX(16px)',offset:.32},
    {transform:'translateX(0)',offset:.46},
    {transform:'translateX(-16px)',offset:.69},
    {transform:'translateX(-16px)',offset:.78},
    {transform:'translateX(0)',offset:1}
  ],{duration:2700,easing:'ease-in-out'}):null;
  const dismiss=()=>{
    clearTimeout(timerId);
    demonstration?.cancel();
    orbit.removeEventListener('pointerdown',dismiss);
    guide.remove();
  };
  const timerId=setTimeout(dismiss,5300);
  orbit.addEventListener('pointerdown',dismiss,{once:true});
}
function home() {
  return `<div class="inner focus-home">
    <section class="panel preview home-timer ${soloSession?'solo-running':''}" ${decorationStyle()} aria-labelledby="focus-timer-title">
      <div class="preview-top"><h2 id="focus-timer-title">مؤقت التركيز</h2></div>
      ${decorationIcon()}
      ${soloSession?dial(formatClock(Math.ceil(soloRemainingMs()/1000)),soloSession.pausedMs===undefined?'الوقت المتبقي':'متوقف مؤقتًا',100*soloRemainingMs()/soloSession.durationMs,false,true):
        dial(chosen+':00','',durationDialProgress(chosen),true)}
      <p class="solo-timer-hint" id="solo-timer-hint">${icon('info')}<span>${soloSession
        ? 'اسحب الساعة يمين للإيقاف أو يسار للإيقاف المؤقت. اضغط على الزر لتنفيذ الخيار.'
        : 'اختر المدة واضغط «ابدأ التركيز». العدّ يبدأ داخل الساعة.'}</span></p>
    </section>
    <section class="duration-picker" aria-label="اختيار سريع للمدة"><div class="duration-picker-head"><span>${icon('clock-3')} اختيار سريع</span><small>بالدقائق</small></div><div class="durations" role="group" aria-label="مدة الجلسة">${durations.map(m=>`<button type="button" class="duration ${m===chosen?'on':''}" data-action="duration" data-value="${m}" ${soloSession?'disabled':''} aria-pressed="${m===chosen}"><strong>${num(m)}</strong><span>دقيقة</span></button>`).join('')}</div></section>
    ${soloSession?'':button('startSolo','ابدأ التركيز','primary wide','play')}
  </div>`;
}
function person(p, active=false) {
  if (!p) return `<button type="button" class="panel person waiting-person" data-action="invite">${avatar()}<div><h3>شريك التركيز</h3><p>اضغط لإرسال رابط الدعوة</p><span class="tag">${icon('send')} دعوة عبر تليجرام</span></div></button>`;
  const status = active ? '<span class="dot pulse"></span> يركز الآن'
    : p.ready ? 'وافق على الميثاق' : 'بانتظار الموافقة';
  return `<article class="panel person">${avatar(p)}<div><h3 class="student-name">${esc(p.name)} ${p.id===user?.id?' <small class="muted">(أنت)</small>':''}</h3>
  ${p.equipped?.title?'<small class="gold">'+items[p.equipped.title][1]+'</small>':''}<p>${esc(p.goal)}</p><span class="tag">${status}</span></div></article>`;
}
const pair = (active) => '<div class="pair">'+person(room.members.find(p=>p.id===user?.id),active)+person(room.members.find(p=>p.id!==user?.id),active)+'</div>';
function lobby() {
  const me = room.members.find(p=>p.id===user?.id);
  return `<div class="inner">${heading('غرفة الانتظار','جلسة تركيز لمدة '+num(room.minutes)+' دقيقة')}<div class="stack">${pair(false)}
  ${invitePanel()}
  <section class="panel"><h2>ميثاق الجلسة</h2><p class="bodycopy">أتعهد بالبقاء حاضرًا والتركيز على هدفي. تمنح المنصة كل طرف ${num(rewards.achievement)} نقطة إنجاز عند الإتمام. عند الانسحاب تُحرق حتى 20 نقطة من رصيد المنسحب، وتمنح المنصة شريكه ${num(rewards.steadfast)} نقطة صمود.</p></section>
  ${me?.ready?'<p class="tag">وافقت على الميثاق. بانتظار شريكك.</p>':button('ready','أوافق وأنا مستعد','primary','lock-keyhole')}
  ${button('leaveLobby','مغادرة الغرفة','plain','log-out')}</div></div>`;
}
function active() {
  const partner = room.members.find(p=>p.id!==user?.id);
  const inventory = profile?.inventory || {};
  const request = room.pauseRequest?.until > serverNow() && room.pauseRequest;
  return `<div class="inner theme-${profile?.equipped?.theme || 'default'}">${heading('جلسة التركيز','ابقَ حاضرًا حتى نهاية المؤقت.')}<div class="stack">
  <div class="room-code-hero"><span>${icon('hash')} رمز الغرفة</span><strong dir="ltr">${esc(room.code)}</strong>${button('copyCode','نسخ','plain','copy')}</div>
  <section class="panel preview active-dial" ${decorationStyle()}>${decorationIcon()}${dial('00:00','الوقت المتبقي')}</section>${pair(true)}
  ${request ? '<section class="panel actions">'+(request.id===user.id?'بانتظار موافقة شريكك على الاستراحة.':'شريكك يطلب استراحة لمدة 3 دقائق. '+button('answerPause','أوافق','primary','','yes')+button('answerPause','متابعة الجلسة','secondary','','no'))+'</section>':''}
  <section class="panel focus-tools stack">
    ${(inventory.zap||inventory.coffee||inventory.pause||!room.premiumPauseUsed)?`<div class="tool-section gift-section"><div class="tool-heading">${icon('gift')}<div><h3>تفاعل مع شريكك</h3><p>لفتة صغيرة تصل إليه فورًا</p></div></div><div class="gift-grid">${inventory.zap?button('signal','صعقة التركيز','secondary gift-action','zap','zap'):''}${inventory.coffee?button('signal','إهداء قهوة','secondary gift-action','coffee','coffee'):''}${inventory.pause||(true&&!room.premiumPauseUsed)?button('requestPause','استراحة محارب','secondary gift-action','timer-reset'):''}</div></div>`:''}
    <div class="withdraw-section"><div><strong>إنهاء الجلسة</strong><small>سيُسجّل الانسحاب في حسابك</small></div>${button('withdraw','انسحاب','danger withdraw-action','log-out')}</div>
  </section></div></div>`;
}
const labels = { success:'جلسة مكتملة', steadfast:'صمود الشريك', left:'انسحاب' };
function outcome() {
  const result = profile?.history.find(r=>r.room===room.id);
  if (!result) return '';
  const succeeded = result.status==='success';
  const left = result.status==='left';
  return `<div class="inner">${heading(succeeded?'أتممتما الميثاق!':left?'انتهت الجلسة بانسحابك':'صمدت حتى النهاية',succeeded?'أحسنتما الالتزام بجلسة التركيز.':left?'يمكنك بدء جلسة جديدة عندما تكون مستعدًا.':'منحتك المنصة '+num(result.reward)+' نقطة تعويض صمود.') }<div class="stack">
  <section class="panel stack"><strong class="mint">${icon('sparkles')} ${result.reward>0?'+':''}${num(result.reward)} نقطة</strong>
  ${succeeded ? `<p class="bodycopy">${result.reward===successReward ? num(rewards.achievement)+' نقطة إنجاز · ' : ''}سلسلة الالتزام ${num(profile.streak)} يوم</p><h2>هل أنجزت هدفك؟</h2><div class="actions">${button('result','نعم',result.goal_done===1?'primary':'secondary','','yes')}${button('result','ليس بعد',result.goal_done===0?'primary':'secondary','','no')}</div>
  ${profile.inventory.horn?button('signal','بوق الفوز','secondary','megaphone','horn'):''}` : ''}
  ${left && profile.inventory.shield && result.old_streak && !profile.streak ? button('protect','استخدام درع الحماية','secondary','shield','shield'):''}
  </section>
  ${succeeded && room.breakUntil ? `<section class="panel break-card">
    <span class="tile-icon">${icon('timer-reset')}</span><div><h2>استراحة بعد التركيز</h2><p class="bodycopy">${num(breakDuration(room.minutes))} دقيقة قبل جلستك التالية</p></div>
    <strong class="break-time" id="break-time" dir="ltr"></strong></section>`:''}
  <div class="actions outcome-actions">${succeeded&&!room.breakUntil?button('outcomeBreak','أخذ استراحة','secondary','timer-reset'):''}${button('goHome','إنهاء والخروج','primary','log-out')}</div></div></div>`;
}
const weekDay = new Intl.DateTimeFormat('ar-SA-u-nu-latn',{weekday:'short',timeZone:'UTC'});
const sessionDate = new Intl.DateTimeFormat('ar-SA-u-nu-latn',{day:'numeric',month:'short',calendar:'gregory',timeZone:'UTC'});
const dateFromKey = (value) => new Date(value+'T00:00:00Z');
function stats() {
  const p = profile || {};
  const values = [
    ['timer','دقائق التركيز',p.minutes,'teal'],
    ['circle-check','جلسات مكتملة',p.completed,'blue'],
    ['flame','أيام متتالية',p.streak,'amber']
  ];
  return `<div class="inner stats-page">${heading('إحصائياتك','تابع تقدّمك في جلسات التركيز.')}
    <div class="stats-metrics">${values.map(([symbol,label,value,tone])=>`<article class="panel stats-metric tone-${tone}">
      <span class="stats-icon">${icon(symbol)}</span><strong>${num(value)}</strong><span>${label}</span></article>`).join('')}</div>
    <div class="stats-overview">${referralCard(p)}${activityCard(p.weekly || [])}</div>
    <section class="panel leaderboard"><div class="stats-section-head"><span class="stats-icon">${icon('trophy')}</span><div><h2>ثنائيات الصدارة</h2><p class="bodycopy">أكثر شريكين دخلا جلسات تركيز معًا.</p></div></div>
      ${(p.leaderboard||[]).length?`<ol>${p.leaderboard.map((pair,index)=>`<li><span class="leader-rank">${num(index+1)}</span><div><strong>${esc(pair.first_name)} × ${esc(pair.second_name)}</strong><small>${num(pair.sessions)} جلسة معًا</small></div>${index===0?icon('crown'):''}</li>`).join('')}</ol>`:'<p class="bodycopy">ابدأوا الجلسات لتظهر الصدارة.</p>'}</section>
    <section class="panel stats-history">
      <div class="stats-section-head"><span class="stats-icon">${icon('history')}</span><h2>سجل الجلسات</h2></div>
      ${p.history?.length?`<ul>${p.history.map(r=>{
        const symbols = { success:'circle-check', steadfast:'shield', left:'log-out' };
        return `<li class="stats-history-row result-${r.status}"><span class="stats-icon">${icon(symbols[r.status])}</span>
          <div><strong>${labels[r.status]}</strong><small>${sessionDate.format(dateFromKey(r.date.slice(0,10)))} · ${num(r.minutes)} دقيقة</small></div>
          <span class="history-reward"><bdi>${r.reward>0?'+':''}${num(r.reward)}</bdi> نقطة</span></li>`;
      }).join('')}</ul>`:`<div class="stats-empty">${icon('clipboard-list')}<p>سجل الجلسات فارغ.</p>${button('goHome','ابدأ جلسة','secondary','arrow-left')}</div>`}
    </section></div>`;
}
function activityCard(week) {
  const total = week.reduce((sum,entry)=>sum+entry.minutes,0);
  const peak = Math.max(1,...week.map(entry=>entry.minutes));
  const selected = week.find(entry=>entry.day===activityDay);
  return `<section class="panel activity-card">
    <div class="stats-section-head"><span class="stats-icon">${icon('chart-no-axes-column')}</span><div><h2>نشاط التركيز</h2><p>آخر 7 أيام</p></div></div>
    <div class="week-total"><strong>${num(total)}</strong> دقيقة</div>
    <div class="week-chart" role="group" aria-label="دقائق التركيز حسب اليوم">${week.map(entry=>{
      const day = weekDay.format(dateFromKey(entry.day));
      return `<button class="chart-day" type="button" data-action="activityDay" data-value="${entry.day}" aria-label="${day}، ${num(entry.minutes)} دقيقة" aria-pressed="${entry.day===activityDay}">
        <span class="chart-track"><span class="chart-bar" style="--bar-height:${entry.minutes/peak*100}%"></span></span><small>${day}</small></button>`;
    }).join('')}</div>
    <p class="chart-detail" aria-live="polite">${selected?sessionDate.format(dateFromKey(selected.day))+' · '+num(selected.minutes)+' دقيقة':total?'اضغط على يوم لعرض مدته.':'يظهر نشاطك هنا بعد أول جلسة مكتملة.'}</p>
  </section>`;
}
function referralCard(p) {
  const {code,invited=0,rewarded=0,linked} = p.referrals || {};
  const link = code && telegramInviteUrl({bot,shortName,code});
  return `<section class="panel referral-card">
    <div class="stats-section-head"><span class="stats-icon">${icon('gift')}</span><div><h2>دعوة الأصدقاء</h2><p>${num(referralPoints)} نقطة لك ولصديقك فور تفعيل الكود · بحد أقصى 3 أصدقاء يوميًا.</p></div></div>
    ${code?`<div class="referral-code"><div><label for="my-referral-code">كودك الشخصي</label><input id="my-referral-code" dir="ltr" value="${esc(code)}" readonly></div>${button('copyReferralCode','نسخ الكود','secondary','copy')}</div>
      ${link?`<div class="actions referral-links">${button('shareReferral','شارك رابط الدعوة','primary','send')}${button('copyReferralLink','نسخ الرابط','plain','link-2')}</div>`:''}`:'<p class="bodycopy">افتح ميثاق من تليجرام للحصول على كودك.</p>'}
    <div class="referral-counts">
      <div><strong>${num(invited)}</strong><span>أصدقاء انضموا</span></div>
      <div><strong>${num(rewarded)}</strong><span>أكملوا أول جلسة</span></div>
      <div><strong>${num(p.referralBonus)}</strong><span>نقاط الدعوات</span></div>
    </div>
    ${code && !linked && !p.completed?`<details class="claim-referral"><summary>عندك كود من صديق؟</summary>
      <form id="claim-referral-form"><input aria-label="كود دعوة صديق" name="code" dir="ltr" maxlength="14" placeholder="REF-…" required>
      <button class="secondary">سجّل الكود</button></form></details>`:''}
  </section>`;
}
async function shareReferral(copyOnly) {
  const code = profile?.referrals?.code;
  if (!code) return;
  const link = telegramInviteUrl({bot,shortName,code});
  if (!link) return;
  if (!copyOnly && tg?.initData) {
    const share = new URL('https://t.me/share/url');
    share.searchParams.set('url',link);
    share.searchParams.set('text','انضم إلى ميثاق التركيز وسجّل دعوتك.');
    try { tg.openTelegramLink(share.href); return; } catch { /* Fall through to clipboard. */ }
  }
  try {
    await navigator.clipboard.writeText(link);
    toast('نُسخ رابط دعوتك.');
  } catch {
    modal('رابط دعوتك','اضغط مطولًا على الرابط لنسخه.',
      '<input class="referral-link-field" value="'+esc(link)+'" dir="ltr" readonly>'+button('close','إغلاق','secondary'));
  }
}
function pointsWallet(){
  const total=Number(profile?.points||0);
  const temporary=(profile?.pointGrants||[]).reduce((sum,grant)=>sum+Number(grant.amount||0),0);
  return `<section class="panel points-wallet"><div class="wallet-main"><span class="wallet-icon">${icon('sparkles')}</span><div><small>رصيدك الحالي</small><strong>${num(total)}</strong><span>نقطة</span></div></div><div class="wallet-details"><div><small>رصيد دائم</small><strong>${num(Math.max(0,total-temporary))}</strong></div>${temporary?`<div class="temporary-balance" data-point-expiry="${profile.pointExpiry}"><small>نقاط مؤقتة</small><strong>+${num(temporary)}</strong><span>تنتهي خلال <b>${remainingTime(profile.pointExpiry,serverNow())}</b></span></div>`:`<div><small>النقاط المؤقتة</small><strong>—</strong><span>لا يوجد رصيد منتهٍ</span></div>`}</div></section>`;
}
function storeSectionIntro(group){
  const info={
    0:['shield','الحماية والوقت','أدوات عملية تُستخدم عند الحاجة: تحمي سلسلتك، تعالج انسحابًا سابقًا، أو تمنحك استراحة داخل الجلسة. كل استخدام يستهلك قطعة من مخزونك.','منتجات قابلة للاستهلاك'],
    2:['badge-check','الألقاب والشارات','تظهر بجانب اسمك وتمنح حسابك هوية مميزة. المشتريات العادية صالحة 3 أيام، والمشتركون يستخدمون العناصر المشمولة طوال مدة العضوية.','يُفعّل لقب أو إطار واحد'],
    3:['gift','التفاعلات','هدايا وإشارات ترسلها لشريكك أثناء جلسة التركيز. كل إرسال يستهلك قطعة واحدة، ويمكن شراء أكثر من قطعة مسبقًا.','تُستخدم داخل الجلسة'],
    4:['palette','الثيمات','غيّر ألوان المنصة في الوضع الليلي والنهاري.','يُفعّل ثيم واحد فقط']
  }[group];
  if(!info)return '';
  return `<section class="section-explainer"><span class="section-explainer-icon">${icon(info[0])}</span><div><h2>${info[1]}</h2><p>${info[2]}</p><small>${icon('circle-check')} ${info[3]}</small></div></section>`;
}
function store() {
  return `<div class="inner store-page">${heading('متجر ميثاق','استخدم نقاطك لتخصيص تجربتك.')}${pointsWallet()}
  <div class="filters">${sections.map((label,i)=>button('filter',label,sectionGroups[i]===category?'selected':'','',sectionGroups[i])).join('')}</div>
  ${storeSectionIntro(category)}
  ${shopItems(category)}</div>`;
}
function inventoryPage(){
  const owned=Object.entries(items).filter(([key,[group]])=>(group===2?Boolean(profile?.cosmetics?.[key]):(profile?.inventory?.[key]||0)>0)||Object.values(profile?.equipped||{}).includes(key));
  return `<div class="inner store-page">${heading('المخزون','كل مشترياتك وعناصرك في مكان واحد.')}
    ${owned.length?`<div class="store-grid inventory-grid">${owned.map(([key,[group,label,,symbol,desc]])=>{const count=profile?.inventory?.[key]||0;const equipped=Object.values(profile?.equipped||{}).includes(key);const expiry=profile?.cosmetics?.[key];return `<article class="panel inventory-item"><div class="inventory-visual" style="--art:${storeArt[key]}"><span class="product-icon-3d">${icon(symbol)}${icon(symbol)}</span></div><div class="inventory-copy"><h3>${label}</h3><p class="bodycopy">${desc}</p><span class="tag">${equipped?'مفعّل':expiry?'متاح حتى '+new Date(expiry).toLocaleDateString('ar-SA-u-nu-latn'):num(count)+' في المخزون'}</span></div>${[1,2,4,5].includes(group)?button('equip',equipped?'إلغاء التفعيل':'استخدم','secondary','power',key):button('useInventory','استخدم قطعة واحدة','primary','play',key)}</article>`;}).join('')}</div>`:'<section class="panel empty-state">'+icon('package-open')+'<h2>مخزونك فارغ</h2><p class="bodycopy">ستظهر هنا العناصر التي تشتريها من المتجر.</p></section>'}</div>`;
}
const gregorianNoteDate=value=>new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn',{dateStyle:'long'}).format(new Date(Number(value)));
const hijriNoteDate=value=>new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn',{dateStyle:'long'}).format(new Date(Number(value)));
const appointmentDate=value=>new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn',{dateStyle:'medium',timeStyle:'short'}).format(new Date(Number(value)));
function countdownText(target, now = Date.now()) {
  const remaining = target - now;
  if (remaining <= 0) return 'مضى';
  const hours = Math.floor(remaining / 3600000);
  return hours ? `${num(Math.floor(hours / 24))} يوم · ${hours % 24} ساعة` : 'أقل من ساعة';
}
function countdown(target, label = 'المتبقي') {
  return `<span class="countdown-chip"><small>${label}</small><strong data-countdown="${target}">${countdownText(target)}</strong></span>`;
}
const builtInUniversityFilters=[['all','كل المواعيد','list-filter'],...universityEventTypes];
let academicData={calendars:[],terms:[],labels:[],events:[]};
let academicDataLoaded=false;
let academicRequest=0;
let selectedAcademicCalendar=defaultAcademicCalendar.id;
function academicFilterOptions() {
  return selectedAcademicCalendar
    ? [...builtInUniversityFilters,...academicData.labels.map(label=>[label.id,label.name,label.kind==='tag'?'tag':'folder'])]
    : builtInUniversityFilters;
}
async function loadAcademicCalendars() {
  const request=++academicRequest;
  try {
    const response=await fetch('/api/academic-calendars',{cache:'no-store'});
    if (!response.ok) return;
    const data=await response.json();
    if (request!==academicRequest) return;
    const previousTerms=academicData.terms.filter(term=>term.calendar_id===selectedAcademicCalendar);
    const previousTerm=previousTerms[selectedUniversityTerm];
    academicData=data;
    academicDataLoaded=true;
    if (selectedAcademicCalendar && !data.calendars.some(item=>item.id===selectedAcademicCalendar)) {
      selectedAcademicCalendar=data.calendars[0]?.id||'';
      selectedUniversityTerm=undefined;
      showPastUniversityEvents=false;
    } else if (previousTerm) {
      const index=data.terms.filter(term=>term.calendar_id===selectedAcademicCalendar).findIndex(term=>term.id===previousTerm.id);
      selectedUniversityTerm=index>=0?index:undefined;
    }
    if (!academicFilterOptions().some(([key])=>key===universityFilter)) universityFilter='all';
    if (tab==='university'||tab==='admin'||(tab==='dashboard'&&getPinnedItems().some(item=>item.kind==='academic'))) render(true);
  } catch { /* Keep the built-in calendar available offline. */ }
}
let selectedUniversityTerm;
let universityFilter = 'all';
let showPastUniversityEvents = false;
const universityMonth = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn',{month:'long',year:'numeric',timeZone:'UTC'});
const universityShortDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn',{day:'numeric',month:'short',timeZone:'UTC'});
const formatUniversityDate = date => universityShortDate.format(new Date(date+'T12:00:00Z'));
function universityPage() {
  const today=appointmentDayKey(Date.now());
  const calendar=academicData.calendars.find(item=>item.id===selectedAcademicCalendar);
  const terms=calendar?academicData.terms.filter(term=>term.calendar_id===calendar.id).map(term=>[
    term.name,academicData.events.filter(event=>event.term_id===term.id).map(event=>[
      event.title,event.start_date,event.end_date,event.category,event.tags,event.id
    ])
  ]):academicDataLoaded?[]:universityTerms;
  const upcomingTerm=terms.findIndex(([,events])=>events.some(([,start,end])=>(end||start)>=today));
  const selected=selectedUniversityTerm ?? Math.max(0,upcomingTerm);
  const [name,events]=terms[selected]||['الفصل',[]];
  const options=academicFilterOptions();
  const filterLabel=(options.find(([key])=>key===universityFilter)||options[0])[1];
  const typeOf=event=>options.find(([key])=>key===event[3]) || (calendar?null:universityEventTypes.find(([, , ,pattern])=>pattern.test(event[0])));
  const sorted=events.filter(event=>universityFilter==='all'||typeOf(event)?.[0]===universityFilter||event[4]?.includes(universityFilter))
    .sort((a,b)=>a[1].localeCompare(b[1]));
  const remaining = sorted.filter(([,start,end])=>(end || start)>=today);
  const past = sorted.filter(([,start,end])=>(end || start)<today);
  const next = remaining.find(([,start,end])=>end&&start<=today) ?? remaining[0];
  function importControl(event) {
    const id=event[5];
    if (!id) return '';
    const saved=appointmentsData?.find(item=>item.academic_event_id===id);
    const label=saved?'افتح في مهامي':'أضف لمواعيدي';
    const action=saved?'openImportedAppointment':'openAcademicAppointment';
    return `<button type="button" class="academic-import" data-action="${action}" data-value="${esc(saved?.id??id)}"
      ${saved?'':'aria-haspopup="dialog"'} aria-label="${label}: ${esc(event[0])}">${icon(saved?'check':'calendar-plus')}<span>${label}</span></button>`;
  }
  function eventRow(event,expired=false) {
    const [title,start,end,,tags=[],id]=event;
    const [type,category,symbol]=typeOf(event)||['general','موعد','calendar-days'];
    const tagNames=academicData.labels.filter(label=>label.kind==='tag'&&tags.includes(label.id)).map(label=>label.name);
    const ongoing = end && start <= today;
    const target = Date.parse(ongoing ? end+'T23:59:59+03:00' : start+'T00:00:00+03:00');
    const status = expired ? '<span class="countdown-chip">انتهى</span>'
      : !end && start===today ? '<span class="countdown-chip">اليوم</span>'
      : countdown(target,ongoing?'حتى نهاية الفترة':'حتى الموعد');
    const content=`<div class="academic-event swipe-front ${expired?'is-ended':''}" data-event-type="${type}"
      ${id?`tabindex="0" data-academic-event="${esc(id)}"`:''}>
      <time class="academic-day" datetime="${start}">${Number(start.slice(-2))}</time>
      <div class="academic-event-copy"><small>${icon(symbol)} ${esc(category)}${tagNames.length?' · '+esc(tagNames.join('، ')):''}</small><strong>${esc(title)}</strong>
      <small><time datetime="${start}">${formatUniversityDate(start)}</time>${end?` – <time datetime="${end}">${formatUniversityDate(end)}</time>`:''}</small></div>
      <div class="academic-event-actions">${status}${!expired?importControl(event):''}</div></div>`;
    return `<li>${id?swipeRow(content,id,{kind:'academic'}):content}</li>`;
  }
  function timeline(list,expired=false) {
    const months = new Map();
    for (const entry of list) {
      const month=entry[1].slice(0,7);
      if (!months.has(month)) months.set(month,[]);
      months.get(month).push(entry);
    }
    return [...months].map(([month,entries])=>`<section class="academic-month"><h3>${universityMonth.format(new Date(month+'-01T12:00:00Z'))}</h3><ol>${entries.map(entry=>eventRow(entry,expired)).join('')}</ol></section>`).join('');
  }
  function academicHighlight(next) {
    const id=next[5];
    const content=`<section class="academic-highlight swipe-front" ${id?`tabindex="0" data-academic-event="${esc(id)}"`:''}>
      <span>${icon('calendar-clock')} ${next[1]<today?'جارٍ الآن':'أقرب موعد'}</span>
      <h2>${esc(next[0])}</h2>
      <div class="academic-highlight-footer">
        <time datetime="${next[1]}">${formatUniversityDate(next[1])}</time>${next[2]?`<time datetime="${next[2]}">إلى ${formatUniversityDate(next[2])}</time>`:''}
        ${!next[2]&&next[1]===today?'<span class="countdown-chip">اليوم</span>':countdown(Date.parse(next[1]<=today&&next[2]?next[2]+'T23:59:59+03:00':next[1]+'T00:00:00+03:00'),next[1]<=today?'حتى نهاية الفترة':'الوقت المتبقي')}
      </div>
      ${importControl(next)}
    </section>`;
    return id?swipeRow(content,id,{kind:'academic'}):content;
  }
  return `<div class="inner appointments-page academic-calendar">
    ${heading(esc(calendar?.name||defaultAcademicCalendar.name),esc(calendar?calendar.subtitle:academicDataLoaded?'':defaultAcademicCalendar.subtitle))}
    ${academicData.calendars.length?`<div class="academic-calendar-control">
      <span>التقاويم</span>
      <button type="button" id="academic-calendar-choice" class="academic-filter-control" data-action="openAcademicCalendar" aria-haspopup="dialog" aria-label="اختر التقويم: ${esc(calendar?.name||defaultAcademicCalendar.name)}">
        <span>${esc(calendar?.name||defaultAcademicCalendar.name)}</span><span class="academic-calendar-chevron" aria-hidden="true"></span>
      </button>
    </div>`:''}
    <nav class="academic-terms" aria-label="الفصول الدراسية">
      ${terms.map(([label],index)=>`<button type="button" data-action="universityTerm" data-value="${index}" aria-pressed="${index===selected}">${esc(label)}</button>`).join('')}
    </nav>
    ${!terms.length?'<p class="panel bodycopy">ما أضيفت فصول لهذا التقويم بعد.</p>':''}
    ${calendar&&events.length?swipePinHint():''}
    ${next?academicHighlight(next):''}
    <div class="academic-list-head">
      <h2 class="academic-title">أحداث ${name}</h2>
      <button type="button" id="academic-filter" class="academic-filter-control" data-action="openAcademicFilter" aria-haspopup="dialog" aria-label="نوع الموعد: ${esc(filterLabel)}">
        ${icon('list-filter')}<span>${esc(filterLabel)}</span>${icon('chevron-down')}
      </button>
    </div>
    ${timeline(remaining.filter(entry=>entry!==next))}
    ${!remaining.length?`<p class="panel bodycopy">${!events.length?'ما أضيفت مواعيد لهذا الفصل بعد.':universityFilter==='all'?'انتهت مواعيد هذا الفصل.':'لا توجد مواعيد قادمة من هذا النوع.'}</p>`:''}
    ${past.length?`<button type="button" class="secondary wide" data-action="universityPast" aria-expanded="${showPastUniversityEvents}">${showPastUniversityEvents?'إخفاء':'عرض'} المواعيد المنتهية (${num(past.length)})</button>
    ${showPastUniversityEvents?timeline(past,true):''}`:''}
  </div>`;
}
const appointmentDayFormatter = new Intl.DateTimeFormat('en-CA',{calendar:'gregory',numberingSystem:'latn',year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Riyadh'});
function appointmentDayKey(value) {
  const parts = Object.fromEntries(appointmentDayFormatter.formatToParts(Number(value)).map(({type,value})=>[type,value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
const hijriParts=value=>Object.fromEntries(new Intl.DateTimeFormat('en-US-u-ca-islamic-umalqura-nu-latn',{year:'numeric',month:'numeric',day:'numeric',timeZone:'Asia/Riyadh'}).formatToParts(value).filter(part=>['year','month','day'].includes(part.type)).map(part=>[part.type,Number(part.value)]));
const hijriMonths=['محرّم','صفر','ربيع الأول','ربيع الآخر','جمادى الأولى','جمادى الآخرة','رجب','شعبان','رمضان','شوّال','ذو القعدة','ذو الحجة'];
function hijriDateToTimestamp(year,month,day,time){const formatter=new Intl.DateTimeFormat('en-US-u-ca-islamic-umalqura-nu-latn',{year:'numeric',month:'numeric',day:'numeric',timeZone:'Asia/Riyadh'}),start=Date.UTC(year+578,0,1),end=Date.UTC(year+581,0,1);for(let value=start;value<end;value+=86400000){const parts=Object.fromEntries(formatter.formatToParts(value).filter(part=>['year','month','day'].includes(part.type)).map(part=>[part.type,Number(part.value)]));if(parts.year===year&&parts.month===month&&parts.day===day){const gregorian=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Riyadh'}).format(value);return new Date(gregorian+'T'+time+':00+03:00').getTime();}}return NaN;}
const wheelRange = (first,last) => Array.from({length:last-first+1},(_,index)=>first+index);
const padWheel = value => String(value).padStart(2,'0');
function appointmentWheel(name,label,values,selected,format=String) {
  return `<div class="appointment-wheel" tabindex="0" role="listbox" aria-label="${label}" data-wheel="${name}" data-selected="${values.indexOf(selected)}">
    ${values.map((value,index)=>`<div role="option" aria-selected="${value===selected}" id="wheel-${name}-${index}" data-wheel-value="${value}">${format(value)}</div>`).join('')}
  </div>`;
}
function appointmentDateWheels(date,hijri) {
  const [year,month,day] = date.split('-').map(Number);
  const parts = hijri ? hijriParts(new Date(date+'T12:00:00+03:00')) : {year,month,day};
  return appointmentWheel('day','اليوم',wheelRange(1,hijri?30:31),parts.day,padWheel)
    + appointmentWheel('month','الشهر',wheelRange(1,12),parts.month,hijri?value=>hijriMonths[value-1]:padWheel)
    + appointmentWheel('year','السنة',wheelRange(parts.year-5,parts.year+15),parts.year);
}
function selectWheel(wheel,index,scroll=false) {
  index=Math.min(wheel.children.length-1,Math.max(0,index));
  if(scroll) wheel.scrollTop=index*36;
  wheel.children[Number(wheel.dataset.selected)]?.setAttribute('aria-selected','false');
  wheel.dataset.selected=index;
  wheel.children[index].setAttribute('aria-selected','true');
  wheel.setAttribute('aria-activedescendant',wheel.children[index].id);
}
function initAppointmentWheels(form) {
  form.querySelectorAll('[data-wheel]').forEach(wheel=>selectWheel(wheel,Number(wheel.dataset.selected),true));
}
function wheelValue(form,name) {
  const wheel=form.querySelector(`[data-wheel="${name}"]`);
  return Number(wheel.children[Math.min(wheel.children.length-1,Math.max(0,Math.round(wheel.scrollTop/36)))].dataset.wheelValue);
}
function appointmentTimeWheels() {
  return `<div class="appointment-wheels" dir="ltr">${appointmentWheel('hour','الساعة',wheelRange(1,12),9)}${appointmentWheel('minute','الدقيقة',wheelRange(0,59),0,padWheel)}${appointmentWheel('period','الفترة',[0,1],0,value=>value?'PM':'AM')}</div>
    <small class="muted"><bdi>AM</bdi> صباحًا · <bdi>PM</bdi> مساءً</small>`;
}
function selectedAppointmentTime(form) {
  const hour=wheelValue(form,'hour')%12+12*wheelValue(form,'period');
  return padWheel(hour)+':'+padWheel(wheelValue(form,'minute'));
}
function openAcademicAppointment(id) {
  const event=academicData.events.find(item=>item.id===id);
  if (!event || dialog.open) return;
  const today=appointmentDayKey(serverNow());
  const dates=[...new Set([event.start_date,event.end_date])].filter(date=>date&&date>=today);
  if (!dates.length) return toast('انتهى هذا الموعد.');
  dialog.innerHTML=`<form id="academic-appointment-form" class="stack" data-event="${esc(event.id)}">
    <h2>أضف لمواعيدي</h2>
    <p>${esc(event.title)}</p>
    ${dates.length===1?`<p class="bodycopy">${formatUniversityDate(dates[0])}</p><input type="hidden" name="date" value="${dates[0]}">`:
    `<fieldset class="academic-appointment-options"><legend>تاريخ الموعد</legend>
      <div class="calendar-choice">${dates.map((date,index)=>`<label><input type="radio" name="date" value="${date}" ${index===0?'checked':''}><span>${index===0?'البداية':'النهاية'} · ${formatUniversityDate(date)}</span>${radioSelectionMarks()}</label>`).join('')}</div>
    </fieldset>`}
    <div class="picker-fields"><span>الوقت بتوقيت السعودية</span>${appointmentTimeWheels()}</div>
    <fieldset class="academic-appointment-options"><legend>التذكير</legend>
      <div class="calendar-choice">${[[0,'وقت الموعد'],[60,'قبل ساعة'],[1440,'قبل يوم'],[10080,'قبل أسبوع']].map(([lead,label])=>`<label><input type="radio" name="lead" value="${lead}" ${lead===0?'checked':''}><span>${label}</span>${radioSelectionMarks()}</label>`).join('')}</div>
    </fieldset>
    <p class="bodycopy" role="alert"></p>
    <div class="actions"><button type="submit" class="primary">${icon('calendar-plus')} أضف الموعد</button>${button('close','إلغاء')}</div>
  </form>`;
  openBottomSheet(dialog);
  initAppointmentWheels(dialog);
}
function appointmentForm() {
  const tomorrow=appointmentDayKey(Date.now()+86400000);
  return `<form id="appointment-dialog-form" class="appointment-form appointment-dialog-form">
    <label class="field appointment-full">اسم الموعد<input name="title" maxlength="80" placeholder="مثال: اختبار الأحياء" required></label>
    <div class="appointment-full picker-fields">
      <span>تاريخ الموعد</span>
      <div class="calendar-choice" role="radiogroup" aria-label="نوع التاريخ">
        <label><input type="radio" name="calendar" value="gregorian" checked><span>${icon('calendar-days')} ميلادي</span>${radioSelectionMarks()}</label>
        <label><input type="radio" name="calendar" value="hijri"><span>${icon('moon')} هجري</span>${radioSelectionMarks()}</label>
      </div>
      <div class="appointment-wheels" data-date-wheels>${appointmentDateWheels(tomorrow,false)}</div>
      <span>الوقت</span>
      ${appointmentTimeWheels()}
    </div>
    <label class="field appointment-details appointment-full">تفاصيل اختيارية<textarea name="details" maxlength="240" placeholder="المكان أو المطلوب تحضيره"></textarea></label>
    <div class="actions appointment-full"><button type="submit" class="primary">${icon('calendar-plus')} حفظ الموعد</button>${button('close','إلغاء','secondary')}</div>
  </form>`;
}
let appointmentsLoadFailed = false;
let appointmentsSynced = false;
const appointmentsCacheKey = id => 'methaq.appointments.v1.'+id;
function saveAppointmentsCache() {
  if (!user?.id || !appointmentsData || !appointmentsSynced) return;
  try { localStorage.setItem(appointmentsCacheKey(user.id),JSON.stringify(appointmentsData)); }
  catch { /* Storage can be unavailable in Telegram. */ }
}
async function loadAppointments() {
  if (appointmentsBusy || !socket?.connected) return;
  appointmentsBusy = true;
  appointmentsLoadFailed = false;
  if (tab==='appointments') render(true);
  try {
    const result = await socket.timeout(8000).emitWithAck('appointmentsList',{});
    if (result.error) throw new Error(result.error);
    appointmentsData = result.appointments || [];
    appointmentsSynced = true;
    saveAppointmentsCache();
  } catch {
    appointmentsLoadFailed = true;
  } finally {
    appointmentsBusy = false;
    if (tab==='appointments'||tab==='university'||(tab==='dashboard'&&getPinnedItems().some(item=>item.kind==='appointment'))) render(true);
    else updateAccountHighlight();
  }
}
async function deleteEndedAppointments(control) {
  if (control.disabled) return;
  if (!socket?.connected) return toast('الاتصال غير متاح حاليًا.');
  control.disabled=true;
  try {
    const result=await socket.timeout(6000).emitWithAck('appointmentsDeleteEnded',{});
    if (result.error) throw new Error(result.error);
    const deleted=new Set(result.deleted);
    if (appointmentsData) appointmentsData=appointmentsData.filter(item=>!deleted.has(item.id));
    const pins=getPinnedItems();
    const remainingPins=pins.filter(item=>item.kind!=='appointment'||!deleted.has(item.id));
    if (remainingPins.length!==pins.length) savePinnedItems(remainingPins);
    saveAppointmentsCache();
    if (dialog.contains(control)) dialog.close();
    if (deleted.size) {
      render(true);
      toast('تم حذف المواعيد المنتهية.');
    } else {
      await loadAppointments();
      toast('لا توجد مواعيد منتهية للحذف.');
    }
  } catch (error) {
    toast(error.message||'تعذّر حذف المواعيد المنتهية.');
  } finally {
    control.disabled=false;
  }
}
function liquidCalendar(entries){const today=appointmentDayKey(Date.now());if(!calendarCursor){const [year,month]=today.split('-').map(Number);calendarCursor={year,month};calendarSelected=today;}const {year,month}=calendarCursor,firstDay=new Date(Date.UTC(year,month-1,1)).getUTCDay(),days=new Date(Date.UTC(year,month,0)).getUTCDate(),monthDate=new Date(Date.UTC(year,month-1,15)),title=new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn',{month:'long',year:'numeric',timeZone:'UTC'}).format(monthDate),hijriTitle=new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn',{month:'long',year:'numeric',timeZone:'UTC'}).format(monthDate),events=new Map();for(const item of entries){const key=appointmentDayKey(item.due_at);if(!events.has(key))events.set(key,[]);events.get(key).push(item);}const selectedEvents=events.get(calendarSelected)||[],selectedLabel=new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(calendarSelected+'T12:00:00Z'));return `<section class="liquid-calendar"><div class="calendar-glow one"></div><div class="calendar-glow two"></div><header class="calendar-head"><div><small>${hijriTitle}</small><h2>${title}</h2></div><nav aria-label="التنقل بين الأشهر"><button type="button" data-action="calendarMove" data-value="-1" aria-label="الشهر السابق">${icon('chevron-right')}</button><button type="button" data-action="calendarToday">اليوم</button><button type="button" data-action="calendarMove" data-value="1" aria-label="الشهر التالي">${icon('chevron-left')}</button></nav></header><div class="calendar-weekdays">${['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'].map(day=>`<span>${day.slice(0,2)}</span>`).join('')}</div><div class="calendar-grid">${'<i></i>'.repeat(firstDay)}${Array.from({length:days},(_,index)=>{const day=index+1,key=`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`,count=events.get(key)?.length||0;return `<button type="button" data-action="calendarSelect" data-value="${key}" class="${key===today?'is-today ':''}${key===calendarSelected?'is-selected ':''}${count?'has-events':''}" aria-label="${day}${count?'، '+count+' مواعيد':''}"><span>${day}</span>${count?`<b>${count>3?'3+':count}</b>`:''}</button>`;}).join('')}</div><div class="calendar-agenda"><div class="agenda-head"><div><small>اليوم المحدد</small><strong>${selectedLabel}</strong></div><span>${num(selectedEvents.length)} موعد</span></div>${selectedEvents.length?`<div class="agenda-chips">${selectedEvents.map(item=>swipeDelete(`<div class="agenda-chip swipe-front" tabindex="0"><time>${new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',hour12:true,timeZone:'Asia/Riyadh'}).format(new Date(Number(item.due_at)))}</time><strong>${esc(item.title)}</strong></div>`,'confirmDeleteAppointment',item.id,'حذف الموعد','appointment')).join('')}</div>`:'<p class="agenda-empty">يوم هادئ — لا توجد مواعيد.</p>'}</div></section>`;}
const completionStyles = {ring:'نقطة',check:'تأكيد',fill:'ممتلئ',switch:'تبديل',classic:'مربع',star:'بريق',diamond:'مُعيّن',heart:'نبضة'};
const completionStyleKey = () => 'methaq.completion-style.'+(user?.id ?? tg?.initDataUnsafe?.user?.id ?? guestId);
function completionStyle() {
  try {
    const saved = localStorage.getItem(completionStyleKey());
    if (Object.hasOwn(completionStyles,saved)) return saved;
  } catch { /* Storage may be unavailable. */ }
  return 'ring';
}
let completionStyleOverride;
const selectedCompletionStyle = () => completionStyleOverride?.key===completionStyleKey() ? completionStyleOverride.value : completionStyle();
function completionMark(style,done) {
  const symbol = ['star','diamond','heart'].includes(style) ? style : style==='check' && done ? 'check' : '';
  return `<span aria-hidden="true" class="completion-mark" data-style="${style}" data-done="${Boolean(done)}">${symbol?icon(symbol):''}</span>`;
}
function styledCheckbox(attributes) {
  const style=selectedCompletionStyle();
  return `<span class="platform-checkbox"><input type="checkbox" ${attributes}>
    ${completionMark(style,false)}${completionMark(style,true)}</span>`;
}
function radioSelectionMarks() {
  const style=selectedCompletionStyle();
  return `<span class="radio-selection-marks">${completionMark(style,false)}${completionMark(style,true)}</span>`;
}
function refreshCompletionGallery() {
  dialog.querySelectorAll('[data-action="completionStyle"]').forEach(control=>{
    control.setAttribute('aria-pressed',String(control.dataset.value===selectedCompletionStyle()));
  });
}
const progressStyles = {solid:'متصل', wave:'موجة', squares:'مربعات', stripes:'شرائط', beads:'خرز', steps:'درج', glow:'وهج', weave:'نسيج'};
const previousProgressStyles = {spark:'solid', rocket:'stripes', orbit:'squares'};
const progressStyleKey = () => 'methaq.progress-style.'+(user?.id ?? tg?.initDataUnsafe?.user?.id ?? guestId);
let progressStyleOverride;
function selectedProgressStyle() {
  const key=progressStyleKey();
  if (progressStyleOverride?.key===key) return progressStyleOverride.value;
  try {
    const saved=localStorage.getItem(key);
    if (Object.hasOwn(progressStyles,saved)) return saved;
    if (Object.hasOwn(previousProgressStyles,saved)) return previousProgressStyles[saved];
  } catch { /* Use the default if storage is unavailable. */ }
  return 'solid';
}
function applyProgressStyle() {
  const style=selectedProgressStyle();
  dialog.querySelectorAll('[data-action="progressStyle"]').forEach(control=>{
    control.setAttribute('aria-pressed',String(control.dataset.value===style));
  });
}
function animatedProgress(value,max,label,preview) {
  const variant=preview ?? selectedProgressStyle();
  const percent=max>0?Math.min(100,Math.max(0,value/max*100)):0;
  const steps=max||6;
  return `<div class="animated-progress" data-variant="${variant}" ${preview||!max?'aria-hidden="true"':
    `role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${value}"`}
    style="--progress-value:${percent}%;--progress-steps:${steps}">
    ${['squares','beads','steps'].includes(variant)
      ? Array.from({length:steps},(_,step)=>`<span class="progress-square" aria-hidden="true" data-filled="${step<value}" style="--step-height:${7+(step%4)*3}px"></span>`).join('')
      : '<span class="animated-progress-track"><span class="animated-progress-fill"></span></span>'}
  </div>`;
}
function progressGallery() {
  const selected=selectedProgressStyle();
  return `<section class="panel completion-settings"><h2>شكل شريط الإنجاز</h2>
    <div class="completion-gallery" role="group" aria-label="شكل شريط الإنجاز">
      ${Object.entries(progressStyles).map(([key,label])=>`<button type="button" data-action="progressStyle" data-value="${key}" aria-pressed="${key===selected}">
        <span class="completion-option-head"><strong>${label}</strong><span class="completion-selected" aria-hidden="true">${icon('check')}</span></span>
        ${animatedProgress(4,6,'',key)}
      </button>`).join('')}
    </div></section>`;
}
function completionGallery() {
  const selected = selectedCompletionStyle();
  return `<section class="panel completion-settings"><h2>شكل التحديد والإنجاز</h2>
    <div class="completion-gallery" role="group" aria-label="شكل رمز الإنجاز">
      ${Object.entries(completionStyles).map(([key,label])=>`<button type="button" data-action="completionStyle" data-value="${key}" aria-pressed="${key===selected}">
        <span class="completion-option-head"><strong>${label}</strong><span class="completion-selected" aria-hidden="true">${icon('check')}</span></span>
        <span class="completion-preview"><span>${completionMark(key,false)} انتظار</span><span>${completionMark(key,true)} إنجاز</span></span>
      </button>`).join('')}
    </div></section>`;
}
function plannerHeader() {
  return `${heading('مواعيدي وملاحظاتي')}
    <nav class="study-tabs planner-tabs" aria-label="مواعيدي وملاحظاتي">
      <button type="button" data-tab="appointments" aria-current="${tab==='appointments'?'page':'false'}">${icon('calendar-clock')} مواعيدي</button>
      <button type="button" data-tab="notes" aria-current="${tab==='notes'?'page':'false'}">${icon('notebook-tabs')} ملاحظاتي</button>
    </nav>`;
}
function appointmentsPage() {
  const marker=selectedCompletionStyle();
  const entries=appointmentsData||[];
  const now=Date.now();
  const isUpcoming=item=>!item.completed && Number(item.due_at)>now;
  const upcoming=entries.filter(isUpcoming).sort((a,b)=>a.due_at-b.due_at);
  const ended=entries.filter(item=>!isUpcoming(item)).sort((a,b)=>b.due_at-a.due_at);
  const rows=(list,past=false)=>list.map((item,index)=>{
    const status=item.completed?'منجز':past?'انتهى الموعد':'';
    return swipeDelete(`<article tabindex="0" data-appointment-id="${esc(item.id)}" data-tone="${index%4}" class="swipe-front panel appointment-card ${item.completed?'is-completed':''}">
      <button type="button" class="appointment-check" aria-pressed="${Boolean(item.completed)}" data-action="toggleAppointment" data-value="${esc(item.id)}" aria-label="${item.completed?'إلغاء إنجاز الموعد':'إنجاز الموعد'}">${completionMark(marker,item.completed)}</button>
      <div><strong>${esc(item.title)}</strong><time>${icon('calendar-clock')} ${appointmentDate(item.due_at)}</time>${item.details?`<p>${esc(item.details)}</p>`:''}
        ${item.reminder_at&&!status?`<time>${icon('bell')} تذكير ${appointmentDate(item.reminder_at)}</time>`:''}</div>
      <div class="event-countdown">${status?`<span class="countdown-chip">${status}</span>`:countdown(Number(item.due_at))}</div>
    </article>`,'confirmDeleteAppointment',item.id,'حذف الموعد','appointment');
  }).join('');
  const deleteHint=swipePinHint(true);
  return `<div class="inner appointments-page">${plannerHeader()}
    ${liquidCalendar(entries)}
    <button type="button" class="primary wide add-appointment" data-action="newAppointment">${icon('calendar-plus')} أضف موعد</button>
    ${appointmentsData===null?(appointmentsLoadFailed?`<section class="panel stack"><p>تعذّر تحميل المواعيد.</p>${button('retryAppointments','إعادة المحاولة','secondary','rotate-ccw')}</section>`:'<section class="panel" role="status">جارٍ تحميل مواعيدك…</section>'):`
      <section class="appointments-group" ${upcoming.length?`data-next-appointment="${Number(upcoming[0].due_at)}"`:''}>
        <div class="appointments-title"><h2>القادمة</h2><span>${num(upcoming.length)}</span></div>
        ${upcoming.length?deleteHint:''}
        <div class="appointments-list">${rows(upcoming)||'<div class="panel appointments-empty"><p>لا توجد مواعيد قادمة.</p></div>'}</div>
      </section>
      ${ended.length?`<section class="completed-appointments appointments-history">
        <div class="appointments-title"><h2>المواعيد المنتهية</h2>
          <div class="appointments-history-actions">
            <span>${num(ended.length)}</span>
            <button type="button" class="appointments-delete-ended" data-action="confirmDeleteEndedAppointments" aria-label="حذف كل المواعيد المنتهية" aria-haspopup="dialog">${icon('trash-2')}</button>
          </div>
        </div>
        ${upcoming.length?'':deleteHint}
        <div class="appointments-list">${rows(ended,true)}</div>
      </section>`:''}
    `}
  </div>`;
}

async function loadNotes(){if(notesBusy||!socket?.connected)return;notesBusy=true;try{const result=await socket.timeout(8000).emitWithAck('notesList',{});if(result.error)throw new Error(result.error);notesData={notes:result.notes||[],folders:result.folders||[]};}catch(error){toast(error.message||'تعذّر تحميل الملاحظات.');notesData={notes:[],folders:[]};}finally{notesBusy=false;if(tab==='notes')render(true);}}
function notesPage(){
  const groups=new Map(),folderIds=new Map(),notes=notesData?.notes||[],folders=notesData?.folders||[];for(const folder of folders){if(!groups.has(folder.subject))groups.set(folder.subject,new Map());groups.get(folder.subject).set(folder.chapter,[]);folderIds.set(folder.subject+'\0'+folder.chapter,folder.id);}for(const note of notes){if(!groups.has(note.subject))groups.set(note.subject,new Map());const chapters=groups.get(note.subject);if(!chapters.has(note.chapter))chapters.set(note.chapter,[]);chapters.get(note.chapter).push(note);}
  return `<div class="inner notes-page">${heading('الملاحظات','صور السبورة مرتبة حسب المادة والشابتر، من دون أن تضيع في ألبوم الجوال.')}
    <div class="notes-toolbar">${button('newNoteFolder','إنشاء مجلد','primary','folder-plus')}</div><form id="note-upload-form" class="panel note-upload stack"><div class="note-upload-title"><span class="tile-icon">${icon('camera')}</span><div><h2>رفع صور</h2><p class="bodycopy">اختر مجلدًا أو استخدم الإضافة السريعة بلا بيانات.</p></div></div><label class="field">المجلد<select name="folder"><option value="">اختر المادة والشابتر</option>${folders.map(folder=>`<option value="${esc(folder.id)}">${esc(folder.subject)} — ${esc(folder.chapter)}</option>`).join('')}</select></label><label class="note-file">${icon('image-up')}<span>اختر صور السبورة</span><input name="images" type="file" accept="image/jpeg,image/png,image/webp" multiple required></label><div class="actions"><button class="primary" value="folder">${icon('upload')} رفع داخل المجلد</button><button class="secondary" value="quick">${icon('zap')} إضافة سريعة</button></div><p class="upload-status" aria-live="polite"></p></form>
    <p class="folder-swipe-hint">${icon('move-right')} اسحب مجلد الشابتر لليمين لحذفه</p><div class="notes-folders">${notesData===null?'<section class="panel">جارٍ تحميل ملاحظاتك…</section>':[...groups].map(([subject,chapters])=>`<section class="panel subject-folder"><div class="folder-title"><span>${icon('folder')}<strong>${esc(subject)}</strong></span><div class="folder-actions"><small>${num([...chapters.values()].flat().length)} صورة</small>${button('subjectPdf','عرض PDF','secondary','file-down',encodeURIComponent(subject))}</div></div>${[...chapters].map(([chapter,notes])=>`<details class="chapter-folder swipe-folder" ${folderIds.get(subject+'\0'+chapter)?`data-folder-id="${folderIds.get(subject+'\0'+chapter)}"`:''} open><summary>${icon('book-open')}<strong>${esc(chapter)}</strong><small>${num(notes.length)}</small></summary><div class="note-grid">${notes.map(note=>`<article class="note-card"><img ${note.image_data?`src="${note.image_data}"`:`data-note-image="${note.id}"`} alt="ملاحظة ${esc(subject)} - ${esc(chapter)}" loading="lazy"><div><time>${gregorianNoteDate(note.created_at)}</time><small>${hijriNoteDate(note.created_at)}</small></div>${button('confirmDeleteNote','حذف','plain','trash-2',note.id)}</article>`).join('')}</div></details>`).join('')}</section>`).join('')||'<section class="panel empty-state">'+icon('images')+'<h2>لا توجد ملاحظات بعد</h2><p class="bodycopy">ارفع أول صورة وحدد مادتها وشابترها.</p></section>'}</div></div>`;
}
async function fetchNoteImage(note){if(note.image_data)return note.image_data;const result=await socket.timeout(12000).emitWithAck('notesImage',{note:note.id});if(result.error)throw new Error(result.error);note.image_data=result.image;return result.image;}
function hydrateNoteImages(){const images=[...page.querySelectorAll('[data-note-image]')];if(!images.length)return;const observer=new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;observer.unobserve(entry.target);const note=notesData?.notes.find(item=>item.id===entry.target.dataset.noteImage);if(note)fetchNoteImage(note).then(image=>{entry.target.src=image;entry.target.removeAttribute('data-note-image');}).catch(()=>entry.target.classList.add('load-error'));}},{rootMargin:'180px'});images.forEach(image=>observer.observe(image));}
let noteViewerState=null;
const viewerClamp=(value,min,max)=>Math.min(max,Math.max(min,value));
function closeNoteViewer(){document.querySelector('.note-viewer')?.remove();noteViewerState=null;document.body.classList.remove('viewer-open');}
function applyNoteViewerTransform(){const image=document.querySelector('.note-viewer-image');if(!image||!noteViewerState)return;image.style.transform=`translate3d(${noteViewerState.x}px,${noteViewerState.y}px,0) scale(${noteViewerState.zoom})`;const value=document.querySelector('.note-viewer-zoom');if(value)value.textContent=Math.round(noteViewerState.zoom*100)+'%';}
function resetNoteViewerTransform(){if(!noteViewerState)return;noteViewerState.zoom=1;noteViewerState.x=0;noteViewerState.y=0;applyNoteViewerTransform();}
async function showNoteViewerImage(index){const state=noteViewerState;if(!state)return;state.index=(index+state.entries.length)%state.entries.length;resetNoteViewerTransform();const note=state.entries[state.index],image=document.querySelector('.note-viewer-image'),counter=document.querySelector('.note-viewer-counter'),title=document.querySelector('.note-viewer-title');if(!image)return;image.classList.add('is-loading');try{image.src=await fetchNoteImage(note);await image.decode();image.classList.remove('is-loading');counter.textContent=`${num(state.index+1)} / ${num(state.entries.length)}`;title.textContent=note.subject+' — '+note.chapter;[-1,1].forEach(step=>fetchNoteImage(state.entries[(state.index+step+state.entries.length)%state.entries.length]).catch(()=>{}));}catch{closeNoteViewer();toast('تعذّر فتح الصورة.');}}
async function saveVisibleNoteCrop(){const state=noteViewerState,viewer=document.querySelector('.note-viewer');if(!state||!viewer)return;const image=viewer.querySelector('.note-viewer-image'),stage=viewer.querySelector('.note-viewer-stage'),button=viewer.querySelector('[data-viewer-action="crop"]');const imageRect=image.getBoundingClientRect(),stageRect=stage.getBoundingClientRect(),left=Math.max(imageRect.left,stageRect.left),top=Math.max(imageRect.top,stageRect.top),right=Math.min(imageRect.right,stageRect.right),bottom=Math.min(imageRect.bottom,stageRect.bottom);if(right-left<10||bottom-top<10)return toast('كبّر الجزء الذي تريد قصه أولًا.');const sx=(left-imageRect.left)/imageRect.width*image.naturalWidth,sy=(top-imageRect.top)/imageRect.height*image.naturalHeight,sw=(right-left)/imageRect.width*image.naturalWidth,sh=(bottom-top)/imageRect.height*image.naturalHeight,outputScale=Math.min(1,1400/Math.max(sw,sh)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(sw*outputScale));canvas.height=Math.max(1,Math.round(sh*outputScale));canvas.getContext('2d').drawImage(image,sx,sy,sw,sh,0,0,canvas.width,canvas.height);const data=canvas.toDataURL('image/webp',.76),note=state.entries[state.index];button.disabled=true;try{const result=await socket.timeout(15000).emitWithAck('notesImageUpdate',{note:note.id,image:data});if(result.error)throw new Error(result.error);note.image_data=data;document.querySelector(`.note-card [data-note-image="${note.id}"]`)?.removeAttribute('data-note-image');const cardButton=document.querySelector(`.note-card [data-action="confirmDeleteNote"][data-value="${note.id}"]`),cardImage=cardButton?.closest('.note-card')?.querySelector('img');if(cardImage)cardImage.src=data;image.src=data;await image.decode();resetNoteViewerTransform();toast('تم حفظ قص الصورة.');}catch(error){toast(error.message||'تعذّر حفظ القص.');}finally{button.disabled=false;}}
async function openNoteViewer(noteId){const selected=notesData?.notes.find(note=>note.id===noteId);if(!selected)return;const entries=notesData.notes.filter(note=>note.subject===selected.subject).sort((a,b)=>a.created_at-b.created_at);closeNoteViewer();noteViewerState={entries,index:entries.findIndex(note=>note.id===noteId),zoom:1,x:0,y:0,pointers:new Map(),startX:0,startY:0,lastDistance:0};const viewer=document.createElement('div');viewer.className='note-viewer';viewer.setAttribute('role','dialog');viewer.setAttribute('aria-modal','true');viewer.innerHTML=`<header class="note-viewer-header"><button type="button" data-viewer-action="close" aria-label="إغلاق">${icon('x')}</button><div><strong class="note-viewer-title"></strong><small class="note-viewer-counter"></small></div><button type="button" data-viewer-action="crop">${icon('crop')} حفظ القص</button></header><div class="note-viewer-stage"><img class="note-viewer-image" alt="الصورة المكبرة" draggable="false"><button class="note-viewer-arrow previous" type="button" data-viewer-action="previous" aria-label="الصورة السابقة">${icon('chevron-right')}</button><button class="note-viewer-arrow next" type="button" data-viewer-action="next" aria-label="الصورة التالية">${icon('chevron-left')}</button></div><footer class="note-viewer-controls"><button type="button" data-viewer-action="zoomOut" aria-label="تصغير">${icon('minus')}</button><button type="button" data-viewer-action="reset" class="note-viewer-zoom">100%</button><button type="button" data-viewer-action="zoomIn" aria-label="تكبير">${icon('plus')}</button><span>قرّب بإصبعين أو مرّر بين الصور</span></footer>`;document.body.append(viewer);document.body.classList.add('viewer-open');viewer.addEventListener('click',event=>{const action=event.target.closest('[data-viewer-action]')?.dataset.viewerAction;if(!action)return;if(action==='close')closeNoteViewer();else if(action==='previous')showNoteViewerImage(noteViewerState.index-1);else if(action==='next')showNoteViewerImage(noteViewerState.index+1);else if(action==='zoomIn'){noteViewerState.zoom=viewerClamp(noteViewerState.zoom+.25,1,5);applyNoteViewerTransform();}else if(action==='zoomOut'){noteViewerState.zoom=viewerClamp(noteViewerState.zoom-.25,1,5);if(noteViewerState.zoom===1){noteViewerState.x=0;noteViewerState.y=0;}applyNoteViewerTransform();}else if(action==='reset')resetNoteViewerTransform();else if(action==='crop')saveVisibleNoteCrop();});const stage=viewer.querySelector('.note-viewer-stage');stage.addEventListener('pointerdown',event=>{if(event.target.closest('button'))return;stage.setPointerCapture(event.pointerId);const state=noteViewerState;state.pointers.set(event.pointerId,{x:event.clientX,y:event.clientY,previousX:event.clientX,previousY:event.clientY});if(state.pointers.size===1){state.startX=event.clientX;state.startY=event.clientY;}if(state.pointers.size===2){const points=[...state.pointers.values()];state.lastDistance=Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y);}});stage.addEventListener('pointermove',event=>{const state=noteViewerState,point=state?.pointers.get(event.pointerId);if(!point)return;point.x=event.clientX;point.y=event.clientY;if(state.pointers.size===2){const points=[...state.pointers.values()],distance=Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y);if(state.lastDistance)state.zoom=viewerClamp(state.zoom*distance/state.lastDistance,1,5);state.lastDistance=distance;applyNoteViewerTransform();}else if(state.zoom>1){state.x+=event.clientX-point.previousX;state.y+=event.clientY-point.previousY;applyNoteViewerTransform();}point.previousX=event.clientX;point.previousY=event.clientY;});const finishPointer=event=>{const state=noteViewerState,point=state?.pointers.get(event.pointerId);if(!point)return;state.pointers.delete(event.pointerId);if(!state.pointers.size&&state.zoom===1&&Math.abs(point.x-state.startX)>65&&Math.abs(point.x-state.startX)>Math.abs(point.y-state.startY)*1.25)showNoteViewerImage(state.index+(point.x<state.startX?1:-1));state.lastDistance=0;};stage.addEventListener('pointerup',finishPointer);stage.addEventListener('pointercancel',finishPointer);stage.addEventListener('wheel',event=>{event.preventDefault();noteViewerState.zoom=viewerClamp(noteViewerState.zoom+(event.deltaY<0?.2:-.2),1,5);if(noteViewerState.zoom===1){noteViewerState.x=0;noteViewerState.y=0;}applyNoteViewerTransform();},{passive:false});await showNoteViewerImage(noteViewerState.index);}
async function pdfImage(data){const image=new Image();image.src=data;await image.decode();const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const context=canvas.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0);return {data:canvas.toDataURL('image/jpeg',.86),width:canvas.width,height:canvas.height};}
async function prepareSubjectPdf(subject){try{await Promise.all((notesData?.notes||[]).filter(note=>note.subject===subject).map(fetchNoteImage));return subjectPdf(subject);}catch{return toast('تعذّر تحميل صور ملف PDF.');}}
async function subjectPdf(subject){const entries=(notesData?.notes||[]).filter(note=>note.subject===subject).sort((a,b)=>a.created_at-b.created_at);if(!entries.length)return toast('لا توجد صور لهذه المادة.');const PDF=window.jspdf?.jsPDF;if(!PDF)return toast('تعذّر تشغيل عارض PDF.');const preview=window.open('','_blank');try{const pdf=new PDF({unit:'mm',format:'a4',compress:true});for(let index=0;index<entries.length;index++){if(index)pdf.addPage();const image=await pdfImage(entries[index].image_data);const ratio=Math.min(190/image.width,277/image.height);const width=image.width*ratio,height=image.height*ratio;pdf.addImage(image.data,'JPEG',(210-width)/2,(297-height)/2,width,height,undefined,'FAST');}const url=pdf.output('bloburl');if(preview)preview.location.href=url;else pdf.save(subject+'.pdf');setTimeout(()=>URL.revokeObjectURL(url),60000);}catch(error){preview?.close();toast('تعذّر إنشاء ملف PDF.');}}
function settingsPage(){const cards=Object.entries(specialties).map(([key,[label,symbol,first,second]])=>{const selected=profile?.equipped?.decoration===key;return `<button type="button" class="theme-gallery-card specialty-choice" data-action="equip" data-value="${key}" aria-pressed="${selected}" style="--theme-a:${first};--theme-b:${second}"><span class="theme-status"></span><span class="theme-mini specialty-mini">${icon(symbol)}</span><strong>${label}</strong></button>`;}).join('');return `<div class="inner settings-page">${heading('الإعدادات')}<div data-settings-admin>${settingsAdminAccess()}</div><section class="panel gallery-section"><div class="gallery-title"><h2>الثيمات</h2></div><div class="theme-gallery-grid specialty-gallery">
  ${[['dark','أسود','moon','#77777d','#48484f'],['light','أبيض','sun','#b7b7c2','#898993']].map(([mode,label,symbol,first,second])=>`
    <button type="button" class="theme-gallery-card specialty-choice" data-action="selectNeutralTheme" data-value="${mode}" aria-pressed="${isNeutralTheme(mode)}" style="--theme-a:${first};--theme-b:${second}">
      <span class="theme-status"></span><span class="theme-mini specialty-mini">${icon(symbol)}</span><strong>${label}</strong>
    </button>`).join('')}${cards}</div></section>${completionGallery()}${progressGallery()}<section class="panel appearance-overview settings-share"><h2>شارك ميثاق</h2><button class="share-morph" type="button" data-action="copyPlatform" aria-label="نسخ رابط ميثاق"><span class="share-morph-icon" aria-hidden="true">${icon('copy')}${icon('check')}</span><span class="share-morph-label" aria-hidden="true"><span>نسخ الرابط</span><span>تم النسخ</span></span></button></section></div>`;}
function shopItems(groupIndex) {
  const p = profile;
  return `<p class="bodycopy section-rule">${icon('layers')} ${[1,2,4,5].includes(groupIndex)?'في هذا القسم يُفعّل منتج واحد فقط.':'في هذا القسم يُستخدم منتج واحد في كل مرة.'}</p>
    <div class="store-grid product-grid">${Object.entries(items).filter(([key,x])=>key!=='marathon' && x[0]===groupIndex).map(([key,[group,label,cost,symbol,desc]])=>{
    const count = p?.inventory[key] || 0;
    const expires = p?.cosmetics?.[key];
    const collectible = [1,2,4,5].includes(group);
    const included=[1,2,4].includes(group);
    const available = collectible && (included || (group===2 ? expires : count));
    const equipped = Object.values(p?.equipped || {}).includes(key);
    const detail = included ? 'مجاني' : group===2 && expires
      ? 'متاح حتى '+new Date(expires).toLocaleDateString('ar-u-nu-latn') : num(cost)+' نقطة'+(group===2?' · صالح 3 أيام':count?' · في المخزون '+num(count):'');
    return `<article class="panel store-item">
      <div class="store-art art-${key}" style="--art:${storeArt[key]}"><span class="product-icon-3d">${icon(symbol)}${icon(symbol)}</span></div>
      <h3>${label}</h3><p class="bodycopy">${desc}</p><span class="gold">${detail}</span>
      <div class="store-controls">${available?button('equip',equipped?'إلغاء التفعيل':'تفعيل',equipped?'primary':'secondary','',key):`
        <form class="buy-form" data-item="${key}">
          ${!collectible?`<label>الكمية <span class="quantity-stepper">${button('quantityMinus','−','plain','','')}<input name="quantity" type="number" min="1" step="1" value="1" required inputmode="numeric">${button('quantityPlus','+','plain','','')}</span></label>`:''}
          <button class="secondary" aria-label="شراء ${label}">${icon('shopping-cart')} شراء</button>
        </form>`}
      ${key==='eraser'&&count?button('protect','استخدام','plain','',key):''}</div></article>`;
  }).join('')}</div>`;
}

function purchasePreference() {
  return 'methaq.purchase-confirmation.'+(user?.id || guestId);
}
function purchasePrompt(item, quantity) {
  if (purchaseBusy) return;
  const [,label,price] = items[item];
  if (Number(localStorage.getItem(purchasePreference())) > Date.now()) return purchase(item,quantity);
  dialog.innerHTML = `<form id="confirm-purchase-form" class="stack purchase-warning" data-item="${item}" data-quantity="${quantity}">
    <span class="tile-icon">${icon('triangle-alert')}</span><h2>تأكيد عملية الشراء</h2>
    <p class="bodycopy">${label} × ${num(quantity)} · الإجمالي ${num(quantity*price)} نقطة</p>
    <label class="purchase-choice">${styledCheckbox('name="skip"')} اشترِ مباشرة لمدة أسبوع دون عرض هذا التنبيه</label>
    <div class="actions"><button class="primary">تأكيد الشراء</button>${button('close','إلغاء','secondary')}</div>
  </form>`;
  if (!dialog.open) openBottomSheet(dialog);
}
async function purchase(item, quantity, skip=false) {
  if (purchaseBusy) return;
  if (!socket?.connected) return toast('الاتصال غير متاح حاليًا.');
  purchaseBusy = true;
  try {
    const result = await socket.timeout(5000).emitWithAck('buy',{item,quantity});
    if (result.error) throw new Error(result.error);
    if (skip) localStorage.setItem(purchasePreference(),Date.now()+7*86400000);
    toast('تم الشراء وتحديث مخزونك.');
  } catch (error) {
    toast(error.message || 'تعذّر إتمام الشراء.');
  } finally {
    purchaseBusy=false;
  }
}
dialog.addEventListener('submit',event=>{
  const form = event.target;
  if (form.id!=='confirm-purchase-form') return;
  event.preventDefault();
  const skip = new FormData(form).has('skip');
  dialog.close();
  purchase(form.dataset.item, Number(form.dataset.quantity),skip);
});

function universityGroupCategories() {
  return Object.entries(UNIVERSITY_GROUPS_DATA).map(([key,category])=>{
    const entries=customUniversityGroups.filter(group=>group.category===key);
    return [key,{...category,sections:entries.length?[...category.sections,{title:'قروبات مضافة',entries}]:category.sections}];
  });
}
function groupLinkOptions() {
  const independent=customUniversityGroups.filter(group=>!group.category);
  const categories=universityGroupCategories().map(([,category])=>category);
  if (independent.length) categories.push({title:'قروبات مستقلة',sections:[{entries:independent}]});
  return '<option value="">اختر من الدليل</option>'+categories.map(category=>`<optgroup label="${esc(category.title)}">
    ${category.sections.flatMap(section=>section.entries.map(group=>`<option value="${esc(group.id)}">${esc(group.title)}</option>`)).join('')}
  </optgroup>`).join('');
}
function adminAddGroupForm() {
  return `<section class="panel stack"><h2>إضافة قروب جامعة</h2>
    <form id="admin-add-group-form" class="stack">
      <label class="field">اسم القروب<input name="title" maxlength="80" required></label>
      <label class="field">مكان العرض<select name="category">
        <option value="">مستقل في صفحة القروبات</option>
        ${Object.entries(UNIVERSITY_GROUPS_DATA).map(([key,category])=>`<option value="${key}">${esc(category.title)}</option>`).join('')}
      </select></label>
      <label class="field">رابط تليجرام<input name="url" dir="ltr" inputmode="url" maxlength="250" placeholder="https://t.me/…" required></label>
      <button type="submit" class="primary">${icon('plus')} أضف القروب</button>
    </form></section>`;
}
function adminGroupLinkForm() {
  return `<section class="panel stack"><h2>روابط قروبات الجامعة</h2>
    <form id="admin-group-link-form" class="stack">
      <label class="field">القروب أو القناة<select name="group" required>
        ${groupLinkOptions()}
      </select></label>
      <label class="field">رابط تليجرام<input name="url" dir="ltr" inputmode="url" maxlength="250" placeholder="https://t.me/…" autocomplete="off" disabled></label>
      <p class="bodycopy">اترك الرابط فارغًا واحفظ لإلغاء رابط الانضمام.</p>
      <button type="submit" class="secondary" disabled>${icon('link')} حفظ الرابط</button>
    </form></section>`;
}
function fillGroupLinkForm(form) {
  const {group,url} = form.elements;
  url.value=groupLinks[group.value]||'';
  url.disabled=!group.value;
  form.querySelector('button[type="submit"]').disabled=!group.value;
}
async function loadGroupLinks() {
  const request=++groupLinksRequest;
  try {
    const [linkResponse,groupResponse]=await Promise.all([
      fetch('/api/university-group-links',{cache:'no-store'}),
      fetch('/api/university-groups',{cache:'no-store'})
    ]);
    if (!linkResponse.ok) return;
    const [links,groups]=await Promise.all([linkResponse.json(),groupResponse.ok?groupResponse.json():customUniversityGroups]);
    if (request!==groupLinksRequest) return;
    const form=page.querySelector('#admin-group-link-form');
    const url=form?.elements.url;
    const pristine=url && url.value===(groupLinks[form.elements.group.value]||'');
    groupLinks=links;
    customUniversityGroups=groups;
    if (form && !form.elements.group.disabled) {
      const select=form.elements.group;
      const selected=select.value;
      select.innerHTML=groupLinkOptions();
      select.value=selected;
      if (pristine) fillGroupLinkForm(form);
    }
    if (tab==='groups') {
      const results=page.querySelector('#directory-results');
      if(results) results.innerHTML=directoryResults();
    } else if (tab==='dashboard'&&getPinnedItems().some(item=>item.kind==='group')) render(true);
  } catch { /* The next connection or update retries the directory fetch. */ }
}
let adminCalendarId='', adminTermId='', adminEventId='';
let adminDateField, adminDateMonth;
function adminAcademicRow(kind,id,name,subtitle='',next='') {
  return `<div class="chapter-subject-swipe">
    <button type="button" class="chapter-subject-delete" data-action="confirmAcademicDelete" data-kind="${kind}" data-value="${esc(id)}" aria-label="حذف ${esc(name)}">${icon('trash-2')}</button>
    ${next?directoryRow('calendar-days',name,subtitle,`data-action="${next}" data-value="${esc(id)}"`):
      `<button type="button" class="directory-row academic-swipe-label" aria-label="${esc(name)}، إظهار خيار الحذف"><span class="directory-copy"><strong>${esc(name)}</strong></span></button>`}
  </div>`;
}
function adminAcademicForm(kind,title,fields='',name='') {
  return `<details class="panel"><summary>${title}</summary>
    <form class="stack admin-academic-form" data-kind="${kind}">
      <label class="field">${kind==='event'?'عنوان الموعد':'الاسم'}<input name="name" maxlength="100" value="${esc(name)}" required></label>
      ${fields}
      <button type="submit" class="primary">${kind==='event'?'حفظ الموعد':'حفظ'}</button>
    </form></details>`;
}
function adminAcademicDateField(name,label,placeholder) {
  return `<div class="field"><span>${label}</span><input type="hidden" name="${name}">
    <button type="button" class="secondary wide academic-date-trigger" data-action="openAdminAcademicDate" data-value="${name}" data-placeholder="${placeholder}" aria-haspopup="dialog">
      ${icon('calendar-days')}<span>${placeholder}</span>
    </button></div>`;
}
function adminAcademicForms() {
  const {calendars,terms,labels,events}=academicData;
  const calendar=calendars.find(item=>item.id===adminCalendarId);
  const term=calendar&&terms.find(item=>item.id===adminTermId&&item.calendar_id===calendar.id);
  const event=term&&events.find(item=>item.id===adminEventId&&item.term_id===term.id);
  const hidden=(name,value)=>`<input type="hidden" name="${name}" value="${esc(value)}">`;
  const subtitle=value=>`<label class="field">العام أو الوصف (اختياري)<input name="subtitle" maxlength="100" value="${esc(value)}"></label>`;
  const categoryOptions=[...universityEventTypes.map(([id,name])=>({id,name})),...labels.filter(label=>label.kind==='category')];
  const tags=labels.filter(label=>label.kind==='tag');
  const prev=event?'term':term?'calendar':'root';
  return `<section class="panel stack admin-academic" aria-labelledby="admin-academic-title">
    <div class="chapter-subject-header"><h2 id="admin-academic-title">إدارة التقويم</h2>
      ${calendar?button('adminAcademicBack','رجوع','secondary','chevron-right',prev):''}
    </div>
    ${swipeDeleteHint()}
    ${event?`
      <h3>${esc(event.title)}</h3>
      <p class="bodycopy"><bdi>${esc(event.start_date)}</bdi>${event.end_date?` – <bdi>${esc(event.end_date)}</bdi>`:''}</p>
      <h3>وسوم الموعد</h3>
      <p class="bodycopy">تساعدك الوسوم تجمع مواعيد من نفس الموضوع، مثل «الأسبوع الأول».</p>
      ${tags.filter(tag=>event.tags.includes(tag.id)).map(tag=>adminAcademicRow('eventTag',tag.id,tag.name)).join('')}
      <form class="stack admin-academic-form" data-kind="eventTag">
        ${hidden('eventId',event.id)}
        <label class="field">أضف وسمًا<input name="name" maxlength="100" list="admin-academic-tags" required></label>
        <button type="submit" class="primary">أضف وسمًا</button>
      </form>`:term?`
      <p class="bodycopy">${esc(calendar.name)}</p><h3>${esc(term.name)}</h3>
      ${adminAcademicForm('event','أضف موعدًا',`
        ${hidden('term',term.id)}
        ${adminAcademicDateField('start','تاريخ البداية','اختر التاريخ')}
        ${adminAcademicDateField('end','تاريخ النهاية','اختياري')}
        <label class="field">نوع الموعد<select name="category"><option value="">موعد عام</option>
          ${categoryOptions.map(item=>`<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('')}
        </select></label>
        <details><summary>خيارات إضافية</summary>
          <label class="field">الوسوم (اختياري)<input name="tagNames" list="admin-academic-tags" maxlength="1000" placeholder="مثال: الأسبوع الأول، الهندسة"></label>
          <p class="bodycopy">افصل بين الوسوم بفاصلة. الوسم الجديد ينضاف مع الموعد.</p>
        </details>
      `)}
      <h3>المواعيد</h3>
      ${events.filter(item=>item.term_id===term.id).map(item=>adminAcademicRow('event',item.id,item.title,item.start_date,'openAdminAcademicEvent')).join('')||'<p class="bodycopy">ما فيه مواعيد لهذا الفصل.</p>'}`:calendar?`
      <h3>${esc(calendar.name)}</h3>
      ${adminAcademicForm('editCalendar','عدّل التقويم',hidden('editCalendar',calendar.id)+subtitle(calendar.subtitle),calendar.name)}
      ${adminAcademicForm('term','أضف فصلًا',hidden('calendar',calendar.id))}
      <h3>الفصول</h3>
      ${terms.filter(item=>item.calendar_id===calendar.id).map(item=>adminAcademicRow('term',item.id,item.name,'','openAdminAcademicTerm')).join('')||'<p class="bodycopy">ما فيه فصول لهذا التقويم.</p>'}`:`
      ${adminAcademicForm('calendar','أضف تقويمًا',subtitle(''))}
      ${calendars.map(item=>adminAcademicRow('calendar',item.id,item.name,item.subtitle,'openAdminAcademicCalendar')).join('')}
      <details class="panel"><summary>إعدادات التقويم المتقدمة</summary>
        <div class="stack">
          ${adminAcademicForm('tag','أضف وسمًا')}
          ${adminAcademicForm('category','أضف نوع موعد')}
          ${labels.map(item=>adminAcademicRow(item.kind,item.id,item.name)).join('')}
        </div>
      </details>`}
    <datalist id="admin-academic-tags">${tags.map(item=>`<option value="${esc(item.name)}"></option>`).join('')}</datalist>
  </section>`;
}
function renderAdminAcademicDate() {
  const [year,month]=adminDateMonth.split('-').map(Number);
  const first=new Date(Date.UTC(year,month-1,1)).getUTCDay();
  const days=new Date(Date.UTC(year,month,0)).getUTCDate();
  const selected=adminDateField.value;
  const today=appointmentDayKey(Date.now());
  const title=universityMonth.format(new Date(adminDateMonth+'-01T12:00:00Z'));
  const content=`<section class="quick-sheet stack" aria-labelledby="admin-date-title">
    <h2 id="admin-date-title">اختر التاريخ</h2>
    <div class="liquid-calendar admin-date-calendar">
      <div class="calendar-head"><h3>${title}</h3><nav aria-label="التنقّل بين الأشهر">
        <button type="button" data-action="moveAdminAcademicDate" data-value="-1" aria-label="الشهر السابق">${icon('chevron-right')}</button>
        <button type="button" data-action="moveAdminAcademicDate" data-value="1" aria-label="الشهر التالي">${icon('chevron-left')}</button>
      </nav></div>
      <div class="calendar-weekdays">${['أحد','اثن','ثلا','أرب','خمي','جمع','سبت'].map(day=>`<span>${day}</span>`).join('')}</div>
      <div class="calendar-grid">${'<span></span>'.repeat(first)}${Array.from({length:days},(_,index)=>{
        const date=adminDateMonth+'-'+padWheel(index+1);
        return `<button type="button" class="${date===selected?'is-selected ':''}${date===today?'is-today':''}" data-action="selectAdminAcademicDate" data-value="${date}" aria-pressed="${date===selected}">${index+1}</button>`;
      }).join('')}</div>
    </div>
    ${adminDateField.name==='end'?button('selectAdminAcademicDate','إزالة تاريخ النهاية','plain wide'):''}
    ${button('close','إلغاء','secondary wide')}
  </section>`;
  const previous=dialog.querySelector('.quick-sheet');
  if (previous) previous.outerHTML=content;
  else dialog.innerHTML=content;
  if (!dialog.open) openBottomSheet(dialog);
}
function adminPage() {
  if (!profile?.admin) return '';
  const {students=[]} = adminData || {};
  return `<div class="inner admin-page">${heading('لوحة الإدارة','إدارة الحسابات وروابط الجامعة')}
    <div class="stack">${adminAcademicForms()}${adminAddGroupForm()}${adminGroupLinkForm()}<section class="panel stack"><h2>الطلاب</h2>
      <form id="admin-unban-form" class="join-code">
        <label class="field">رفع الحظر أو استعادة الحساب<input name="account" dir="ltr" maxlength="33" placeholder="@username / ID" required></label>
        <button type="submit" class="secondary">${icon('unlock')} استعادة الوصول</button>
      </form>
      <form id="admin-search-form" class="join-code"><label class="field">ابحث عن طالب<input name="search" value="${esc(adminSearch)}" placeholder="الاسم أو @username أو معرّف تليجرام"></label>
      <button class="secondary">${icon('search')} بحث</button></form>
      ${students.some(student=>!student.role&&!student.removed)?swipeDeleteHint('اسحب اسم الحساب لليمين لإظهار زر الإزالة.'):''}
      ${students.map(student=>{
        const status = student.role==='owner'?'مالك':student.role==='admin'?'مشرف':student.removed?'مُزال':student.banned?'محظور':'نشط';
        const canManageRole = profile.adminRole==='owner' && student.role!=='owner' && !student.banned;
        const content=`<details class="admin-student swipe-front"><summary><span><strong>${esc(student.name)}</strong><small dir="ltr">${esc(student.handle?'@'+student.handle+' · ':'')}${esc(student.id)}</small></span><span class="admin-student-status">${status} ${icon('chevron-down')}</span></summary>
        <div class="admin-student-details">
        <form class="actions admin-student-form" data-student="${esc(student.id)}">
          ${canManageRole?`<button class="secondary" value="${student.role==='admin'?'revoke':'grant'}">${icon('shield')} ${student.role==='admin'?'سحب الإشراف':'جعله مشرفًا'}</button>`:''}
          ${student.role==='owner'||(student.role==='admin'&&!canManageRole)?'<span class="bodycopy">حساب إدارة محمي</span>':''}
          ${!student.role?`<button class="${student.banned?'secondary':'danger'}" value="${student.banned?'unban':'ban'}">${student.removed?'استعادة الحساب':student.banned?'رفع الحظر':'حظر'}</button>`:''}
        </form></div></details>`;
        return !student.role&&!student.removed?swipeDelete(content,'requestAdminRemoval',student.id,'إزالة الحساب'):content;
      }).join('') || '<p class="bodycopy">'+(adminData?'لم تظهر حسابات مطابقة.':'جارٍ تحميل الحسابات…')+'</p>'}</section>
    </div></div>`;
}

function animateAppearanceSurfaces() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const surfaces=[document.querySelector('.ios-content'),dialog.open && dialog.querySelector('.settings-sheet')];
  for (const surface of surfaces) {
    surface?.animate?.(
      [{opacity:.72,filter:'brightness(.94)'},{opacity:1,filter:'brightness(1)'}],
      {duration:360,easing:'cubic-bezier(.22,1,.36,1)'}
    );
  }
}
async function adminRequest(event,payload={}) {
  if (!profile?.admin || !socket?.connected || adminBusy) return;
  adminBusy = true;
  try {
    const result = await socket.timeout(5000).emitWithAck(event,payload);
    if (result.error) throw new Error(result.error);
    if (event!=='adminList') {
      toast(event==='adminUnban'?(result.restored?'تم استعادة الحساب.':'تم رفع الحظر.'):result.code?'تم إنشاء الكود.':'تم تحديث الحساب.');
    }
    const data = event==='adminList' ? result : await socket.timeout(5000).emitWithAck('adminList',{search:adminSearch});
    if (data.error) throw new Error(data.error);
    adminData = data;
    if (tab==='admin') render(true);
  } catch (error) {
    toast(error.message || 'تعذّر تحديث لوحة الإدارة.');
  } finally {
    adminBusy = false;
  }
}

function settingsAdminAccess() {
  if (profile?.admin) return button('openAdmin','لوحة التحكم','secondary wide','shield');
  if (!profile?.adminAccess || profile.adminAccess==='different-account') return '';
  const status = {
    enabled:'صلاحية الإدارة مفعّلة لهذا الحساب.',
    missing:'الخادم الحالي لم يستلم إعداد الإدارة. تحقق من نشر متغير ADMIN_TELEGRAM_IDS على خدمة Methaq.',
    invalid:'وصل متغير الإدارة إلى الخادم، لكن قيمته لا تحتوي على معرّف تليجرام صالح.',
    'different-account':'الخادم استلم إعداد الإدارة، لكن معرّف هذا الحساب غير موجود ضمن المشرفين.',
    'telegram-required':'افتح ميثاق من داخل تليجرام حتى يتحقق الخادم من معرّف حسابك.'
  }[profile?.adminAccess] || 'بانتظار اتصال الحساب بالخادم.';
  const id = user?.id;
  return `<details class="appearance-card admin-access"><summary>حالة صلاحية الإدارة</summary>
    <p class="bodycopy">${status}</p>
    ${id && /^[0-9]+$/.test(id) ? '<p class="bodycopy">معرّف الحساب الحالي <b dir="ltr">'+esc(id)+'</b></p>' : ''}</details>`;
}

function customFill({fill,first,second}) {
  return fill==='gradient' ? 'linear-gradient(130deg,'+first+','+second+')' : first;
}
dialog.addEventListener('scroll',event=>{
  const wheel=event.target;
  if (wheel.matches?.('[data-wheel]')) selectWheel(wheel,Math.round(wheel.scrollTop/36));
},true);
dialog.addEventListener('click',event=>{
  const option=event.target.closest('[data-wheel-value]');
  if (option) selectWheel(option.parentElement,[...option.parentElement.children].indexOf(option),true);
});
dialog.addEventListener('keydown',event=>{
  if (!event.target.matches('[data-wheel]') || !['ArrowUp','ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  selectWheel(event.target,Number(event.target.dataset.selected)+(event.key==='ArrowDown'?1:-1),true);
});
function appointmentWheelDate(form,hijri,time) {
  const year=wheelValue(form,'year');
  const month=wheelValue(form,'month');
  const day=wheelValue(form,'day');
  if (hijri) return hijriDateToTimestamp(year,month,day,time);
  const date=year+'-'+padWheel(month)+'-'+padWheel(day);
  const timestamp=Date.parse(date+'T'+time+':00+03:00');
  return Number.isFinite(timestamp) && appointmentDayKey(timestamp)===date?timestamp:NaN;
}
dialog.addEventListener('change',event=>{
  const form=event.target.closest('#appointment-dialog-form');
  if (!form || event.target.name!=='calendar') return;
  const wheels=form.querySelector('[data-date-wheels]');
  const previous=appointmentWheelDate(wheels,wheels.dataset.calendar==='hijri','12:00');
  const date=appointmentDayKey(Number.isFinite(previous)?previous:Date.now()+86400000);
  wheels.dataset.calendar=event.target.value;
  wheels.innerHTML=appointmentDateWheels(date,event.target.value==='hijri');
  initAppointmentWheels(wheels);
});
dialog.addEventListener('submit',async event=>{
  const form=event.target;
  if (form.id==='academic-appointment-form') {
    event.preventDefault();
    const submit=form.querySelector('[type=submit]');
    if (submit.disabled) return;
    const error=form.querySelector('[role=alert]');
    if (!socket?.connected) { error.textContent='الاتصال غير متاح حاليًا.'; return; }
    const data=new FormData(form);
    submit.disabled=true;
    error.textContent='';
    try {
      const result=await socket.timeout(8000).emitWithAck('appointmentImportAcademic',{
        event:form.dataset.event,date:data.get('date'),time:selectedAppointmentTime(form),lead:Number(data.get('lead'))
      });
      if (result.error) throw new Error(result.error);
      if (appointmentsData) {
        appointmentsData=[...appointmentsData.filter(item=>item.id!==result.appointment.id),result.appointment];
        saveAppointmentsCache();
      } else await loadAppointments();
      if (dialog.contains(form)) dialog.close();
      render(true);
      toast(result.alreadySaved?'الموعد موجود في مهامي.':'تمت إضافة الموعد إلى مهامي.');
    } catch (failure) {
      error.textContent=failure.message||'تعذّرت إضافة الموعد.';
    } finally {
      submit.disabled=false;
    }
    return;
  }
  if (form.id!=='appointment-dialog-form') return;
  event.preventDefault();
  if (appointmentsBusy) return;
  const data=new FormData(form);
  const time=selectedAppointmentTime(form);
  const dueAt=appointmentWheelDate(form,data.get('calendar')==='hijri',time);
  if (!Number.isFinite(dueAt)) return toast('تحقق من اليوم والتاريخ المختار.');
  appointmentsBusy=true;
  const submit=form.querySelector('button[type=submit]');
  submit.disabled=true;
  try {
    const result=await socket.timeout(8000).emitWithAck('appointmentAdd',{title:data.get('title'),details:data.get('details'),dueAt});
    if (result.error) throw new Error(result.error);
    appointmentsData=[...(appointmentsData||[]),result.appointment].sort((a,b)=>a.completed-b.completed||a.due_at-b.due_at);
    saveAppointmentsCache();
    calendarSelected=appointmentDayKey(dueAt);
    const [year,month]=calendarSelected.split('-').map(Number);
    calendarCursor={year,month};
    dialog.close();
    render(true);
    toast('تمت إضافة الموعد.');
  } catch(error) {
    toast(error.message||'تعذّرت إضافة الموعد.');
  } finally {
    submit.disabled=false;
    appointmentsBusy=false;
  }
});

async function toggleEquip(item) {
  if(!profile?.equipped||!items[item])return;
  const category=items[item][0];
  const slot=category===5?'celebration':category===4?'decoration':category===1?'theme':item==='frame'?'frame':'title';
  const previous={...profile.equipped};
  profile.equipped={...profile.equipped,[slot]:profile.equipped[slot]===item?null:item};
  if(category===2&&profile.equipped[slot])delete profile.equipped[slot==='title'?'frame':'title'];
  visualUpdatePending=true;
  applyAppearance();render(true);
  if (category===4) animateAppearanceSurfaces();
  tg?.HapticFeedback?.selectionChanged();
  try{
    const response=await socket.timeout(5000).emitWithAck('equip',{item});
    if(response.error)throw new Error(response.error);
    visualUpdatePending=false;toast('تم تفعيل الثيم.');
  }catch(error){visualUpdatePending=false;profile.equipped=previous;applyAppearance();render(true);toast(error.message||'تعذّر تفعيل الثيم.');}
}

function isNeutralTheme(targetMode) {
  const {mode,palette}=profile?.appearance||defaultAppearance;
  return mode===targetMode && palette==='obsidian' && !specialties[profile?.equipped?.decoration];
}

function applyAppearance() {
  document.documentElement.style.setProperty('--glass-transparency',(profile?.appearance?.transparency ?? glassRange.defaultValue)+'%');
  const {mode,palette} = profile?.appearance || defaultAppearance;
  dialog.querySelectorAll('.settings-sheet .specialty-choice[data-action=equip]').forEach(button=>{
    button.setAttribute('aria-pressed',String(button.dataset.value===profile?.equipped?.decoration));
  });
  dialog.querySelectorAll('[data-action=selectNeutralTheme]').forEach(control=>{
    control.setAttribute('aria-pressed',String(isNeutralTheme(control.dataset.value)));
  });
  document.documentElement.dataset.mode = mode;
  document.documentElement.dataset.palette = palette;
  const specialty = profile?.equipped?.decoration;
  const theme = specialties[specialty];
  if (theme) {
    const [,symbol,first,second] = theme;
    document.documentElement.dataset.specialty = specialty;
    document.documentElement.style.setProperty('--specialty-first',first);
    document.documentElement.style.setProperty('--specialty-second',second);
    document.documentElement.style.setProperty('--specialty-symbol','url(/icons/'+symbol+'.svg)');
  } else {
    delete document.documentElement.dataset.specialty;
    for (const property of ['--specialty-first','--specialty-second','--specialty-symbol']) {
      document.documentElement.style.removeProperty(property);
    }
  }
  const custom = profile?.appearance?.custom;
  if (palette==='custom' && custom) {
    document.documentElement.style.setProperty('--custom-color',custom.first);
    document.documentElement.style.setProperty('--custom-fill',customFill(custom));
  }
  const background = mode==='dark' ? (palette==='obsidian' && !theme?'#101011':'#121417') : '#ffffff';
  const meta=document.querySelector('meta[name="theme-color"]');
  if (meta.content!==background) {
    meta.content = background;
    if (tg?.initData && tg.isVersionAtLeast?.('6.9')) {
      tg.setHeaderColor?.(background);
      tg.setBackgroundColor?.(background);
    }
  }
}

const serverNow = () => Date.now()+clockOffset;
const dockLinks = document.querySelector('.dock-links');
function positionDockIndicator() {
  const active = dockLinks.querySelector('[aria-current="page"]');
  if(!active) return;
  dockLinks.style.setProperty('--liquid-tab-x',active.offsetLeft+'px');
  dockLinks.style.setProperty('--liquid-tab-width',active.offsetWidth+'px');
}
addEventListener('resize',positionDockIndicator);
if (typeof ResizeObserver==='function') {
  const dockObserver=new ResizeObserver(positionDockIndicator);
  dockLinks.querySelectorAll('button').forEach(control=>dockObserver.observe(control));
}
function render(force=false) {
  account();
  applyAppearance();
  const back=document.querySelector('#header-back');
  back.inert=tab==='dashboard'||room?.phase==='active';
  document.querySelectorAll('[data-tab]').forEach(b => {
    if (room?.phase==='active' && b.dataset.tab!=='home') b.setAttribute('aria-disabled','true');
    else b.removeAttribute('aria-disabled');
    if (b.dataset.tab===tab || (b.closest('.dock') && ((tab==='rooms' && b.dataset.tab==='home') || (tab==='notes' && b.dataset.tab==='appointments')))) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current');
  });
  positionDockIndicator();
  const phase = !revisited && room?.phase;
  const key = [tab,phase,room?.id,isInvite()].join('|');
  if (force || key!==viewKey || ['active','lobby','outcome'].includes(phase)) {
    const content = blocked ? '<div class="inner">'+heading(esc(blocked),'تواصل مع مشرف ميثاق للمساعدة.')+'</div>' : tab==='dashboard'?dashboard():tab==='gpa'?gpaPage(heading,icon):tab==='admin'?adminPage():tab==='chapters'?chaptersPage():tab==='university'?universityPage():tab==='appointments'?appointmentsPage():tab==='groups'?directoryPage():tab==='notes'?textNotesPage():tab==='settings'?settingsPage():phase==='lobby'?lobby():phase==='active'?active():phase==='outcome'?outcome():home();
    if (page.dataset.content !== content) {
      const previous = document.activeElement;
      const selector = previous?.dataset.action && '[data-action="'+previous.dataset.action+'"][data-value="'+previous.dataset.value+'"]';
      const motion=!matchMedia('(prefers-reduced-motion: reduce)').matches;
      const previousWidths=new Map();
      if (motion && key===viewKey) {
        page.querySelectorAll('.animated-progress[role="progressbar"]').forEach(bar=>{
          const fill=bar.querySelector('.animated-progress-fill');
          if (fill) previousWidths.set(bar.getAttribute('aria-label'),{variant:bar.dataset.variant,width:getComputedStyle(fill).inlineSize});
        });
      }
      page.innerHTML = content;
      page.dataset.content = content;
      if (previousWidths.size) {
        page.querySelectorAll('.animated-progress[role="progressbar"]').forEach(bar=>{
          const previous=previousWidths.get(bar.getAttribute('aria-label'));
          const fill=bar.querySelector('.animated-progress-fill');
          if (!fill || previous?.variant!==bar.dataset.variant) return;
          const width=getComputedStyle(fill).inlineSize;
          if (width!==previous.width) fill.animate([{inlineSize:previous.width},{inlineSize:width}],{
            duration:580,easing:'cubic-bezier(.22,.75,.25,1)'
          });
        });
      }
      if (key!==viewKey && motion) {
        const surfaces = [...page.querySelectorAll('.inner > :is(.panel,.dashboard-hero,.heading,.stack,.liquid-calendar,.notes-collection,.academic-highlight)')].slice(0,5);
        (surfaces.length ? surfaces : [page]).forEach((surface,index)=>{
          surface.animate(
            [{opacity:.55,transform:'translateY(12px)',filter:'blur(8px)'},{opacity:1,transform:'translateY(0)',filter:'blur(0)'}],
            {duration:390,delay:index*35,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'}
          );
        });
      }
      if (selector) page.querySelector(selector)?.focus({preventScroll:true});
    }
    viewKey = key;
  }
  updateClock();
  showSoloSwipeGuide();
}
function formatClock(seconds) {
  return [Math.floor(seconds/60),seconds%60].map(value=>String(value).padStart(2,'0')).join(':');
}
function updateClock() {
  if (soloSession) {
    const remaining=soloRemainingMs();
    const soloClock=document.querySelector('#solo-clock');
    if (!remaining) {
      clearSoloSession();
      if (soloClock) {
        render(true);
        return;
      }
    } else if (soloClock) {
      const time=formatClock(Math.ceil(remaining/1000));
      if (soloClock.textContent!==time) soloClock.textContent=time;
      soloClock.closest('.dial').style.setProperty('--progress',Math.min(100,100*remaining/soloSession.durationMs));
    }
  }
  const countdownNow = Date.now();
  const nextAppointment=page.querySelector('[data-next-appointment]');
  if (nextAppointment && Number(nextAppointment.dataset.nextAppointment)<=countdownNow &&
      !dialog.open && !subjectSwipe && !page.querySelector(revealedSwipeSelector)) {
    render(true);
    return;
  }
  document.querySelectorAll('[data-countdown]').forEach(element=>{
    const label = countdownText(Number(element.dataset.countdown),countdownNow);
    if (element.textContent!==label) element.textContent=label;
  });
  const current=serverNow();
  document.querySelectorAll('[data-point-expiry]').forEach(element=>{const label=element.querySelector('b');if(label)label.textContent=remainingTime(Number(element.dataset.pointExpiry),current);});
  document.querySelectorAll('[data-membership-until]').forEach(element=>element.textContent=remainingTime(Number(element.dataset.membershipUntil),current));
  const rest = document.querySelector('#break-time');
  if (rest && room?.breakUntil) {
    const seconds = Math.max(0,Math.ceil((room.breakUntil-serverNow())/1000));
    rest.textContent = seconds>0 ? formatClock(seconds) : 'انتهت الاستراحة';
  }
  const digits = document.querySelector('#digits');
  if (!digits || tab!=='home' || room?.phase!=='active') return;
  const now = current;
  const counting = now < room.startsAt;
  const paused = now < room.pauseUntil;
  const remaining = Math.max(0,(counting?room.startsAt:paused?room.pauseUntil:room.endAt)-now);
  const value = Math.ceil(remaining/1000);
  const completed=!counting&&!paused&&value===0;
  digits.textContent = completed?'✓':counting ? String(value) : formatClock(value);
  document.querySelector('#dial-label').textContent = completed?'اكتملت الجلسة':counting?'تبدأ الجلسة خلال':paused?'وقت الاستراحة':'الوقت المتبقي';
  const focusRemaining = counting ? room.endAt-room.startsAt : room.endAt-(paused ? room.pauseUntil : now);
  digits.closest('.dial').style.setProperty('--progress',dialProgress(focusRemaining/60000));
}
setInterval(updateClock,100);
function showAppointmentReminder() {
  if (blocked || dialog.open || !socket?.connected || !appointmentsSynced) return;
  const now = serverNow();
  const item = appointmentsData?.find(entry => {
    const due = Number(entry.snoozed_until ?? entry.reminder_at ?? entry.due_at);
    return !entry.is_example && !entry.completed && !entry.started_at && due <= now && due > now - 86400000;
  });
  if (!item) return;
  openAppointmentReminder(item);
}
function openAppointmentReminder(item) {
  const early=Number(item.due_at)>serverNow();
  dialog.innerHTML = `<section class="appointment-reminder stack" aria-labelledby="reminder-title">
    <button type="button" class="reminder-close" data-action="reminderClose" data-value="${esc(item.id)}" aria-label="إغلاق التنبيه">×</button>
    <div class="reminder-art" aria-hidden="true">
      <svg class="reminder-bell-art" viewBox="0 0 210 190" focusable="false">
        <defs>
          <radialGradient id="bell-shell" cx=".36" cy=".22" r=".83">
            <stop stop-color="#c6c4ff"/><stop offset=".55" stop-color="#9d9bea"/><stop offset="1" stop-color="#6662b2"/>
          </radialGradient>
          <linearGradient id="bell-cavity" x2="0" y2="1">
            <stop stop-color="#38336f"/><stop offset="1" stop-color="#726ec0"/>
          </linearGradient>
          <radialGradient id="bell-tongue" cx=".31" cy=".28" r=".75">
            <stop stop-color="#c4c2ff"/><stop offset="1" stop-color="#7c78c7"/>
          </radialGradient>
        </defs>
        <ellipse cx="105" cy="19" rx="13" ry="9" fill="url(#bell-shell)"/>
        <path d="M105 17C76 17 60 35 54 61C48 84 43 113 24 130C17 137 18 143 25 147C49 162 161 162 185 147C192 143 193 137 186 130C167 113 162 84 156 61C150 35 134 17 105 17Z" fill="url(#bell-shell)"/>
        <ellipse cx="105" cy="139" rx="85" ry="22" fill="url(#bell-cavity)"/>
        <g class="reminder-bell-tongue">
          <path d="M100 126h10v23h-10z" fill="#817dcb"/>
          <circle cx="105" cy="142" r="25" fill="url(#bell-tongue)"/>
        </g>
        <path d="M20 141C20 109 190 109 190 141C180 114 30 114 20 141Z" fill="#aaa8f2" opacity=".82"/>
      </svg>
    </div>
    <div><h2 id="reminder-title">${early?'تذكير بموعد قادم':'حان موعدك'}</h2><p>${esc(item.title)}</p>
    ${item.details ? `<p class="bodycopy">${esc(item.details)}</p>` : ''}</div>
    <div class="reminder-actions">
      ${button('reminderSnooze','غفوة 10 دقائق','secondary','alarm-clock',item.id)}
      ${button('reminderStart',early?'تم الاطّلاع':'بدأت الموعد','primary','check',item.id)}
    </div></section>`;
  if (!dialog.open) openBottomSheet(dialog);
}
setInterval(showAppointmentReminder,1000);
dialog.addEventListener('cancel',event=>{
  if (dialog.querySelector('.appointment-reminder')) event.preventDefault();
});
async function answerAppointmentReminder(id, choice, control) {
  const card = control.closest('.appointment-reminder');
  const controls = [...card.querySelectorAll('button')];
  controls.forEach(button => button.disabled = true);
  if (!id) return closeAppointmentReminder(card);
  try {
    const {error,snoozed_until,started_at} = await socket.timeout(6000).emitWithAck('appointmentReminder',{appointment:id,choice});
    if (error) throw new Error(error);
    const item = appointmentsData?.find(entry => entry.id===id);
    if (item) Object.assign(item,{snoozed_until,started_at});
    saveAppointmentsCache();
    closeAppointmentReminder(card);
    if (tab==='appointments') render(true);
    toast(choice==='snooze'?'بنذكّرك بعد 10 دقائق.':Number(item?.due_at)>serverNow()?'تم إغلاق التذكير.':'تم تسجيل بدء الموعد.');
  } catch (error) {
    controls.forEach(button => button.disabled = false);
    const message = card.querySelector('.reminder-error') || document.createElement('p');
    message.className = 'reminder-error';
    message.setAttribute('role','alert');
    message.textContent = error.message || 'تعذّر تحديث الموعد.';
    card.append(message);
  }
}
function closeAppointmentReminder(card) {
  if (!card?.isConnected || !dialog.open) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return dialog.close();
  const animation = dialog.animate([{transform:'translateY(0)'},{transform:'translateY(110%)'}],{duration:230,easing:'ease-in',fill:'forwards'});
  animation.finished.then(()=>{
    if (card.isConnected && dialog.open) dialog.close();
    animation.cancel();
  }).catch(()=>{});
}
let textNotes, textNotesError=false;
async function loadTextNotes() {
  try {
    if (!socket?.connected) return;
    const result=await socket.timeout(7000).emitWithAck('textNotesList',{});
    if(result.error) throw new Error(result.error);
    textNotes=result.notes;
    textNotesError=false;
  } catch { textNotesError=true; }
  finally { if(tab==='notes'||(tab==='dashboard'&&getPinnedItems().some(item=>item.kind==='note')))render(true); else updateAccountHighlight(); }
}
function plannerDateField() {
  return `<button type="button" class="secondary wide note-date-trigger" data-action="textNoteDate" aria-haspopup="dialog">
      <span class="tile-icon">${icon('calendar-days')}</span>
      <span class="note-date-copy"><strong>اختر التاريخ</strong><span id="note-date-label">اختياري</span></span>
      ${icon('chevron-left')}
    </button>
    <input name="noteDate" type="hidden">
    <dialog class="note-date-picker" dir="rtl" aria-labelledby="note-date-title">
      <div class="stack"><h2 id="note-date-title">تحديد التاريخ</h2>
      <div class="actions">${button('noteCalendar','ميلادي','secondary','calendar-days','gregorian')}${button('noteCalendar','هجري','secondary','moon','hijri')}</div>
      <div class="appointment-wheels" data-note-wheels></div>
      <p class="bodycopy" role="alert"></p>
      <div class="actions">${button('applyNoteDate','تأكيد','primary','check')}${button('clearNoteDate','بدون تاريخ','secondary')}${button('closeNoteDate','إلغاء','plain')}</div></div>
    </dialog>`;
}
function setupNoteDatePicker(picker,calendar) {
  picker.dataset.calendar=calendar;
  picker.querySelectorAll('[data-action=noteCalendar]').forEach(control=>{
    control.setAttribute('aria-pressed',String(control.dataset.value===calendar));
  });
  picker.querySelector('[role=alert]').textContent='';
  const date=dialog.querySelector('[name=noteDate]').value||appointmentDayKey(Date.now());
  picker.querySelector('[data-note-wheels]').innerHTML=appointmentDateWheels(date,calendar==='hijri');
  initAppointmentWheels(picker);
}
function noteIconPicker(selected='notebook-pen') {
  return `<fieldset class="note-icon-picker"><legend>أيقونة الملاحظة</legend>
    ${Object.entries(noteIcons).map(([key,label])=>`<label>
      <input type="radio" name="icon" value="${key}" ${key===selected?'checked':''}>
      <span>${icon(key)}${label}</span>${radioSelectionMarks()}
    </label>`).join('')}
  </fieldset>`;
}
function textNotesPage() {
  const entries=textNotes||[];
  const complete=entries.filter(note=>note.done).length;
  const cards=entries.map(note=>{
    const symbol=Object.hasOwn(noteIcons,note.icon)?note.icon:'notebook-pen';
    return swipeDelete(`<article class="text-note note-check-row swipe-front" tabindex="0" data-note-id="${esc(note.id)}">
      <button type="button" class="note-icon-button" data-action="editTextNoteIcon" data-value="${esc(note.id)}" aria-label="تغيير أيقونة الملاحظة" aria-haspopup="dialog">${icon(symbol)}</button>
      <div class="note-content"><p>${esc(note.body)}</p>${note.note_date?`<time datetime="${esc(note.note_date)}"><bdi>${esc(note.note_date)}</bdi></time>`:''}</div>
      <button type="button" class="note-check" data-action="toggleTextNote" data-value="${esc(note.id)}" aria-label="إنجاز الملاحظة" aria-pressed="${Boolean(note.done)}">${completionMark(selectedCompletionStyle(),note.done)}</button>
    </article>`,'confirmDeleteTextNote',note.id,'حذف الملاحظة','note');
  }).join('');
  return `<div class="inner stack text-notes-page" dir="rtl">${plannerHeader()}
    <section class="panel notes-progress">${taskProgress(complete,entries.length,'تقدّم الإنجاز')}</section>
    ${button('newTextNote','أضف ملاحظة','primary wide','plus')}
    ${textNotesError?button('reloadTextNotes','تعذّر التحميل · إعادة المحاولة'):''}
    <section class="panel notes-collection"><header class="notes-collection-head">
      <h2>ملاحظاتي</h2>
      <details class="notes-options"><summary aria-label="خيارات الملاحظات">${icon('ellipsis')}</summary>
      <div class="notes-options-menu">
      ${[
        ['completeTextNotes','إنجاز الكل','check-check'],
        ['resetTextNotes','التراجع عن الإنجاز','rotate-ccw'],
        ['shareTextNotes','مشاركة','share-2']
      ].map(([action,label,symbol])=>`<button type="button" class="plain" data-action="${action}" ${entries.length?'':'disabled'}>
        ${icon(symbol)}<span>${label}</span></button>`).join('')}</div></details></header>
    ${entries.length?swipePinHint(true):''}
    ${cards||(!textNotesError?`<p class="bodycopy">${textNotes?'ما عندك ملاحظات بعد.':'جارٍ تحميل الملاحظات…'}</p>`:'')}</section></div>`;
}
dialog.addEventListener('submit',async event=>{
  const form=event.target;
  if (!['text-note-form','text-note-icon-form'].includes(form.id)) return;
  event.preventDefault();
  const submit=form.querySelector('[type=submit]');
  if(submit.disabled)return;
  submit.disabled=true;
  const data=new FormData(form);
  try {
    if(!socket?.connected)throw new Error('الاتصال غير متاح.');
    const icon=data.get('icon');
    const result=form.id==='text-note-icon-form'
      ? await socket.timeout(7000).emitWithAck('textNoteIcon',{note:form.dataset.note,icon})
      : await socket.timeout(7000).emitWithAck('textNoteSave',{body:data.get('body'),date:data.get('noteDate'),icon});
    if(result.error)throw new Error(result.error);
    dialog.close();
    await loadTextNotes();
    toast('تم حفظ الملاحظة.');
  } catch(error){form.querySelector('[role=status]').textContent=error.message;}
  finally{submit.disabled=false;}
});
function modal(title,text,buttons) {
  dialog.innerHTML = `<div class="stack"><h2>${title}</h2><p class="bodycopy">${text}</p><div class="actions">${buttons}</div></div>`;
  if (!dialog.open) openBottomSheet(dialog);
}
async function submitGoalResult(done){
  if(!socket?.connected)return toast('الاتصال غير متاح حاليًا.');
  try{
    const response=await socket.timeout(6000).emitWithAck('result',{done});
    if(response?.error)throw new Error(response.error);
    if(done){
      revisited=true;socket.emit('dismissOutcome',{},()=>{});room=null;tab='home';render(true);window.scrollTo({top:0,behavior:'instant'});
    }else{
      modal('نكمل الهدف بجلسة جديدة؟','ما أنجزته اليوم خطوة ممتازة. أنشئ غرفة جديدة وأكمل هدفك مع شريك تركيز.',button('newGoalSession','إنشاء غرفة جديدة','primary','plus')+button('close','البقاء هنا','secondary'));
    }
  }catch(error){toast(error.message||'تعذّر حفظ إجابتك.');}
}
const vibe = () => {
  if (tg?.initData) tg.HapticFeedback?.impactOccurred('medium');
  else navigator.vibrate?.(120);
};
function showGiftMoment(data={}) {
  const labels={coffee:['coffee','كوب قهوة'],zap:['zap','صعقة تركيز'],horn:['sparkles','بوق الفوز']};
  const [symbol,label]=labels[data.item]||['gift','هدية'];
  document.querySelector('.gift-moment')?.remove();
  const moment=document.createElement('div');
  moment.className='gift-moment';
  moment.setAttribute('role','status');
  moment.innerHTML=`<div class="gift-confetti" aria-hidden="true">${'<i></i>'.repeat(12)}</div><div class="gift-orbit">${icon(symbol)}</div><small>${esc(data.from)} أهدى ${esc(data.to)}</small><strong>${label}</strong><span>وصلت اللفتة بنجاح</span>`;
  document.body.append(moment);
  vibe();
  setTimeout(()=>{moment.classList.add('leaving');setTimeout(()=>moment.remove(),450);},3400);
}
function invitePanel(){
  if(room.members.length===2)return '';
  return `<section class="panel stack invite-options"><h2>طرق دعوة إضافية</h2><p class="bodycopy">أضف شريكك داخل ميثاق أو شاركه رمز الغرفة.</p>
    <div class="invite-code"><label>رمز الغرفة<input id="invite-code" dir="ltr" value="${esc(room.code)}" readonly></label>${button('copyCode','نسخ الرمز','secondary','copy')}</div>
    ${tg?.initData?`<form id="direct-invite-form" class="join-code"><label class="field">إضافة بالمعرف<input name="handle" dir="ltr" placeholder="@username" maxlength="33" required></label><button class="secondary">${icon('user-round-plus')} إضافة</button></form>`:''}
    <p class="bodycopy invite-reward-note">${icon('gift')} بمجرد انضمام صديقك، تحصلان على ${num(referralPoints)} نقطة لكل واحد.</p></section>`;
}
function showCopied(control){
  if(!control)return;
  const original=control.innerHTML;
  control.classList.add('copy-success');
  control.innerHTML=icon('check')+' تم النسخ';
  clearTimeout(control._copyTimer);
  control._copyTimer=setTimeout(()=>{if(control.isConnected){control.classList.remove('copy-success');control.innerHTML=original;}},1800);
}
async function copyInvite(selector, message, control) {
  const field = document.querySelector(selector);
  if (!field) return;
  try {
    await navigator.clipboard.writeText(field.value);
    showCopied(control);
    toast(message);
  } catch {
    field.focus();
    field.select();
    field.setSelectionRange(0,field.value.length);
    toast('اضغط مطولًا على الحقل واختر «نسخ».');
  }
}
async function shareInvite(button) {
  if (preparingInvite) return;
  if (!tg?.isVersionAtLeast?.('8.0') || typeof tg.shareMessage !== 'function') {
    return toast('حدّث تطبيق تليجرام لإرسال دعوة بزر انضمام.');
  }
  if (!socket?.connected) return toast('الاتصال غير متاح حاليًا.');
  preparingInvite = true;
  button.disabled = true;
  try {
    const { messageId,error } = await socket.timeout(10000).emitWithAck('prepareInvite',{});
    if (!messageId) return toast(error || 'تعذّر تجهيز الدعوة.');
    tg.shareMessage(messageId,sent=>{if(sent){if(dialog.open)dialog.close();toast('أُرسلت الدعوة.');}});
  } catch {
    toast('تعذّر فتح مشاركة الدعوة. جرّب مرة أخرى.');
  } finally {
    preparingInvite = false;
    button.disabled = false;
  }
}
document.addEventListener('click',event=>{
  if (soloControl && !event.target.closest('.solo-dial-trigger,#solo-dial-controls')) revealSoloControl('');
  const revealed=page.querySelector(revealedSwipeSelector);
  if (revealed&&!revealed.contains(event.target)) revealRowAction(revealed,'');
  const notesMenu=page.querySelector('.notes-options[open]');
  if (notesMenu && !notesMenu.contains(event.target)) notesMenu.open=false;
  if (blocked) return;
  const nav = event.target.closest('[data-tab]');
  if (nav) {
    if (room?.phase==='active' && nav.dataset.tab!=='home') return toast('التنقل متاح بعد انتهاء جلسة التركيز.');
    if (tab!==nav.dataset.tab) {
      tab=nav.dataset.tab;
      render();
      if(tab==='appointments'&&appointmentsData===null)loadAppointments();
      if(tab==='notes')loadTextNotes();
      window.scrollTo({top:0,behavior:'instant'});
    }
    return;
  }
  const b = event.target.closest('[data-action]');
  if (!b) return;
  const {action,value}=b.dataset;
  if(action==='tourNext'){
    if(tourIndex>=tourSteps.length-1)endTour(true);else{tourIndex++;showTourStep();}
  } else if(action==='tourPrevious'){tourIndex=Math.max(0,tourIndex-1);showTourStep();}
  else if(action==='tourSkip')endTour(true);
  else if(action==='togglePin')togglePinnedItem(b);
  else if(action==='cycleDashboardPin')moveDashboardPin(page.querySelector('.dashboard-pin-stack'),Number(value));
  else if(action==='openPinnedNote'){
    tab='notes';
    render(true);
    const note=page.querySelector(`[data-note-id="${CSS.escape(value)}"]`);
    note?.scrollIntoView({block:'center'});
    note?.focus({preventScroll:true});
  }
  else if(action==='openPinnedGroup'){
    const group=findUniversityGroup(value);
    if (!group) return;
    tab='groups';
    directoryCategory=null;
    directorySearch=group.title;
    render(true);
    window.scrollTo({top:0,behavior:'instant'});
  }
  else if(action==='addChapterSubject'){
    if (dialog.open) dialog.close();
    tab='chapters';
    chapterStudy=null;
    addingChapterSubject=true;
    render(true);
    window.scrollTo({top:0,behavior:'instant'});
    page.querySelector('#chapter-study-form input')?.focus({preventScroll:true});
  }
  else if(action==='editChapterFolderColor' && chapterStudy && !dialog.open){
    dialog.innerHTML=`<form id="chapter-folder-color-form" class="stack" data-subject="${esc(chapterStudy.id)}">
      <h2>تغيير لون المجلد</h2>
      ${chapterFolderColorPicker(chapterStudy.color)}
      <div class="actions">
        <button type="submit" class="primary">حفظ اللون</button>
        ${button('close','إلغاء')}
      </div>
    </form>`;
    openBottomSheet(dialog);
  }
  else if(action==='confirmDeleteChapterSubject'){
    const subject=chapterSubjects.find(item=>item.id===value);
    if (!subject || dialog.open) return;
    modal('حذف المقرر؟',`سيُحذف مقرر «${esc(subject.name)}» وتقدّمه على هذا الجهاز.`,
      button('close','إلغاء','secondary')+
      `<button type="button" class="chapter-subject-delete" data-action="deleteChapterSubject" data-value="${esc(subject.id)}" aria-label="تأكيد حذف المقرر">${icon('trash-2')}</button>`);
  }
  else if(action==='deleteChapterSubject'){
    const remaining=chapterSubjects.filter(subject=>subject.id!==value);
    try {
      localStorage.setItem(chapterStudyKey,JSON.stringify({subjects:remaining}));
    } catch {
      toast('تعذّر حذف المقرر من هذا الجهاز.');
      return;
    }
    chapterSubjects=remaining;
    removePin('chapter',value);
    if (chapterStudy?.id===value) chapterStudy=null;
    dialog.close();
    render(true);
    page.querySelector('[data-action="openChapterSubject"], [data-action="addChapterSubject"]')?.focus();
    toast('تم حذف المقرر.');
  }
  else if(action==='openChapterSubject'){
    chapterStudy=chapterSubjects.find(subject=>subject.id===value);
    tab='chapters';
    addingChapterSubject=false;
    render(true);
    window.scrollTo({top:0,behavior:'instant'});
  }
  else if(action==='reminderClose'||action==='reminderSnooze'||action==='reminderStart')answerAppointmentReminder(value,action==='reminderStart'?'start':'snooze',b);
  else if(action==='retryAppointments'){if(socket?.connected)loadAppointments();else toast('الاتصال غير متاح حاليًا.');}
  else if(action==='openAcademicAppointment')openAcademicAppointment(value);
  else if(action==='openImportedAppointment'||action==='openPinnedAppointment'){
    const appointment=appointmentsData?.find(item=>item.id===value);
    if (!appointment) return;
    tab='appointments';
    calendarSelected=appointmentDayKey(appointment.due_at);
    const [year,month]=calendarSelected.split('-').map(Number);
    calendarCursor={year,month};
    render(true);
    if (action==='openPinnedAppointment') {
      const card=page.querySelector(`[data-appointment-id="${CSS.escape(value)}"]`);
      card?.scrollIntoView({block:'center'});
      card?.focus({preventScroll:true});
    } else window.scrollTo({top:0,behavior:'instant'});
  }
  else if(action==='openPinnedAcademic'){
    const event=academicData.events.find(item=>item.id===value);
    const term=academicData.terms.find(item=>item.id===event?.term_id);
    if (!term) return;
    tab='university';
    selectedAcademicCalendar=term.calendar_id;
    selectedUniversityTerm=academicData.terms.filter(item=>item.calendar_id===term.calendar_id).indexOf(term);
    universityFilter='all';
    showPastUniversityEvents=(event.end_date||event.start_date)<appointmentDayKey(Date.now());
    render(true);
    const card=page.querySelector(`[data-academic-event="${CSS.escape(value)}"]`);
    card?.scrollIntoView({block:'center'});
    card?.focus({preventScroll:true});
  }
  else if(['openAdminAcademicCalendar','openAdminAcademicTerm','openAdminAcademicEvent','adminAcademicBack'].includes(action)){
    if (action==='openAdminAcademicCalendar') {
      adminCalendarId=value;
      adminTermId=adminEventId='';
    } else if (action==='openAdminAcademicTerm') {
      adminTermId=value;
      adminEventId='';
    } else if (action==='openAdminAcademicEvent') adminEventId=value;
    else {
      adminEventId='';
      if (value!=='term') adminTermId='';
      if (value==='root') adminCalendarId='';
    }
    render(true);
    page.querySelector('#admin-academic-title')?.scrollIntoView({block:'nearest'});
  }
  else if(action==='openAdminAcademicDate'){
    if (dialog.open) return;
    adminDateField=b.closest('form').elements[value];
    adminDateMonth=(adminDateField.value||b.closest('form').elements.start.value||appointmentDayKey(Date.now())).slice(0,7);
    renderAdminAcademicDate();
  }
  else if(action==='moveAdminAcademicDate'){
    const [year,month]=adminDateMonth.split('-').map(Number);
    adminDateMonth=new Date(Date.UTC(year,month-1+Number(value),1)).toISOString().slice(0,7);
    renderAdminAcademicDate();
    dialog.querySelector(`[data-action="moveAdminAcademicDate"][data-value="${value}"]`)?.focus();
  }
  else if(action==='selectAdminAcademicDate'){
    if (!adminDateField?.isConnected) return dialog.close();
    adminDateField.value=value;
    const trigger=adminDateField.parentElement.querySelector('.academic-date-trigger');
    trigger.querySelector('span').textContent=value?formatUniversityDate(value)+' '+value.slice(0,4):trigger.dataset.placeholder;
    dialog.close();
    trigger.focus();
  }
  else if(action==='confirmAcademicDelete'){
    if (dialog.open) return;
    const kind=b.dataset.kind;
    const copy={
      calendar:'سيُحذف التقويم وكل الفصول والمواعيد التابعة له.',
      term:'سيُحذف الفصل وكل المواعيد التابعة له.',
      event:'سيُحذف الموعد من التقويم.',
      tag:'سيُحذف الوسم من المواعيد المرتبطة به.',
      eventTag:'سيُزال الوسم من هذا الموعد فقط.',
      category:'سيُزال التصنيف من المواعيد المرتبطة به.'
    }[kind];
    if (!copy) return;
    modal('تأكيد الحذف',copy,button('close','إلغاء','secondary')+`
      <button type="button" class="danger" data-action="deleteAcademicEntry" data-kind="${kind}" data-value="${esc(value)}">${icon('trash-2')} حذف</button>`);
  }
  else if(action==='deleteAcademicEntry'){
    if (!socket?.connected) return toast('الاتصال غير متاح.');
    b.disabled=true;
    socket.timeout(8000).emitWithAck('adminDeleteAcademicEntry',{kind:b.dataset.kind,entry:value,eventId:adminEventId}).then(result=>{
      if (result.error) throw new Error(result.error);
      if (b.isConnected) dialog.close();
      toast('تم الحذف.');
      return loadAcademicCalendars();
    }).catch(error=>toast(error.message||'تعذّر الحذف.')).finally(()=>{b.disabled=false;});
  }
  else if(action==='openAcademicCalendar'){
    if (dialog.open) return;
    dialog.innerHTML=`<section class="quick-sheet stack" aria-labelledby="academic-calendar-title">
      <h2 id="academic-calendar-title">اختر التقويم</h2>
      <div class="quick-sheet-actions academic-filter-options">
        ${academicData.calendars.map(({id,name})=>`
          <button type="button" data-action="chooseAcademicCalendar" data-value="${esc(id)}" aria-pressed="${id===selectedAcademicCalendar}">
            <span class="tile-icon">${icon('calendar-days')}</span><span>${esc(name)}</span>${completionMark(selectedCompletionStyle(),id===selectedAcademicCalendar)}
          </button>`).join('')}
      </div>
      ${button('close','إلغاء','plain wide')}
    </section>`;
    openBottomSheet(dialog);
  }
  else if(action==='chooseAcademicCalendar'){
    if (!academicData.calendars.some(calendar=>calendar.id===value)) return;
    dialog.close();
    if (selectedAcademicCalendar!==value) {
      selectedAcademicCalendar=value;
      selectedUniversityTerm=undefined;
      universityFilter='all';
      showPastUniversityEvents=false;
      render(true);
    }
    page.querySelector('#academic-calendar-choice')?.focus({preventScroll:true});
  }
  else if(action==='openAcademicFilter'){
    if (dialog.open) return;
    dialog.innerHTML=`<section class="quick-sheet stack" aria-labelledby="academic-filter-title">
      <h2 id="academic-filter-title">نوع الموعد</h2>
      <div class="quick-sheet-actions academic-filter-options">
        ${academicFilterOptions().map(([key,label,symbol])=>`
          <button type="button" data-action="selectAcademicFilter" data-value="${key}" aria-pressed="${key===universityFilter}">
            <span class="tile-icon">${icon(symbol)}</span><span>${esc(label)}</span>${completionMark(selectedCompletionStyle(),key===universityFilter)}
          </button>`).join('')}
      </div>
      ${button('close','إلغاء','plain wide')}
    </section>`;
    openBottomSheet(dialog);
  }
  else if(action==='selectAcademicFilter'){
    if (!academicFilterOptions().some(([key])=>key===value)) return;
    universityFilter=value;
    dialog.close();
    render(true);
    page.querySelector('#academic-filter')?.focus({preventScroll:true});
  }
  else if(action==='universityTerm'){
    selectedUniversityTerm=Number(value);
    universityFilter='all';
    showPastUniversityEvents=false;
    render(true);
  }
  else if(action==='universityPast'){
    showPastUniversityEvents=!showPastUniversityEvents;
    render(true);
  }
  else if(action==='startSolo'){
    if (soloSession) return;
    const durationMs=chosen*60000;
    soloSession={endsAt:Date.now()+durationMs,durationMs};
    soloControl='';
    saveSoloSession();
    render(true);
  }
  else if(action==='pauseSolo' && soloSession && soloRemainingMs()>0){
    if (soloSession.pausedMs===undefined) soloSession.pausedMs=soloRemainingMs();
    else {
      soloSession.endsAt=Date.now()+soloSession.pausedMs;
      delete soloSession.pausedMs;
    }
    saveSoloSession();
    render(true);
  }
  else if(action==='endSolo'){
    clearSoloSession();
    render(true);
  }
  else if(action==='copyPlatform'){
    const url='https://t.me/MithaqSA_bot/open';
    const showLink=()=>modal('رابط ميثاق','انسخ الرابط للمشاركة.',`<input value="${url}" readonly dir="ltr" aria-label="رابط ميثاق">`+button('close','إغلاق'));
    if (!navigator.clipboard?.writeText) return showLink();
    navigator.clipboard.writeText(url).then(()=>{
      b.classList.add('is-copied');
      toast('تم نسخ رابط ميثاق.');
      clearTimeout(b.copyReset);
      b.copyReset=setTimeout(()=>b.classList.remove('is-copied'),2200);
    }).catch(showLink);
  }
  else if(action==='progressStyle'){
    if (!Object.hasOwn(progressStyles,value)) return;
    const key=progressStyleKey();
    progressStyleOverride={key,value};
    try { localStorage.setItem(key,value); } catch { /* Keep the current session selection. */ }
    applyProgressStyle();
    render(true);
    page.querySelectorAll('[data-action="progressStyle"]').forEach(control=>{
      control.setAttribute('aria-pressed',String(control.dataset.value===value));
    });
  }
  else if(action==='completionStyle'){
    if (!Object.hasOwn(completionStyles,value)) return;
    completionStyleOverride={key:completionStyleKey(),value};
    try { localStorage.setItem(completionStyleKey(),value); } catch { /* Use the selection for this session. */ }
    render(true);
    refreshCompletionGallery();
  }
  else if(action==='shareTextNotes'){
    const text=textNotes?.map(note=>note.note_date?`${note.body} (${note.note_date})`:note.body).join('\n\n');
    if (!text) return;
    b.closest('details').open=false;
    const copy=()=>navigator.clipboard?.writeText(text).then(()=>toast('تم نسخ الملاحظات.'));
    const showText=()=>modal('مشاركة الملاحظات','انسخ النص لمشاركته.',`
      <textarea class="notes-share-text" aria-label="نص الملاحظات" readonly>${esc(text)}</textarea>
      ${button('close','إغلاق','secondary wide')}`);
    const copyOrShow=()=>{const copied=copy();if(copied) copied.catch(showText);else showText();};
    if(navigator.share) navigator.share({title:'ملاحظاتي في ميثاق',text}).catch(error=>{
      if(error.name!=='AbortError') copyOrShow();
    });
    else copyOrShow();
  }
  else if(action==='confirmDeleteTextNote'){
    if (!textNotes?.some(note=>note.id===value) || dialog.open) return;
    modal('حذف الملاحظة؟','سيتم حذف هذه الملاحظة من حسابك.',`
      ${button('close','إلغاء','secondary')}
      ${button('deleteTextNote','حذف الملاحظة','danger','trash-2',esc(value))}`);
  }
  else if(action==='deleteTextNote'){
    if (!socket?.connected) return toast('الاتصال غير متاح.');
    b.disabled=true;
    socket.timeout(7000).emitWithAck('textNoteDelete',{note:value}).then(async result=>{
      if (result.error) throw new Error(result.error);
      removePin('note',value);
      if (b.isConnected) dialog.close();
      await loadTextNotes();
      toast('تم حذف الملاحظة.');
    }).catch(()=>toast('تعذّر حذف الملاحظة.')).finally(()=>{b.disabled=false;});
  }
  else if(['toggleTextNote','completeTextNotes','resetTextNotes'].includes(action)){
    if(!socket?.connected)return toast('الاتصال غير متاح.');
    const entry=textNotes?.find(note=>note.id===value);
    if(action==='toggleTextNote'&&!entry)return;
    if (action!=='toggleTextNote') b.closest('details').open=false;
    b.disabled=true;
    socket.timeout(7000).emitWithAck('textNotesComplete',{
      note:entry?.id??null,done:entry?!entry.done:action==='completeTextNotes'
    }).then(result=>{
      if(result.error)throw new Error(result.error);
      return loadTextNotes();
    }).catch(()=>toast('تعذّر تحديث الملاحظات.')).finally(()=>{b.disabled=false;});
  }
  else if(action==='reloadTextNotes')loadTextNotes();
  else if(action==='editTextNoteIcon'){
    const note=textNotes?.find(entry=>entry.id===value);
    if (!note || dialog.open) return;
    modal('تغيير أيقونة الملاحظة','',`<form id="text-note-icon-form" class="stack" data-note="${esc(note.id)}">
      ${noteIconPicker(Object.hasOwn(noteIcons,note.icon)?note.icon:undefined)}
      <p class="bodycopy" role="status"></p>
      <button type="submit" class="primary wide">حفظ الأيقونة</button>
    </form>`);
  }
  else if(action==='newTextNote')modal('إضافة ملاحظة','',`<form id="text-note-form" class="stack">
    <label class="field">الملاحظة<textarea name="body" rows="5" maxlength="4000" placeholder="اكتب اللي في بالك…" required></textarea></label>
    ${plannerDateField()}
    ${noteIconPicker()}
    <p role="status" class="bodycopy"></p>
    <div class="actions"><button type="submit" class="primary">حفظ الملاحظة</button>${button('close','إلغاء')}</div></form>`);
  else if(action==='textNoteDate'){
    const picker=dialog.querySelector('.note-date-picker');
    openBottomSheet(picker);
    setupNoteDatePicker(picker,picker.dataset.calendar||'gregorian');
  }
  else if(action==='noteCalendar')setupNoteDatePicker(b.closest('dialog'),value);
  else if(['applyNoteDate','clearNoteDate','closeNoteDate'].includes(action)){
    const picker=b.closest('dialog');
    if(action==='closeNoteDate') return picker.close();
    const input=dialog.querySelector('[name=noteDate]');
    if(action==='applyNoteDate'){
      const year=wheelValue(picker,'year'),month=wheelValue(picker,'month'),day=wheelValue(picker,'day');
      const date=year+'-'+padWheel(month)+'-'+padWheel(day);
      const timestamp=picker.dataset.calendar==='hijri'?hijriDateToTimestamp(year,month,day,'12:00'):Date.parse(date+'T12:00:00+03:00');
      if(!Number.isFinite(timestamp)||(picker.dataset.calendar!=='hijri'&&appointmentDayKey(timestamp)!==date)){
        picker.querySelector('[role=alert]').textContent='اليوم غير موجود في هذا الشهر.';
        return;
      }
      input.value=appointmentDayKey(timestamp);
    } else input.value='';
    dialog.querySelector('#note-date-label').textContent=input.value||'اختياري';
    picker.close();
  }
  else if (action==='duration') {
    chosen=+value; render(true);
  } else if(action==='headerBack'){
    if(room?.phase==='active')return;
    if(tab==='chapters' && (chapterStudy || addingChapterSubject)){
      chapterStudy=null;
      addingChapterSubject=false;
      render(true);
      window.scrollTo({top:0,behavior:'instant'});
      return;
    }
    if(tab==='groups'&&(directorySearch||directoryCategory)){
      if(directorySearch)directorySearch='';
      else directoryCategory=null;
      render(true);
      return;
    }
    tab='dashboard';
    render();
    window.scrollTo({top:0,behavior:'instant'});
  } else if(action==='groupCategory'){
    if(!Object.hasOwn(UNIVERSITY_GROUPS_DATA,value))return;
    directoryCategory=value;
    render(true);
    window.scrollTo({top:0,behavior:'instant'});
  } else if(action==='dockQuick'){
    if(dialog.open)return;
    dialog.innerHTML=`<section class="quick-sheet stack" aria-labelledby="quick-sheet-title">
      <h2 id="quick-sheet-title">إضافة سريعة</h2>
      <div class="quick-sheet-actions">
        ${[['newAppointment','أضف موعد','calendar-plus'],['newTextNote','أضف ملاحظة','notebook-tabs'],['addChapterSubject','أضف مادة للمذاكرة','book-open']].map(([action,label,symbol])=>`
          <button type="button" data-action="${action}"><span class="tile-icon">${icon(symbol)}</span><span>${label}</span>${icon('chevron-left')}</button>
        `).join('')}
      </div>
      ${button('close','إغلاق','plain wide')}
    </section>`;
    openBottomSheet(dialog);
  } else if(action==='settingsSheet'){
    if(dialog.open)return;
    dialog.innerHTML=`<div class="settings-sheet stack">
      ${settingsPage()}
      ${button('close','إغلاق','secondary wide','x')}
    </div>`;
    openBottomSheet(dialog);
  } else if(action==='selectNeutralTheme'){
    if (isNeutralTheme(value)) return;
    if (!socket?.connected) return toast('الاتصال غير متاح.');
    b.disabled=true;
    socket.timeout(5000).emitWithAck('resetAppearance',{mode:value}).then(result=>{
      if (result.error) throw new Error(result.error);
      animateAppearanceSurfaces();
      toast(value==='light'?'تم تفعيل الثيم الأبيض.':'تم تفعيل الثيم الأسود.');
    }).catch(error=>toast(error.message||'تعذّر تفعيل الثيم.')).finally(()=>{b.disabled=false;});
  }
  else if(action==='equip')toggleEquip(value);
  else if(action==='useInventory'){
    if(value==='shield'||value==='eraser')emit('protect',{item:value});
    else if(value==='pause')emit('requestPause');
    else if(['zap','coffee','horn'].includes(value))emit('signal',{item:value});
  }
  else if(action==='quantityMinus'||action==='quantityPlus'){
    const input=b.closest('.buy-form')?.querySelector('[name="quantity"]');if(input)input.value=Math.max(1,Number(input.value||1)+(action==='quantityPlus'?1:-1));
  }
  else if(action==='backPage'){tab='home';render();window.scrollTo({top:0,behavior:'instant'});}
  else if (action==='openAdmin') {
    if (!profile?.admin || room?.phase==='active') return;
    if (dialog.open) dialog.close();
    tab='admin'; render(); window.scrollTo({top:0,behavior:'instant'});
    adminRequest('adminList',{search:adminSearch});
  }
  else if(action==='calendarMove'){let month=calendarCursor.month+Number(value),year=calendarCursor.year;if(month<1){month=12;year--;}if(month>12){month=1;year++;}calendarCursor={year,month};calendarSelected=`${year}-${String(month).padStart(2,'0')}-01`;render(true);}
  else if(action==='calendarToday'){const today=appointmentDayKey(Date.now()),[year,month]=today.split('-').map(Number);calendarCursor={year,month};calendarSelected=today;render(true);}
  else if(action==='calendarSelect'){calendarSelected=value;render(true);tg?.HapticFeedback?.selectionChanged();}
  else if(action==='newAppointment'){dialog.innerHTML=`<div class="appointment-dialog-head"><span class="tile-icon">${icon('calendar-plus')}</span><div><h2>إضافة موعد</h2><p class="bodycopy">اختر التقويم واليوم والوقت.</p></div></div>${appointmentForm()}`;if(!dialog.open)openBottomSheet(dialog);initAppointmentWheels(dialog);}
  else if (action==='toggleAppointment') {
    if (b.disabled) return;
    b.disabled=true;
    socket.timeout(6000).emitWithAck('appointmentToggle',{appointment:value}).then(result=>{
      if (result.error) throw new Error(result.error);
      const item=appointmentsData?.find(entry=>entry.id===value);
      if (item) item.completed=result.completed;
      appointmentsData?.sort((a,b)=>a.completed-b.completed||a.due_at-b.due_at);
      saveAppointmentsCache();
      render(true);
      toast(result.completed?'تم إنجاز الموعد.':'أُعيد الموعد إلى القائمة.');
    }).catch(error=>toast(error.message||'تعذّر تحديث الموعد.')).finally(()=>{b.disabled=false;});
  }
  else if(action==='confirmDeleteAppointment')modal('حذف الموعد','سيُحذف هذا الموعد نهائيًا.',button('deleteAppointment','حذف الموعد','danger','trash-2',value)+button('close','رجوع','secondary'));
  else if(action==='deleteAppointment'){dialog.close();socket.timeout(6000).emitWithAck('appointmentDelete',{appointment:value}).then(result=>{if(result.error)throw new Error(result.error);appointmentsData=appointmentsData.filter(item=>item.id!==value);removePin('appointment',value);saveAppointmentsCache();render(true);toast('تم حذف الموعد.');}).catch(error=>toast(error.message||'تعذّر حذف الموعد.'));}
  else if(action==='confirmDeleteEndedAppointments'){
    modal('حذف المواعيد المنتهية؟','سيُحذف نهائيًا كل موعد منجز أو مرّ وقته.',
      button('deleteEndedAppointments','حذف الكل','danger','trash-2')+button('close','إلغاء'));
  }
  else if(action==='deleteEndedAppointments')deleteEndedAppointments(b);
  else if (action==='adminCopy') {
    navigator.clipboard?.writeText(value).then(()=>toast('نُسخ الكود.'),()=>toast('حدد الكود وانسخه يدويًا.'));
  }
  else if (action==='goHome') { if(room?.phase==='outcome'){revisited=true;emit('dismissOutcome');room=null;}tab='home'; render(true); window.scrollTo({top:0,behavior:'instant'}); }
  else if (action==='activityDay') { activityDay=value; render(true); }
  else if (action==='copyReferralCode') copyInvite('#my-referral-code','نُسخ كود دعوتك.',b);
  else if (action==='copyReferralLink' || action==='shareReferral') shareReferral(action==='copyReferralLink');
  else if (action==='ignore') { inviteDismissed=true; render(true); }
  else if (action==='invite') shareInvite(b);
  else if (action==='copyInvite') copyInvite('#invite-url','نُسخ رابط الدعوة.',b);
  else if (action==='copyCode') {const field=document.querySelector('#invite-code');if(field)copyInvite('#invite-code','نُسخ رمز الغرفة.',b);else navigator.clipboard?.writeText(room?.code||'').then(()=>{showCopied(b);toast('نُسخ رمز الغرفة.');});}
  else if (action==='filter') { category=+value; render(true); }
  else if (action==='withdraw') modal('هل تريد الانسحاب؟','يُسجّل الانسحاب وتُخصم حتى 20 نقطة من رصيدك.',button('confirmWithdraw','تأكيد الانسحاب','danger')+button('close','متابعة التركيز','secondary'));
  else if(action==='requestAdminRemoval'){
    const student=value;
    if (dialog.open) return;
    const account = adminData?.students.find(entry=>entry.id===student);
    if (!account) return;
    dialog.innerHTML=`<div class="stack"><h2>إزالة ${esc(account.name)}؟</h2>
      <p class="bodycopy">سيتوقف وصول الحساب للمنصة. يمكنك استعادته بالبحث عن معرّف تليجرام.</p>
      ${button('confirmAdminRemoval','إزالة الحساب','danger wide','circle-minus',esc(student))}
      ${button('close','إلغاء','secondary wide')}</div>`;
    openBottomSheet(dialog);
  }
  else if (action==='confirmAdminRemoval') {
    dialog.close();
    adminRequest('adminBan',{student:value,banned:true,removed:true});
  }
  else if (action==='close') dialog.close();
  else if (action==='confirmWithdraw') { dialog.close(); emit('withdraw'); }
  else if (action==='reset') { revisited=true;emit('dismissOutcome');room=null;tab='home';render(true); }
  else if (action==='outcomeBreak') emit('outcomeBreak');
  else if (action==='answerPause') emit(action,{accept:value==='yes'});
  else if (action==='result') submitGoalResult(value==='yes');
  else if (action==='newGoalSession') {if(dialog.open)dialog.close();revisited=true;emit('dismissOutcome');room=null;tab='home';render(true);window.scrollTo({top:0,behavior:'instant'});}
  else emit(action,{item:value});
});
let dashboardPinSwipe, suppressPinClick=false;
page.addEventListener('pointerdown',event=>{
  if (!event.isPrimary||event.button!==0) return;
  suppressPinClick=false;
  dashboardPinSwipe=null;
  const stack=event.target.closest('.dashboard-pin-stack');
  if (stack?.children.length>1&&!event.target.closest('.pin-control')) {
    dashboardPinSwipe={stack,id:event.pointerId,x:event.clientX,y:event.clientY};
  }
});
page.addEventListener('pointermove',event=>{
  if (dashboardPinSwipe?.id!==event.pointerId) return;
  const {stack,x,y}=dashboardPinSwipe;
  const dx=event.clientX-x, dy=event.clientY-y;
  if (!stack.isConnected||(!suppressPinClick&&Math.max(Math.abs(dx),Math.abs(dy))<8)) return;
  if (!suppressPinClick) {
    stack.setPointerCapture(event.pointerId);
    stack.classList.add('is-dragging');
    suppressPinClick=true;
  }
  const horizontal=Math.abs(dx)>=Math.abs(dy);
  const distance=horizontal?dx:-dy;
  const direction=Math.sign(distance);
  const reveal=Math.min(1,Math.abs(distance)/100);
  if (direction&&direction!==dashboardPinSwipe.direction) {
    dashboardPinSwipe.direction=direction;
    layerDashboardPins(stack,Number(stack.dataset.index),direction);
  }
  stack.classList.toggle('is-revealing-left',horizontal&&dx>0);
  stack.style.setProperty('--pin-reveal',reveal);
  stack.style.setProperty('--pin-drag-x',Math.max(-144,Math.min(144,dx*(horizontal ? .86 : .24)))+'px');
  stack.style.setProperty('--pin-drag-y',Math.max(-64,Math.min(64,dy*(horizontal ? .18 : .78)))+'px');
  stack.style.setProperty('--pin-tilt',(horizontal?direction*reveal*2.5:0)+'deg');
});
function finishDashboardPinSwipe(event) {
  if (dashboardPinSwipe?.id!==event.pointerId) return;
  const {stack,x,y}=dashboardPinSwipe;
  dashboardPinSwipe=null;
  stack.classList.remove('is-dragging','is-revealing-left');
  stack.style.removeProperty('--pin-reveal');
  stack.style.removeProperty('--pin-drag-x');
  stack.style.removeProperty('--pin-drag-y');
  stack.style.removeProperty('--pin-tilt');
  const dx=event.clientX-x, dy=event.clientY-y;
  const distance=Math.abs(dx)>=Math.abs(dy)?dx:-dy;
  if (event.type==='pointerup'&&suppressPinClick&&Math.abs(distance)>=34) moveDashboardPin(stack,Math.sign(distance));
  else if (suppressPinClick) layerDashboardPins(stack,Number(stack.dataset.index));
}
page.addEventListener('pointerup',finishDashboardPinSwipe);
page.addEventListener('pointercancel',finishDashboardPinSwipe);
page.addEventListener('click',event=>{
  if (!suppressPinClick||!event.detail||!event.target.closest('.dashboard-pin-stack')) return;
  suppressPinClick=false;
  event.preventDefault();
  event.stopPropagation();
},true);
page.addEventListener('pointerdown',event=>{
  const dialControl=event.target.closest('.interactive-dial');
  if(!dialControl)return;
  event.preventDefault();dialControl.setPointerCapture?.(event.pointerId);
  let candidate=chosen;
  let dragAngle=durationDialProgress(chosen)*3.6;
  const pointerAngle=pointer=>{
    const rect=dialControl.getBoundingClientRect();
    let angle=Math.atan2(pointer.clientY-(rect.top+rect.height/2),pointer.clientX-(rect.left+rect.width/2))*180/Math.PI+90;
    return angle<0?angle+360:angle;
  };
  let lastPointerAngle=pointerAngle(event);
  const select=pointer=>{
    const angle=pointerAngle(pointer);
    let delta=angle-lastPointerAngle;
    if(delta>180)delta-=360;
    if(delta< -180)delta+=360;
    dragAngle=Math.max(0,Math.min(360,dragAngle+delta));
    lastPointerAngle=angle;
    candidate=Math.max(5,Math.min(180,Math.round((5+dragAngle/360*175)/5)*5));
    dialControl.style.setProperty('--progress',durationDialProgress(candidate));
    const handle=dialControl.querySelector('.dial-handle');if(handle)handle.style.cssText=dialHandlePosition(durationDialProgress(candidate));
    dialControl.setAttribute('aria-valuenow',candidate);
    dialControl.querySelector('.digits').textContent=candidate+':00';
  };
  const move=pointer=>select(pointer);
  const end=()=>{
    window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);
    chosen=candidate;render(true);tg?.HapticFeedback?.selectionChanged();
  };
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',end,{once:true});
});
page.addEventListener('pointerdown',event=>{
  const trigger=event.target.closest('.solo-dial-trigger');
  if (!trigger || !event.isPrimary || event.button!==0) return;
  soloSwipe={id:event.pointerId,x:event.clientX,y:event.clientY,dial:trigger.closest('.dial')};
  trigger.setPointerCapture(event.pointerId);
});
page.addEventListener('pointermove',event=>{
  if (soloSwipe?.id!==event.pointerId) return;
  const dx=event.clientX-soloSwipe.x;
  if (Math.abs(dx)<=Math.abs(event.clientY-soloSwipe.y) || Math.abs(dx)<8) return;
  soloSwipe.dial.style.setProperty('--solo-swipe',Math.max(-24,Math.min(24,dx*.3))+'px');
});
function finishSoloSwipe(event) {
  if (soloSwipe?.id!==event.pointerId) return;
  const {dial,x,y}=soloSwipe;
  soloSwipe=null;
  dial.style.removeProperty('--solo-swipe');
  if (event.type!=='pointerup') return;
  const dx=event.clientX-x;
  const dy=event.clientY-y;
  if (Math.abs(dx)<8 && Math.abs(dy)<8) {
    revealSoloControl('');
    return;
  }
  if (Math.abs(dx)<38 || Math.abs(dx)<=Math.abs(dy)) return;
  const action=dx>0?'cancel':'pause';
  revealSoloControl(soloControl && soloControl!==action?'':action);
}
page.addEventListener('keydown',event=>{
  if (!event.target.matches('.solo-dial-trigger')) return;
  const action={ArrowRight:'cancel',ArrowLeft:'pause',Escape:''}[event.key];
  if (action===undefined) return;
  event.preventDefault();
  revealSoloControl(soloControl && soloControl!==action?'':action);
});
page.addEventListener('pointerup',finishSoloSwipe);
page.addEventListener('pointercancel',finishSoloSwipe);
let swipedSubjectRow;
page.addEventListener('pointerdown',event=>{
  if (!event.isPrimary||event.button!==0) return;
  subjectSwipe=null;
  swipedSubjectRow=null;
  const row=event.target.closest('.chapter-subject-swipe');
  if (!row||!event.target.closest('.directory-row,.swipe-front')) return;
  subjectSwipe={row,id:event.pointerId,x:event.clientX,y:event.clientY};
});
page.addEventListener('pointercancel',event=>{
  if (subjectSwipe?.id===event.pointerId) subjectSwipe=null;
});
page.addEventListener('pointerup',event=>{
  if (subjectSwipe?.id!==event.pointerId) return;
  const {row,x,y}=subjectSwipe;
  subjectSwipe=null;
  const distance=event.clientX-x;
  if (Math.abs(distance)<44 || Math.abs(distance)<=Math.abs(event.clientY-y)) return;
  const state=distance>0?'is-revealed':'is-pin-revealed';
  const action=row.querySelector(distance>0?':scope > .chapter-subject-delete':':scope > .swipe-pin-control');
  revealRowAction(row,action?state:'');
  swipedSubjectRow=row;
});
page.addEventListener('keydown',event=>{
  const row=event.target.closest('.chapter-subject-swipe');
  if (!row || !['ArrowRight','ArrowLeft','Escape'].includes(event.key)) return;
  if (event.target.matches('input,textarea,select')) return;
  const state=event.key==='ArrowRight'?'is-revealed':event.key==='ArrowLeft'?'is-pin-revealed':'';
  const action=state&&row.querySelector(state==='is-revealed'?':scope > .chapter-subject-delete':':scope > .swipe-pin-control');
  if (!action&&!row.matches(revealedSwipeSelector)) return;
  event.preventDefault();
  revealRowAction(row,action?state:'');
  if (action) action.focus();
  else row.querySelector('.directory-row,.swipe-front[tabindex],summary')?.focus();
});
page.addEventListener('click',event=>{
  if (event.detail && swipedSubjectRow && event.target.closest('.directory-row,.swipe-front') && swipedSubjectRow.contains(event.target)) {
    event.preventDefault();
    event.stopPropagation();
    swipedSubjectRow=null;
  }
},true);
page.addEventListener('change',event=>{
  const control=event.target;
  if (chapterStudy && control.matches('[data-chapter-check]')) {
    const chapter=Number(control.dataset.chapterCheck);
    const checked=control.checked ? [...chapterStudy.checked,chapter] : chapterStudy.checked.filter(item=>item!==chapter);
    updateChapterStudy({...chapterStudy,checked},`[data-chapter-check="${chapter}"]`);
  }
});
page.addEventListener('input',event=>{
  if (event.target.name==='pact') pact=event.target.value;
});
page.addEventListener('change',event=>{
  const form=event.target.closest('#admin-group-link-form');
  if (form && event.target.name==='group') fillGroupLinkForm(form);
});
async function saveGroupLink(form) {
  const {group,url} = form.elements;
  if (!group.value || group.disabled) return;
  const groupId=group.value;
  const link=url.value;
  if (link.trim() && !normalizeGroupLink(link)) return toast('أدخل رابط تليجرام صالحًا يبدأ بـ t.me.');
  const submit=form.querySelector('button[type="submit"]');
  group.disabled=url.disabled=submit.disabled=true;
  try {
    const result=await socket.timeout(5000).emitWithAck('adminSaveGroupLink',{group:groupId,url:link});
    if (result.error) throw new Error(result.error);
    if (link.trim()) groupLinks[groupId]=normalizeGroupLink(link);
    else delete groupLinks[groupId];
    fillGroupLinkForm(form);
    toast(link.trim()?'تم حفظ الرابط.':'تمت إزالة الرابط.');
  } catch (error) {
    toast(error.message||'تعذّر حفظ الرابط.');
  } finally {
    group.disabled=url.disabled=submit.disabled=false;
  }
}
page.addEventListener('submit',event=>{
  const formElement = event.target;
  if (formElement.id==='chapter-study-form') {
    event.preventDefault();
    const name=formElement.elements.subject.value.trim();
    const chapters=parseChapterList(formElement.elements.study.value);
    const error=formElement.querySelector('#chapter-form-error');
    if (!name) {
      error.textContent='اكتب اسم المادة.';
      return;
    }
    if (!chapters?.length) {
      error.textContent='أدخل شابترًا واحدًا على الأقل بصيغة صحيحة.';
      return;
    }
    const id=Array.from(crypto.getRandomValues(new Uint32Array(4)),part=>part.toString(16).padStart(8,'0')).join('');
    const color=chapterFolderColorKey(formElement.elements.folderColor.value);
    updateChapterStudy({id,name,chapters,checked:[],color});
    window.scrollTo({top:0,behavior:'instant'});
    return;
  }
  if (formElement.classList.contains('admin-academic-form')) {
    event.preventDefault();
    const submit=formElement.querySelector('button[type="submit"]');
    if (submit.disabled) return;
    if (!socket?.connected) return toast('الاتصال غير متاح.');
    const data=new FormData(formElement);
    submit.disabled=true;
    socket.timeout(5000).emitWithAck('adminAddAcademicEntry',{
      ...Object.fromEntries(data),kind:formElement.dataset.kind,tags:data.getAll('tags')
    }).then(result=>{
      if (result.error) throw new Error(result.error);
      if(formElement.dataset.kind!=='editCalendar') formElement.reset();
      toast(formElement.dataset.kind==='editCalendar'?'تم تعديل التقويم.':'تمت الإضافة للتقويم.');
      return loadAcademicCalendars();
    }).catch(error=>toast(error.message||'تعذّرت الإضافة.')).finally(()=>{submit.disabled=false;});
    return;
  }
  if (formElement.id==='admin-add-group-form') {
    event.preventDefault();
    const submit=formElement.querySelector('button[type="submit"]');
    if (submit.disabled) return;
    const data=new FormData(formElement);
    if (!normalizeGroupLink(data.get('url'))) return toast('أدخل رابط تليجرام صالحًا يبدأ بـ t.me.');
    if (!socket?.connected) return toast('الاتصال غير متاح.');
    submit.disabled=true;
    socket.timeout(5000).emitWithAck('adminAddUniversityGroup',Object.fromEntries(data)).then(result=>{
      if (result.error) throw new Error(result.error);
      formElement.reset();
      toast('تمت إضافة القروب.');
      return loadGroupLinks();
    }).catch(error=>toast(error.message||'تعذّرت إضافة القروب.')).finally(()=>{submit.disabled=false;});
    return;
  }
  if (formElement.id==='admin-group-link-form') {
    event.preventDefault();
    saveGroupLink(formElement);
    return;
  }
  if (formElement.id==='claim-referral-form') {
    event.preventDefault();
    emit('claimReferral',{code:new FormData(formElement).get('code')});
    return;
  }
  if (formElement.classList.contains('buy-form')) {
    event.preventDefault();
    purchasePrompt(formElement.dataset.item,Number(new FormData(formElement).get('quantity') || 1));
    return;
  }
  if (formElement.id==='admin-unban-form') {
    event.preventDefault();
    if (!socket?.connected) return toast('الاتصال غير متاح.');
    adminRequest('adminUnban',{account:formElement.elements.account.value});
    return;
  }
  if (formElement.id==='admin-search-form' || formElement.classList.contains('admin-student-form')) {
    event.preventDefault();
    const form = new FormData(formElement);
    if (formElement.id==='admin-search-form') {
      adminSearch=form.get('search');
      adminRequest('adminList',{search:adminSearch});
    } else {
      const student = formElement.dataset.student;
      const operation = event.submitter?.value;
      if (operation==='grant' || operation==='revoke') {
        adminRequest('adminSetRole',{student,enabled:operation==='grant'});
      } else if (operation==='ban' || operation==='unban') {
        adminRequest('adminBan',{student,banned:operation==='ban'});
      }
    }
    return;
  }

});
const telegramUser=tg?.initDataUnsafe?.user;
if(telegramUser){
  user={id:String(telegramUser.id),name:[telegramUser.first_name,telegramUser.last_name].filter(Boolean).join(' '),photo:telegramUser.photo_url,handle:telegramUser.username?.toLowerCase()};
  try{profile=JSON.parse(localStorage.getItem('methaq.profile.'+user.id)||'null');}catch{/* Ignore an invalid local snapshot. */}
  if (profile?.appearance?.mode==='light' && profile.appearance.palette==='emerald') {
    profile.appearance={...profile.appearance,mode:defaultAppearance.mode,palette:defaultAppearance.palette};
  }
  try {
    const cached = JSON.parse(localStorage.getItem(appointmentsCacheKey(user.id)) || 'null');
    if (Array.isArray(cached)) appointmentsData = cached;
  } catch { /* Fetch from the server if the snapshot is unavailable. */ }
}
render();
setInterval(()=>updateAccountHighlight(true),5000);
socket = window.io({auth:{initData:tg?.initData,guest:guestId,name}});
function showBan(message) {
  blocked=message;
  room=null;
  if (dialog.open) dialog.close();
  toast(message);
  render(true);
}
socket.on('banned',showBan);
socket.on('connect_error',error=>{
  if (['حُظر هذا الحساب من استخدام ميثاق.','أُزيل هذا الحساب من ميثاق.'].includes(error.message)) showBan(error.message);
});
loadGroupLinks();
socket.on('universityGroupLinkChanged',loadGroupLinks);
socket.on('academicCalendarsChanged',loadAcademicCalendars);
socket.on('connect',()=>{
  loadAcademicCalendars();
  loadGroupLinks();
  if(/timeout|الاتصال|انقطع/i.test(notice.textContent))notice.textContent='';
});
function updateProfile(data) {
  const bonus = profile ? data.referralBonus - profile.referralBonus : 0;
  if (bonus>0) toast('وصلتك '+num(bonus)+' نقطة من دعوة صديق.');
  const optimistic=visualUpdatePending&&profile?{appearance:profile.appearance,equipped:profile.equipped}:null;
  if(optimistic)data={...data,...optimistic};
  const adminAccessChanged = profile?.admin !== data.admin || profile?.adminAccess !== data.adminAccess;
  profile = data;
  if (tab==='admin' && !profile.admin) { tab='home'; adminData=null; }
  if(user?.id){
    const cached={points:data.points,pointGrants:data.pointGrants,pointExpiry:data.pointExpiry,streak:data.streak,inventory:data.inventory,equipped:data.equipped,plan:data.plan,cosmetics:data.cosmetics,appearance:data.appearance,reliability:data.reliability,completed:data.completed,minutes:data.minutes,left:data.left,tourSeen:data.tourSeen,now:data.now};
    try{localStorage.setItem('methaq.profile.'+user.id,JSON.stringify(cached));}catch{/* Storage can be unavailable in private mode. */}
  }
  clearTimeout(expiryTimer);
  const expires = [data.plan?.until,data.pointExpiry,...Object.values(data.cosmetics || {})].filter(value=>value>data.now);
  if (expires.length) expiryTimer = setTimeout(()=>emit('refreshProfile'),Math.min(2147483647,Math.min(...expires)-data.now+250));
  if(visualUpdatePending){account();applyAppearance();}
  else render(true);
  if(referralLaunch&&data.referrals?.code){const code=referralLaunch;referralLaunch=null;emit('claimReferral',{code});}
  const adminSlot = dialog.querySelector('[data-settings-admin]');
  if (adminAccessChanged && adminSlot) adminSlot.innerHTML = settingsAdminAccess();
}
socket.on('hello', data=>{
  if (user?.id !== data.user.id) {
    appointmentsData=null;
    textNotes=undefined;
  }
  ({user,bot,shortName}=data);
  if (data.profile.starter_examples) addStarterChapterSubject();
  refreshCompletionGallery();
  applyProgressStyle();
  appointmentsSynced = false;
  loadAppointments();
  loadTextNotes();
  updateProfile(data.profile);
  maybeStartTour();
});
socket.on('profile',updateProfile);
socket.on('signal',kind=>{
  if(kind==='nudge')return;
});
socket.on('giftMoment',showGiftMoment);
function openBottomSheet(sheet) {
  const existing=sheet.querySelector(':scope > .sheet-grabber');
  if (existing && sheet.open) return;
  existing?.remove();
  if(sheet===dialog) document.querySelector('.ios-content').style.setProperty('--sheet-origin',`${window.scrollY+innerHeight*.38}px`);
  const grabber=document.createElement('div');
  grabber.className='sheet-grabber';
  grabber.setAttribute('aria-hidden','true');
  sheet.prepend(grabber);
  sheet.classList.add('bottom-sheet');
  let drag;
  grabber.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    grabber.setPointerCapture(event.pointerId);
    drag={id:event.pointerId,start:event.clientY};
  });
  grabber.addEventListener('pointermove',event=>{
    if(drag?.id===event.pointerId) sheet.style.translate=`0 ${Math.max(0,event.clientY-drag.start)}px`;
  });
  const finish=event=>{
    if(drag?.id!==event.pointerId)return;
    const dismiss=event.type==='pointerup' && event.clientY-drag.start>65;
    drag=null;
    sheet.style.translate='';
    if(dismiss)closeBottomSheet(sheet);
  };
  grabber.addEventListener('pointerup',finish);
  grabber.addEventListener('pointercancel',finish);
  function backdropClick(event){
    if(event.target!==sheet)return;
    const bounds=sheet.getBoundingClientRect();
    if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)closeBottomSheet(sheet);
  }
  sheet.addEventListener('click',backdropClick);
  sheet.addEventListener('close',()=>{
    grabber.remove();
    sheet.removeEventListener('click',backdropClick);
    if(!sheet.open)sheet.style.translate='';
  },{once:true});
  if (!sheet.open) {
    // Flush the closed state so mobile WebKit sees [open] as a fresh animation.
    sheet.getBoundingClientRect();
    sheet.showModal();
  }
}
function closeBottomSheet(sheet) {
  const reminder=sheet.querySelector('[data-action="reminderClose"]');
  if(reminder){if(!reminder.disabled)reminder.click();return;}
  sheet.close();
}
function directoryRow(symbol,title,subtitle,attributes) {
  return `<button type="button" class="directory-row" ${attributes}>
    <span class="directory-icon">${icon(symbol)}</span>
    <span class="directory-copy"><strong>${esc(title)}</strong>${subtitle?`<small>${esc(subtitle)}</small>`:''}</span>
    ${icon('chevron-left')}</button>`;
}
function normalizeDirectoryText(value) {
  return String(value).normalize('NFKD').replace(/\p{M}|ـ/gu,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').toLowerCase();
}
function directoryResults() {
  const query=normalizeDirectoryText(directorySearch).trim();
  const categories=universityGroupCategories();
  const atRoot=!query&&!directoryCategory;
  const hub=atRoot?`<div class="group-hub">${categories.map(([key,category])=>{
    const count=category.sections.reduce((total,section)=>total+section.entries.length,0);
    return directoryRow(category.icon,category.title,`${count} مجموعة وقناة${category.subtitle?' · '+category.subtitle:''}`,`data-action="groupCategory" data-value="${key}"`);
  }).join('')}</div>`:'';
  categories.push(['',{title:'قروبات مستقلة',icon:'users',sections:[{entries:customUniversityGroups.filter(group=>!group.category)}]}]);
  const words=query.split(/\s+/);
  const lists=categories.flatMap(([key,category])=>{
    if(!query&&key!==directoryCategory)return [];
    return category.sections.map(section=>{
      const rows=section.entries.filter(group=>{
        const searchable=normalizeDirectoryText([category.title,category.subtitle,section.title,group.title,group.subtitle].join(' '));
        return words.every(word=>searchable.includes(word));
      });
      if(!rows.length)return '';
      return `<section class="panel directory-list group-list"><h2>${esc(section.title||category.title)}</h2>${rows.map(group=>{
        const link=normalizeGroupLink(groupLinks[group.id]);
        return swipeRow(`<div class="directory-row" tabindex="0"><span class="directory-icon">${icon(section.icon||category.icon)}</span>
          <span class="directory-copy"><strong>${esc(group.title)}</strong>${group.subtitle?`<small>${esc(group.subtitle)}</small>`:''}</span>
          ${link?`<a class="secondary directory-join" href="${esc(link)}" target="_blank" rel="noopener noreferrer">انضمام</a>`:'<button type="button" class="secondary directory-join" disabled aria-label="رابط الانضمام غير متاح">انضمام</button>'}
        </div>`,group.id,{kind:'group'});
      }).join('')}</section>`;
    });
  }).join('');
  return hub+(lists?swipePinHint()+lists:'')||'<p class="panel bodycopy">لا توجد نتائج.</p>';
}
function directoryPage() {
  const title=UNIVERSITY_GROUPS_DATA[directoryCategory]?.title||'قروبات الجامعة';
  return `<div class="inner directory-page" dir="rtl">${heading(title)}
    <label class="liquid-glass directory-search">${icon('search')}<input type="search" id="directory-search" aria-label="بحث في جميع القروبات" placeholder="بحث عن قروب، كلية، أو مسار…" value="${esc(directorySearch)}"></label>
    <div id="directory-results" aria-live="polite">${directoryResults()}</div>
  </div>`;
}
page.addEventListener('input',event=>{
  if(event.target.id!=='directory-search')return;
  directorySearch=event.target.value;
  page.querySelector('#directory-results').innerHTML=directoryResults();
});
