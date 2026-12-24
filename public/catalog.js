export const specialties = {
  medic: ['زمرد','leaf','#62a58e','#8aa5a5'],
  engineer: ['ذهب','flame','#c89558','#a77762'],
  artist: ['بنفسج','gem','#9b83bd','#ad8fa9'],
  coder: ['بحر','diamond','#6f91be','#788ba4'],
  dentistry: ['فضة','shell','#91aeb7','#a3a9be'],
  nursing: ['ورد','sun','#c18779','#bd8ea4'],
  law: ['نحاس','circle','#a66f5e','#916f64'],
  business: ['فحم','layers','#787b89','#8a809d'],
  chemistry: ['فيروز','waves','#5f9da3','#7794ad']
};
export const glassRange = { min:12, max:46, defaultValue:24 };
export const defaultAppearance = { mode:'dark', palette:'obsidian', transparency:glassRange.defaultValue };

export const palettes = {
  obsidian: { label:'أسود', swatch:'#101011' },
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

export const plans = {
  pro: { title:'برو', duration:'30 يومًا', icon:'crown', color:'#b8a0ff' },
  special: { title:'سبيشل', duration:'مدى الحياة', icon:'gem', color:'#f4c57c' }
};

export const durations = [5,25,50,90,120,180];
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
