import { useRef, useState } from 'react';
import type { PaSourceCheck, PaSourceRef } from '../shared/pa';
import { Dialog } from './Dialog';
import { calendarDescriptionText } from './calendar-description';

const sourceNames: Record<PaSourceRef['kind'], string> = {
  planner: 'Planner', marks: 'Marks', exam: 'Official exam', class: 'Class',
  calendar: 'Google Calendar', archive: 'Past semester',
};

function checkedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat('en-MY', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur',
  }).format(date);
}

export function TendoAiSources({ sources, onOpenSource, onOpenCalendar, onCheckSource }: {
  sources: PaSourceRef[];
  onOpenSource: (source: PaSourceRef) => void;
  onOpenCalendar: (source: PaSourceRef) => Promise<string | null>;
  onCheckSource: (source: PaSourceRef) => Promise<PaSourceCheck | null>;
}) {
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<number, PaSourceCheck | null>>({});
  const checkGeneration = useRef(0);
  if (!sources.length) return null;

  async function showSources() {
    const generation = ++checkGeneration.current;
    setError(null);
    setChecks({});
    setOpen(true);
    let nextIndex = 0;
    await Promise.all(Array.from({ length: Math.min(3, sources.length) }, async () => {
      while (nextIndex < sources.length) {
        const index = nextIndex++;
        let check: PaSourceCheck | null = null;
        try { check = await onCheckSource(sources[index]); } catch { /* A failed check is shown as unavailable. */ }
        if (checkGeneration.current !== generation) return;
        setChecks((current) => ({ ...current, [index]: check ?? {
          status: 'unavailable', checkedAt: new Date().toISOString(), fields: [],
        } }));
      }
    }));
  }

  function closeSources() {
    checkGeneration.current += 1;
    setOpen(false);
  }

  async function openCalendar(source: PaSourceRef) {
    if (busyId) return;
    setBusyId(source.id);
    setError(null);
    const failure = await onOpenCalendar(source);
    setBusyId(null);
    if (failure) setError(failure);
  }

  return <>
    <button type="button" className="pa-sources-row" onClick={() => void showSources()}
      aria-label={`Sources, ${sources.length} cited ${sources.length === 1 ? 'record' : 'records'}`}>
      <span>Sources</span><strong>{sources.length}</strong><span aria-hidden="true">↗</span>
    </button>
    {open && <Dialog className="editor-dialog wide pa-sources-dialog" titleId="pa-sources-title" onClose={closeSources}>
      <button type="button" className="dialog-close" aria-label="Close" onClick={closeSources}>×</button>
      <span className="eyebrow">Tendo AI</span><h2 id="pa-sources-title">Sources for this answer</h2>
      <p className="form-intro">These are the records cited in this reply, not everything Tendo AI checked.</p>
      <div className="pa-sources-list">
        {sources.map((source, index) => <article className="pa-source-record" key={`${source.kind}:${source.id}:${index}`}>
          <div className="pa-source-record-heading"><span>{sourceNames[source.kind]}</span>
            {source.snapshot?.checkedAt && <small>Checked {checkedAt(source.snapshot.checkedAt)}</small>}</div>
          <strong>{source.label}</strong>
          {checks[index]?.status === 'changed' && <p className="pa-source-change" role="status">Changed since this answer</p>}
          {checks[index]?.status === 'removed' && <p className="pa-source-change" role="status">Source removed since this answer</p>}
          {checks[index]?.status === 'unavailable' && <p className="pa-source-old-note">Current source could not be checked.</p>}
          {checks[index]?.status === 'unknown' && <p className="pa-source-old-note">Current record found; this older answer cannot be compared.</p>}
          {!Object.hasOwn(checks, index) && <p className="pa-source-old-note">Checking current record…</p>}
          {source.snapshot?.fields.length ? <dl>{source.snapshot.fields.map((field, fieldIndex) =>
            <div key={`${field.label}:${fieldIndex}`}><dt>{field.label}</dt><dd className="pa-source-value">{source.kind === 'calendar' && field.label === 'Details'
              ? calendarDescriptionText(field.value) : field.value}</dd></div>)}</dl>
            : <p className="pa-source-old-note">This older answer did not save a source snapshot.</p>}
          {source.kind === 'calendar' ? <button type="button" className="secondary-button compact"
            disabled={busyId !== null || !(source.snapshot?.calendarId ?? source.calendarId) || checks[index]?.status === 'removed'}
            onClick={() => void openCalendar(source)}>
            {busyId === source.id ? 'Opening…' : 'Open in Google Calendar'}
          </button> : checks[index]?.status !== 'removed' && <button type="button" className="secondary-button compact"
            onClick={() => { closeSources(); onOpenSource(source); }}>Open current record</button>}
        </article>)}
      </div>
      {error && <p className="pa-error" role="alert">{error}</p>}
    </Dialog>}
  </>;
}
