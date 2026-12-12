export const sections = ['الحماية والوقت','الألقاب والشارات','التفاعلات','الثيمات'];
export const sectionGroups = [0,2,3,4];
export const specialties = {
  medic: ['أخضر هادئ','leaf','#62a58e','#8aa5a5'],
  engineer: ['ذهبي دافئ','flame','#c89558','#a77762'],
  artist: ['بنفسجي غباري','gem','#9b83bd','#ad8fa9'],
  coder: ['أزرق ملكي','diamond','#6f91be','#788ba4'],
  pharmacy: ['أخضر زيتوني','sprout','#87975c','#b1a57a'],
  dentistry: ['أزرق فضي','shell','#91aeb7','#a3a9be'],
  nursing: ['وردي دافئ','sun','#c18779','#bfa08a'],
  law: ['بني نحاسي','circle','#b58561','#a29277'],
  business: ['رمادي مزرق','layers','#8293ae','#8a809d'],
  architecture: ['بني طيني','mountain','#b57e69','#c1a181'],
  education: ['بنفسجي فاتح','flower-2','#a092ba','#9aacc2'],
  psychology: ['وردي بنفسجي','moon','#ab7895','#9283a4'],
  chemistry: ['أزرق فيروزي','waves','#5f9da3','#7794ad'],
  languages: ['وردي غباري','flower','#b98b99','#b89e91'],
  accounting: ['أخضر غابي','trees','#7e9a76','#a1a68a'],
  eternal: ['ذهبي بنفسجي','sparkles','#c5a46c','#9a86b3']
};
export const items = {
  shield: [0,'درع الطوارئ',100,'shield','يحمي سلسلة التزامك عند الانسحاب أو انقطاع الاتصال.'],
  marathon: [0,'تذكرة الماراثون',120,'ticket','تفتح جلسة واحدة مدتها 120 دقيقة.'],
  pause: [0,'استراحة محارب',80,'coffee','استراحة 3 دقائق بموافقة شريكك.'],
  eraser: [0,'ممحاة الانسحاب',300,'eraser','تزيل انسحابًا واحدًا من حساب نسبة الالتزام.'],
  scholar: [2,'دافور الدفعة',100,'graduation-cap','لقب يظهر بجوار اسمك.'],
  owl: [2,'بومة الليل',180,'moon','لقب يظهر بجوار اسمك.'],
  steadfast: [2,'صامد للنهاية',260,'award','لقب يظهر بجوار اسمك.'],
  frame: [2,'الإطار الذهبي',350,'circle-user-round','إطار ذهبي لصورتك الشخصية.'],
  earlybird: [2,'طائر الفجر',120,'sunrise','لمن يبدأ يومه بميثاق وتركيز مبكر.'],
  focused: [2,'عين على الهدف',140,'target','لقب هادئ لمن يعرف وجهته.'],
  timekeeper: [2,'حارس الوقت',240,'clock-3','شارة تقدّر كل دقيقة تركيز.'],
  deepwork: [2,'عقل عميق',280,'brain-circuit','لجلسات العمل العميق بلا مشتتات.'],
  duo_leader: [2,'قائد الثنائي',300,'users-round','لمن يصنع شراكات تركيز ناجحة.'],
  honor_badge: [2,'وسام الميثاق',320,'badge-check','شارة التزام مميزة بجوار اسمك.'],
  focus_star: [2,'نجم التركيز',350,'star','لقب لامع للمنجزين باستمرار.'],
  elite: [2,'نخبة المنجزين',400,'trophy','وسام نادر لأصحاب الإنجاز العالي.'],
  diamond_mind: [2,'العقل الماسي',450,'diamond','شارة فاخرة للتركيز الاستثنائي.'],
  legend: [2,'أسطورة التركيز',550,'crown','أندر ألقاب ميثاق وأكثرها هيبة.'],
  zap: [3,'صعقة التركيز',30,'zap','إشارة اهتزاز إضافية خلال الجلسة.'],
  horn: [3,'بوق الفوز',120,'megaphone','احتفل مع شريكك بعد النجاح.'],
  coffee: [3,'كوب قهوة',40,'coffee','أرسل بطاقة قهوة لشريكك أثناء الجلسة.'],
  ...Object.fromEntries(Object.entries(specialties).map(([id,[name,icon]]) =>
    [id,[4,name,95,icon,'ألوان ثيم '+name+' على كامل المنصة.']]))
};

export const rewards = { achievement:45, steadfast:25, withdrawal:20 };
export const successReward = rewards.achievement;
export const specialOnly = new Set(['eternal']);
// 29 of the 36 visible products (about 80%) require an active membership.
export const premiumOnly = new Set(['eraser','owl','steadfast','frame','timekeeper','deepwork','duo_leader','honor_badge','focus_star','elite','diamond_mind','legend','horn',
  ...Object.keys(specialties)]);

export const glassRange = { min:12, max:46, defaultValue:24 };
export const defaultAppearance = { mode:'light', palette:'emerald', transparency:glassRange.defaultValue };

export const palettes = {
  emerald: { label:'زمردي', swatch:'#55dbae' },
  blue: { label:'أزرق', swatch:'#7cb9f7' },
  violet: { label:'بنفسجي', swatch:'#b59aff', premium:true },
  amber: { label:'كهرماني', swatch:'#f2b46f', premium:true },
  aurora: { label:'تدرّج الشفق', swatch:'linear-gradient(135deg,#8fe9cf,#9f9af9)', premium:true },
  custom: { label:'ألواني', premium:true },
  dusk: { label:'تدرّج الغروب', swatch:'linear-gradient(135deg,#ffc888,#df99d9)', premium:true },
  ocean: { label:'محيط زجاجي', swatch:'linear-gradient(135deg,#9bf3e3,#7bafff)', premium:true },
  rose: { label:'ورد زجاجي', swatch:'linear-gradient(135deg,#ffc2d7,#ceadff)', premium:true }
};

export const storeArt = {
  shield:'#65dfba', marathon:'#ffbb78', pause:'#e9a1cb', eraser:'#ac9cf6',
  scholar:'#a6a5ff', owl:'#b5a1eb', steadfast:'#f9bf70', frame:'#f8d080',earlybird:'#f4b96d',focused:'#6fc9b0',timekeeper:'#75a9e8',deepwork:'#9a8ce8',duo_leader:'#65c9c0',honor_badge:'#e1ad62',focus_star:'#e8ca62',elite:'#db9b58',diamond_mind:'#72c8df',legend:'#d9a15c',
  zap:'#f6dc65', horn:'#ef91b9', coffee:'#dfae8d',
  ...Object.fromEntries(Object.entries(specialties).map(([id,[,,color]])=>[id,color]))
};

export const plans = {
  pro: { title:'برو', duration:'30 يومًا', icon:'crown', color:'#b8a0ff' },
  special: { title:'سبيشل', duration:'مدى الحياة', icon:'gem', color:'#f4c57c' }
};

export const durations = [5,25,50,90,120,180];
export const referralPoints = 100;

export const breakMinutes = {25:5, 50:10, 90:12, 120:15, 180:20};

export const noteIcons = {
  'notebook-pen':'ملاحظة',
  'book-open':'مذاكرة',
  'calendar-days':'موعد',
  'lightbulb':'فكرة',
  'bookmark':'مرجع',
  'star':'مهم',
  'target':'هدف',
  'list-checks':'مهمة'
};
