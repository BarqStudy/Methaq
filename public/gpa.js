const gradePoints={
  5:[5,4.75,4.5,4,3.5,3,2.5,2,1],
  4:[4,3.75,3.5,3,2.5,2,1.5,1,0]
};
const grades=['A+','A','B+','B','C+','C','D+','D','F'];

function numericValue(input) {
  const value=input.value.trim()
    .replace(/[٠-٩]/g,digit=>'٠١٢٣٤٥٦٧٨٩'.indexOf(digit))
    .replace(/[۰-۹]/g,digit=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))
    .replace(/[٫,]/g,'.');
  if (!value) return null;
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)?Number(value):NaN;
}

function gradeOptions(scale) {
  return '<option value="">اختر التقدير</option>'+grades.map((grade,index)=>
    `<option value="${index}">${grade} · ${gradePoints[scale][index].toFixed(2)}</option>`).join('');
}

function courseRow(scale,icon) {
  return `<li class="gpa-course">
    <label class="field">الساعات<input data-gpa-hours inputmode="numeric" placeholder="3" maxlength="5" dir="ltr"></label>
    <label class="field">التقدير<select data-gpa-grade>${gradeOptions(scale)}</select></label>
    <button type="button" class="secondary gpa-remove" data-gpa-remove aria-label="إزالة المادة">${icon('minus')}</button>
  </li>`;
}

function result(id,label,scale) {
  return `<div class="gpa-result">
    <span>${label}</span>
    <output id="${id}" aria-label="${label}" dir="ltr">— / ${scale}</output>
    <p class="bodycopy" data-gpa-status></p>
  </div>`;
}

export function gpaPage(heading,icon) {
  return `<div class="inner stack gpa-page" data-gpa-calculator>
    ${heading('حساب المعدل')}
    <label class="field gpa-scale">سُلّم المعدل
      <select data-gpa-scale><option value="5">من 5</option><option value="4">من 4</option></select>
    </label>
    <section class="panel stack" aria-labelledby="gpa-semester-heading">
      <h2 id="gpa-semester-heading">المعدل الفصلي</h2>
      <ul class="gpa-courses" role="list" data-gpa-courses>${courseRow(5,icon)}</ul>
      <button type="button" class="secondary gpa-add" data-gpa-add>${icon('plus')} أضف مادة</button>
      ${result('gpa-semester-result','المعدل الفصلي',5)}
    </section>
    <section class="panel stack" aria-labelledby="gpa-cumulative-heading">
      <h2 id="gpa-cumulative-heading">المعدل التراكمي</h2>
      <p class="bodycopy">أدخل الساعات السابقة المحتسبة في المعدل، قبل الفصل الحالي.</p>
      <div class="gpa-fields">
        <label class="field">الساعات السابقة<input data-gpa-previous-hours inputmode="numeric" placeholder="0" maxlength="5" dir="ltr"></label>
        <label class="field">المعدل السابق<input data-gpa-previous-average inputmode="decimal" maxlength="8" dir="ltr"></label>
      </div>
      <label class="gpa-use-semester"><input type="checkbox" data-gpa-use-semester checked> استخدم المعدل الفصلي المحسوب أعلاه</label>
      <div class="gpa-fields" data-gpa-manual hidden>
        <label class="field">ساعات الفصل<input data-gpa-current-hours inputmode="numeric" maxlength="5" dir="ltr"></label>
        <label class="field">معدل الفصل<input data-gpa-current-average inputmode="decimal" maxlength="8" dir="ltr"></label>
      </div>
      ${result('gpa-cumulative-result','المعدل التراكمي بعد الفصل',5)}
    </section>
  </div>`;
}

