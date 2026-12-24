import {defaultAcademicCalendar,universityTerms,universityEventTypes} from './public/academic-default.js';
import express from 'express';
import { createServer } from 'node:http';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Server } from 'socket.io';
import { Telegraf, Markup } from 'telegraf';
import { glassRange,defaultAppearance,palettes,specialties,noteIcons } from './public/catalog.js';
import { createMembership } from './membership.js';
import { UNIVERSITY_GROUP_IDS, UNIVERSITY_GROUPS_DATA, normalizeGroupLink } from './public/university-directory.js';
import { createDatabase } from './database.js';

const { BOT_TOKEN, BOT_USERNAME, APP_SHORT_NAME, PUBLIC_URL } = process.env;
const telegramIdPattern = /^[1-9][0-9]{0,15}$/;
const adminSetting = (process.env.ADMIN_TELEGRAM_IDS || '')
  .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'')
  .replace(/[٠-٩]/g,digit=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
  .replace(/[۰-۹]/g,digit=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
  .trim().replace(/^["']|["']$/g,'');
const adminIds = adminSetting.split(/[\s,،]+/).filter(Boolean);
const admins = new Set(adminIds.filter(id=>telegramIdPattern.test(id)));
if (adminIds.some(id=>!telegramIdPattern.test(id))) {
  console.warn('ADMIN_TELEGRAM_IDS: تجاهل الخادم قيمة غير صالحة. أدخل معرّف تليجرام الرقمي.');
}
function adminAccess(id,role) {
  if (!telegramIdPattern.test(id)) return 'telegram-required';
  if (role) return 'enabled';
  if (!adminIds.length) return 'missing';
  return admins.size ? 'different-account' : 'invalid';
}
const bot = BOT_TOKEN ? new Telegraf(BOT_TOKEN) : null;
const dev = process.env.NODE_ENV !== 'production' &&
  (process.env.DEV_GUESTS === '1' || (!BOT_TOKEN && process.env.DEV_GUESTS === undefined));
const db=await createDatabase();
await db.exec(`
  CREATE TABLE IF NOT EXISTS telegram_students(id TEXT PRIMARY KEY,name TEXT NOT NULL,handle TEXT);
  CREATE TABLE IF NOT EXISTS academic_migrations(name TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS academic_calendars(id TEXT PRIMARY KEY, name TEXT NOT NULL, subtitle TEXT NOT NULL, created_at BIGINT NOT NULL);
  CREATE TABLE IF NOT EXISTS academic_terms(id TEXT PRIMARY KEY, calendar_id TEXT NOT NULL REFERENCES academic_calendars(id), name TEXT NOT NULL, created_at BIGINT NOT NULL);
  CREATE TABLE IF NOT EXISTS academic_labels(id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS academic_events(id TEXT PRIMARY KEY, term_id TEXT NOT NULL REFERENCES academic_terms(id), title TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT, category TEXT, tags TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS university_groups(id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, created_at BIGINT NOT NULL);
  CREATE TABLE IF NOT EXISTS university_group_links(id TEXT PRIMARY KEY, url TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS delegated_admins(id TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS banned_students(id TEXT PRIMARY KEY, banned_by TEXT NOT NULL, banned_at BIGINT NOT NULL);
  CREATE TABLE IF NOT EXISTS players(id TEXT PRIMARY KEY, equipped TEXT DEFAULT '{}');
  CREATE TABLE IF NOT EXISTS focus_sessions(
    id TEXT PRIMARY KEY,player TEXT NOT NULL,minutes INTEGER NOT NULL,
    subject_name TEXT,chapter INTEGER,appointment_id TEXT,
    day TEXT NOT NULL,completed_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS focus_sessions_player_day ON focus_sessions(player,day);
  DROP TABLE IF EXISTS study_notes;
  DROP TABLE IF EXISTS note_folders;
  CREATE TABLE IF NOT EXISTS text_notes(id TEXT PRIMARY KEY,player TEXT NOT NULL,body TEXT NOT NULL,note_date TEXT,created_at BIGINT NOT NULL);
  CREATE INDEX IF NOT EXISTS text_notes_player ON text_notes(player,created_at);
  CREATE TABLE IF NOT EXISTS appointments(id TEXT PRIMARY KEY,player TEXT NOT NULL,title TEXT NOT NULL,details TEXT NOT NULL DEFAULT '',due_at BIGINT NOT NULL,completed INTEGER NOT NULL DEFAULT 0,notified INTEGER NOT NULL DEFAULT 0,created_at BIGINT NOT NULL);
  CREATE INDEX IF NOT EXISTS appointments_player_due ON appointments(player,completed,due_at);
`);
try { await db.exec('ALTER TABLE banned_students ADD COLUMN removed INTEGER NOT NULL DEFAULT 0'); }
catch (error) { if (!/duplicate|already exists/i.test(error.message)) throw error; }
try{await db.exec('ALTER TABLE players ADD COLUMN tour_seen INTEGER NOT NULL DEFAULT 0');}catch(error){if(!/duplicate|already exists/i.test(error.message))throw error;}
try{await db.exec('ALTER TABLE players ADD COLUMN starter_examples INTEGER NOT NULL DEFAULT 0');}catch(error){if(!/duplicate|already exists/i.test(error.message))throw error;}
try{await db.exec('ALTER TABLE appointments ADD COLUMN notified INTEGER NOT NULL DEFAULT 0');}catch(error){if(!/duplicate|already exists/i.test(error.message))throw error;}
try{await db.exec('ALTER TABLE appointments ADD COLUMN is_example INTEGER NOT NULL DEFAULT 0');}catch(error){if(!/duplicate|already exists/i.test(error.message))throw error;}
try{await db.exec("ALTER TABLE text_notes ADD COLUMN icon TEXT NOT NULL DEFAULT 'notebook-pen'");}catch(error){if(!/duplicate|already exists/i.test(error.message))throw error;}
try{await db.exec('ALTER TABLE text_notes ADD COLUMN done INTEGER NOT NULL DEFAULT 0');}catch(error){if(!/duplicate|already exists/i.test(error.message))throw error;}
for (const column of ['snoozed_until','started_at','reminder_at']) {
  try { await db.exec('ALTER TABLE appointments ADD COLUMN '+column+' BIGINT'); }
  catch(error) { if(!/duplicate|already exists/i.test(error.message)) throw error; }
}
try{await db.exec('ALTER TABLE appointments ADD COLUMN academic_event_id TEXT');}catch(error){if(!/duplicate|already exists/i.test(error.message))throw error;}
await db.exec('CREATE UNIQUE INDEX IF NOT EXISTS appointments_player_academic ON appointments(player,academic_event_id)');
// Solo-platform cleanup: drop remnants of duo sessions, the store, and points.
for (const table of ['referrals','referral_codes','results','live_rooms','point_grants','room_pairs','outcome_views','pending_direct_invites','cosmetic_expiry']) {
  await db.exec('DROP TABLE IF EXISTS '+table);
}
for (const column of ['points','streak','last_day','inventory']) {
  try { await db.exec('ALTER TABLE players DROP COLUMN '+column); }
  catch (error) { if (!/no such column|does not exist|unknown column/i.test(error.message)) throw error; }
}
const appointmentFields='id,title,details,due_at,completed,created_at,snoozed_until,started_at,is_example,academic_event_id,reminder_at';
const appointmentReminderTime='coalesce(snoozed_until,reminder_at,due_at)';
const app = express();
export const http = createServer(app);
const io = new Server(http, { pingInterval:4000, pingTimeout:4000, maxHttpBufferSize:1500000 });
const validDuration=value=>Number.isInteger(value)&&value>=5&&value<=180&&value%5===0;
export const clock = { now: Date.now };
const membership = await createMembership(db,() => clock.now());
const fail = (message) => { throw new Error(message); };
const query=(sql,...args)=>db.query(sql,...args);
const run=(sql,...args)=>db.run(sql,...args);
const transaction=fn=>db.transaction(fn);

async function registerPlayer(id) {
  if (await query('SELECT 1 FROM players WHERE id=?',id)) return;
  await transaction(async()=>{
    const registered=await run('INSERT INTO players(id,starter_examples) VALUES(?,1) ON CONFLICT(id) DO NOTHING',id);
    if (!registered.changes) return;
    const now=clock.now();
    const tomorrow=new Date(now+(24+3)*3600000).toISOString().slice(0,10);
    const dueAt=new Date(tomorrow+'T18:00:00+03:00').getTime();
    await run(
      'INSERT INTO appointments(id,player,title,details,due_at,is_example,created_at) VALUES(?,?,?,?,?,1,?)',
      randomUUID(),id,'موعد تجريبي · تسليم الواجب','جرّب تحديد الموعد كمنجز أو اسحب البطاقة لليمين لحذفها.',dueAt,now
    );
    await run(
      'INSERT INTO text_notes(id,player,body,note_date,created_at,icon,done) VALUES(?,?,?,?,?,?,?)',
      randomUUID(),id,'ملاحظة تجريبية · جهّز أسئلة المحاضرة القادمة.',tomorrow,now,'notebook-pen',0
    );
    await run(
      'INSERT INTO text_notes(id,player,body,created_at,icon,done) VALUES(?,?,?,?,?,?)',
      randomUUID(),id,'ملاحظة تجريبية · رتّب ملفات المادة.',now-1,'list-checks',1
    );
  });
}

await transaction(async()=>{
  const seed=await run('INSERT INTO academic_migrations(name) VALUES(?) ON CONFLICT(name) DO NOTHING','najran-original');
  if (!seed.changes) return;
  const {id,name,subtitle}=defaultAcademicCalendar;
  await run('INSERT INTO academic_calendars(id,name,subtitle,created_at) VALUES(?,?,?,?)',id,name,subtitle,0);
  for (const [index,[termName,events]] of universityTerms.entries()) {
    const termId=id+'-term-'+index;
    await run('INSERT INTO academic_terms(id,calendar_id,name,created_at) VALUES(?,?,?,?)',termId,id,termName,index);
    for (const [eventIndex,[title,start,end]] of events.entries()) {
      const [category]=universityEventTypes.find(([, , ,pattern])=>pattern.test(title));
      await run('INSERT INTO academic_events(id,term_id,title,start_date,end_date,category,tags) VALUES(?,?,?,?,?,?,?)',
        termId+'-event-'+eventIndex,termId,title,start,end||null,category,'[]');
    }
  }
});

const accountRestriction=id=>query('SELECT removed FROM banned_students WHERE id=?',id);
const isBanned=async id=>Boolean(await accountRestriction(id));
const adminRole=async id=>admins.has(id)?'owner':(await query('SELECT 1 FROM delegated_admins WHERE id=?',id))?'admin':null;
const findStudents=phrase=>db.all(`SELECT student.id,student.name,student.handle FROM telegram_students student
  LEFT JOIN banned_students restriction ON restriction.id=student.id
  WHERE (coalesce(restriction.removed,0)=0 OR student.id=?)
  AND (?='' OR student.id=? OR lower(student.name) LIKE ? OR coalesce(student.handle,'') LIKE ?)
  ORDER BY student.name,student.id LIMIT 30`,phrase,phrase,phrase,'%'+phrase+'%','%'+phrase+'%');
const bannedMessage = 'حُظر هذا الحساب من استخدام ميثاق.';
const removedMessage = 'أُزيل هذا الحساب من ميثاق.';
let adminQueue = Promise.resolve();
let appointmentNotifierBusy=false;
export async function notifyDueAppointments() {
  if (!bot || appointmentNotifierBusy) return;
  appointmentNotifierBusy=true;
  try {
    const pending=`is_example=0 AND completed=0 AND notified=0 AND started_at IS NULL AND ${appointmentReminderTime}<=?`;
    const due=await db.all(`SELECT id,player,title,details,due_at FROM appointments WHERE ${pending} ORDER BY ${appointmentReminderTime} LIMIT 50`,clock.now());
    for (const appointment of due) {
      const now=clock.now();
      const recipient=telegramIdPattern.test(appointment.player);
      const claimed=await run(`UPDATE appointments SET notified=? WHERE id=? AND ${pending}`,recipient?1:2,appointment.id,now);
      if (!claimed.changes || !recipient) continue;
      const title=Number(appointment.due_at)>now?'تذكير بموعد قادم':'حان موعدك الآن';
      try {
        await bot.telegram.sendMessage(appointment.player,`⏰ ${title}\n\n${appointment.title}${appointment.details?'\n'+appointment.details:''}`,{disable_notification:false});
      } catch (error) {
        const permanent=[400,403].includes(error?.response?.error_code);
        await run('UPDATE appointments SET notified=? WHERE id=? AND notified=1',permanent?2:0,appointment.id);
        console.error('تعذّر إرسال تنبيه الموعد.',error.message);
      }
    }
  } finally { appointmentNotifierBusy=false; }
}
setInterval(()=>notifyDueAppointments().catch(error=>console.error('تعذّر فحص المواعيد.',error.message)),15000).unref();
async function updatePlayer(id) {
  if (!await query('SELECT 1 FROM players WHERE id=?',id)) return;
  io.to('player:'+id).emit('profile',await profile(id));
}

const saudiDayKey = value => new Intl.DateTimeFormat('en-CA',{calendar:'gregory',numberingSystem:'latn',year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Riyadh'}).format(new Date(value));

async function analytics(id) {
  const sessions = await db.all(
    'SELECT minutes,subject_name,chapter,day,completed_at FROM focus_sessions WHERE player=? ORDER BY completed_at DESC LIMIT 500', id);
  const today = saudiDayKey(clock.now());
  const days = Array.from({length:7},(_,i)=>{
    const date=new Date(today+'T12:00:00Z'); date.setUTCDate(date.getUTCDate()-(6-i));
    return date.toISOString().slice(0,10);
  });
  return {
    weekly: days.map(day=>({day,minutes:sessions.filter(s=>s.day===day).reduce((sum,s)=>sum+Number(s.minutes),0)})),
    focusSessions: sessions.map(s=>({minutes:Number(s.minutes),subjectName:s.subject_name,chapter:s.chapter,day:s.day,completedAt:Number(s.completed_at)}))
  };
}

async function profile(id, includeAnalytics=true) {
  const [player,stats,plan,appearance,analysis] = await Promise.all([
    query('SELECT id,equipped,tour_seen,starter_examples FROM players WHERE id=?',id),
    query('SELECT count(*) AS completed,coalesce(sum(minutes),0) AS minutes FROM focus_sessions WHERE player=?',id),
    membership.planStatus(id), membership.appearance(id),
    includeAnalytics ? analytics(id) : Promise.resolve(null)
  ]);
  appearance.custom = await membership.customPalette(id);
  let equipped = {};
  try { equipped = JSON.parse(player?.equipped || '{}'); } catch { equipped = {}; }
  equipped = specialties[equipped.decoration] ? {decoration:equipped.decoration} : {};
  const role = await adminRole(id);
  return {
    id, tourSeen:Boolean(player?.tour_seen), starter_examples:Boolean(player?.starter_examples),
    equipped, plan, appearance, now:clock.now(),
    admin:Boolean(role), adminRole:role, adminAccess:adminAccess(id,role),
    completed:Number(stats?.completed || 0), minutes:Number(stats?.minutes || 0),
    ...(analysis || {})
  };
}


function authenticate(auth = {}) {
  if (BOT_TOKEN && typeof auth.initData === 'string' && auth.initData) {
    const params = new URLSearchParams(auth.initData);
    const hash = Buffer.from(params.get('hash') || '', 'hex');
    params.delete('hash');
    params.sort();
    const key = createHmac('sha256','WebAppData').update(BOT_TOKEN).digest();
    const expected = createHmac('sha256',key).update([...params].map(([k,v]) => k+'='+v).join('\n')).digest();
    const age = clock.now()/1000 - Number(params.get('auth_date'));
    if (hash.length !== expected.length || !timingSafeEqual(hash, expected) || !Number.isFinite(age) || age > 86400 || age < -60) fail('تعذّر التحقق من حساب تليجرام.');
    const user = JSON.parse(params.get('user'));
    return { id: String(user.id), name: [user.first_name,user.last_name].filter(Boolean).join(' '), photo:user.photo_url, handle:user.username?.toLowerCase() };
  }
  if (dev && typeof auth.guest === 'string' && /^[a-f0-9-]{36}$/.test(auth.guest)) {
    return { id: 'guest:'+auth.guest, name: String(auth.name || 'ضيف ميثاق').trim().slice(0,32) || 'ضيف ميثاق' };
  }
  fail('افتح ميثاق التركيز من تطبيق تليجرام.');
}


io.use(async(socket,next) => {
  try {
    const user = authenticate(socket.handshake.auth);
    const restriction = await accountRestriction(user.id);
    if (restriction) fail(restriction.removed?removedMessage:bannedMessage);
    await registerPlayer(user.id);
    socket.data.user = user;
    next();
  } catch (error) { next(error); }
});
io.on('connection', async(socket) => {
  const user = socket.data.user;
  const { id } = user;
  action('textNotesList',async()=>({notes:await db.all('SELECT id,body,note_date,done,icon FROM text_notes WHERE player=? ORDER BY created_at DESC',id)}));
  action('textNotesComplete',async({note,done})=>{
    if(typeof done!=='boolean'||(note!==null&&typeof note!=='string'))fail('الإجراء غير صالح.');
    if(note===null)await run('UPDATE text_notes SET done=? WHERE player=?',Number(done),id);
    else await run('UPDATE text_notes SET done=? WHERE player=? AND id=?',Number(done),id,note);
  });
  action('textNoteDelete',async({note})=>{
    if (typeof note!=='string'||!(await run('DELETE FROM text_notes WHERE player=? AND id=?',id,note)).changes) fail('الملاحظة غير موجودة.');
  });
  action('textNoteIcon',async({note,icon})=>{
    if(typeof note!=='string'||typeof icon!=='string'||!Object.hasOwn(noteIcons,icon)) fail('اختر أيقونة من القائمة.');
    const result=await run('UPDATE text_notes SET icon=? WHERE player=? AND id=?',icon,id,note);
    if(!result.changes) fail('الملاحظة غير موجودة.');
  });
  action('textNoteSave',async({body,date,icon='notebook-pen'})=>{
    if(typeof icon!=='string'||!Object.hasOwn(noteIcons,icon)) fail('اختر أيقونة من القائمة.');
    if(typeof body!=='string'||!body.trim()||body.length>4000) fail('اكتب ملاحظة من 1 إلى 4000 حرف.');
    if(date && (typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)) fail('اختر تاريخًا صحيحًا.');
    const entry={id:randomUUID(),body:body.trim(),note_date:date||null,icon};
    await run('INSERT INTO text_notes(id,player,body,note_date,created_at,icon) VALUES(?,?,?,?,?,?)',entry.id,id,entry.body,entry.note_date,clock.now(),entry.icon);
    return {note:entry};
  });
  action('appointmentsList',async()=>({
    appointments:await db.all(
      `SELECT ${appointmentFields} FROM appointments WHERE player=? ORDER BY completed,due_at`,
      id
    )
  }));
  if (telegramIdPattern.test(id)) {
    await run(`INSERT INTO telegram_students(id,name,handle) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,handle=excluded.handle`,id,user.name,user.handle||null);
  }
  const playerRoom = 'player:'+id;
  await socket.join(playerRoom);
  const restriction = await accountRestriction(id);
  if (restriction) {
    socket.emit('banned',restriction.removed?removedMessage:bannedMessage);
    socket.disconnect(true);
    return;
  }
  const syncProfile=async()=>io.to(playerRoom).emit('profile',await profile(id));
  const initialProfile=await profile(id,false);
  socket.emit('hello',{user,profile:initialProfile,bot:BOT_USERNAME,shortName:APP_SHORT_NAME});
  analytics(id).then(details=>socket.connected&&socket.emit('profile',{...initialProfile,...details,now:clock.now()})).catch(error=>console.error('تعذّر تحميل تفاصيل الحساب.',error.message));

  function action(event, fn) {
    socket.on(event, async(payload, ack) => {
      if (typeof ack !== 'function') return;
      try { const result=await fn(payload??{}); ack(result&&typeof result==='object'?{ok:true,...result}:{ok:true}); } catch (error) { console.error(event,error);ack({ error:error.message }); }
    });
  }
  action('appointmentReminder',async({appointment,choice})=>{
    if(typeof appointment!=='string'||!['snooze','start'].includes(choice)) fail('الإجراء غير صالح.');
    const now=clock.now();
    const snoozed_until=choice==='snooze'?now+600000:null;
    const started_at=choice==='start'?now:null;
    const result=await run(`UPDATE appointments SET snoozed_until=?,started_at=?,notified=0 WHERE id=? AND player=? AND is_example=0 AND completed=0 AND started_at IS NULL AND ${appointmentReminderTime}<=?`,snoozed_until,started_at,appointment,id,now);
    if(!result.changes) fail('التنبيه لم يعد متاحًا.');
    return {snoozed_until,started_at};
  });
  action('appointmentImportAcademic',async({event,date,time,lead})=>{
    if (typeof event!=='string' || typeof date!=='string' || typeof time!=='string' ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || ![0,60,1440,10080].includes(lead)) fail('اختر موعدًا وتذكيرًا صالحين.');
    const source=await query(`SELECT e.title,e.start_date,e.end_date,c.name AS calendar_name
      FROM academic_events e JOIN academic_terms t ON t.id=e.term_id
      JOIN academic_calendars c ON c.id=t.calendar_id WHERE e.id=?`,event);
    if (!source || ![source.start_date,source.end_date].includes(date)) fail('الموعد غير متاح في تقويم الجامعة.');
    const now=clock.now();
    const dueAt=Date.parse(date+'T'+time+':00+03:00');
    const reminderAt=dueAt-lead*60000;
    if (!Number.isFinite(dueAt) || reminderAt<=now) fail('اختر وقتًا للتذكير بعد الوقت الحالي.');
    const range=source.end_date&&source.end_date!==source.start_date?` · ${source.start_date} إلى ${source.end_date}`:'';
    const appointment=await query(`INSERT INTO appointments(id,player,title,details,due_at,created_at,academic_event_id,reminder_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(player,academic_event_id) DO NOTHING RETURNING ${appointmentFields}`,
      randomUUID(),id,source.title,`من ${source.calendar_name}${range}`,dueAt,now,event,reminderAt);
    if (appointment) return {appointment};
    const existing=await query(`SELECT ${appointmentFields} FROM appointments WHERE player=? AND academic_event_id=?`,id,event);
    if (!existing) fail('تعذّر حفظ الموعد. حاول مرة أخرى.');
    return {appointment:existing,alreadySaved:true};
  });
  action('appointmentAdd',async({title,details,dueAt})=>{title=typeof title==='string'?title.trim().slice(0,80):'';details=typeof details==='string'?details.trim().slice(0,240):'';dueAt=Number(dueAt);if(!title)fail('اكتب اسم الموعد.');if(!Number.isFinite(dueAt))fail('اختر تاريخ الموعد ووقته.');const appointment={id:randomUUID(),title,details,due_at:Math.round(dueAt),completed:0,created_at:clock.now()};await run('INSERT INTO appointments(id,player,title,details,due_at,completed,created_at) VALUES(?,?,?,?,?,?,?)',appointment.id,id,title,details,appointment.due_at,0,appointment.created_at);return {appointment};});
  action('appointmentToggle',async({appointment})=>{const target=typeof appointment==='string'&&await query('SELECT completed FROM appointments WHERE id=? AND player=?',appointment,id);if(!target)fail('الموعد غير موجود.');const completed=target.completed?0:1;await run('UPDATE appointments SET completed=? WHERE id=? AND player=?',completed,appointment,id);return {completed};});
  action('appointmentDelete',async({appointment})=>{if(typeof appointment!=='string'||!(await run('DELETE FROM appointments WHERE id=? AND player=?',appointment,id)).changes)fail('الموعد غير موجود.');return {};});
  action('appointmentsDeleteEnded',async()=>{
    const deleted=await db.all(
      'DELETE FROM appointments WHERE player=? AND (completed<>0 OR due_at<=?) RETURNING id',
      id,clock.now()
    );
    return {deleted:deleted.map(item=>item.id)};
  });
  function adminAction(event, fn) {
    socket.on(event,(payload,ack) => {
      if (typeof ack!=='function') return;
      adminQueue = adminQueue.then(async()=>{
        try {
          const role = await adminRole(id);
          if (!role) fail('هذه الصفحة للمشرفين.');
          ack(await fn(payload||{},role));
        } catch (error) {
          ack({error:error.message});
        }
      });
    });
  }
  adminAction('adminList', async({search}) => {
    const phrase = typeof search==='string' ? search.trim().replace(/^@/,'').toLowerCase().slice(0,80) : '';
    const rows = await findStudents(phrase);
    if (telegramIdPattern.test(phrase) && !rows.some(row=>row.id===phrase)) rows.unshift({id:phrase,name:'حساب جديد'});
    return {students:await Promise.all(rows.map(async row=>{
      const [role,restriction] = await Promise.all([adminRole(row.id),accountRestriction(row.id)]);
      return {...row,role,banned:Boolean(restriction),removed:Boolean(restriction?.removed)};
    }))};
  });
  adminAction('adminAddAcademicEntry',async({kind,name,subtitle,calendar,term,start,end,category,tags,tagNames='',editCalendar,eventId})=>{
    const title=typeof name==='string'?name.trim():'';
    if (!title || title.length>100) fail('أدخل اسمًا لا يتجاوز 100 حرف.');
    const entry=randomUUID();
    if (kind==='calendar'||kind==='editCalendar') {
      const caption=typeof subtitle==='string'?subtitle.trim():'';
      if (caption.length>100) fail('وصف التقويم لا يتجاوز 100 حرف.');
      if (kind==='editCalendar') {
        if (typeof editCalendar!=='string') fail('اختر تقويمًا صالحًا.');
        const result=await run('UPDATE academic_calendars SET name=?,subtitle=? WHERE id=?',title,caption,editCalendar);
        if (!result.changes) fail('التقويم غير موجود.');
      } else {
        await run('INSERT INTO academic_calendars(id,name,subtitle,created_at) VALUES(?,?,?,?)',entry,title,caption,clock.now());
      }
    } else if (kind==='term') {
      if (typeof calendar!=='string'||!await query('SELECT id FROM academic_calendars WHERE id=?',calendar)) fail('اختر تقويمًا صالحًا.');
      await run('INSERT INTO academic_terms(id,calendar_id,name,created_at) VALUES(?,?,?,?)',entry,calendar,title,clock.now());
    } else if (kind==='category' || kind==='tag') {
      if (await query('SELECT id FROM academic_labels WHERE kind=? AND lower(name)=lower(?)',kind,title)) fail('هذا الاسم مضاف مسبقًا.');
      await run('INSERT INTO academic_labels(id,kind,name) VALUES(?,?,?)',entry,kind,title);
    } else if (kind==='eventTag') {
      if (typeof eventId!=='string') fail('اختر موعدًا صالحًا.');
      await transaction(async()=>{
        const event=await query('SELECT tags FROM academic_events WHERE id=?',eventId);
        if (!event) fail('الموعد غير موجود.');
        const existing=await query('SELECT id FROM academic_labels WHERE kind=? AND lower(name)=lower(?)','tag',title);
        const tagId=existing?.id||entry;
        if (!existing) await run('INSERT INTO academic_labels(id,kind,name) VALUES(?,?,?)',tagId,'tag',title);
        const tags=[...new Set([...JSON.parse(event.tags),tagId])];
        if (tags.length>20) fail('تقدر تضيف حتى 20 وسمًا لكل موعد.');
        await run('UPDATE academic_events SET tags=? WHERE id=?',JSON.stringify(tags),eventId);
      });
    } else if (kind==='event') {
      const validDate=value=>{
        if (typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const date=new Date(value+'T00:00:00Z');
        return Number.isFinite(+date)&&date.toISOString().slice(0,10)===value;
      };
      if (!validDate(start)||(end!==''&&(!validDate(end)||end<start))) fail('تحقّق من تاريخ البداية والنهاية.');
      if (typeof term!=='string'||!await query('SELECT id FROM academic_terms WHERE id=?',term)) fail('اختر فصلًا صالحًا.');
      if (typeof category!=='string'||!Array.isArray(tags)||tags.length>20||typeof tagNames!=='string'||tagNames.length>1000) fail('تحقّق من التصنيف والوسوم.');
      const names=new Map(tagNames.split(/[,،]/).map(name=>name.trim().normalize('NFC')).filter(Boolean)
        .map(name=>[name.toLowerCase(),name]));
      if (names.size+tags.length>20 || [...names.values()].some(name=>name.length>100)) fail('اختَر حتى 20 وسمًا، بحد أقصى 100 حرف لكل وسم.');
      const labels=await db.all('SELECT id,kind,name FROM academic_labels');
      const builtin=['holiday','exam','deadline','registration','study'];
      if (category && !builtin.includes(category) && !labels.some(label=>label.id===category&&label.kind==='category')) fail('اختر تصنيفًا صالحًا.');
      const selectedTags=new Set(tags);
      const existingTags=labels.filter(label=>label.kind==='tag');
      if (![...selectedTags].every(tag=>existingTags.some(label=>label.id===tag))) fail('اختر وسومًا صالحة.');
      const existingIds=new Map(existingTags.map(label=>[label.name.normalize('NFC').toLowerCase(),label.id]));
      await transaction(async()=>{
        for (const [key,tagName] of names) {
          let tagId=existingIds.get(key);
          if (!tagId) {
            tagId=randomUUID();
            await run('INSERT INTO academic_labels(id,kind,name) VALUES(?,?,?)',tagId,'tag',tagName);
          }
          selectedTags.add(tagId);
        }
        await run('INSERT INTO academic_events(id,term_id,title,start_date,end_date,category,tags) VALUES(?,?,?,?,?,?,?)',
          entry,term,title,start,end||null,category||null,JSON.stringify([...selectedTags]));
      });
    } else fail('نوع الإضافة غير متاح.');
    io.emit('academicCalendarsChanged');
    return {ok:true};
  });
  adminAction('adminDeleteAcademicEntry',async({kind,entry,eventId})=>{
    if (typeof entry!=='string'||!entry||entry.length>80) fail('اختر عنصرًا صالحًا.');
    await transaction(async()=>{
      let deleted;
      if (kind==='calendar') {
        await run('DELETE FROM academic_events WHERE term_id IN (SELECT id FROM academic_terms WHERE calendar_id=?)',entry);
        await run('DELETE FROM academic_terms WHERE calendar_id=?',entry);
        deleted=await run('DELETE FROM academic_calendars WHERE id=?',entry);
      } else if (kind==='term') {
        await run('DELETE FROM academic_events WHERE term_id=?',entry);
        deleted=await run('DELETE FROM academic_terms WHERE id=?',entry);
      } else if (kind==='event') {
        deleted=await run('DELETE FROM academic_events WHERE id=?',entry);
      } else if (kind==='eventTag') {
        if (typeof eventId!=='string') fail('اختر موعدًا صالحًا.');
        const event=await query('SELECT tags FROM academic_events WHERE id=?',eventId);
        if (!event) fail('الموعد غير موجود.');
        const current=JSON.parse(event.tags);
        if (!current.includes(entry)) fail('الوسم غير مرتبط بهذا الموعد.');
        deleted=await run('UPDATE academic_events SET tags=? WHERE id=?',JSON.stringify(current.filter(tag=>tag!==entry)),eventId);
      } else if (kind==='tag'||kind==='category') {
        deleted=await run('DELETE FROM academic_labels WHERE id=? AND kind=?',entry,kind);
        if (deleted.changes && kind==='category') {
          await run('UPDATE academic_events SET category=NULL WHERE category=?',entry);
        } else if (deleted.changes) {
          const events=await db.all('SELECT id,tags FROM academic_events WHERE tags LIKE ?','%'+entry+'%');
          for (const event of events) {
            const tags=JSON.parse(event.tags).filter(tag=>tag!==entry);
            await run('UPDATE academic_events SET tags=? WHERE id=?',JSON.stringify(tags),event.id);
          }
        }
      } else fail('نوع العنصر غير متاح.');
      if (!deleted.changes) fail('العنصر غير موجود.');
    });
    io.emit('academicCalendarsChanged');
    return {ok:true};
  });
  adminAction('adminAddUniversityGroup', async({title,category,url}) => {
    const name=typeof title==='string'?title.trim():'';
    const link=normalizeGroupLink(url);
    if (!name || name.length>80) fail('أدخل اسمًا للقروب لا يتجاوز 80 حرفًا.');
    if (typeof category!=='string' || (category!=='' && !Object.hasOwn(UNIVERSITY_GROUPS_DATA,category))) fail('اختر قسمًا صالحًا.');
    if (!link) fail('أدخل رابط تليجرام صالحًا يبدأ بـ t.me.');
    const group='custom-'+randomUUID();
    await transaction(async()=>{
      await run('INSERT INTO university_groups(id,title,category,created_at) VALUES(?,?,?,?)',group,name,category,clock.now());
      await run('INSERT INTO university_group_links(id,url) VALUES(?,?)',group,link);
    });
    io.emit('universityGroupLinkChanged',{group,url:link});
    return {ok:true};
  });
  adminAction('adminSaveGroupLink', async({group,url}) => {
    if (typeof group!=='string' || typeof url!=='string' ||
        (!UNIVERSITY_GROUP_IDS.has(group) && !await query('SELECT id FROM university_groups WHERE id=?',group))) fail('اختر قروبًا أو قناة من القائمة.');
    const link = normalizeGroupLink(url);
    if (url.trim() && !link) fail('أدخل رابط تليجرام صالحًا يبدأ بـ t.me.');
    if (link) {
      await run('INSERT INTO university_group_links(id,url) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET url=excluded.url',group,link);
    } else await run('DELETE FROM university_group_links WHERE id=?',group);
    io.emit('universityGroupLinkChanged',{group,url:link});
    return {ok:true};
  });
  adminAction('adminSetRole', async({student,enabled},role) => {
    if (role!=='owner') fail('تعيين المشرفين وسحب صلاحياتهم متاح لمالك المنصة.');
    if (typeof student!=='string' || !telegramIdPattern.test(student) || typeof enabled!=='boolean') fail('اختر حسابًا صالحًا.');
    if (admins.has(student)) fail('صلاحية مالك المنصة ثابتة.');
    if (enabled) {
      if (await isBanned(student)) fail('أعد تفعيل الحساب أولًا.');
      await run('INSERT INTO delegated_admins(id) VALUES(?) ON CONFLICT(id) DO NOTHING',student);
    } else await run('DELETE FROM delegated_admins WHERE id=?',student);
    await updatePlayer(student);
    return {ok:true};
  });
  adminAction('adminUnban',async({account})=>{
    const identifier=typeof account==='string'?account.trim().toLowerCase().replace(/[٠-٩۰-۹]/g,digit=>String(digit.charCodeAt(0)%16)):'';
    let student=identifier;
    if (!telegramIdPattern.test(identifier)) {
      const handle=identifier.replace(/^@/,'');
      if (!/^[a-z][a-z0-9_]{2,31}$/.test(handle)) fail('أدخل اسم مستخدم أو معرّف تليجرام صالحًا.');
      const matches=await db.all('SELECT id FROM telegram_students WHERE lower(handle)=? LIMIT 2',handle);
      if (matches.length>1) fail('اسم المستخدم يطابق أكثر من حساب. استخدم معرّف تليجرام.');
      if (!matches.length) fail('ما لقينا حساب بهذا الاسم. جرّب معرّف تليجرام.');
      student=matches[0].id;
    }
    const restriction=await query('DELETE FROM banned_students WHERE id=? RETURNING removed',student);
    if (!restriction) fail('الحساب غير محظور أو مُزال.');
    return {ok:true,restored:Boolean(restriction.removed)};
  });
  adminAction('adminBan', async({student,banned,removed=false}) => {
    if (typeof student!=='string' || !telegramIdPattern.test(student) ||
        typeof banned!=='boolean' || typeof removed!=='boolean' || (removed && !banned)) fail('اختر حسابًا صالحًا.');
    if (await adminRole(student)) fail('اسحب صلاحية الإشراف أولًا.');
    if (banned) {
      await run(`INSERT INTO banned_students(id,banned_by,banned_at,removed) VALUES(?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET banned_by=excluded.banned_by,banned_at=excluded.banned_at,removed=excluded.removed`,student,id,clock.now(),Number(removed));
      io.to('player:'+student).emit('banned',removed?removedMessage:bannedMessage);
      io.in('player:'+student).disconnectSockets(true);
    } else await run('DELETE FROM banned_students WHERE id=?',student);
    return {ok:true};
  });
  action('refreshProfile', async() => { await syncProfile(); });
  action('completeTour',async()=>{await run('UPDATE players SET tour_seen=1 WHERE id=?',id);});
  action('appearance', async({mode,palette,transparency}) => {
    if (!['dark','light'].includes(mode) || !Object.hasOwn(palettes,palette)) fail('المظهر غير متاح.');
    if (transparency !== undefined) {
      if (!Number.isInteger(transparency) || transparency < glassRange.min || transparency > glassRange.max) {
        fail('درجة الشفافية غير متاحة.');
      }
    }
    if (palette==='custom' && !await membership.customPalette(id)) fail('احفظ ألوانك المخصصة أولًا.');
    await membership.setAppearance(id,mode,palette,transparency);
    await syncProfile();
  });
  action('resetAppearance',async({mode=defaultAppearance.mode})=>{
    if (!['dark','light'].includes(mode)) fail('الثيم غير متاح.');
    const row=await query('SELECT equipped FROM players WHERE id=?',id);
    const equipped=JSON.parse(row?.equipped||'{}');
    delete equipped.decoration;
    await transaction(async()=>{
      await membership.setAppearance(id,mode,defaultAppearance.palette,defaultAppearance.transparency);
      await run('UPDATE players SET equipped=? WHERE id=?',JSON.stringify(equipped),id);
    });
    await syncProfile();
  });

  action('customPalette', async({fill,first,second}) => {
    const isHex = value=>typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value);
    if (!['solid','gradient'].includes(fill) || !isHex(first) || !isHex(second)) fail('اختر ألوانًا صالحة.');
    await transaction(async() => {
      await membership.setCustomPalette(id,{fill,first,second});
      await membership.setAppearance(id,(await membership.appearance(id)).mode,'custom');
    });
    await syncProfile();
  });
  action('equip', async({item}) => {
    if (!Object.hasOwn(specialties,item)) fail('الثيم غير متاح.');
    const row = await query('SELECT equipped FROM players WHERE id=?',id);
    let equipped = {};
    try { equipped = JSON.parse(row?.equipped || '{}'); } catch { equipped = {}; }
    equipped = equipped.decoration === item ? {} : {decoration:item};
    await run('UPDATE players SET equipped=? WHERE id=?',JSON.stringify(equipped),id);
    await syncProfile();
  });
  action('recordFocusSession', async({sessionId,minutes,subjectName,chapter,appointmentId,completedAt}) => {
    if (typeof sessionId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(sessionId)) fail('الجلسة غير صالحة.');
    if (!validDuration(minutes)) fail('مدة الجلسة غير صالحة.');
    const subject = typeof subjectName === 'string' ? subjectName.trim().slice(0,80) : null;
    const chapterNumber = Number.isInteger(chapter) && chapter >= 1 && chapter <= 100 ? chapter : null;
    const appointment = typeof appointmentId === 'string' && appointmentId.length <= 80 ? appointmentId : null;
    const completed = Number.isFinite(Number(completedAt)) ? Math.min(clock.now(), Math.max(0, Math.round(Number(completedAt)))) : clock.now();
    await transaction(async() => {
      await run(`INSERT INTO focus_sessions(id,player,minutes,subject_name,chapter,appointment_id,day,completed_at)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
        sessionId,id,minutes,subject||null,chapterNumber,appointment,saudiDayKey(completed),completed);
      if (appointment) await run('UPDATE appointments SET completed=1 WHERE id=? AND player=?',appointment,id);
    });
    await syncProfile();
  });
});

app.get('/api/academic-calendars',async(_req,res)=>{
  res.set('Cache-Control','no-store');
  const [calendars,terms,labels,events]=await Promise.all([
    db.all('SELECT id,name,subtitle FROM academic_calendars ORDER BY created_at,id'),
    db.all('SELECT id,calendar_id,name FROM academic_terms ORDER BY created_at,id'),
    db.all('SELECT id,kind,name FROM academic_labels ORDER BY name,id'),
    db.all('SELECT id,term_id,title,start_date,end_date,category,tags FROM academic_events ORDER BY start_date,id')
  ]);
  res.json({calendars,terms,labels,events:events.map(event=>({...event,tags:JSON.parse(event.tags)}))});
});
app.get('/api/university-groups',async(_req,res)=>{
  res.set('Cache-Control','no-store');
  res.json(await db.all('SELECT id,title,category FROM university_groups ORDER BY created_at DESC,id'));
});
app.get('/api/university-group-links',async(_req,res)=>{
  res.set('Cache-Control','no-store');
  const rows = await db.all('SELECT id,url FROM university_group_links');
  res.json(Object.fromEntries(rows.map(({id,url})=>[id,url])));
});
app.get('/health',async(_req,res)=>{try{await query('SELECT 1 AS ok');res.json({ok:true,database:db.kind,guests:dev});}catch{res.status(503).json({ok:false,database:db.kind});}});
app.use((req,res,next)=>{
  if(/\.(?:css|html|js)$/.test(req.path))res.set('Cache-Control','no-store, max-age=0');
  next();
});
app.use('/icons',express.static('node_modules/lucide-static/icons'));
app.use('/fonts',express.static('node_modules/@fontsource/ibm-plex-sans-arabic/files'));
app.use('/fonts',express.static('node_modules/@fontsource/ibm-plex-sans-arabic'));
app.use(express.static('public'));
http.listen(Number(process.env.PORT || 3000),'0.0.0.0',() => console.log('Methaq listening'));
if (bot && PUBLIC_URL && process.env.RUN_BOT === '1') {
  if (PUBLIC_URL && process.env.RUN_BOT === '1') {
    bot.start(ctx => ctx.reply('مساحتك الدراسية في ميثاق التركيز: مؤقّت تركيز ومهام ومذاكرة وتقويم جامعة.', Markup.inlineKeyboard([Markup.button.webApp('افتح ميثاق التركيز',PUBLIC_URL)])));
    bot.help(ctx => ctx.reply('افتح التطبيق عبر /start لتنظيم مهامك ومذاكرتك وجلسات تركيزك.'));
  }
  bot.catch(error => { console.error('تعذّر معالجة تحديث تليجرام.',error.name); throw error; });
  bot.launch({allowedUpdates:['message']}).catch(() => console.error('تعذّر تشغيل بوت تليجرام. تحقّق من الاتصال وإعدادات البوت.'));
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async() => {
    try { bot.stop(signal); } catch { /* Polling has not started. */ }
    http.close();
    await db.close();
  });
}
