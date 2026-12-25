import { useEffect, useState } from 'react';
import type { ExamRecord, SemesterArchive } from '../shared/contracts';
import { ExamDetailDialog, examClock, examEndTime } from './OfficialExamsSection';
import { dateFromKey, MALAYSIA_TIMEZONE } from './academic-calendar';

export function SemesterArchiveView({ archive, screen, openExamId = null, onExamOpened }: { archive: SemesterArchive; screen: 'courses' | 'planner' | 'marks'; openExamId?: string | null; onExamOpened?: () => void }) {
  const [selectedExam, setSelectedExam] = useState<ExamRecord | null>(null);
  useEffect(() => {
    if (!openExamId) return;
    const record = archive.exams.records.find((candidate) => candidate.id === openExamId);
    if (record) { setSelectedExam(record); onExamOpened?.(); }
  }, [archive, onExamOpened, openExamId]);
  if (screen === 'courses') return <section className="semester-archive-view">
    <div className="workspace-hero"><div><span className="eyebrow">Semester pulse</span><h1>Courses</h1><p>{archive.semester.label} · saved attendance and class records</p></div></div>
    <div className="semester-archive-grid">{archive.courses.map((course) => {
      const summary = archive.dashboard?.courses.find((item) => item.courseCode === course.courseCode);
      const detail = archive.attendanceDetails.find((item) => item.courseCode === course.courseCode);
      return <article className="semester-archive-card" key={course.courseCode}><span className="eyebrow">{course.courseCode}</span><h2>{course.courseName || course.courseCode}</h2><p>{summary ? `${summary.rate}% attendance` : detail ? `${detail.records.length} attendance records` : 'No attendance rate saved'}</p></article>;
    })}</div>
    <section className="semester-archive-panel"><span className="eyebrow">Paper trail</span><h2>{archive.receipts.length} successful punches</h2><div className="semester-archive-list">{archive.receipts.slice(0, 30).map((receipt) => <div key={receipt.id}><strong>{receipt.courseCode} · {receipt.courseName}</strong><span>{new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: MALAYSIA_TIMEZONE }).format(new Date(receipt.takenAt))}</span></div>)}</div></section>
  </section>;

  if (screen === 'planner') return <section className="semester-archive-view">
    <div className="workspace-hero"><div><span className="eyebrow">Deadline desk</span><h1>Planner</h1><p>{archive.semester.label} · saved deadlines, classes, and official exams</p></div></div>
    <div className="semester-archive-panel"><span className="eyebrow">Archived planner</span><h2>{archive.plannerItems.length} saved items</h2><div className="semester-archive-list">{archive.plannerItems.map((item) => <div key={item.id}><span className="semester-archive-date">{new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', year: 'numeric', timeZone: MALAYSIA_TIMEZONE }).format(dateFromKey(item.dueDate))}</span><strong>{item.title}</strong><span>{item.courseCode ? `${item.courseCode} · ` : ''}{item.status}</span></div>)}</div></div>
    <div className="semester-archive-panel"><span className="eyebrow">Semester timetable</span><h2>{archive.sessions.length} class sessions</h2><div className="semester-archive-list">{archive.sessions.slice(0, 40).map((session) => <div key={session.id}><strong>{session.courseCode} · {session.courseName}</strong><span>{new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: MALAYSIA_TIMEZONE }).format(new Date(session.startsAt))} · {session.status}</span></div>)}</div></div>
    <div className="semester-archive-panel"><span className="eyebrow">Official exam timetable</span><h2>{archive.exams.sessionDescription ?? 'Exams'}</h2><p>Index No {archive.exams.candidateIndex ?? 'Pending release'}</p><div className="semester-archive-list">{archive.exams.records.map((exam) => <button className="semester-archive-exam" type="button" key={exam.id} onClick={() => setSelectedExam(exam)}><strong>{exam.courseCode} · {exam.courseName}</strong><span>{exam.examDate} · {examClock(exam.startTime)} – {examEndTime(exam)} · {exam.venue ?? 'Venue pending'} · {exam.seatingRange ?? 'Range pending'}</span></button>)}</div></div>
    {selectedExam && <ExamDetailDialog record={selectedExam} onClose={() => setSelectedExam(null)} />}
  </section>;

  return <section className="semester-archive-view">
    <div className="workspace-hero"><div><span className="eyebrow">Route to A</span><h1>Marks</h1><p>{archive.semester.label} · saved grade plans and published results</p></div></div>
    <div className="semester-archive-grid">{archive.gradeCourses.map((course) => <article className="semester-archive-card" key={course.id}><span className="eyebrow">{course.courseCode}</span><h2>{course.courseName}</h2><p>Target {course.targetPercent}% · Final weight {course.finalExamWeight}%</p><div className="semester-archive-list">{course.components.map((component) => <div key={component.id}><strong>{component.name}</strong><span>{component.score ?? 'Pending'} / {component.maximum ?? '—'}</span></div>)}</div></article>)}</div>
    {archive.officialResults && <div className="semester-archive-panel"><span className="eyebrow">Published record</span><h2>Official TARUMT results</h2><div className="semester-archive-list">{[...archive.officialResults.current, ...archive.officialResults.history].map((term) => <div key={term.id}><strong>{term.customLabel || term.session}</strong><span>GPA {term.gpa} · CGPA {term.cgpa}</span></div>)}</div></div>}
  </section>;
}
