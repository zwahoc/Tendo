import { useEffect, useMemo, useState } from 'react';
import type { CourseCatalogEntry, GradeComponent, GradeCoursePlan, GradeSettings, GradeWorkspace, OfficialResults, OfficialTermResult } from '../shared/contracts';
import { calculateCgpa, calculateCgpaEligibleCredits, calculateGpa, calculateGradeCourse, TARUMT_COURSEWORK_THRESHOLD, TARUMT_FINAL_THRESHOLD } from '../shared/grade-calculations';
import { demoDashboard, demoGradeWorkspace } from './demo';
import { CoursePickerField } from './CoursePickerField';
import { ConfirmationDialog } from './ConfirmationDialog';
import { Dialog } from './Dialog';
import { FormSection } from './FormSection';
import { PageGuide } from './PageGuide';
import { PlusIcon, RefreshIcon } from './UiIcons';
import { MALAYSIA_TIMEZONE } from './academic-calendar';

export function MarksScreen({ accountId, demo, dataRevision = 0, openCourseId = null, onSourceOpened }: {
  accountId: string; demo: boolean; dataRevision?: number; openCourseId?: string | null;
  onSourceOpened?: () => void;
}) {
  const [workspace, setWorkspace] = useState<GradeWorkspace>(demo ? demoGradeWorkspace : { courses: [], settings: { priorCgpa: 0, totalEarnedCredits: 0, transferredCredits: 0, otherUngradedCredits: 0 }, officialResults: null });
  const [workspaceLoaded, setWorkspaceLoaded] = useState(demo);
  const [editing, setEditing] = useState<GradeCoursePlan | null | undefined>(undefined);
  const [confirmingRemoval, setConfirmingRemoval] = useState<GradeCoursePlan | null>(null);
  const [whatIf, setWhatIf] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [refreshingResults, setRefreshingResults] = useState(false);
  const [courseOptions, setCourseOptions] = useState<CourseCatalogEntry[]>(() => demo ? demoDashboard.courses.map((course) => ({ courseCode: course.courseCode, courseName: course.courseName, classTypes: [], taskCount: 0, pinned: true, source: 'tarumt', updatedAt: demoDashboard.updatedAt ?? new Date().toISOString() })) : []);

  useEffect(() => {
    if (demo) { setWorkspace(demoGradeWorkspace); setWorkspaceLoaded(true); return; }
    setWorkspaceLoaded(false);
    setRefreshingResults(true);
    void Promise.all([window.tendo.getGradeWorkspace(accountId, dataRevision === 0), window.tendo.listCourses(accountId)]).then(([result, coursesResult]) => {
      if (result.ok) setWorkspace(result.data); else setError(result.message);
      if (coursesResult.ok) setCourseOptions(coursesResult.data); else setError(coursesResult.message);
      setRefreshingResults(false);
      setWorkspaceLoaded(true);
    });
  }, [accountId, dataRevision, demo]);

  useEffect(() => {
    if (!openCourseId || !workspaceLoaded || refreshingResults) return;
    const course = workspace.courses.find((item) => item.id === openCourseId);
    if (course) setEditing(course);
    else setError('This cited Marks plan is no longer available in the current semester.');
    onSourceOpened?.();
  }, [openCourseId, workspaceLoaded, refreshingResults, workspace.courses, onSourceOpened]);

  const gpa = calculateGpa(workspace.courses.map((course) => ({ ...course, projectedFinalPercent: whatIf[course.id] ?? course.projectedFinalPercent })));
  const cgpa = calculateCgpa(
    workspace.courses.map((course) => ({ ...course, projectedFinalPercent: whatIf[course.id] ?? course.projectedFinalPercent })),
    workspace.settings.priorCgpa,
    workspace.settings.totalEarnedCredits,
    workspace.settings.transferredCredits,
    workspace.settings.otherUngradedCredits,
  );

  async function saveCourse(course: GradeCoursePlan) {
    if (demo) setWorkspace((current) => ({ ...current, courses: [...current.courses.filter((item) => item.id !== course.id), course] }));
    else {
      const result = await window.tendo.saveGradeCourse(course);
      if (!result.ok) { setError(result.message); return; }
      setWorkspace(result.data);
      const coursesResult = await window.tendo.listCourses(accountId);
      if (coursesResult.ok) setCourseOptions(coursesResult.data);
    }
    setEditing(undefined);
  }

  async function remove(course: GradeCoursePlan): Promise<boolean> {
    if (demo) setWorkspace((current) => ({ ...current, courses: current.courses.filter((item) => item.id !== course.id) }));
    else {
      const result = await window.tendo.removeGradeCourse(accountId, course.id);
      if (result.ok) setWorkspace(result.data);
      else {
        setError(result.message);
        return false;
      }
    }
    return true;
  }

  async function saveSettings(settings: GradeSettings) {
    if (demo) setWorkspace((current) => ({ ...current, settings }));
    else {
      const result = await window.tendo.saveGradeSettings(accountId, settings);
      if (result.ok) setWorkspace(result.data); else setError(result.message);
    }
  }

  async function refreshResults() {
    if (demo) { setWorkspace(demoGradeWorkspace); return; }
    setRefreshingResults(true);
    setError(null);
    const result = await window.tendo.getGradeWorkspace(accountId, true);
    setRefreshingResults(false);
    if (result.ok) setWorkspace(result.data); else setError(result.message);
  }

  async function saveResultTermLabel(session: string, label: string) {
    if (demo) {
      setWorkspace((current) => current.officialResults ? ({
        ...current,
        officialResults: {
          ...current.officialResults,
          current: current.officialResults.current.map((term) => term.session === session ? { ...term, customLabel: label || null } : term),
          history: current.officialResults.history.map((term) => term.session === session ? { ...term, customLabel: label || null } : term),
        },
      }) : current);
      return;
    }
    const result = await window.tendo.saveResultTermLabel({ accountId, session, label });
    if (result.ok) setWorkspace(result.data); else setError(result.message);
  }

  return (
    <section className="workspace-screen marks-screen">
      <div className="workspace-hero">
        <div><span className="eyebrow">Route to A</span><h1>Marks</h1><p>Know the final mark you need before the final arrives.</p></div>
        <div className="workspace-hero-actions"><PageGuide page="marks" /><button className="primary-button" onClick={() => setEditing(null)}>＋ Add grade plan</button></div>
      </div>
      {error && <div className="inline-error" role="alert">{error}</div>}
      <div className="planner-divider"><span className="eyebrow">Local grade planner</span><strong>Plan the route, separately from published results</strong></div>
      <p className="grade-planner-intro">A grade plan is a private calculator for one course—not a course enrolment. Add coursework weights and marks, set the final-exam weight, then Tendo calculates the final mark needed for your target.</p>
      <section className="gpa-strip" aria-label="Grade projections and CGPA baseline">
        <div className="gpa-projections">
          <div className="gpa-summary-card"><span>Projected GPA</span><strong>{gpa.toFixed(4)}</strong></div>
          <div className="gpa-summary-card"><span>Projected CGPA</span><strong>{cgpa.toFixed(4)}</strong></div>
        </div>
        <CgpaSettings settings={workspace.settings} onSave={saveSettings} />
      </section>
      <div className="marks-note">Local projections follow TARUMT regulations. Coursework must reach 50% and a final assessment must reach 40%; missing either threshold results in F even when the overall mark is 50% or above.</div>
      {workspace.courses.length === 0 ? <div className="large-empty"><strong>No grade routes yet.</strong><span>Add a course, its coursework components, final weight, and target.</span></div> : (
        <div className="grade-grid">
          {workspace.courses.map((course) => {
            const projectedFinal = whatIf[course.id] ?? course.projectedFinalPercent;
            const result = calculateGradeCourse({ ...course, projectedFinalPercent: projectedFinal });
            const courseworkFailed = result.courseworkThresholdStatus === 'failed';
            const finalRequirement = course.finalExamWeight === 0
              ? '100% coursework'
              : courseworkFailed
                ? 'Unavailable'
                : result.requiredFinalPercent === null
                  ? 'Waiting for coursework'
                  : `${Math.max(0, result.requiredFinalPercent).toFixed(1)}%`;
            return (
              <article className="grade-card" key={course.id}>
                <header><div><span className="course-code">{course.courseCode}</span><h2>{course.courseName}</h2></div><div className={`grade-seal${result.projectedOverallPercent === null ? ' pending' : ''}${result.thresholdFailed ? ' failed' : ''}`} aria-label={result.projectedOverallPercent === null ? 'Grade pending' : `Projected grade ${result.projectedLetter}, ${result.projectedOverallPercent}%`}><strong>{result.projectedOverallPercent === null ? '-' : result.projectedLetter}</strong>{result.projectedOverallPercent !== null && <span>{result.projectedOverallPercent}%</span>}</div></header>
                <div className="route-metrics">
                  <div className={!result.targetReachable ? 'unreachable' : ''}><span>{course.finalExamWeight === 0 ? 'Assessment structure' : `Final needed for ${course.targetPercent}%`}</span><strong>{finalRequirement}</strong></div>
                  <div><span>Best possible</span><strong>{result.bestPossiblePercent.toFixed(1)}%</strong></div>
                  <div><span>Coursework banked</span><strong>{result.courseworkContribution.toFixed(1)}%</strong></div>
                </div>
                <ThresholdCheck course={course} result={result} projectedFinal={projectedFinal} />
                {course.finalExamWeight > 0 && (projectedFinal === null ? (
                  <div className="what-if pending"><span>Expected final mark is not set yet.</span><button type="button" onClick={() => setWhatIf((current) => ({ ...current, [course.id]: 70 }))}>Try a what-if mark</button></div>
                ) : (
                  <label className="what-if"><span>What-if final mark <strong>{projectedFinal}%</strong></span><input aria-label={`Projected final for ${course.courseCode}`} type="range" min="0" max="100" value={projectedFinal} onChange={(event) => setWhatIf((current) => ({ ...current, [course.id]: Number(event.target.value) }))} /></label>
                ))}
                <GradeRouteAdvisory result={result} />
                <div className="component-list">{course.components.map((component) => <span key={component.id}><strong>{component.name}</strong><i>{formatGradeComponent(component)} · {component.weight}% {course.componentWeightMode === 'coursework' ? 'of coursework' : 'of subject'}</i></span>)}</div>
                <footer><span>{course.creditHours} credit hours · {result.projectedGradePoint === null ? 'projection pending' : `${result.projectedGradePoint.toFixed(4)} points`}</span><div><button onClick={() => setEditing(course)}>Edit</button><button className="danger-link" onClick={() => setConfirmingRemoval(course)}>Remove</button></div></footer>
              </article>
            );
          })}
        </div>
      )}
      <div className="planner-divider official-divider"><span className="eyebrow">Published record</span><strong>What TARUMT has officially released</strong></div>
      <OfficialResultsPanel results={workspace.officialResults} loading={refreshingResults} onSync={() => void refreshResults()} onRename={saveResultTermLabel} />
      {editing !== undefined && <GradeEditor accountId={accountId} course={editing} courseOptions={courseOptions} onClose={() => setEditing(undefined)} onSave={saveCourse} />}
      {confirmingRemoval && <ConfirmationDialog title="Remove grade plan?" description={`${confirmingRemoval.courseCode} · ${confirmingRemoval.courseName} and its local coursework projection will be removed. Published TARUMT results are not affected.`} confirmLabel="Remove grade plan" cancelLabel="Keep plan" onClose={() => setConfirmingRemoval(null)} onConfirm={() => remove(confirmingRemoval)} />}
    </section>
  );
}