function calculateSemester(calculator,scale) {
  let hours=0, points=0, incomplete=false;
  for (const row of calculator.querySelectorAll('.gpa-course')) {
    const credits=numericValue(row.querySelector('[data-gpa-hours]'));
    const grade=row.querySelector('[data-gpa-grade]').value;
    if (credits===null&&!grade) continue;
    if (credits!==null&&(!Number.isSafeInteger(credits)||credits<=0)) return {message:'أدخل عدد ساعات صحيحًا لكل مادة.'};
    if (credits===null||!grade) { incomplete=true; continue; }
    hours+=credits;
    points+=credits*gradePoints[scale][grade];
  }
  if (incomplete||!hours) return {message:'أدخل الساعات والتقدير لكل مادة لحساب المعدل.'};
  return {hours,points,average:points/hours,message:`الساعات المحتسبة: ${hours}`};
}

function calculateCumulative(calculator,scale,semester) {
  const read=name=>numericValue(calculator.querySelector(`[data-gpa-${name}]`));
  const previousHours=read('previous-hours');
  const previousAverage=read('previous-average');
  if (previousHours===null) return {message:'أدخل الساعات السابقة. اكتب 0 إذا كان هذا أول فصل.'};
  if (!Number.isSafeInteger(previousHours)||previousHours<0) return {message:'تحقق من عدد الساعات السابقة.'};
  if (previousHours&&!(previousAverage!==null&&previousAverage>=0&&previousAverage<=scale))
    return {message:`أدخل المعدل السابق من 0 إلى ${scale}.`};
  let {hours,points}=semester;
  if (!calculator.querySelector('[data-gpa-use-semester]').checked) {
    hours=read('current-hours');
    const average=read('current-average');
    if (!Number.isSafeInteger(hours)||hours<=0||!(average!==null&&average>=0&&average<=scale))
      return {message:`أدخل ساعات الفصل ومعدله من 0 إلى ${scale}.`};
    points=hours*average;
  }
  if (!hours) return {message:'أكمل حساب المعدل الفصلي أعلاه.'};
  const total=previousHours+hours;
  return {average:((previousHours?previousHours*previousAverage:0)+points)/total,message:`الساعات المحتسبة: ${total}`};
}

function updateResults(calculator) {
  const scale=Number(calculator.querySelector('[data-gpa-scale]').value);
  calculator.querySelector('[data-gpa-manual]').hidden=calculator.querySelector('[data-gpa-use-semester]').checked;
  const semester=calculateSemester(calculator,scale);
  const cumulative=calculateCumulative(calculator,scale,semester);
  for (const [name,calculation] of [['semester',semester],['cumulative',cumulative]]) {
    const output=calculator.querySelector('#gpa-'+name+'-result');
    const value=`${calculation.average?.toFixed(2)??'—'} / ${scale}`;
    if (output.textContent!==value) output.textContent=value;
    output.nextElementSibling.textContent=calculation.message;
  }
}

export function setupGpaCalculator(page,icon) {
  page.addEventListener('input',event=>{
    const calculator=event.target.closest('[data-gpa-calculator]');
    if (!calculator) return;
    if (event.target.matches('[data-gpa-scale]')) {
      calculator.querySelectorAll('[data-gpa-grade]').forEach(select=>{
        const grade=select.value;
        select.innerHTML=gradeOptions(Number(event.target.value));
        select.value=grade;
      });
    }
    updateResults(calculator);
  });
  page.addEventListener('click',event=>{
    const control=event.target.closest('[data-gpa-add],[data-gpa-remove]');
    if (!control) return;
    const calculator=control.closest('[data-gpa-calculator]');
    const courses=calculator.querySelector('[data-gpa-courses]');
    if (control.matches('[data-gpa-add]')) {
      const scale=Number(calculator.querySelector('[data-gpa-scale]').value);
      courses.insertAdjacentHTML('beforeend',courseRow(scale,icon));
      courses.lastElementChild.querySelector('input').focus();
    } else {
      const row=control.closest('.gpa-course');
      const next=row.nextElementSibling??row.previousElementSibling;
      row.remove();
      next?.querySelector('input').focus();
    }
    updateResults(calculator);
  });
}
