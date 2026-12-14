import {defaultAcademicCalendar,universityTerms,universityEventTypes} from './public/academic-default.js';
import express from 'express';
import { createServer } from 'node:http';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Server } from 'socket.io';
import { Telegraf, Markup } from 'telegraf';
import { items,glassRange,defaultAppearance,palettes,rewards,successReward,referralPoints,noteIcons } from './public/catalog.js';
import { createMembership } from './membership.js';
import { roomInviteUrl } from './public/invite.js';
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
  CREATE TABLE IF NOT EXISTS referrals (
    invitee TEXT PRIMARY KEY, inviter TEXT NOT NULL, rewarded_room TEXT, created_at BIGINT NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS referrals_inviter ON referrals(inviter);
  CREATE TABLE IF NOT EXISTS referral_codes(player TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE);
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
  CREATE TABLE IF NOT EXISTS players(id TEXT PRIMARY KEY, points INTEGER DEFAULT 0, streak INTEGER DEFAULT 0,
    last_day TEXT, inventory TEXT DEFAULT '{}', equipped TEXT DEFAULT '{}');
  CREATE TABLE IF NOT EXISTS results(room TEXT, player TEXT, status TEXT, reward INTEGER, minutes INTEGER,
    date TEXT DEFAULT '', goal_done INTEGER, forgiven INTEGER DEFAULT 0, old_streak INTEGER DEFAULT 0,
    PRIMARY KEY(room,player));
  CREATE INDEX IF NOT EXISTS results_player_date ON results(player,date);
  CREATE TABLE IF NOT EXISTS live_rooms(id TEXT PRIMARY KEY,state TEXT NOT NULL,updated_at BIGINT NOT NULL);
  CREATE TABLE IF NOT EXISTS point_grants(
    id TEXT PRIMARY KEY,player TEXT NOT NULL,amount INTEGER NOT NULL,remaining INTEGER NOT NULL,
    expires_at BIGINT NOT NULL,created_by TEXT NOT NULL,created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS point_grants_player_expiry ON point_grants(player,expires_at);
  CREATE TABLE IF NOT EXISTS room_pairs(room TEXT PRIMARY KEY,first_player TEXT NOT NULL,second_player TEXT NOT NULL,started_at BIGINT NOT NULL);
  CREATE INDEX IF NOT EXISTS room_pairs_players ON room_pairs(first_player,second_player);
  CREATE TABLE IF NOT EXISTS outcome_views(room TEXT NOT NULL,player TEXT NOT NULL,seen_at BIGINT NOT NULL,PRIMARY KEY(room,player));
  CREATE TABLE IF NOT EXISTS pending_direct_invites(recipient TEXT PRIMARY KEY,room TEXT NOT NULL,sender TEXT NOT NULL,minutes INTEGER NOT NULL,created_at BIGINT NOT NULL);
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
try{await db.exec('ALTER TABLE referrals ADD COLUMN created_at BIGINT NOT NULL DEFAULT 0');}catch(error){if(!/duplicate|already exists/i.test(error.message))throw error;}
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
const appointmentFields='id,title,details,due_at,completed,created_at,snoozed_until,started_at,is_example,academic_event_id,reminder_at';
const appointmentReminderTime='coalesce(snoozed_until,reminder_at,due_at)';
const app = express();
export const http = createServer(app);
const io = new Server(http, { pingInterval:4000, pingTimeout:4000, maxHttpBufferSize:1500000 });
const rooms = new Map();
const memberships = new Map();
const newRoomCode=()=>{let code;do{code=randomBytes(4).toString('hex').toUpperCase();}while([...rooms.values()].some(room=>room.code===code));return code;};
const minute = 60000;
const validDuration=value=>Number.isInteger(value)&&value>=5&&value<=180&&value%5===0;
const sessionBreak=value=>value<=25?5:value<=50?10:value<=90?12:value<=120?15:20;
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

// Marathon tickets were replaced by membership access. Refund any remaining inventory once.
for(const player of await db.all('SELECT id,inventory FROM players')) {
  const inventory=JSON.parse(player.inventory||'{}');
  if(inventory.marathon>0){await run('UPDATE players SET points=points+?,inventory=? WHERE id=?',inventory.marathon*items.marathon[2],JSON.stringify({...inventory,marathon:undefined}),player.id);}
}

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
async function expirePointGrants(player) {
  const condition=player?' AND player=?':'';
  const args=player?[clock.now(),player]:[clock.now()];
  const expired=await db.all(`SELECT player,sum(remaining) AS amount FROM point_grants WHERE expires_at<=? AND remaining>0${condition} GROUP BY player`,...args);
  if(!expired.length)return [];
  await transaction(async()=>{
    for(const row of expired){const amount=Number(row.amount);await run('UPDATE players SET points=CASE WHEN points>? THEN points-? ELSE 0 END WHERE id=?',amount,amount,row.player);}
    await run(`DELETE FROM point_grants WHERE expires_at<=?${condition}`,...args);
  });
  return expired.map(row=>row.player);
}
async function consumeTemporaryPoints(player,amount){
  let left=amount;
  const grants=await db.all('SELECT id,remaining FROM point_grants WHERE player=? AND expires_at>? AND remaining>0 ORDER BY expires_at,created_at',player,clock.now());
  for(const grant of grants){if(!left)break;const used=Math.min(left,Number(grant.remaining));await run('UPDATE point_grants SET remaining=remaining-? WHERE id=?',used,grant.id);left-=used;}
}
await expirePointGrants();
setInterval(async()=>{try{for(const id of await expirePointGrants())await updatePlayer(id);}catch(error){console.error('تعذّر إنهاء النقاط المؤقتة.',error.message);}},60000).unref();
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
  const room = rooms.get(memberships.get(id));
  if (room) await send(room);
}

async function canRefer(id, inviter) {
  return id!==inviter && telegramIdPattern.test(id) && telegramIdPattern.test(inviter) &&
    !await query("SELECT 1 FROM results WHERE player=? AND status='success' LIMIT 1",id);
}
async function attachAndRewardReferral(invitee,inviter){
  if(!await canRefer(invitee,inviter))return false;
  return transaction(async()=>{
    const now=clock.now();
    const saudiOffset=3*60*60*1000;
    const dayStart=now-((now+saudiOffset)%86400000);
    const used=Number((await query('SELECT count(*) AS total FROM referrals WHERE inviter=? AND created_at>=?',inviter,dayStart))?.total||0);
    if(used>=3)return 'daily-limit';
    const attached=await run("INSERT INTO referrals(invitee,inviter,rewarded_room,created_at) VALUES(?,?,?,?) ON CONFLICT(invitee) DO NOTHING",invitee,inviter,'JOINED',now);
    if(!attached.changes)return false;
    await run('UPDATE players SET points=points+? WHERE id IN (?,?)',referralPoints,invitee,inviter);
    return true;
  });
}

async function referralCode(id) {
  let row = await query('SELECT code FROM referral_codes WHERE player=?',id);
  while (!row) {
    const code = 'REF-'+randomBytes(5).toString('hex').toUpperCase();
    await run('INSERT INTO referral_codes(player,code) VALUES(?,?) ON CONFLICT DO NOTHING',id,code);
    row = await query('SELECT code FROM referral_codes WHERE player=?',id);
  }
  return row.code;
}

async function analytics(id) {
  const now = clock.now();
  const days = Array.from({length:7},(_,i)=>new Date(now-(6-i)*86400000).toISOString().slice(0,10));
  const [activity,outbound,code,linked,leaders]=await Promise.all([
    db.all(`SELECT substr(date,1,10) AS day, sum(minutes) AS minutes FROM results WHERE player=? AND status='success' AND date>=? GROUP BY day`,id,days[0]),
    query('SELECT count(*) AS invited,count(rewarded_room) AS rewarded FROM referrals WHERE inviter=?',id),
    query('SELECT code FROM referral_codes WHERE player=?',id),
    query('SELECT 1 FROM referrals WHERE invitee=?',id),
    db.all(`SELECT pairs.first_player,pairs.second_player,pairs.sessions,coalesce(a.name,'طالب ميثاق') AS first_name,coalesce(b.name,'طالب ميثاق') AS second_name FROM (SELECT first_player,second_player,count(*) AS sessions FROM room_pairs GROUP BY first_player,second_player ORDER BY sessions DESC LIMIT 10) pairs LEFT JOIN telegram_students a ON a.id=pairs.first_player LEFT JOIN telegram_students b ON b.id=pairs.second_player ORDER BY pairs.sessions DESC`)
  ]);
  return {
    weekly: days.map(day=>({day,minutes:Number(activity.find(entry=>entry.day===day)?.minutes || 0)})),
    referrals: { invited:Number(outbound.invited),rewarded:Number(outbound.rewarded),code:code?.code,linked:Boolean(linked) },
    leaderboard:leaders.map(row=>({...row,sessions:Number(row.sessions)}))
  };
}

async function profile(id, includeAnalytics=true) {
  const [player,stats,history,plan,cosmetics,appearance,referral,analysis,pointExpiry]=await Promise.all([
    query('SELECT * FROM players WHERE id=?',id),
    query(`SELECT count(*) FILTER (WHERE status='success') AS completed,coalesce(sum(minutes) FILTER (WHERE status='success'),0) AS minutes,count(*) FILTER (WHERE status='left' AND forgiven=0) AS left FROM results WHERE player=?`,id),
    db.all('SELECT * FROM results WHERE player=? ORDER BY date DESC LIMIT 20',id),
    membership.planStatus(id),membership.cosmetics(id),membership.appearance(id),
    query('SELECT count(*) AS referrals FROM referrals WHERE rewarded_room IS NOT NULL AND (inviter=? OR invitee=?)',id,id),
    includeAnalytics?analytics(id):Promise.resolve(null),
    db.all('SELECT remaining,expires_at FROM point_grants WHERE player=? AND expires_at>? AND remaining>0 ORDER BY expires_at',id,clock.now())
  ]);
  const today = new Date(clock.now()).toISOString().slice(0,10);
  const yesterday = new Date(clock.now()-86400000).toISOString().slice(0,10);
  const streak = [today,yesterday].includes(player.last_day) ? player.streak : 0;
   appearance.custom = await membership.customPalette(id);
  const inventory = JSON.parse(player.inventory);
  const equipped = JSON.parse(player.equipped);
  for(const slot of ['theme','decoration','celebration','title','frame'])if(equipped[slot]&&!items[equipped[slot]])delete equipped[slot];
  if (equipped.title && equipped.frame) delete equipped.frame;
  const role = await adminRole(id);
  return { ...player, tourSeen:Boolean(player.tour_seen), streak, inventory, equipped, plan, cosmetics, appearance, now:clock.now(),
    admin:Boolean(role), adminRole:role, adminAccess:adminAccess(id,role),
    referralBonus:Number(referral.referrals)*referralPoints,
    ...(analysis||{}), pointGrants:pointExpiry.map(row=>({amount:Number(row.remaining),expiresAt:Number(row.expires_at)})),pointExpiry:pointExpiry[0]?.expires_at?Number(pointExpiry[0].expires_at):null,completed:Number(stats.completed),minutes:Number(stats.minutes),left:Number(stats.left),
    reliability: Number(stats.completed)+Number(stats.left) ? Math.round(100*Number(stats.completed)/(Number(stats.completed)+Number(stats.left))) : 100, history };
}

async function use(id, item) {
  const { inventory } = await profile(id);
  if (!inventory[item]) fail('هذا العنصر غير متوفر في مخزونك.');
  inventory[item]--;
  await run('UPDATE players SET inventory=? WHERE id=?', JSON.stringify(inventory), id);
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

const roomSaveTimes=new WeakMap();
async function saveRoom(room,force=false) {
  if(!force&&clock.now()-(roomSaveTimes.get(room)||0)<5000)return;
  roomSaveTimes.set(room,clock.now());
  await run(`INSERT INTO live_rooms(id,state,updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,updated_at=excluded.updated_at`,room.id,JSON.stringify(room),clock.now());
}

async function send(room) {
  io.to(room.id).emit('room',{...room,now:clock.now(),members:room.members.map(member=>({...member,equipped:member.equipped||{}}))});
  saveRoom(room).catch(error=>console.error('تعذّر حفظ الغرفة.',error.message));
}

async function finish(room, leaving) {
  if (room.phase !== 'active') return;
  const now = clock.now();
  await transaction(async() => {
    for (const p of room.members) {
      const current = await profile(p.id,false);
      const status = !leaving ? 'success' : leaving === p.id ? 'left' : 'steadfast';
      const reward = status === 'success' ? successReward : status === 'left' ? -Math.min(rewards.withdrawal,current.points) : rewards.steadfast;
      const today = new Date(now).toISOString().slice(0,10);
      const streak = status === 'success' ? current.streak + Number(current.last_day !== today) : status === 'left' ? 0 : current.streak;
      if(reward<0)await consumeTemporaryPoints(p.id,-reward);
      await run('UPDATE players SET points=points+?, streak=?, last_day=? WHERE id=?', reward, streak, status === 'success' ? today : current.last_day, p.id);
      const date = new Date(now).toISOString().replace('T',' ').slice(0,19);
      await run('INSERT INTO results(room,player,status,reward,minutes,old_streak,date) VALUES(?,?,?,?,?,?,?) ON CONFLICT(room,player) DO NOTHING',room.id,p.id,status,reward,room.minutes,current.streak,date);
    }
  });
  room.phase = 'outcome';
  room.outcomeType=leaving?'withdrawal':'success';
  room.finished = now;
  delete room.breakUntil;
  await saveRoom(room,true);
  await Promise.all(room.members.map(async player=>io.to('player:'+player.id).emit('profile',await profile(player.id))));
  await send(room);
  for(const member of room.members){if(io.sockets.adapter.rooms.get('player:'+member.id)?.size)await run('INSERT INTO outcome_views(room,player,seen_at) VALUES(?,?,?) ON CONFLICT(room,player) DO NOTHING',room.id,member.id,clock.now());}
}

async function tick(room, now) {
  if (room.phase !== 'active') return;
  if (now >= room.endAt) return finish(room);
  if (now < room.startsAt || now < room.pauseUntil) return;
  await send(room);
}

let ticking=false;
setInterval(async() => {
  if(ticking)return; ticking=true;
  const now = clock.now();
  try { for (const [id,room] of rooms) {
    if ((room.finished && now-room.finished > 86400000) || (room.phase === 'lobby' && now-room.created > 86400000)) {
      rooms.delete(id);
      for (const p of room.members) if (memberships.get(p.id) === id) memberships.delete(p.id);
      await run('DELETE FROM live_rooms WHERE id=?',id);
    } else await tick(room, now);
  }} finally {ticking=false;}
}, 1000).unref();

async function leaveWaitingRoom(room, id) {
  const playerRoom = 'player:'+id;
  if (room?.phase !== 'lobby') return;
  if (room.members[0].id === id) {
    for (const member of room.members) {
      memberships.delete(member.id);
      io.to('player:'+member.id).emit('room',null);
    }
    io.in(room.id).socketsLeave(room.id);
    rooms.delete(room.id);
    await run('DELETE FROM live_rooms WHERE id=?',room.id);
    return;
  }
  room.members = room.members.filter(p => p.id !== id);
  for (const p of room.members) p.ready = false;
  memberships.delete(id);
  io.in(playerRoom).socketsLeave(room.id);
  io.to(playerRoom).emit('room',null);
  if (!room.members.length){rooms.delete(room.id);await run('DELETE FROM live_rooms WHERE id=?',room.id);}else await send(room);
}

async function dismissOutcome(room,id){
  if(room?.phase!=='outcome')return;
  room.dismissed ||= [];
  if(!room.dismissed.includes(id))room.dismissed.push(id);
  await run('INSERT INTO outcome_views(room,player,seen_at) VALUES(?,?,?) ON CONFLICT(room,player) DO NOTHING',room.id,id,clock.now());
  memberships.delete(id);
  const playerRoom='player:'+id;
  io.in(playerRoom).socketsLeave(room.id);
  io.to(playerRoom).emit('room',null);
  if(room.members.every(member=>room.dismissed.includes(member.id))){rooms.delete(room.id);await run('DELETE FROM live_rooms WHERE id=?',room.id);}
  else await saveRoom(room,true);
}

for(const row of await db.all('SELECT state FROM live_rooms')){
  try{const room=JSON.parse(row.state);if(room?.id&&room?.members){const changed=!/^[A-F0-9]{8}$/.test(room.code);if(changed)room.code=newRoomCode();await Promise.all(room.members.map(async member=>{delete member.exitAt;delete member.checkUntil;delete member.nextCheck;delete member.activity;member.equipped=JSON.parse((await query('SELECT equipped FROM players WHERE id=?',member.id))?.equipped||'{}');if(!room.dismissed?.includes(member.id))memberships.set(member.id,room.id);}));rooms.set(room.id,room);if(changed)await saveRoom(room,true);}}catch{/* Ignore corrupt room snapshots. */}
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
  await Promise.all([
    telegramIdPattern.test(id)?run(`INSERT INTO telegram_students(id,name,handle) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,handle=excluded.handle`,id,user.name,user.handle||null):Promise.resolve(),
    telegramIdPattern.test(id)?referralCode(id):Promise.resolve()
  ]);
  const playerRoom = 'player:'+id;
  await socket.join(playerRoom);
  const restriction = await accountRestriction(id);
  if (restriction) {
    socket.emit('banned',restriction.removed?removedMessage:bannedMessage);
    socket.disconnect(true);
    return;
  }
  const current = () => rooms.get(memberships.get(id));
  const previous = current();
  if (previous) {
    const alreadySeen=previous.phase==='outcome'&&(await query('SELECT 1 FROM outcome_views WHERE room=? AND player=?',previous.id,id)||clock.now()-Number(previous.finished||0)>60000);
    if(alreadySeen)await dismissOutcome(previous,id);
    else{
      socket.join(previous.id);
      await tick(previous,clock.now());
      await send(previous);
      if(previous.phase==='outcome')await run('INSERT INTO outcome_views(room,player,seen_at) VALUES(?,?,?) ON CONFLICT(room,player) DO NOTHING',previous.id,id,clock.now());
    }
  }
  const syncProfile=async()=>io.to(playerRoom).emit('profile',await profile(id));
  const initialProfile=await profile(id,false);
  socket.emit('hello',{user,profile:initialProfile,bot:BOT_USERNAME,shortName:APP_SHORT_NAME});
  const pendingInvite=await query('SELECT * FROM pending_direct_invites WHERE recipient=?',id);
  if(pendingInvite){
    const invitedRoom=rooms.get(pendingInvite.room);
    if(invitedRoom?.phase==='lobby'&&invitedRoom.members.length===1){
      socket.emit('directInvite',{code:invitedRoom.id,name:pendingInvite.sender,minutes:Number(pendingInvite.minutes)});
    }
    await run('DELETE FROM pending_direct_invites WHERE recipient=?',id);
  }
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
      await leaveWaitingRoom(rooms.get(memberships.get(student)),student);
    } else await run('DELETE FROM banned_students WHERE id=?',student);
    return {ok:true};
  });
  let nextInviteAt = 0;
  socket.on('prepareInvite', async (_payload, ack) => {
    if (typeof ack !== 'function') return;
    const telegramId = Number(id);
    if (!bot || !Number.isSafeInteger(telegramId) || telegramId <= 0) {
      return ack({ error:'أرسل الدعوة من داخل تطبيق تليجرام.' });
    }
    const room = current();
    if (room?.phase !== 'lobby' || room.members.length !== 1) {
      return ack({ error:'الدعوة متاحة عندما تكون الغرفة بانتظار شريك.' });
    }
    const url = roomInviteUrl({ bot:BOT_USERNAME, shortName:APP_SHORT_NAME, code:room.id });
    if (!url) return ack({ error:'تعذّر تجهيز الدعوة. تحقّق من اسم البوت في الاستضافة.' });
    if (clock.now() < nextInviteAt) return ack({ error:'انتظر قليلًا قبل إعادة المحاولة.' });
    nextInviteAt = clock.now()+10000;
    try {
      const prepared = await bot.telegram.callApi('savePreparedInlineMessage', {
        user_id:telegramId,
        allow_user_chats:true,
        result:{
          type:'article',
          id:room.id,
          title:'دعوة إلى ميثاق التركيز',
          input_message_content:{ message_text:'انضم إليّ في جلسة تركيز ثنائية لمدة '+room.minutes+' دقيقة.' },
          reply_markup:{ inline_keyboard:[[{ text:'انضمام', url }]] }
        }
      }, { signal:AbortSignal.timeout(8000) });
      if (current() !== room || room.phase !== 'lobby' || room.members.length !== 1) {
        return ack({ error:'تغيّرت حالة الغرفة. افتح غرفة جديدة لإرسال دعوة.' });
      }
      nextInviteAt = 0;
      ack({ messageId:prepared.id });
    } catch {
      ack({ error:'تعذّر تجهيز رسالة الدعوة من تليجرام. جرّب بعد قليل.' });
    }
  });
  action('claimReferral', async({code}) => {
    const normalized = typeof code==='string' ? code.trim().toUpperCase() : '';
    if (!/^REF-[A-F0-9]{10}$/.test(normalized)) fail('اكتب كود الدعوة الذي يبدأ بـ REF-.');
    const inviter = (await query('SELECT player FROM referral_codes WHERE code=?',normalized))?.player;
    if (!inviter || await isBanned(inviter)) fail('كود الدعوة غير متاح.');
    if (id===inviter) fail('استخدم كود صديقك.');
    const linked = await query('SELECT inviter FROM referrals WHERE invitee=?',id);
    if (linked) fail('يمكن لكل حساب تفعيل كود دعوة واحد فقط.');
    if (!await canRefer(id,inviter)) fail('أدخل كود الدعوة قبل إكمال جلستك الأولى.');
    const attached=await attachAndRewardReferral(id,inviter);
    if(attached==='daily-limit')fail('وصل هذا الكود إلى الحد اليومي: 3 استخدامات. جرّب غدًا.');
    if(attached!==true)fail('تعذر تفعيل كود الدعوة. حاول مرة أخرى.');
    await syncProfile();
    io.to('player:'+inviter).emit('profile',await profile(inviter));
  });
  action('refreshProfile', async() => {
    await syncProfile();
    if (current()) await send(current());
  });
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
    const room=current();const member=room?.members.find(entry=>entry.id===id);if(member)member.equipped={...equipped};
    await syncProfile();if(room)await send(room);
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
  async function enter(room, goal) {
    const old = current();
    if (old && old.phase !== 'outcome') fail('أكمل غرفتك الحالية أولًا.');
    if (old) io.in(playerRoom).socketsLeave(old.id);
    const equipped=JSON.parse((await query('SELECT equipped FROM players WHERE id=?',id))?.equipped||'{}');
    const tier=(await membership.planStatus(id)).tier;
    room.members.push({ id, name:user.name, photo:user.photo, goal, ready:false, activity:clock.now(),equipped,tier });
    memberships.set(id,room.id);
    io.in(playerRoom).socketsJoin(room.id);
    await send(room);
  }
  const goalText = (value) => {
    const goal = String(value || '').trim().slice(0,160);
    return goal || 'جلسة تركيز';
  };
  action('create', async({ minutes, goal, pact }) => {
    if (!validDuration(minutes)) fail('اختر مدة بين 5 و180 دقيقة بمضاعفات 5.');
    const roomId=randomUUID().replaceAll('-','');
    const room = { id:roomId, code:newRoomCode(), phase:'lobby', created:clock.now(),
      minutes, pact:String(pact || '').trim().slice(0,160), members:[] };
    rooms.set(room.id,room);
    await enter(room,goalText(goal));
  });
  action('join', async({ code, goal }) => {
    const normalized = typeof code==='string' ? code.trim().toUpperCase() : '';
    const room = rooms.get(normalized.toLowerCase()) || (/^[A-F0-9]{8}$/.test(normalized)
      ? [...rooms.values()].find(room=>room.code===normalized) : null);
    if(room?.members.some(member=>member.id===id)){
      memberships.set(id,room.id);io.in(playerRoom).socketsJoin(room.id);await send(room);return {own:true};
    }
    if (!room || room.phase !== 'lobby' || room.members.length >= 2) fail('الغرفة ممتلئة أو انتهت صلاحية الدعوة.');
    const inviter = room.members[0].id;
    await enter(room,goalText(goal));
    if(await attachAndRewardReferral(id,inviter)===true){await syncProfile();io.to('player:'+inviter).emit('profile',await profile(inviter));}
  });
  let nextDirectInvite = 0;
  action('directInvite', async({handle}) => {
    const room = current();
    if (room?.phase!=='lobby' || room.members.length!==1) fail('الدعوة متاحة عندما تكون الغرفة بانتظار شريك.');
    const target = typeof handle==='string' ? handle.trim().replace(/^@/,'').toLowerCase() : '';
    if (!/^[a-z0-9_]{5,32}$/.test(target)) fail('اكتب اسم مستخدم تليجرام.');
    const recipient=await query('SELECT id FROM telegram_students WHERE handle=?',target);
    if(!recipient)fail('هذا الحساب لم يفتح ميثاق من قبل. أرسل له الرابط أولًا.');
    if(recipient.id===id)fail('لا يمكنك دعوة حسابك نفسه.');
    const recipientRoom=rooms.get(memberships.get(recipient.id));
    if (recipientRoom && recipientRoom.phase!=='outcome') fail('شريكك موجود في غرفة أخرى.');
    if (clock.now() < nextDirectInvite) fail('انتظر قليلًا قبل إرسال دعوة أخرى.');
    nextDirectInvite = clock.now()+5000;
    const targetRoom='player:'+recipient.id;
    if(io.sockets.adapter.rooms.get(targetRoom)?.size){
      io.to(targetRoom).emit('directInvite',{code:room.id,name:user.name,minutes:room.minutes});
      await run('DELETE FROM pending_direct_invites WHERE recipient=?',recipient.id);
    }else{
      await run(`INSERT INTO pending_direct_invites(recipient,room,sender,minutes,created_at) VALUES(?,?,?,?,?) ON CONFLICT(recipient) DO UPDATE SET room=excluded.room,sender=excluded.sender,minutes=excluded.minutes,created_at=excluded.created_at`,recipient.id,room.id,user.name,room.minutes,clock.now());
    }
  });
  action('leaveLobby', () => leaveWaitingRoom(current(),id));
  action('dismissOutcome',()=>dismissOutcome(current(),id));
  action('outcomeBreak',async()=>{
    const room=current();
    if(room?.phase!=='outcome'||room.outcomeType!=='success')fail('الاستراحة غير متاحة الآن.');
    if(!room.breakUntil||room.breakUntil<=clock.now())room.breakUntil=clock.now()+sessionBreak(room.minutes)*minute;
    await saveRoom(room,true);await send(room);
  });
  action('ready', async() => {
    const room = current();
    if (room?.phase !== 'lobby') return;
    const p = room.members.find(p => p.id === id);
    const starting = room.members.length === 2 && room.members.every(m => m.id === id || m.ready);
    if (starting && room.members.some(member => !io.sockets.adapter.rooms.get('player:'+member.id)?.size)) {
      fail('بانتظار عودة شريكك للاتصال.');
    }
    p.ready = true;
    if (starting) {
      room.phase = 'active';
      room.startsAt = clock.now()+3000;
      room.endAt = room.startsAt+room.minutes*minute;
      const pairIds=room.members.map(member=>member.id).sort();
      await run('INSERT INTO room_pairs(room,first_player,second_player,started_at) VALUES(?,?,?,?) ON CONFLICT(room) DO NOTHING',room.id,pairIds[0],pairIds[1],clock.now());
    }
    await send(room);
  });
  async function active() {
    const room = current();
    if (room) await tick(room,clock.now());
    if (room?.phase !== 'active') fail('الجلسة غير نشطة.');
    return [room,room.members.find(p => p.id === id),room.members.find(p => p.id !== id)];
  }
  action('presence',()=>{});
  action('activity',()=>{});
  action('withdraw', async() => { const [room] = await active(); await finish(room,id); });
  action('signal', async({item}) => {
    const room = current();
    if (item === 'horn' && (room?.phase !== 'outcome' || !(await profile(id)).history.some(r=>r.room===room.id && r.status==='success'))) fail('بوق الفوز متاح بعد إتمام الجلسة.');
    const [,p,partner] = item === 'horn' ? [room, room.members.find(m=>m.id===id),room.members.find(m=>m.id!==id)] : await active();
    if (clock.now()-(p.lastSignal || 0)<10000) fail('انتظر قليلًا قبل إرسال تنبيه آخر.');
    if (['zap','coffee','horn'].includes(item)) await use(id,item);
    else fail('تفاعل غير صالح.');
    p.lastSignal=clock.now();
    io.to('player:'+partner.id).emit('signal',item);
    if(['zap','coffee','horn'].includes(item))io.to(room.id).emit('giftMoment',{item,from:p.name,to:partner.name});
    await saveRoom(room);await syncProfile();
  });
  action('requestPause', async() => {
    const [room] = await active();
    if (clock.now() < room.startsAt || (room.premiumPauseUsed && !(await profile(id)).inventory.pause) || room.pauseUntil > clock.now() || room.pauseRequest?.until > clock.now()) fail('الاستراحة غير متاحة الآن.');
    room.pauseRequest = { id, until:clock.now()+30000 };
    await send(room);
  });
  action('answerPause', async({accept}) => {
    const [room] = await active();
    const request = room.pauseRequest;
    if (!request || request.id === id || request.until < clock.now()) fail('انتهت صلاحية طلب الاستراحة.');
    if (accept === true) {
      if (!room.premiumPauseUsed) room.premiumPauseUsed = true;
      else await use(request.id,'pause');
      room.pauseUntil = clock.now()+3*minute;
      room.endAt += 3*minute;
      io.to('player:'+request.id).emit('profile',await profile(request.id));
    }
    room.pauseRequest = null;
    await send(room);
  });
  action('buy', async({item,quantity=1}) => {
    if (!Object.hasOwn(items,item) || item==='marathon') fail('العنصر غير موجود.');
    const [category,,cost] = items[item];
    const { points,inventory,cosmetics } = await profile(id);
    if ([1,2,4].includes(category)) fail('العنصر متاح مجانًا.');
    const total = cost*quantity;
    const stackable = category===0 || category===3;
    if (!Number.isSafeInteger(quantity) || quantity<1 || (!stackable && quantity!==1) || !Number.isSafeInteger(total)) fail('الكمية غير صالحة.');
    if (points < total) fail('رصيدك لا يكفي لهذا العنصر.');
    if (([1,4,5].includes(category) && inventory[item]) || (category === 2 && cosmetics[item])) fail('هذا العنصر موجود في مخزونك.');
    const nextCount = category===2 ? 1 : (inventory[item] || 0)+quantity;
    if (!Number.isSafeInteger(nextCount)) fail('الكمية غير صالحة.');
    inventory[item] = nextCount;
    await transaction(async() => {
      if (category === 2) await membership.grantCosmetic(id,item);
      await consumeTemporaryPoints(id,total);
      await run('UPDATE players SET points=points-?,inventory=? WHERE id=?',total,JSON.stringify(inventory),id);
    });
    await syncProfile();
  });
  action('equip', async({item}) => {
    if (!Object.hasOwn(items,item) || ![1,2,4,5].includes(items[item][0])) fail('العنصر غير متاح.');
    const { inventory,cosmetics } = await profile(id);
    const category = items[item][0];
    if (!([1,2,4].includes(category)) && !(category === 2 ? cosmetics[item] : inventory[item])) fail('العنصر غير متاح.');
    const equipped = JSON.parse((await query('SELECT equipped FROM players WHERE id=?',id)).equipped);
    const slot = category === 5 ? 'celebration' : category === 4 ? 'decoration' : category === 1 ? 'theme' : item === 'frame' ? 'frame' : 'title';
    if (equipped[slot]===item) equipped[slot]=null;
    else {
      if (category===2) delete equipped[slot==='title'?'frame':'title'];
      equipped[slot]=item;
    }
    await run('UPDATE players SET equipped=? WHERE id=?',JSON.stringify(equipped),id);
    const room=current();const member=room?.members.find(entry=>entry.id===id);if(member)member.equipped={...equipped};
    await syncProfile();
    if (current()) await send(current());
  });
  action('result', async({done}) => {
    const room = current();
    if (room?.phase !== 'outcome' || typeof done !== 'boolean') return;
    await run("UPDATE results SET goal_done=? WHERE room=? AND player=? AND status='success'",Number(done),room.id,id);
    await syncProfile();
  });
  action('protect', async({item}) => {
    if (!['shield','eraser'].includes(item)) fail('عنصر غير صالح.');
    const last = (await profile(id)).history[0];
    if (last?.status !== 'left' || (item === 'eraser' && last.forgiven)) fail('لا يوجد انسحاب حديث لمعالجته.');
    await transaction(async() => {
      if (item === 'shield' && (!last.old_streak || (await profile(id)).streak)) fail('لا توجد سلسلة لاستعادتها.');
      await use(id,item);
      if (item === 'shield') await run('UPDATE players SET streak=? WHERE id=?',last.old_streak,id);
      else await run('UPDATE results SET forgiven=1 WHERE room=? AND player=?',last.room,id);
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
    bot.start(ctx => ctx.reply('ابدأ جلسة تركيز ثنائية مع ميثاق التركيز.', Markup.inlineKeyboard([Markup.button.webApp('افتح ميثاق التركيز',PUBLIC_URL)])));
    bot.help(ctx => ctx.reply('افتح التطبيق عبر /start وأنشئ غرفة وشارك الدعوة مع شريكك.'));
  }
  bot.catch(error => { console.error('تعذّر معالجة تحديث تليجرام.',error.name); throw error; });
  bot.launch({allowedUpdates:['message']}).catch(() => console.error('تعذّر تشغيل بوت تليجرام. تحقّق من الاتصال وإعدادات البوت.'));
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async() => {
    try { bot.stop(signal); } catch { /* Polling has not started. */ }
    http.close();
    await db.close();
  });
}