function OfficialResultsPanel({ results, loading, onSync, onRename }: { results: OfficialResults | null; loading: boolean; onSync: () => void; onRename: (session: string, label: string) => Promise<void> }) {
  const sourceLabel = loading
    ? 'Reading TARUMT now'
    : results?.source === 'live'
      ? 'Live TARUMT record'
      : results?.source === 'demo'
        ? 'Demo record'
        : results
          ? 'Saved local snapshot'
          : 'No saved snapshot';
  return (
    <section className="official-results" aria-label="Official TARUMT results">
      <header>
        <div><span className="eyebrow">Official record</span><h2>Official TARUMT results</h2></div>
        <button className="official-sync-button" disabled={loading} onClick={onSync}>
          <RefreshIcon className={loading ? 'is-spinning' : ''} />
          <span><strong>{loading ? 'Syncing results…' : 'Sync official results'}</strong><small>{sourceLabel}</small></span>
        </button>
      </header>
      {results?.message && <div className="cache-banner">{results.message}</div>}
      {!results ? (
        <div className="official-empty"><strong>{loading ? 'Reading published results…' : 'No published results saved yet.'}</strong><span>Sync while signed in to check current and overall result records.</span></div>
      ) : (
        <>
          <div className="official-current">
            {results.current.length === 0 ? <div className="official-empty compact"><strong>No current result has been published.</strong></div> : results.current.map((item) => <OfficialTermCard key={item.id} term={item} featured onRename={onRename} />)}
          </div>
          <details className="result-history">
            <summary><span>Overall result history</span><strong>{results.history.length} term{results.history.length === 1 ? '' : 's'}</strong></summary>
            <div className="official-history">{results.history.length === 0 ? <div className="official-empty compact">No historical result record was returned.</div> : results.history.map((item) => <OfficialTermCard key={item.id} term={item} onRename={onRename} />)}</div>
          </details>
          <footer>Last synced {new Date(results.updatedAt).toLocaleString('en-MY', { timeZone: MALAYSIA_TIMEZONE })} · grades, GPA and CGPA are shown exactly as reported.</footer>
        </>
      )}
    </section>
  );
}

