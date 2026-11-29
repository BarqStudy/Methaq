export const colleges = [
  {name:'كلية الهندسة', icon:'drafting-compass', majors:['الهندسة الميكانيكية','الهندسة الكهربائية']},
  {name:'كلية علوم الحاسب ونظم المعلومات', icon:'laptop', majors:['علوم الحاسب','نظم المعلومات']},
  {name:'كلية الطب', icon:'stethoscope', majors:['الطب والجراحة']},
  {name:'كلية العلوم', icon:'flask-conical', majors:['الكيمياء','الرياضيات']}
];

// Add only verified Telegram links in the url field.
export const groups = colleges.flatMap(({majors,icon},college)=>majors.map(title=>({
  college,icon,title,subtitle:'قناة الدفعة والمقررات',url:null
})));
