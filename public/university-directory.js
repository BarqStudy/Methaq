const entry = (id,title,subtitle) => ({id,title,subtitle});
export const UNIVERSITY_GROUPS_DATA = {
  subgroups: {
    title:'القروبات الفرعية', icon:'users',
    sections:[{entries:[
      ['housing','سكن الجامعة'],['postgraduate','دراسات العليا'],['sharurah','فرع شرورة'],
      ['scholarships','منح الداخلية'],['bridging','التجسير'],['paid-diploma','دبلوم المدفوع'],
      ['electronic-university','الجامعة الالكترونية'],['technical','مجموعة التقنية']
    ].map(([id,title])=>entry(id,title,'مجموعة'))}]
  },
  colleges: {
    title:'قروبات الكليات', icon:'graduation-cap',
    sections:[{entries:[
      ['computing','كلية علوم الحاسب ونظم المعلومات'],['dentistry','كلية الأسنان'],['medicine','كلية الطب'],
      ['pharmacy','كلية الصيدلة'],['nursing','كلية التمريض'],['engineering','كلية الهندسة'],
      ['medical-sciences','كلية العلوم الطبية'],['translation','كلية الترجمة'],['education','كلية التربية'],
      ['administration','كلية الإدارة'],['arts','كلية الآداب'],['applied','الكلية التطبيقية'],['sharia','كلية الشريعة']
    ].map(([id,title])=>entry(id,title,'مجموعة الكلية'))}]
  },
  tracks: {
    title:'قروبات المسارات', icon:'route', subtitle:'السنة المشتركة',
    sections:[
      ['computer','الحاسوبي','الحاسوبية','laptop'],
      ['engineering','الهندسي','الهندسية','drafting-compass'],
      ['health','الصحي','الصحية','stethoscope']
    ].map(([id,track,specialty,icon])=>({
      title:'المسار '+track, icon, entries:[
        entry('track-'+id+'-group','مجموعة التخصصات '+specialty,'مجموعة نقاش واستفسارات'),
        entry('track-'+id+'-channel','قناة المسار '+track,'قناة الملفات والإعلانات')
      ]
    }))
  }
};

export const UNIVERSITY_GROUP_IDS = new Set(Object.values(UNIVERSITY_GROUPS_DATA)
  .flatMap(category=>category.sections.flatMap(section=>section.entries.map(group=>group.id))));

export function normalizeGroupLink(value) {
  if (typeof value!=='string') return null;
  const link = value.trim();
  if (/^(?:https:\/\/)?t\.me\/(?:[A-Za-z][A-Za-z0-9_]{3,31}|(?:\+|joinchat\/)[A-Za-z0-9_-]+)\/?$/.test(link) && link.length<=250) {
    return (link.startsWith('https://')?link:'https://'+link).replace(/\/$/,'');
  }
  return null;
}