function OfficialTermCard({ term, featured = false, onRename }: { term: OfficialTermResult; featured?: boolean; onRename: (session: string, label: string) => Promise<void> }) {
  const [renaming, setRenaming] = useState(false);
  const [label, setLabel] = useState(term.customLabel ?? '');
  useEffect(() => setLabel(term.customLabel ?? ''), [term.customLabel]);

  async function saveLabel() {
    await onRename(term.session, label.trim());
    setRenaming(false);
  }

  return (
    <article className={`official-term${featured ? ' featured' : ''}`}>
      <header>
        <div className="official-term-identity">
          <small>TARUMT session {term.session || 'unavailable'}</small>
          {renaming ? <div className="term-label-editor"><input aria-label={`Semester name for ${term.session}`} autoFocus maxLength={80} value={label} placeholder="e.g. Year 2 Semester 1" onChange={(event) => setLabel(event.target.value)} /><button type="button" onClick={() => void saveLabel()}>Save</button><button type="button" onClick={() => { setLabel(term.customLabel ?? ''); setRenaming(false); }}>Cancel</button></div> : <div className="term-title-row"><h3>{term.customLabel || `Session ${term.session}`}</h3><button type="button" onClick={() => setRenaming(true)}>{term.customLabel ? 'Rename' : 'Name semester'}</button></div>}
          <span>{term.semesterCredits ? `${term.semesterCredits} semester credits` : 'Semester credits unavailable'}{term.totalEarnedCredits ? ` · ${term.totalEarnedCredits} total earned` : ''}{term.releaseDate ? ` · released ${term.releaseDate}` : ''}</span>
        </div>
        <div className="reported-scores"><span><i>GPA</i><strong>{term.gpa || '—'}</strong></span><span><i>CGPA</i><strong>{term.cgpa || '—'}</strong></span></div>
      </header>
      <div className="official-course-list">
        {term.courses.map((course, index) => <div key={`${course.courseCode}-${index}`} className={course.failed ? 'failed' : ''}><span><strong>{course.courseCode}</strong><small>{course.courseName}</small></span><b>{course.grade || '—'}</b></div>)}
      </div>
    </article>
  );
}

