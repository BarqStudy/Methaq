// Pure study-planning logic shared by the UI and tests.
// Dates are YYYY-MM-DD keys in the student's local (Asia/Riyadh) calendar.

export const reviewOffsets = [1, 3, 7];

const DAY = 86400000;

export function addDaysKey(dayKey, days) {
  const date = new Date(dayKey + 'T12:00:00Z');
  if (Number.isNaN(date.getTime())) return null;
  return new Date(date.getTime() + days * DAY).toISOString().slice(0, 10);
}

export function daysBetweenKeys(fromKey, toKey) {
  const from = Date.parse(fromKey + 'T12:00:00Z');
  const to = Date.parse(toKey + 'T12:00:00Z');
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / DAY);
}

export function reviewSchedule(chapter, completedDayKey) {
  return reviewOffsets.map((offset, stage) => ({
    chapter,
    stage,
    due: addDaysKey(completedDayKey, offset),
    done: false
  }));
}

// Reviews due today or overdue, oldest first.
export function dueReviews(subjects = [], todayKey) {
  const due = [];
  for (const subject of subjects) {
    for (const review of subject.reviews || []) {
      if (!review.done && review.due && review.due <= todayKey) {
        due.push({ subjectId: subject.id, subjectName: subject.name, ...review });
      }
    }
  }
  return due.sort((a, b) => a.due.localeCompare(b.due) || a.stage - b.stage);
}

export function nextChapter(subject) {
  if (!subject) return null;
  const checked = new Set(subject.checked || []);
  return (subject.chapters || []).find(chapter => !checked.has(chapter)) ?? null;
}

export function remainingChapters(subjects = []) {
  const remaining = [];
  for (const subject of subjects) {
    const checked = new Set(subject.checked || []);
    for (const chapter of subject.chapters || []) {
      if (!checked.has(chapter)) {
        remaining.push({ subjectId: subject.id, subjectName: subject.name, chapter });
      }
    }
  }
  return remaining;
}

// Spread remaining chapters over the study days before the final exam.
// The exam day itself is kept for light review, so distribution ends the day before.
export function examPlan({ subjects = [], examDayKey, todayKey, sessionMinutes = 25 } = {}) {
  const remaining = remainingChapters(subjects);
  const daysLeft = daysBetweenKeys(todayKey, examDayKey);
  if (daysLeft === null || daysLeft < 0) return null;
  const studyDays = Math.max(1, daysLeft);
  const perDay = remaining.length ? Math.ceil(remaining.length / studyDays) : 0;
  const days = Array.from({ length: studyDays }, (_, index) => ({
    day: addDaysKey(todayKey, index),
    chapters: remaining.slice(index * perDay, (index + 1) * perDay)
  })).filter(entry => entry.chapters.length || entry.day === todayKey);
  return {
    examDay: examDayKey,
    daysLeft,
    totalRemaining: remaining.length,
    perDay,
    today: days.find(entry => entry.day === todayKey)?.chapters || [],
    suggestedSessions: perDay,
    suggestedMinutes: perDay * sessionMinutes,
    days
  };
}

export function nearestAcademicEvent(events = [], todayKey) {
  return events
    .filter(event => event && (event.end_date || event.start_date) >= todayKey)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))[0] || null;
}

export function nextFinalExam(events = [], todayKey) {
  const finals = events.filter(event => event && event.start_date >= todayKey &&
    (event.category === 'exam' || /الاختبارات النهائية|نهاية الاختبارات/.test(event.title || '')));
  return finals.sort((a, b) => a.start_date.localeCompare(b.start_date))[0] || null;
}

// The single most useful task: overdue first, then today's, then the next upcoming.
export function priorityTask(appointments = [], now = Date.now()) {
  const open = appointments
    .filter(item => item && !item.completed && Number.isFinite(Number(item.due_at)))
    .sort((a, b) => Number(a.due_at) - Number(b.due_at));
  return open[0] || null;
}

export function todayPlan({ appointments = [], academicEvents = [], subjects = [], todayKey, now = Date.now() } = {}) {
  const reviews = dueReviews(subjects, todayKey);
  const study = reviews.length
    ? { kind: 'review', ...reviews[0] }
    : (() => {
        for (const subject of subjects) {
          const chapter = nextChapter(subject);
          if (chapter !== null) {
            return { kind: 'chapter', subjectId: subject.id, subjectName: subject.name, chapter };
          }
        }
        return null;
      })();
  return {
    task: priorityTask(appointments, now),
    academic: nearestAcademicEvent(academicEvents, todayKey),
    study,
    reviewCount: reviews.length
  };
}

