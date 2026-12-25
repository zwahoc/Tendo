import { useState } from 'react';
import type { ExamRecord, ExamTimetable, OfficialExamSnapshot, PlannerItem } from '../shared/contracts';
import { Dialog } from './Dialog';
import { NotificationSettingsDialog } from './NotificationSettingsDialog';

export function examClock(time: string): string {
  const date = new Date(`2026-01-01T${time}:00+08:00`);
  return Number.isNaN(date.valueOf()) ? time : new Intl.DateTimeFormat('en-MY', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kuala_Lumpur' }).format(date);
}

export function examEndTime(record: ExamRecord): string {
  const start = new Date(`${record.examDate}T${record.startTime}:00+08:00`);
  if (Number.isNaN(start.valueOf())) return 'Time unavailable';
  return new Intl.DateTimeFormat('en-MY', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(start.valueOf() + record.durationMinutes * 60_000));
}

export function OfficialExamDetailsBlock({ details, compact = false }: { details: OfficialExamSnapshot; compact?: boolean }) {
  const date = new Intl.DateTimeFormat('en-MY', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(`${details.examDate}T12:00:00+08:00`));
  return <section className={`official-exam-note${compact ? ' is-compact' : ''}`} aria-label="Official exam details">
    <header><span>Official exam details</span><b>Managed by TARUMT</b></header>
    <strong>{details.courseCode} · {details.courseName}</strong>
    <dl>
      <div><dt>Date and time</dt><dd>{date} · {examClock(details.startTime)} · {details.durationMinutes} min</dd></div>
      <div><dt>Venue and seating</dt><dd>{details.venue ?? 'Venue pending'} · {details.seatingRange ? `Seat ${details.seatingRange}` : 'Seating pending'}</dd></div>
      <div><dt>Index No</dt><dd>{details.candidateIndex ?? 'Pending release'}</dd></div>
      <div><dt>TARUMT codes</dt><dd>{[details.examCode, details.paperCode].filter(Boolean).join(' · ') || 'Not supplied'}</dd></div>
    </dl>
  </section>;
}

export function ExamDetailDialog({ record, linkedItem = null, linkCandidates = [], tracking = false, onTrack, onOpenLinked, onClose }: {
  record: ExamRecord;
  linkedItem?: PlannerItem | null;
  linkCandidates?: PlannerItem[];
  tracking?: boolean;
  onTrack?: (plannerItemId?: string | null) => Promise<void>;
  onOpenLinked?: (item: PlannerItem) => void;
  onClose: () => void;
}) {
  const date = new Intl.DateTimeFormat('en-MY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(`${record.examDate}T12:00:00+08:00`));
  return <Dialog as="section" className="editor-dialog exam-detail-dialog" titleId="exam-detail-title" initialFocusSelector=".dialog-close" onClose={onClose}>
    <button className="dialog-close" type="button" onClick={onClose} aria-label="Close">×</button>
    <span className="eyebrow">Official TARUMT exam</span>
    <h2 id="exam-detail-title">{record.courseName}</h2>
    <p className="form-intro">{record.courseCode} · {record.sessionDescription}</p>
    <dl className="exam-detail-grid">
      <div><dt>Date</dt><dd>{date}</dd></div>
      <div><dt>Time</dt><dd>{examClock(record.startTime)} – {examEndTime(record)}</dd></div>
      <div><dt>Venue</dt><dd>{record.venue ?? 'Pending release'}</dd></div>
      <div><dt>Published seating range</dt><dd>{record.seatingRange ?? 'Pending release'}</dd></div>
      <div><dt>Index No</dt><dd>{record.candidateIndex ?? 'Pending release'}</dd></div>
      <div><dt>TARUMT code</dt><dd>{record.paperCode || '—'}</dd></div>
    </dl>
    <p className="exam-detail-footnote">A published seating range identifies a block, not one exact desk. Last checked {new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(record.observedAt))}.</p>
    {onTrack && <section className="exam-planner-link-panel">
      <h3>{linkedItem ? 'Tracked in Planner' : 'Track this exam in Planner'}</h3>
      {linkedItem ? <><p>The official schedule is linked to <strong>{linkedItem.title}</strong>.</p>{linkCandidates.length > 0 && <div className="exam-link-candidates"><span>Combine with an existing Final exam item</span>{linkCandidates.map((item) => <div className="exam-link-candidate" key={item.id}><span><strong>{item.title}</strong><small>{item.courseCode} · {item.status}</small></span><button className="primary-button compact" disabled={tracking} type="button" aria-label={`Merge into ${item.title}`} onClick={() => void onTrack(item.id)}>{tracking ? 'Merging…' : 'Merge items'}</button></div>)}</div>}<div className="exam-planner-link-actions"><button className="secondary-button compact" type="button" onClick={() => onOpenLinked?.(linkedItem)}>Open linked item</button></div></>
        : <><p>Add personal progress, notes, attachments and reminders without making the official details editable.</p>{linkCandidates.length > 0 ? <><div className="exam-link-candidates"><span>Suggested existing item</span>{linkCandidates.map((item) => <div className="exam-link-candidate" key={item.id}><span><strong>{item.title}</strong><small>{item.courseCode} · {item.status}</small></span><button className="primary-button compact" disabled={tracking} type="button" aria-label={`Link ${item.title}`} onClick={() => void onTrack(item.id)}>{tracking ? 'Linking…' : 'Link item'}</button></div>)}</div><button className="exam-create-separate" disabled={tracking} type="button" onClick={() => void onTrack(null)}>Create a separate Planner item</button></>
          : <div className="exam-planner-link-actions"><button className="primary-button compact" disabled={tracking} type="button" onClick={() => void onTrack(null)}>{tracking ? 'Adding…' : 'Create linked Planner item'}</button></div>}</>}
    </section>}
  </Dialog>;
}

export function OfficialExamsSection({ accountId, demo, timetable, loading, trackedExamIds = new Set(), onRefresh, onSelect }: {
  accountId: string;
  demo: boolean;
  timetable: ExamTimetable | null;
  loading: boolean;
  trackedExamIds?: Set<string>;
  onRefresh: () => Promise<void>;
  onSelect: (record: ExamRecord) => void;
}) {
  const [alertsOpen, setAlertsOpen] = useState(false);
  const records = timetable?.records ?? [];
  const lastChecked = timetable?.lastSuccessfulAt
    ? new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(timetable.lastSuccessfulAt)) : null;
  return <section className="official-exams-section">
    <div className="planner-view-heading official-exams-heading">
      <div><span className="eyebrow">Official exam timetable</span><h2>{timetable?.sessionDescription ?? 'Examination timetable'}</h2><p>{records.length ? `${records.length} ${records.length === 1 ? 'exam' : 'exams'} saved for this Profile.` : 'TARUMT has not released an exam timetable for this Profile yet.'}</p></div>
      <div className="official-exams-actions"><button type="button" className="attendance-alert-shortcut" onClick={() => setAlertsOpen(true)} aria-label="Configure exam alerts"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg></button><button type="button" className="secondary-button compact" disabled={loading || demo} onClick={() => void onRefresh()}>{loading ? 'Checking…' : 'Check official timetable'}</button></div>
    </div>
    {timetable?.message && <p className="official-exams-message">{timetable.message}</p>}
    {records.length > 0 && <>
      <div className="official-exams-meta"><span>Index No</span><strong>{timetable?.candidateIndex ?? 'Pending release'}</strong><span>{lastChecked ? `Last checked ${lastChecked}` : ''}</span></div>
      <div className="official-exams-list">{records.map((record) => {
        const date = new Date(`${record.examDate}T12:00:00+08:00`);
        const month = new Intl.DateTimeFormat('en-MY', { month: 'short', timeZone: 'Asia/Kuala_Lumpur' }).format(date);
        return <button type="button" className="official-exam-row" key={record.id} onClick={() => onSelect(record)} aria-label={`View ${record.courseName} exam details`}>
          <span className="official-exam-date"><strong>{Number(record.examDate.slice(-2))}</strong><small>{month.toUpperCase()}</small></span>
          <span className="official-exam-course"><small>{record.courseCode}</small><strong>{record.courseName}</strong><span>{examClock(record.startTime)} – {examEndTime(record)} · {record.durationMinutes / 60}h</span>{trackedExamIds.has(record.id) && <em>Tracked in Planner</em>}</span>
          <span className="official-exam-field"><small>Venue</small><strong>{record.venue ?? 'Pending release'}</strong></span>
          <span className="official-exam-field"><small>Seating range</small><strong>{record.seatingRange ?? 'Pending release'}</strong></span>
          {record.paperCode && <span className="official-exam-code" aria-label={`TARUMT paper code ${record.paperCode}`}>{record.paperCode}</span>}
        </button>;
      })}</div>
    </>}
    {records.length === 0 && <div className="official-exams-empty">Check again when TARUMT opens the examination timetable.</div>}
    {alertsOpen && <NotificationSettingsDialog accountId={accountId} demo={demo} section="exam" onClose={() => setAlertsOpen(false)} />}
  </section>;
}