function CgpaSettings({ settings, onSave }: { settings: GradeSettings; onSave: (settings: GradeSettings) => Promise<void> }) {
  const [priorCgpa, setPriorCgpa] = useState(settings.priorCgpa);
  const [totalEarnedCredits, setTotalEarnedCredits] = useState(settings.totalEarnedCredits);
  const [transferredCredits, setTransferredCredits] = useState(settings.transferredCredits);
  const [otherUngradedCredits, setOtherUngradedCredits] = useState(settings.otherUngradedCredits);
  useEffect(() => {
    setPriorCgpa(settings.priorCgpa);
    setTotalEarnedCredits(settings.totalEarnedCredits);
    setTransferredCredits(settings.transferredCredits);
    setOtherUngradedCredits(settings.otherUngradedCredits);
  }, [settings]);
  const excludedCredits = transferredCredits + otherUngradedCredits;
  const cgpaEligibleCredits = calculateCgpaEligibleCredits(totalEarnedCredits, transferredCredits, otherUngradedCredits);
  const invalid = excludedCredits > totalEarnedCredits;
  const errorId = 'cgpa-credit-exclusion-error';
  return (
    <div className="cgpa-settings">
      <h2 className="cgpa-settings-title">CGPA baseline</h2>
      <div className="cgpa-settings-fields">
        <label>Prior CGPA<input aria-label="Prior CGPA" type="number" min="0" max="4" step="0.0001" value={priorCgpa} onChange={(event) => setPriorCgpa(Number(event.target.value))} /></label>
        <label>Total earned credits<input aria-label="Total earned credits" type="number" min="0" step="0.5" value={totalEarnedCredits} aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined} onChange={(event) => setTotalEarnedCredits(Number(event.target.value))} /></label>
        <label>Transferred credits<input aria-label="Transferred credits" type="number" min="0" step="0.5" value={transferredCredits} aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined} onChange={(event) => setTransferredCredits(Number(event.target.value))} /></label>
        <label>Other ungraded credits<input aria-label="Other ungraded credits" type="number" min="0" step="0.5" value={otherUngradedCredits} aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined} onChange={(event) => setOtherUngradedCredits(Number(event.target.value))} /></label>
      </div>
      <div className="cgpa-settings-footer">
        <div className={`cgpa-divisor${invalid ? ' invalid' : ''}`} aria-label="CGPA-counted baseline">
          <span>CGPA-counted baseline</span>
          <strong>{invalid ? 'Check exclusions' : `${cgpaEligibleCredits} graded credits`}</strong>
          <small>{totalEarnedCredits} earned − {transferredCredits} transferred − {otherUngradedCredits} other ungraded</small>
        </div>
        <button className="secondary-button compact" disabled={invalid} onClick={() => void onSave({ priorCgpa, totalEarnedCredits, transferredCredits, otherUngradedCredits })}>Save baseline</button>
      </div>
      {invalid && <span id={errorId} className="cgpa-settings-error" role="alert">Excluded credits cannot exceed total earned credits.</span>}
    </div>
  );
}