// Apply a finished solo focus session to local study/task state.
// Returns new arrays; inputs are not mutated.
export function applySessionCompletion({ subjects = [], appointments = [], link = null, completedDayKey } = {}) {
  let nextSubjects = subjects;
  let nextAppointments = appointments;
  if (link?.kind === 'chapter' || link?.kind === 'review') {
    nextSubjects = subjects.map(subject => {
      if (subject.id !== link.subjectId) return subject;
      const checked = [...new Set([...(subject.checked || []), link.chapter])].sort((a, b) => a - b);
      let reviews = [...(subject.reviews || [])];
      if (link.kind === 'chapter') {
        const already = reviews.some(review => review.chapter === link.chapter);
        if (!already) reviews = [...reviews, ...reviewSchedule(link.chapter, completedDayKey)];
      } else {
        reviews = reviews.map(review =>
          review.chapter === link.chapter && review.stage === link.stage
            ? { ...review, done: true }
            : review);
      }
      return { ...subject, checked, reviews };
    });
  }
  if (link?.kind === 'appointment') {
    nextAppointments = appointments.map(item =>
      item.id === link.id ? { ...item, completed: 1 } : item);
  }
  return { subjects: nextSubjects, appointments: nextAppointments };
}

// Quiet progress: focus time per subject, chapters done, and this week vs last week.
export function quietProgress({ sessions = [], subjects = [], todayKey } = {}) {
  const bySubject = new Map();
  let weekMinutes = 0;
  let previousWeekMinutes = 0;
  const activeDays = new Set();
  for (const session of sessions) {
    const minutes = Number(session.minutes) || 0;
    const day = session.day || (session.completedAt
      ? new Date(session.completedAt).toISOString().slice(0, 10) : null);
    if (session.subjectName) {
      bySubject.set(session.subjectName, (bySubject.get(session.subjectName) || 0) + minutes);
    }
    if (day && todayKey) {
      const age = daysBetweenKeys(day, todayKey);
      if (age !== null && age >= 0 && age < 7) { weekMinutes += minutes; activeDays.add(day); }
      else if (age !== null && age >= 7 && age < 14) previousWeekMinutes += minutes;
    }
  }
  const subjectProgress = subjects.map(subject => ({
    subjectId: subject.id,
    subjectName: subject.name,
    minutes: bySubject.get(subject.name) || 0,
    chaptersDone: (subject.checked || []).length,
    chaptersTotal: (subject.chapters || []).length
  }));
  for (const [subjectName, minutes] of bySubject) {
    if (!subjectProgress.some(entry => entry.subjectName === subjectName)) {
      subjectProgress.push({ subjectId: null, subjectName, minutes, chaptersDone: 0, chaptersTotal: 0 });
    }
  }
  return {
    bySubject: subjectProgress.sort((a, b) => b.minutes - a.minutes),
    totalMinutes: sessions.reduce((sum, session) => sum + (Number(session.minutes) || 0), 0),
    chaptersDone: subjects.reduce((sum, subject) => sum + (subject.checked || []).length, 0),
    chaptersTotal: subjects.reduce((sum, subject) => sum + (subject.chapters || []).length, 0),
    weekMinutes,
    previousWeekMinutes,
    weekDelta: weekMinutes - previousWeekMinutes,
    activeDaysThisWeek: activeDays.size
  };
}

// Grade points needed in one course to reach a target cumulative GPA.
// otherHours/otherPoints describe the rest of the current semester.
export function requiredCourseGrade({
  previousHours = 0,
  previousAverage = 0,
  otherHours = 0,
  otherPoints = 0,
  courseHours,
  target,
  scale = 5
} = {}) {
  const values = [previousHours, previousAverage, otherHours, otherPoints, courseHours, target, scale];
  if (values.some(value => !Number.isFinite(Number(value))) || courseHours <= 0 || target < 0 || target > scale) {
    return { status: 'invalid' };
  }
  const totalHours = previousHours + otherHours + courseHours;
  const neededPoints = target * totalHours - previousHours * previousAverage - otherPoints;
  const required = neededPoints / courseHours;
  if (required <= 0) return { status: 'secured', required: 0, totalHours };
  if (required > scale) return { status: 'unreachable', required, totalHours };
  return { status: 'reachable', required, totalHours };
}
