// Replace sample faculty with verified public university listings.
export const colleges = [
  {name:'كلية الهندسة', icon:'drafting-compass', majors:['الهندسة الميكانيكية','الهندسة الكهربائية']},
  {name:'كلية علوم الحاسب ونظم المعلومات', icon:'laptop', majors:['علوم الحاسب','نظم المعلومات']},
  {name:'كلية الطب', icon:'stethoscope', majors:['الطب والجراحة']},
  {name:'كلية العلوم', icon:'flask-conical', majors:['الكيمياء','الرياضيات']}
];

export const faculty = [
  {id:'sample-me', college:0, major:0, name:'د. ناصر أحمد', rank:'أستاذ مشارك', position:'عضو هيئة تدريس', email:'mechanical@example.com', sample:true},
  {id:'sample-ee', college:0, major:1, name:'د. سارة علي', rank:'أستاذ مساعد', position:'عضو هيئة تدريس', email:'electrical@example.com', sample:true},
  {id:'sample-cs', college:1, major:0, name:'د. ريم خالد', rank:'محاضر', position:'عضو هيئة تدريس', email:'computing@example.com', sample:true},
  {id:'sample-med', college:2, major:0, name:'د. أحمد سالم', rank:'أستاذ مساعد', position:'عضو هيئة تدريس', email:'medicine@example.com', sample:true}
];

// Add only verified Telegram links in the url field.
export const groups = colleges.flatMap(({majors,icon},college)=>majors.map(title=>({
  college,icon,title,subtitle:'قناة الدفعة والمقررات',url:null
})));