function GradeEditor({ accountId, course, courseOptions, onClose, onSave }: { accountId: string; course: GradeCoursePlan | null; courseOptions: CourseCatalogEntry[]; onClose: () => void; onSave: (course: GradeCoursePlan) => Promise<void> }) {
  const now = new Date().toISOString();
  const [value, setValue] = useState<GradeCoursePlan>(() => course ? normalizeGradePlan(course) : {
    id: crypto.randomUUID(), accountId, courseCode: '', courseName: '', creditHours: 3,
    targetPercent: 80, finalExamWeight: 50, projectedFinalPercent: null, manualGradePoint: null,
    componentWeightMode: 'coursework',
    components: [{ id: crypto.randomUUID(), name: 'Coursework', weight: 100, score: null, expectedScore: null, maximum: null, confirmed: false }],
    createdAt: now, updatedAt: now,
  });

  function updateComponent(id: string, patch: Partial<GradeComponent>) {
    setValue((current) => ({ ...current, components: current.components.map((item) => item.id === id ? { ...item, ...patch } : item) }));
  }

  const courseworkWeight = 100 - value.finalExamWeight;
  const componentWeight = value.components.reduce((sum, item) => sum + item.weight, 0);
  const invalidComponentWeight = courseworkWeight > 0 && Math.abs(componentWeight - 100) > 0.01;
  const scoreWithoutMaximum = value.components.some((item) => item.score !== null && item.maximum === null);
  const expectedWithoutMaximum = value.components.some((item) => item.expectedScore != null && item.maximum === null);
  const scoreOverMaximum = value.components.some((item) => item.score !== null && item.maximum !== null && item.score > item.maximum);
  const expectedOverMaximum = value.components.some((item) => item.expectedScore != null && item.maximum !== null && item.expectedScore > item.maximum);
  const weightErrorId = 'grade-component-weight-error';
  const scoreMaximumErrorId = 'grade-component-score-maximum-error';
  const expectedMaximumErrorId = 'grade-component-expected-maximum-error';
  const scoreRangeErrorId = 'grade-component-score-range-error';
  const expectedRangeErrorId = 'grade-component-expected-range-error';
  return (
    <Dialog
      as="form"
      className="editor-dialog wide grade-editor"
      titleId="grade-editor-title"
      descriptionId="grade-editor-description"
      initialFocusSelector=".dialog-close"
      onClose={onClose}
      onSubmit={(event) => { event.preventDefault(); void onSave({ ...value, updatedAt: new Date().toISOString() }); }}
    >
        <button className="dialog-close" type="button" onClick={onClose} aria-label="Close">×</button>
        <span className="eyebrow">Grade route</span><h2 id="grade-editor-title">{course ? 'Edit course plan' : 'Add course plan'}</h2>
        <p className="form-intro" id="grade-editor-description">Set the course assessment split, target, and marks in three steps: define the course, confirm how it is assessed, then add its coursework pieces.</p>
        <div className="guided-form grade-guided-form">
          <FormSection step="01" title="Course">
            <div className="form-grid two">
              <CoursePickerField options={courseOptions} value={value.courseCode} required idPrefix="grade" onChange={(courseCode) => setValue((current) => ({ ...current, courseCode }))} onSelect={(selected) => setValue((current) => ({ ...current, courseCode: selected.courseCode, courseName: selected.courseName ?? current.courseName }))} />
              <label><span>Course name</span><input value={value.courseName} onChange={(event) => setValue({ ...value, courseName: event.target.value })} required /></label>
              <label><span>Credit hours</span><input type="number" min="0.5" step="0.5" value={value.creditHours} onChange={(event) => setValue({ ...value, creditHours: Number(event.target.value) })} /></label>
              <label><span>Target percentage</span><input type="number" min="0" max="100" value={value.targetPercent} onChange={(event) => setValue({ ...value, targetPercent: Number(event.target.value) })} /></label>
            </div>
          </FormSection>
          <FormSection step="02" title="Assessment split">
            <div className="form-grid two">
              <label><span>Final exam weight</span><input type="number" min="0" max="100" value={value.finalExamWeight} onChange={(event) => setValue({ ...value, finalExamWeight: Number(event.target.value) })} /><small>Coursework automatically takes the remaining weight.</small></label>
              <label><span>Expected final mark <em>optional</em></span><input type="number" min="0" max="100" value={value.projectedFinalPercent ?? ''} placeholder="Add later" onChange={(event) => setValue({ ...value, projectedFinalPercent: event.target.value === '' ? null : Number(event.target.value) })} disabled={value.finalExamWeight === 0} /></label>
              <label className="span-two"><span>Grade point override <em>optional</em></span><input type="number" min="0" max="4" step="0.0001" value={value.manualGradePoint ?? ''} placeholder="Calculated automatically" onChange={(event) => setValue({ ...value, manualGradePoint: event.target.value === '' ? null : Number(event.target.value) })} /><small>Usually leave blank. Use only when you want to replace the TARUMT grade point calculated for this course.</small></label>
            </div>
            <div className="grade-weight-split" aria-label="Subject assessment split"><div><span>Coursework</span><strong>{courseworkWeight}%</strong></div><div><span>Final exam</span><strong>{value.finalExamWeight}%</strong></div></div>
            <p className="grade-threshold-help">TARUMT pass thresholds: at least {TARUMT_COURSEWORK_THRESHOLD}% in coursework and {TARUMT_FINAL_THRESHOLD}% in the final assessment when one exists.</p>
          </FormSection>
          <FormSection step="03" title="Coursework breakdown">
            <div className="component-editor-heading"><div><strong>Components</strong><small>These components divide the coursework portion—not the whole subject.</small></div><span className={invalidComponentWeight ? 'bad-weight' : ''}>{componentWeight}% of coursework</span></div>
            <div className="component-editor-list">
          {value.components.map((component) => {
            const scoreNeedsMaximum = component.score !== null && component.maximum === null;
            const expectedNeedsMaximum = component.expectedScore != null && component.maximum === null;
            const scoreExceedsMaximum = component.score !== null && component.maximum !== null && component.score > component.maximum;
            const expectedExceedsMaximum = component.expectedScore != null && component.maximum !== null && component.expectedScore > component.maximum;
            const describedBy = (...ids: Array<string | false>) => ids.filter(Boolean).join(' ') || undefined;
            return (
              <div key={component.id}>
                <input aria-label="Component name" value={component.name} onChange={(event) => updateComponent(component.id, { name: event.target.value })} placeholder="Assignment" />
                <label><span>% of coursework</span><input aria-label="Component weight" type="number" min="0" max="100" value={component.weight} aria-invalid={invalidComponentWeight} aria-describedby={invalidComponentWeight ? weightErrorId : undefined} onChange={(event) => updateComponent(component.id, { weight: Number(event.target.value) })} /></label>
                <label><span>Actual <em>optional</em></span><input aria-label="Component score" type="number" min="0" max={component.maximum ?? undefined} step="0.01" value={component.score ?? ''} placeholder="Later" aria-invalid={scoreNeedsMaximum || scoreExceedsMaximum} aria-describedby={describedBy(scoreNeedsMaximum && scoreMaximumErrorId, scoreExceedsMaximum && scoreRangeErrorId)} onChange={(event) => updateComponent(component.id, { score: event.target.value === '' ? null : Number(event.target.value) })} /></label>
                <label><span>Expected <em>optional</em></span><input aria-label="Expected component score" type="number" min="0" max={component.maximum ?? undefined} step="0.01" value={component.expectedScore ?? ''} placeholder="Estimate" aria-invalid={expectedNeedsMaximum || expectedExceedsMaximum} aria-describedby={describedBy(expectedNeedsMaximum && expectedMaximumErrorId, expectedExceedsMaximum && expectedRangeErrorId)} onChange={(event) => updateComponent(component.id, { expectedScore: event.target.value === '' ? null : Number(event.target.value) })} /></label>
                <label><span>Out of <em>optional</em></span><input aria-label="Component maximum" type="number" min="0.01" step="0.01" value={component.maximum ?? ''} placeholder="Later" aria-invalid={scoreNeedsMaximum || expectedNeedsMaximum || scoreExceedsMaximum || expectedExceedsMaximum} aria-describedby={describedBy(scoreNeedsMaximum && scoreMaximumErrorId, expectedNeedsMaximum && expectedMaximumErrorId, scoreExceedsMaximum && scoreRangeErrorId, expectedExceedsMaximum && expectedRangeErrorId)} onChange={(event) => updateComponent(component.id, { maximum: event.target.value === '' ? null : Number(event.target.value) })} /></label>
                <button type="button" className="danger-link" aria-label={`Remove ${component.name || 'coursework'} component`} onClick={() => setValue((current) => ({ ...current, components: current.components.filter((item) => item.id !== component.id) }))}>×</button>
              </div>
            );
          })}
            </div>
            <button className="component-add-button" type="button" onClick={() => setValue((current) => ({ ...current, components: [...current.components, { id: crypto.randomUUID(), name: 'New component', weight: 0, score: null, expectedScore: null, maximum: null, confirmed: false }] }))}><PlusIcon /><span>Add another component</span></button>
            {invalidComponentWeight && <div id={weightErrorId} className="inline-error" role="alert">Coursework component weights must add up to 100%.</div>}
            {scoreWithoutMaximum && <div id={scoreMaximumErrorId} className="inline-error" role="alert">Enter “Out of” for each component that already has a score.</div>}
            {expectedWithoutMaximum && <div id={expectedMaximumErrorId} className="inline-error" role="alert">Enter “Out of” for each component that has an expected score.</div>}
            {scoreOverMaximum && <div id={scoreRangeErrorId} className="inline-error" role="alert">A component score cannot be higher than its “Out of” mark.</div>}
            {expectedOverMaximum && <div id={expectedRangeErrorId} className="inline-error" role="alert">An expected score cannot be higher than its “Out of” mark.</div>}
          </FormSection>
        </div>
        <footer className="guided-form-footer"><small>Private projection · official TARUMT results are unchanged</small><button className="primary-button" disabled={invalidComponentWeight || scoreWithoutMaximum || expectedWithoutMaximum || scoreOverMaximum || expectedOverMaximum} type="submit">Save grade route</button></footer>
    </Dialog>
  );
}

