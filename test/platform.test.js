import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { io } from 'socket.io-client';
import { Telegram } from 'telegraf';

test('runs appointments, admin changes, custom appearance, and solo focus sessions', {timeout:8000}, async (t) => {
  process.env.BOT_TOKEN = 'fixture:token';
  process.env.BOT_USERNAME = 'MethaqTestBot';
  process.env.APP_SHORT_NAME = '';
  process.env.DATABASE_PATH = ':memory:';
  process.env.PORT = '0';
  process.env.RUN_BOT = '0';
  process.env.ADMIN_TELEGRAM_IDS = '"١٠١، ٩٩٩"';
  const api = t.mock.method(Telegram.prototype,'callApi',async () => ({id:'prepared-test-message'}));
  const {http,clock,notifyDueAppointments} = await import('../server.js');
  if (!http.listening) await once(http,'listening');
  const sockets = [];
  t.after(() => { sockets.forEach(socket=>socket.disconnect()); http.close(); });

  async function connect(id, event='hello') {
    const params = new URLSearchParams({
      auth_date:String(Math.floor(Date.now()/1000)),
      user:JSON.stringify({id,first_name:'طالب',username:'student_'+id})
    });
    const key = createHmac('sha256','WebAppData').update(process.env.BOT_TOKEN).digest();
    params.set('hash',createHmac('sha256',key).update([...params].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));
    const socket = io('http://localhost:'+http.address().port,{auth:{initData:params.toString()}});
    sockets.push(socket);
    await once(socket,event);
    return socket;
  }
  const [host,parallelHost] = await Promise.all([connect(101),connect(101)]);
  parallelHost.disconnect();
  const recipient = await connect(102);
  const command = (socket,event,payload={}) => socket.timeout(2000).emitWithAck(event,payload);
  const {appointments:examples} = await command(host,'appointmentsList');
  assert.equal(examples.length,1);
  const [example] = examples;
  assert.equal(example.is_example,1);
  assert.ok(Number(example.due_at)>Date.now());
  const {notes:examplesNotes} = await command(host,'textNotesList');
  assert.equal(examplesNotes.length,2);
  assert.deepEqual(examplesNotes.map(note=>note.done),[0,1]);
  const savedClock = clock.now;
  try {
    clock.now = () => Number(example.due_at)+1000;
    await notifyDueAppointments();
    assert.equal(api.mock.calls.some(call=>call.arguments[0]==='sendMessage'),false);
    assert.ok((await command(host,'appointmentReminder',{appointment:example.id,choice:'start'})).error);
  } finally { clock.now=savedClock; }
  assert.equal((await command(host,'appointmentDelete',{appointment:example.id})).ok,true);
  for (const note of examplesNotes) {
    assert.equal((await command(host,'textNoteDelete',{note:note.id})).ok,true);
  }
  const returning = await connect(101);
  assert.deepEqual((await command(returning,'appointmentsList')).appointments,[]);
  assert.deepEqual((await command(returning,'textNotesList')).notes,[]);
  returning.disconnect();
  assert.ok((await command(recipient,'adminList')).error);
  const hostProfile = once(host,'profile');
  await command(host,'refreshProfile');
  const [hostDetails] = await hostProfile;
  assert.equal(hostDetails.adminAccess,'enabled');
  const savedAppointment=await command(host,'appointmentAdd',{title:'اختبار الأحياء',details:'الفصل الثاني',dueAt:Date.now()-1000});
  assert.equal((await command(host,'appointmentsList')).appointments[0].title,'اختبار الأحياء');
  await notifyDueAppointments();
  assert.ok(api.mock.calls.some(call=>call.arguments[0]==='sendMessage'&&String(call.arguments[1].chat_id)==='101'));
  assert.deepEqual(await command(host,'appointmentToggle',{appointment:savedAppointment.appointment.id}),{ok:true,completed:1});
  assert.deepEqual(await command(host,'appointmentDelete',{appointment:savedAppointment.appointment.id}),{ok:true});
  assert.equal((await command(host,'appointmentsList')).appointments.length,0);
  const past=await command(host,'appointmentAdd',{title:'موعد انتهى',dueAt:Date.now()-1000});
  const upcoming=await command(host,'appointmentAdd',{title:'موعد قادم',dueAt:Date.now()+86400000});
  const completed=await command(host,'appointmentAdd',{title:'موعد منجز مبكرًا',dueAt:Date.now()+86400000});
  const peerPast=await command(recipient,'appointmentAdd',{title:'موعد لطالب آخر',dueAt:Date.now()-1000});
  await command(host,'appointmentToggle',{appointment:completed.appointment.id});
  const cleanup=await command(host,'appointmentsDeleteEnded');
  assert.deepEqual(new Set(cleanup.deleted),new Set([past.appointment.id,completed.appointment.id]));
  assert.deepEqual((await command(host,'appointmentsList')).appointments.map(item=>item.id),[upcoming.appointment.id]);
  assert.ok((await command(recipient,'appointmentsList')).appointments.some(item=>item.id===peerPast.appointment.id));
  assert.deepEqual((await command(host,'appointmentsDeleteEnded')).deleted,[]);
  await command(recipient,'appointmentDelete',{appointment:peerPast.appointment.id});
  const students = await command(host,'adminList',{search:'@student_102'});
  assert.equal(students.students[0].id,'102');
  assert.equal('points' in students.students[0],false);
  assert.ok((await command(recipient,'adminSetRole',{student:'102',enabled:true})).error);
  const custom = once(recipient,'profile');
  const colors = {fill:'gradient',first:'#4a60af',second:'#da83a0'};
  assert.deepEqual(await command(recipient,'customPalette',colors),{ok:true});
  assert.deepEqual((await custom)[0].appearance.custom,colors);
  assert.deepEqual(await command(recipient,'equip',{item:'medic'}),{ok:true});
  const allAcademic=async()=>{
    const response=await fetch('http://127.0.0.1:'+http.address().port+'/api/academic-calendars');
    assert.equal(response.status,200);
    return response.json();
  };
  const original=await allAcademic();
  const najran=original.calendars.find(item=>item.id==='najran');
  const officialTerm=original.terms.find(item=>item.calendar_id===najran.id);
  assert.ok(original.events.some(item=>item.term_id===officialTerm.id));
  const officialEvent={kind:'event',term:officialTerm.id,name:'اختبار إضافي',start:'2027-01-09',end:'',category:'exam',tags:[]};
  assert.equal((await command(host,'adminAddAcademicEntry',officialEvent)).ok,true);
  assert.ok((await allAcademic()).events.some(item=>item.title===officialEvent.name&&item.term_id===officialTerm.id));
  const dateIn=days=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
  const source={...officialEvent,name:'تسليم من التقويم',start:dateIn(10),end:dateIn(12)};
  assert.equal((await command(host,'adminAddAcademicEntry',source)).ok,true);
  const importSource=(await allAcademic()).events.find(item=>item.title===source.name);
  const selection={event:importSource.id,date:source.end,time:'13:30',lead:1440};
  assert.ok((await command(recipient,'appointmentImportAcademic',{...selection,date:dateIn(11)})).error);
  assert.ok((await command(recipient,'appointmentImportAcademic',{...selection,lead:30})).error);
  const copies=await Promise.all([
    command(recipient,'appointmentImportAcademic',selection),
    command(recipient,'appointmentImportAcademic',selection)
  ]);
  const imported=copies[0].appointment;
  assert.equal(imported.id,copies[1].appointment.id);
  assert.equal(Number(imported.due_at),Date.parse(source.end+'T13:30:00+03:00'));
  assert.equal(Number(imported.reminder_at),Number(imported.due_at)-86400000);
  assert.equal(imported.academic_event_id,importSource.id);
  assert.equal((await command(recipient,'appointmentsList')).appointments.filter(item=>item.academic_event_id===importSource.id).length,1);
  assert.ok((await command(host,'appointmentsList')).appointments.every(item=>item.academic_event_id!==importSource.id));
  const importedNotifications=()=>api.mock.calls.filter(call=>call.arguments[0]==='sendMessage'&&call.arguments[1].text?.includes(source.name));
  try {
    clock.now=()=>Number(imported.reminder_at)-1;
    await notifyDueAppointments();
    assert.equal(importedNotifications().length,0);
    clock.now=()=>Number(imported.reminder_at);
    await notifyDueAppointments();
    await notifyDueAppointments();
    assert.equal(importedNotifications().length,1);
    assert.match(importedNotifications()[0].arguments[1].text,/تذكير بموعد قادم/);
    assert.equal((await command(recipient,'appointmentReminder',{appointment:imported.id,choice:'start'})).ok,true);
  } finally { clock.now=savedClock; }
  assert.equal((await command(recipient,'appointmentDelete',{appointment:imported.id})).ok,true);
  assert.equal((await command(recipient,'appointmentImportAcademic',selection)).ok,true);
  const edit={kind:'editCalendar',editCalendar:najran.id,name:'تقويم نجران المحدّث',subtitle:'1448 هـ'};
  assert.ok((await command(recipient,'adminAddAcademicEntry',edit)).error);
  assert.equal((await command(host,'adminAddAcademicEntry',edit)).ok,true);
  assert.equal((await allAcademic()).calendars.find(item=>item.id===najran.id).name,edit.name);
  const firstNote=await command(host,'textNoteSave',{body:'ملاحظة للحذف'});
  const secondNote=await command(host,'textNoteSave',{body:'ملاحظة تبقى'});
  assert.ok((await command(recipient,'textNoteDelete',{note:firstNote.note.id})).error);
  assert.equal((await command(host,'textNoteDelete',{note:firstNote.note.id})).ok,true);
  assert.deepEqual((await command(host,'textNotesList')).notes.map(note=>note.id),[secondNote.note.id]);
  const academic=async()=>{
    const data=await allAcademic();
    const calendars=data.calendars.filter(item=>item.id!==najran.id);
    const terms=data.terms.filter(item=>item.calendar_id!==najran.id);
    return {...data,calendars,terms,events:data.events.filter(item=>terms.some(term=>term.id===item.term_id))};
  };
  const calendarEntry={kind:'calendar',name:'تقويم الاختبارات',subtitle:'1448 هـ'};
  assert.ok((await command(recipient,'adminAddAcademicEntry',calendarEntry)).error);
  assert.equal((await command(host,'adminAddAcademicEntry',calendarEntry)).ok,true);
  const [calendar]=(await academic()).calendars;
  assert.equal((await command(host,'adminAddAcademicEntry',{kind:'term',calendar:calendar.id,name:'الفصل الثاني'})).ok,true);
  assert.equal((await command(host,'adminAddAcademicEntry',{kind:'tag',name:'إجازة'})).ok,true);
  assert.equal((await command(host,'adminAddAcademicEntry',{kind:'category',name:'أنشطة'})).ok,true);
  const {terms:[term],labels}=await academic();
  const category=labels.find(label=>label.kind==='category').id;
  const tags=[labels.find(label=>label.kind==='tag').id];
  const eventEntry={kind:'event',name:'إجازة الفصل',term:term.id,start:'2027-01-10',end:'2027-01-12',category,tags};
  assert.ok((await command(host,'adminAddAcademicEntry',{...eventEntry,start:'2027-02-30'})).error);
  assert.ok((await command(host,'adminAddAcademicEntry',{...eventEntry,tags:[category]})).error);
  assert.equal((await command(host,'adminAddAcademicEntry',eventEntry)).ok,true);
  const [academicEvent]=(await academic()).events;
  assert.equal(academicEvent.term_id,term.id);
  assert.equal(academicEvent.category,category);
  assert.deepEqual(academicEvent.tags,tags);
  const combined={...eventEntry,name:'موعد بوسوم فورية',tags:[],tagNames:'إجازة، تسجيل، تسجيل'};
  assert.ok((await command(host,'adminAddAcademicEntry',{...combined,start:'2027-02-30'})).error);
  assert.ok(!(await academic()).labels.some(label=>label.name==='تسجيل'));
  assert.equal((await command(host,'adminAddAcademicEntry',combined)).ok,true);
  const savedAcademic=await academic();
  const newTags=savedAcademic.labels.filter(label=>label.name==='تسجيل');
  assert.equal(newTags.length,1);
  assert.deepEqual(savedAcademic.events.find(item=>item.title===combined.name).tags,[tags[0],newTags[0].id]);

  const removeAcademic=(kind,entry)=>command(host,'adminDeleteAcademicEntry',{kind,entry});
  assert.ok((await command(recipient,'adminDeleteAcademicEntry',{kind:'calendar',entry:calendar.id})).error);
  assert.equal((await command(host,'adminAddAcademicEntry',{kind:'eventTag',eventId:academicEvent.id,name:'تسجيل'})).ok,true);
  assert.ok((await academic()).events.find(item=>item.id===academicEvent.id).tags.includes(newTags[0].id));
  assert.equal((await command(host,'adminDeleteAcademicEntry',{kind:'eventTag',eventId:academicEvent.id,entry:newTags[0].id})).ok,true);
  const afterUnlink=await academic();
  assert.ok(!afterUnlink.events.find(item=>item.id===academicEvent.id).tags.includes(newTags[0].id));
  assert.ok(afterUnlink.labels.some(item=>item.id===newTags[0].id));
  assert.equal((await removeAcademic('tag',newTags[0].id)).ok,true);
  assert.equal((await removeAcademic('category',category)).ok,true);
  const unlinked=await academic();
  assert.ok(unlinked.events.every(item=>item.category===null&&!item.tags.includes(newTags[0].id)));
  assert.equal((await removeAcademic('event',academicEvent.id)).ok,true);
  assert.equal((await academic()).events.length,1);
  assert.equal((await removeAcademic('term',term.id)).ok,true);
  assert.equal((await academic()).events.length,0);
  assert.equal((await command(host,'adminAddAcademicEntry',{kind:'term',calendar:calendar.id,name:'فصل للحذف'})).ok,true);
  const cascadeTerm=(await academic()).terms[0];
  assert.equal((await command(host,'adminAddAcademicEntry',{...eventEntry,term:cascadeTerm.id,category:''})).ok,true);
  assert.equal((await removeAcademic('calendar',calendar.id)).ok,true);
  const deletedCalendar=await academic();
  assert.equal(deletedCalendar.calendars.length,0);
  assert.equal(deletedCalendar.terms.length,0);
  assert.equal(deletedCalendar.events.length,0);
  const directoryLinks = async()=> {
    const response = await fetch('http://127.0.0.1:'+http.address().port+'/api/university-group-links');
    assert.equal(response.status,200);
    return response.json();
  };
  const group = 'track-computer-channel';
  assert.ok((await command(recipient,'adminSaveGroupLink',{group,url:'t.me/study_channel'})).error);
  assert.ok((await command(host,'adminSaveGroupLink',{group,url:'https://t.me.example.com/study_channel'})).error);
  assert.ok((await command(host,'adminSaveGroupLink',{group:'unknown',url:'t.me/study_channel'})).error);
  const linkChanged = once(recipient,'universityGroupLinkChanged');
  assert.deepEqual(await command(host,'adminSaveGroupLink',{group,url:'t.me/study_channel'}),{ok:true});
  assert.deepEqual((await linkChanged)[0],{group,url:'https://t.me/study_channel'});
  assert.deepEqual(await directoryLinks(),{[group]:'https://t.me/study_channel'});
  assert.deepEqual(await command(host,'adminSaveGroupLink',{group,url:'https://t.me/+Study_Invite-7'}),{ok:true});
  assert.deepEqual(await directoryLinks(),{[group]:'https://t.me/+Study_Invite-7'});
  assert.deepEqual(await command(host,'adminSaveGroupLink',{group,url:''}),{ok:true});
  assert.deepEqual(await directoryLinks(),{});
  const newGroup={title:'قروب الاختبارات',category:'colleges',url:'t.me/exams_group'};
  assert.ok((await command(recipient,'adminAddUniversityGroup',newGroup)).error);
  assert.ok((await command(host,'adminAddUniversityGroup',{...newGroup,category:'invalid'})).error);
  assert.deepEqual(await command(host,'adminAddUniversityGroup',newGroup),{ok:true});
  assert.deepEqual(await command(host,'adminAddUniversityGroup',{...newGroup,title:'قروب مستقل',category:''}),{ok:true});
  const groupResponse=await fetch('http://127.0.0.1:'+http.address().port+'/api/university-groups');
  assert.equal(groupResponse.status,200);
  const customGroups=await groupResponse.json();
  assert.deepEqual(customGroups.map(item=>item.category).sort(),['','colleges']);
  assert.deepEqual(Object.values(await directoryLinks()),['https://t.me/exams_group','https://t.me/exams_group']);

  const promoted = once(recipient,'profile');
  assert.deepEqual(await command(host,'adminSetRole',{student:'102',enabled:true}),{ok:true});
  assert.equal((await promoted)[0].adminRole,'admin');
  assert.equal((await command(recipient,'adminList',{search:'102'})).students[0].role,'admin');
  assert.deepEqual(await command(recipient,'adminSaveGroupLink',{group,url:'t.me/study_channel'}),{ok:true});
  assert.ok((await command(recipient,'adminSetRole',{student:'103',enabled:true})).error);
  assert.ok((await command(host,'adminBan',{student:'102',banned:true})).error);
  assert.ok((await command(host,'adminSetRole',{student:'101',enabled:false})).error);
  const demoted = once(recipient,'profile');
  assert.deepEqual(await command(host,'adminSetRole',{student:'102',enabled:false}),{ok:true});
  assert.equal((await demoted)[0].admin,false);
  assert.ok((await command(recipient,'adminList')).error);
  const focusAppointment=await command(host,'appointmentAdd',{title:'مذاكرة الأحياء',dueAt:Date.now()+86400000});
  const focusProfile=once(host,'profile');
  assert.deepEqual(await command(host,'recordFocusSession',{
    sessionId:'solo-session-1',minutes:25,subjectName:'الأحياء',chapter:2,
    appointmentId:focusAppointment.appointment.id,completedAt:Date.now()
  }),{ok:true});
  const [focusDetails]=await focusProfile;
  assert.equal(focusDetails.minutes,25);
  assert.equal(focusDetails.completed,1);
  assert.equal(focusDetails.weekly.reduce((sum,day)=>sum+day.minutes,0),25);
  assert.equal(focusDetails.focusSessions[0].subjectName,'الأحياء');
  assert.equal('points' in focusDetails,false);
  assert.equal((await command(host,'appointmentsList')).appointments.find(item=>item.id===focusAppointment.appointment.id).completed,1);
  assert.deepEqual(await command(host,'recordFocusSession',{
    sessionId:'solo-session-1',minutes:25,subjectName:'الأحياء',chapter:2,completedAt:Date.now()
  }),{ok:true});
  const idempotentProfile=once(host,'profile');
  await command(host,'refreshProfile');
  assert.equal((await idempotentProfile)[0].completed,1);
  assert.ok((await command(host,'recordFocusSession',{sessionId:'bad',minutes:7})).error);

  const banned = once(recipient,'banned');
  assert.deepEqual(await command(host,'adminBan',{student:'102',banned:true}),{ok:true});
  assert.match((await banned)[0],/حُظر/);
  const rejected = await connect(102,'connect_error');
  assert.equal(rejected.connected,false);
  assert.ok((await command(host,'adminUnban',{account:'@unknown_student'})).error);
  assert.deepEqual(await command(host,'adminUnban',{account:'@Student_102'}),{ok:true,restored:false});
  assert.deepEqual(await command(host,'adminBan',{student:'102',banned:true}),{ok:true});
  assert.deepEqual(await command(host,'adminUnban',{account:'١٠٢'}),{ok:true,restored:false});
  const restored = await connect(102);
  assert.equal(restored.connected,true);
  const removed = once(restored,'banned');
  assert.deepEqual(await command(host,'adminBan',{student:'102',banned:true,removed:true}),{ok:true});
  assert.match((await removed)[0],/أُزيل/);
  assert.equal((await connect(102,'connect_error')).connected,false);
  assert.equal((await command(host,'adminList',{search:'@student_102'})).students.length,0);
  assert.equal((await command(host,'adminList',{search:'102'})).students[0].removed,true);
  assert.deepEqual(await command(host,'adminUnban',{account:'@student_102'}),{ok:true,restored:true});
  assert.equal((await connect(102)).connected,true);

});
