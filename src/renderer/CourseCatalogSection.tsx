import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { CourseCatalogEntry, DashboardData, LocalCourseInput } from '../shared/contracts';
import { FormSection } from './FormSection';

const classTypeLabels = {
  lecture: 'Lecture',
  tutorial: 'Tutorial',
  practical: 'Practical',
} as const;

type EditableClassType = keyof typeof classTypeLabels;

function demoCatalog(dashboard: DashboardData): CourseCatalogEntry[] {
  const rows = new Map<string, CourseCatalogEntry>();
  dashboard.courses.forEach((course) => rows.set(course.courseCode, {
    courseCode: course.courseCode,
    courseName: course.courseName,
    classTypes: [],
    taskCount: 0,
    pinned: true,
    source: 'tarumt',
    updatedAt: dashboard.updatedAt ?? new Date().toISOString(),
  }));
  dashboard.today.forEach((session) => {
    const current = rows.get(session.courseCode);
    rows.set(session.courseCode, {
      courseCode: session.courseCode,
      courseName: session.courseName,
      classTypes: [...new Set([...(current?.classTypes ?? []), session.classType])],
      taskCount: current?.taskCount ?? 0,
      pinned: current?.pinned ?? true,
      source: current?.source ?? 'tarumt',
      updatedAt: dashboard.updatedAt ?? new Date().toISOString(),
    });
  });
  return [...rows.values()].sort((left, right) => left.courseCode.localeCompare(right.courseCode));
}

function sourceLabel(source: CourseCatalogEntry['source']): string {
  if (source === 'mixed') return 'TARUMT + local';
  return source === 'tarumt' ? 'TARUMT' : 'Local';
}