function ThresholdCheck({ course, result, projectedFinal }: { course: GradeCoursePlan; result: ReturnType<typeof calculateGradeCourse>; projectedFinal: number | null }) {
  const failed = result.thresholdFailed;
  const pending = result.courseworkThresholdStatus === 'pending' || result.finalThresholdStatus === 'pending';
  return (
    <div className={`grade-threshold-check${failed ? ' failed' : pending ? ' pending' : ' met'}`}>
      <div className="threshold-summary"><span>Pass thresholds</span><strong>{failed ? 'Needs attention' : pending ? 'Waiting for marks' : 'Cleared'}</strong></div>
      <div className="threshold-values">
        {course.finalExamWeight < 100 && <div className={result.courseworkThresholdStatus}><span>Coursework</span><p><strong>{result.projectedCourseworkPercent === null ? '—' : `${result.projectedCourseworkPercent.toFixed(1)}%`}</strong><i>/ {TARUMT_COURSEWORK_THRESHOLD}% min</i></p></div>}
        {course.finalExamWeight > 0 && <div className={result.finalThresholdStatus}><span>Final</span><p><strong>{projectedFinal === null ? '—' : `${projectedFinal.toFixed(1)}%`}</strong><i>/ {TARUMT_FINAL_THRESHOLD}% min</i></p></div>}
      </div>
    </div>
  );
}

