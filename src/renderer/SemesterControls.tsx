import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import type { SemesterWorkspace } from '../shared/contracts';
import { Dialog } from './Dialog';
import { semesterName, semesterIdentifierConfirmation } from '../shared/semesters';

export function SemesterSelector({ semesters, selectedId, open, onOpenChange, onSelect, onManage }: {
  semesters: SemesterWorkspace[];
  selectedId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (id: string | null) => void;
  onManage: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; placement: 'above' | 'below' } | null>(null);
  const current = semesters.find((semester) => semester.status === 'current');
  const selected = semesters.find((semester) => semester.id === selectedId) ?? current;
  useEffect(() => {
    if (!open) return;
    const reposition = () => {
      const trigger = rootRef.current?.querySelector<HTMLButtonElement>('.semester-selector-trigger');
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const width = Math.min(290, window.innerWidth - 24);
      const menuHeight = menuRef.current?.offsetHeight ?? 300;
      const below = window.innerHeight - rect.bottom - 12;
      const placement = below < menuHeight && rect.top > below ? 'above' : 'below';
      const top = placement === 'above' ? Math.max(12, rect.top - menuHeight - 7) : rect.bottom + 7;
      setPosition({ left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)), top, placement });
    };
    const closeOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) onOpenChange(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false);
    };
    reposition();
    document.addEventListener('mousedown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('mousedown', closeOutside);
      document.removeEventListener('keydown', closeEscape);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open, onOpenChange, semesters.length]);
  if (!current) return null;
  return <div ref={rootRef} className="semester-selector">
    <button className={`semester-selector-trigger${selected?.status === 'closed' ? ' is-archive' : ''}`} type="button" aria-expanded={open} aria-label={`Choose semester, ${semesterName(selected)}`} title={semesterName(selected)} onClick={() => onOpenChange(!open)}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4m8-4v4M4 10h16" /></svg><span>{semesterName(selected)}</span><b>⌄</b></button>
    {open && position && createPortal(<div ref={menuRef} className={`semester-selector-menu ${position.placement}`} style={{ left: position.left, top: position.top }}><span className="eyebrow">Current semester</span><button className="semester-selector-option" type="button" onClick={() => { onSelect(null); onOpenChange(false); }}><strong>{semesterName(current)}</strong><small>{current.sessionKey ? 'Active workspace' : 'Confirm identifier in Manage semesters'}</small></button><span className="eyebrow">Past semesters</span>{semesters.filter((semester) => semester.status === 'closed').map((semester) => <button className="semester-selector-option" type="button" key={semester.id} onClick={() => { onSelect(semester.id); onOpenChange(false); }}><strong>{semesterName(semester)}</strong><small>Read only</small></button>)}<button className="semester-manage-link" type="button" onClick={() => { onOpenChange(false); onManage(); }}>Manage semesters →</button></div>, document.body)}
  </div>;
}

export function ManageSemestersDialog({ semesters, onClose, onView, onCloseSemester, onSetIdentifier }: {
  semesters: SemesterWorkspace[];
  onClose: () => void;
  onView: (id: string) => void;
  onCloseSemester: (label: string) => Promise<string | null>;
  onSetIdentifier?: (id: string, identifier: string, confirmation: string) => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [nextLabel, setNextLabel] = useState('Next semester');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<SemesterWorkspace | null>(null);
  const [identifier, setIdentifier] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const current = semesters.find((semester) => semester.status === 'current');
  const edit = (semester: SemesterWorkspace) => { setEditing(semester); setIdentifier(semester.sessionKey ?? ''); setConfirmation(''); setError(null); };
  if (editing) {
    const required = semesterIdentifierConfirmation(editing.sessionKey, identifier);
    return <Dialog className="editor-dialog semester-manage-dialog" titleId="semester-identifier-title" onClose={onClose}>
      <button className="dialog-close" type="button" aria-label="Close" onClick={onClose}>×</button>
      <span className="eyebrow">Semester identifier</span><h2 id="semester-identifier-title">{editing.sessionKey ? 'Correct identifier' : 'Confirm identifier'}</h2>
      <p className="form-intro">{semesterName(editing)}. Once assigned, the identifier stays locked during automatic refresh and sync.
        This explicit correction changes identity, not the membership of its records.</p>
      <label className="semester-name-field">Identifier<input value={identifier} inputMode="numeric" maxLength={6}
        onChange={(event) => { setIdentifier(event.target.value); setConfirmation(''); }} placeholder="202609" /></label>
      <label className="semester-name-field">Type {required} to confirm<input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
      {error && <p role="alert" className="inline-error">{error}</p>}
      <div className="semester-dialog-actions"><button className="secondary-button" type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
        <button className="primary-button" type="button" disabled={busy || !/^\d{4}(?:0[1-9]|1[0-2])$/.test(identifier)
          || identifier === editing.sessionKey || confirmation !== required} onClick={() => void (async () => {
            setBusy(true); const failure = await onSetIdentifier?.(editing.id, identifier, confirmation); setBusy(false);
            if (failure) setError(failure); else setEditing(null);
          })()}>Save identifier</button></div>
    </Dialog>;
  }
  return <Dialog as="section" className="editor-dialog wide semester-manage-dialog" titleId="semester-manage-title" initialFocusSelector=".dialog-close" onClose={onClose}>
    <button className="dialog-close" type="button" onClick={onClose} aria-label="Close">×</button>
    <span className="eyebrow">Semester workspace</span><h2 id="semester-manage-title">{confirming ? `Close ${semesterName(current)}?` : 'Manage semesters'}</h2>
    {confirming ? <>
      <p className="form-intro">Courses, attendance, Planner work, grade plans, and exams will move into a read-only archive. The new semester starts empty with a pending identifier.</p>
      <label className="semester-name-field"><span>Name the new semester</span><input value={nextLabel} maxLength={80} onChange={(event) => setNextLabel(event.target.value)} /></label>
      {error && <div className="inline-error" role="alert">{error}</div>}
      <div className="semester-dialog-actions"><button className="secondary-button" type="button" onClick={() => setConfirming(false)}>Keep semester open</button>
        <button className="primary-button" type="button" disabled={busy || !nextLabel.trim()} onClick={() => void (async () => {
          setBusy(true); const failure = await onCloseSemester(nextLabel); setBusy(false); if (failure) setError(failure);
        })()}>{busy ? 'Closing…' : 'Close and start new'}</button></div>
    </> : <>
      <p className="form-intro">Semester identifiers stay locked after assignment. Only an explicit correction changes them.</p>
      <div className="semester-manage-current"><span className="eyebrow">Current semester</span><strong>{semesterName(current)}</strong>
        {current && onSetIdentifier && <button className="secondary-button compact" type="button" onClick={() => edit(current)}>{current.sessionKey ? 'Correct identifier' : 'Set identifier'}</button>}
        <button className="secondary-button compact" type="button" disabled={!current?.sessionKey} onClick={() => setConfirming(true)}>Close semester</button>
      </div><span className="eyebrow">Past semesters</span><div className="semester-manage-list">{semesters.filter((semester) => semester.status === 'closed').map((semester) => <div key={semester.id}>
        <span><strong>{semesterName(semester)}</strong><small>Read only</small></span>
        {onSetIdentifier && <button type="button" onClick={() => edit(semester)}>Correct identifier</button>}
        <button type="button" onClick={() => { onView(semester.id); onClose(); }}>View →</button>
      </div>)}</div>
    </>}
  </Dialog>;
}
