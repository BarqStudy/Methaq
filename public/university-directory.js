// Fill each url with the verified https://t.me/… link when available.
const entry = (title,subtitle) => ({title,subtitle,url:null});
export const UNIVERSITY_GROUPS_DATA = {
  subgroups: {
    title:'القروبات الفرعية', icon:'users',
    sections:[{entries:['سكن الجامعة','دراسات العليا','فرع شرورة','منح الداخلية','التجسير','دبلوم المدفوع','الجامعة الالكترونية','مجموعة التقنية'].map(title=>entry(title,'مجموعة'))}]
  },
  colleges: {
    title:'قروبات الكليات', icon:'graduation-cap',
    sections:[{entries:['كلية علوم الحاسب ونظم المعلومات','كلية الأسنان','كلية الطب','كلية الصيدلة','كلية التمريض','كلية الهندسة','كلية العلوم الطبية','كلية الترجمة','كلية التربية','كلية الإدارة','كلية الآداب','الكلية التطبيقية','كلية الشريعة'].map(title=>entry(title,'مجموعة الكلية'))}]
  },
  tracks: {
    title:'قروبات المسارات', icon:'route', subtitle:'السنة المشتركة',
    sections:[['الحاسوبي','الحاسوبية','laptop'],['الهندسي','الهندسية','drafting-compass'],['الصحي','الصحية','stethoscope']].map(([track,specialty,icon])=>({
      title:'المسار '+track, icon, entries:[
        entry('مجموعة التخصصات '+specialty,'مجموعة نقاش واستفسارات'),
        entry('قناة المسار '+track,'قناة الملفات والإعلانات')
      ]
    }))
  }
};
