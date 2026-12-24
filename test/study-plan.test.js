import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDaysKey, applySessionCompletion, dueReviews, examPlan, nextFinalExam,
  quietProgress, requiredCourseGrade, reviewSchedule, todayPlan
} from '../public/study-plan.js';

const subjects = [
  { id: 'bio', name: 'الأحياء', chapters: [1, 2, 3, 4], checked: [1], reviews: [] },
  { id: 'math', name: 'الرياضيات', chapters: [1, 2], checked: [], reviews: [] }
];

test('schedules spaced reviews after 1, 3, and 7 days', () => {
  assert.deepEqual(reviewSchedule(2, '2026-12-24').map(review => review.due),
    ['2026-12-25', '2026-12-27', '2026-12-31']);
  assert.equal(addDaysKey('2026-12-31', 1), '2027-01-01');
});

test('finishing a linked chapter session checks it and schedules reviews once', () => {
  const link = { kind: 'chapter', subjectId: 'bio', subjectName: 'الأحياء', chapter: 2 };
  const once = applySessionCompletion({ subjects, link, completedDayKey: '2026-12-24' });
  assert.deepEqual(once.subjects[0].checked, [1, 2]);
  assert.equal(once.subjects[0].reviews.length, 3);
  const twice = applySessionCompletion({ subjects: once.subjects, link, completedDayKey: '2026-12-24' });
  assert.equal(twice.subjects[0].reviews.length, 3);
  assert.deepEqual(subjects[0].checked, [1], 'inputs are not mutated');
});

test('finishing a review session marks only that stage done', () => {
  const withReviews = applySessionCompletion({
    subjects,
    link: { kind: 'chapter', subjectId: 'bio', chapter: 2 },
    completedDayKey: '2026-12-24'
  }).subjects;
  const reviewed = applySessionCompletion({
    subjects: withReviews,
    link: { kind: 'review', subjectId: 'bio', chapter: 2, stage: 0 },
    completedDayKey: '2026-12-25'
  }).subjects;
  assert.deepEqual(reviewed[0].reviews.map(review => review.done), [true, false, false]);
  assert.equal(dueReviews(reviewed, '2026-12-27').length, 1);
});

test('finishing a linked task session completes the appointment', () => {
  const appointments = [{ id: 'a1', title: 'واجب', completed: 0 }, { id: 'a2', title: 'آخر', completed: 0 }];
  const result = applySessionCompletion({
    appointments, link: { kind: 'appointment', id: 'a1' }, completedDayKey: '2026-12-24'
  });
  assert.deepEqual(result.appointments.map(item => item.completed), [1, 0]);
});

test('exam plan spreads remaining chapters over days before the final', () => {
  const plan = examPlan({ subjects, examDayKey: '2026-12-27', todayKey: '2026-12-24', sessionMinutes: 25 });
  assert.equal(plan.totalRemaining, 5);
  assert.equal(plan.daysLeft, 3);
  assert.equal(plan.perDay, 2);
  assert.equal(plan.today.length, 2);
  assert.equal(plan.suggestedMinutes, 50);
  assert.equal(plan.days.flatMap(day => day.chapters).length, 5);
  assert.equal(examPlan({ subjects, examDayKey: '2026-12-20', todayKey: '2026-12-24' }), null);
});

test('today plan picks overdue task, nearest academic event, and due review first', () => {
  const now = Date.parse('2026-12-24T10:00:00+03:00');
  const plan = todayPlan({
    appointments: [
      { id: 'later', title: 'قادم', due_at: now + 86400000, completed: 0 },
      { id: 'overdue', title: 'متأخر', due_at: now - 3600000, completed: 0 },
      { id: 'done', title: 'منجز', due_at: now - 7200000, completed: 1 }
    ],
    academicEvents: [
      { id: 'e2', title: 'الاختبارات النهائية', start_date: '2027-01-10', category: 'exam' },
      { id: 'e1', title: 'آخر موعد للاعتذار', start_date: '2026-12-28', category: 'deadline' }
    ],
    subjects: [{ id: 'bio', name: 'الأحياء', chapters: [1, 2], checked: [1],
      reviews: [{ chapter: 1, stage: 0, due: '2026-12-24', done: false }] }],
    todayKey: '2026-12-24',
    now
  });
  assert.equal(plan.task.id, 'overdue');
  assert.equal(plan.academic.id, 'e1');
  assert.equal(plan.study.kind, 'review');
  assert.equal(nextFinalExam([
    { id: 'e1', title: 'آخر موعد للاعتذار', start_date: '2026-12-28', category: 'deadline' },
    { id: 'e2', title: 'الاختبارات النهائية', start_date: '2027-01-10', category: 'exam' }
  ], '2026-12-24').id, 'e2');
});

test('quiet progress compares this week with last week without points', () => {
  const progress = quietProgress({
    subjects,
    todayKey: '2026-12-24',
    sessions: [
      { subjectName: 'الأحياء', minutes: 50, day: '2026-12-24' },
      { subjectName: 'الأحياء', minutes: 25, day: '2026-12-20' },
      { subjectName: 'الرياضيات', minutes: 30, day: '2026-12-15' }
    ]
  });
  assert.equal(progress.weekMinutes, 75);
  assert.equal(progress.previousWeekMinutes, 30);
  assert.equal(progress.weekDelta, 45);
  assert.equal(progress.activeDaysThisWeek, 2);
  assert.equal(progress.bySubject[0].minutes, 75);
  assert.equal(progress.chaptersDone, 1);
  assert.equal(progress.chaptersTotal, 6);
});

test('GPA target reports reachable, secured, and unreachable grades', () => {
  const reachable = requiredCourseGrade({
    previousHours: 60, previousAverage: 4, courseHours: 3, target: 4.02, scale: 5
  });
  assert.equal(reachable.status, 'reachable');
  assert.ok(Math.abs(reachable.required - 4.42) < 0.001);
  assert.equal(requiredCourseGrade({
    previousHours: 60, previousAverage: 4.8, courseHours: 3, target: 4, scale: 5
  }).status, 'secured');
  assert.equal(requiredCourseGrade({
    previousHours: 60, previousAverage: 3, courseHours: 3, target: 4.9, scale: 5
  }).status, 'unreachable');
  assert.equal(requiredCourseGrade({ courseHours: 0, target: 4 }).status, 'invalid');
});