function GradeRouteAdvisory({ result }: { result: ReturnType<typeof calculateGradeCourse> }) {
  const courseworkFailed = result.courseworkThresholdStatus === 'failed';
  const finalFailed = result.finalThresholdStatus === 'failed';
  if (!courseworkFailed && !finalFailed) return null;
  if (courseworkFailed && finalFailed) return (
    <div className="grade-route-advisory" role="status"><strong>Both pass thresholds are missed in this projection.</strong><span>The projected result is F. A higher final mark cannot repair the coursework threshold, and resit or repeat eligibility cannot be decided from a local plan. Wait for TARUMT’s official outcome.</span></div>
  );
  if (courseworkFailed) return (
    <div className="grade-route-advisory" role="status"><strong>Coursework threshold missed.</strong><span>The projected result is F, and no final mark can repair it. TARUMT may consider a make-good or require a repeat depending on the official result; Tendo cannot determine that from this local plan.</span></div>
  );
  return (
    <div className="grade-route-advisory" role="status"><strong>Final threshold missed in this what-if.</strong><span>The projected result is F. A resit is not automatic: eligibility depends on the official final mark, CGPA, fulfilled coursework threshold, and the Board of Examiners.</span></div>
  );
}

function normalizeGradePlan(course: GradeCoursePlan): GradeCoursePlan {
  if (course.componentWeightMode === 'coursework') return course;
  const courseworkWeight = 100 - course.finalExamWeight;
  return {
    ...course,
    componentWeightMode: 'coursework',
    components: course.components.map((component) => ({
      ...component,
      expectedScore: component.expectedScore ?? null,
      weight: courseworkWeight > 0 ? (component.weight / courseworkWeight) * 100 : component.weight,
    })),
  };
}

function formatGradeComponent(component: GradeComponent): string {
  if (component.score !== null) return `${component.score}/${component.maximum ?? '—'} actual`;
  if (component.expectedScore != null) return `${component.expectedScore}/${component.maximum ?? '—'} expected`;
  return 'marks pending';
}