export function CourseCatalogSection({ dashboard }: { dashboard: DashboardData }) {
  const demo = Boolean(dashboard.isDemo);
  const accountId = dashboard.account.id;
  const [courses, setCourses] = useState<CourseCatalogEntry[]>(() => demo ? demoCatalog(dashboard) : []);
  const [editing, setEditing] = useState<CourseCatalogEntry | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pinning, setPinning] = useState<string | null>(null);

  useEffect(() => {
    if (demo) {
      setCourses(demoCatalog(dashboard));
      return;
    }
    let active = true;
    void window.tendo.listCourses(accountId).then((result) => {
      if (!active) return;
      if (result.ok) setCourses(result.data);
      else setError(result.message);
    });
    return () => { active = false; };
  }, [accountId, dashboard, demo]);

  const localCount = useMemo(() => courses.filter((course) => course.source !== 'tarumt').length, [courses]);
  const pinnedCourses = useMemo(() => courses.filter((course) => course.pinned), [courses]);
  const otherCourses = useMemo(() => courses.filter((course) => !course.pinned), [courses]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaving(true);
    const form = new FormData(event.currentTarget);
    const input: LocalCourseInput = {
      accountId,
      courseCode: String(form.get('courseCode')).trim().toUpperCase(),
      courseName: String(form.get('courseName')).trim(),
      classTypes: (['lecture', 'tutorial', 'practical'] as EditableClassType[])
        .filter((classType) => form.get(classType) === 'on'),
      pinned: editing?.pinned ?? true,
    };
    if (demo) {
      const now = new Date().toISOString();
      const source: CourseCatalogEntry['source'] = editing?.source === 'tarumt' || editing?.source === 'mixed' ? 'mixed' : 'manual';
      setCourses((current) => [...current.filter((course) => course.courseCode !== input.courseCode), {
        courseCode: input.courseCode,
        courseName: input.courseName,
        classTypes: input.classTypes,
        taskCount: editing?.taskCount ?? 0,
        pinned: input.pinned ?? true,
        source,
        updatedAt: now,
      }].sort((left, right) => left.courseCode.localeCompare(right.courseCode)));
      setEditing(undefined);
      setSaving(false);
      return;
    }
    const result = await window.tendo.saveLocalCourse(input);
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setCourses(result.data);
    setEditing(undefined);
  }

  async function setPinned(course: CourseCatalogEntry, pinned: boolean) {
    setError(null);
    setPinning(course.courseCode);
    if (demo) {
      setCourses((current) => current.map((item) => item.courseCode === course.courseCode ? { ...item, pinned } : item));
      setPinning(null);
      return;
    }
    const result = await window.tendo.setCoursePinned(accountId, course.courseCode, pinned);
    setPinning(null);
    if (result.ok) setCourses(result.data);
    else setError(result.message);
  }

  function CourseCard({ course }: { course: CourseCatalogEntry }) {
    return (
      <article className="course-roster-card" key={course.courseCode}>
        <header><strong>{course.courseCode}</strong><span className={`course-source source-${course.source}`}>{sourceLabel(course.source)}</span></header>
        <h3>{course.courseName ?? 'Course name not added yet'}</h3>
        <div className="course-class-types">
          {course.classTypes.length > 0
            ? course.classTypes.map((classType) => <span className={classType} key={classType}>{classType}</span>)
            : <span className="unknown">No class type saved</span>}
        </div>
        <footer><span>{course.taskCount} Planner item{course.taskCount === 1 ? '' : 's'}</span><span className="course-card-actions"><button onClick={() => setEditing(course)}>Edit</button><button className="pin-course-button" disabled={pinning === course.courseCode} onClick={() => void setPinned(course, false)} aria-label={`Unpin ${course.courseCode}`}>Unpin</button></span></footer>
      </article>
    );
  }

  return (
    <section className="section-block course-catalog-section">
      <div className="section-heading course-catalog-heading">
        <div>
          <span className="eyebrow">Enrolment desk</span>
          <h2>My courses</h2>
          <p>Pin this semester’s courses. Older records stay folded nearby instead of crowding the desk.</p>
        </div>
        <button className="primary-button compact" onClick={() => setEditing(null)}>＋ Add course</button>
      </div>
      <div className="course-roster-summary">
        <strong>{courses.length}</strong><span>courses saved</span><i />
        <strong>{localCount}</strong><span>with local details</span><i />
        <strong>{pinnedCourses.length}</strong><span>pinned now</span>
      </div>
      {error && <div className="inline-error" role="alert">{error}</div>}
      {courses.length === 0 ? (
        <div className="large-empty compact-empty"><strong>No courses saved yet.</strong><span>Add one manually, or refresh TARUMT data to build the roster.</span></div>
      ) : (
        <>
          {pinnedCourses.length > 0 ? <div className="course-roster-grid">{pinnedCourses.map((course) => <CourseCard course={course} key={course.courseCode} />)}</div> : <div className="large-empty compact-empty"><strong>No courses pinned.</strong><span>Open Other courses and pin the ones you are taking this semester.</span></div>}
          {otherCourses.length > 0 && (
            <details className="course-archive">
              <summary>
                <span><strong>Other courses</strong><small>Not on this semester’s desk</small></span>
                <b>{otherCourses.length}</b>
              </summary>
              <div
                className={`course-archive-list${otherCourses.length > 5 ? ' scrollable' : ''}`}
                aria-label="Other saved courses"
                tabIndex={otherCourses.length > 5 ? 0 : undefined}
              >
                {otherCourses.map((course) => (
                  <article key={course.courseCode}>
                    <span>
                      <strong>{course.courseCode}</strong>
                      <small>{course.courseName ?? 'Course name not added yet'}</small>
                      <span className={`course-source source-${course.source}`}>{sourceLabel(course.source)}</span>
                    </span>
                    <button className="course-archive-action pin" disabled={pinning === course.courseCode} onClick={() => void setPinned(course, true)}>Pin</button>
                    <button className="course-archive-action" onClick={() => setEditing(course)}>Edit</button>
                  </article>
                ))}
              </div>
            </details>
          )}
        </>
      )}
      <p className="course-roster-note">This roster is separate from attendance. Adding a course here does not create attendance records or timetable sessions.</p>

      {editing !== undefined && (
        <div className="dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setEditing(undefined)}>
          <form className="editor-dialog course-editor" onSubmit={save}>
            <button className="dialog-close" type="button" onClick={() => setEditing(undefined)} aria-label="Close">×</button>
            <span className="eyebrow">Local course record</span>
            <h2>{editing ? 'Edit course details' : 'Add a course'}</h2>
            <p className="form-intro">Use this for enrolled courses TARUMT does not expose. Existing TARUMT information stays attached to the same course code.</p>
            <div className="guided-form">
              <FormSection step="01" title="Course">
                <div className="form-grid two">
                  <label><span>Course code</span><input name="courseCode" defaultValue={editing?.courseCode ?? ''} readOnly={Boolean(editing)} required autoFocus={!editing} /></label>
                  <label><span>Course name</span><input name="courseName" defaultValue={editing?.courseName ?? ''} required autoFocus={Boolean(editing)} /></label>
                </div>
              </FormSection>
              <FormSection step="02" title="Teaching details" optional>
                <fieldset className="course-type-picker">
                  <legend>Class types</legend>
                  {(Object.entries(classTypeLabels) as Array<[EditableClassType, string]>).map(([value, label]) => (
                    <label className={value} key={value}><input type="checkbox" name={value} defaultChecked={editing?.classTypes.includes(value) ?? false} /><span>{label}</span></label>
                  ))}
                </fieldset>
              </FormSection>
            </div>
            <footer className="guided-form-footer"><small>Saved only in Tendo · TARUMT is not changed</small><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save course'}</button></footer>
          </form>
        </div>
      )}
    </section>
  );
}
