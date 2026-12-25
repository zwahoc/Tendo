import { useEffect, useRef, useState } from 'react';
import type {
  AttendanceHistoryClassType,
  AttendanceHistoryCursor,
  AttendanceHistoryPage,
  AttendanceReceipt,
} from '../shared/contracts';
import { CalendarIcon } from './UiIcons';
import { MALAYSIA_TIMEZONE } from './academic-calendar';

function classClock(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return value || 'Time pending';
  return new Intl.DateTimeFormat('en-MY', {
    timeZone: MALAYSIA_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(parsed);
}

function classTypeLabel(receipt: AttendanceReceipt): string {
  if (receipt.classType === 'lecture') return 'L';
  if (receipt.classType === 'tutorial') return 'T';
  if (receipt.classType === 'practical') return 'P';
  return '—';
}

function classDate(receipt: AttendanceReceipt): string {
  const value = receipt.classStartsAt || receipt.takenAt;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return value || 'Date unavailable';
  return new Intl.DateTimeFormat('en-MY', {
    timeZone: MALAYSIA_TIMEZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

function classTime(receipt: AttendanceReceipt): string {
  if (receipt.classStartsAt && receipt.classEndsAt) {
    return `${classClock(receipt.classStartsAt)} – ${classClock(receipt.classEndsAt)}`;
  }
  return receipt.classTime || 'Class time unavailable';
}

function punchTime(receipt: AttendanceReceipt): string {
  const parsed = new Date(receipt.takenAt);
  if (Number.isNaN(parsed.valueOf())) return receipt.takenAt;
  return new Intl.DateTimeFormat('en-MY', {
    timeZone: MALAYSIA_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(parsed);
}

function receiptSortAt(receipt: AttendanceReceipt): string {
  return receipt.classStartsAt || receipt.takenAt;
}

function localDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return value.slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MALAYSIA_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(parsed);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return `${read('year')}-${read('month')}-${read('day')}`;
}

function demoPage(
  receipts: AttendanceReceipt[],
  classType: AttendanceHistoryClassType | null,
  from: string,
  to: string,
): AttendanceHistoryPage {
  const items = receipts
    .filter((receipt) => !classType || receipt.classType === classType)
    .filter((receipt) => !from || localDate(receiptSortAt(receipt)) >= from)
    .filter((receipt) => !to || localDate(receiptSortAt(receipt)) <= to)
    .sort((left, right) => receiptSortAt(right).localeCompare(receiptSortAt(left)))
    .slice(0, 20);
  return { items, hasMore: false, nextCursor: null };
}

function HistoryDateField({ label, value, min, max, invalid, describedBy, onChange }: {
  label: string;
  value: string;
  min?: string;
  max?: string;
  invalid: boolean;
  describedBy?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="history-date-field">
      <span>{label}</span>
      <span className="history-date-control">
        <input
          type="date"
          value={value}
          min={min}
          max={max}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          onClick={(event) => event.currentTarget.showPicker?.()}
          onChange={(event) => onChange(event.target.value)}
        />
        <CalendarIcon />
      </span>
    </label>
  );
}

function ReceiptCard({ receipt, full, revealed, onReveal }: {
  receipt: AttendanceReceipt;
  full?: boolean;
  revealed: boolean;
  onReveal: () => void;
}) {
  return (
    <article className={full ? 'history-receipt' : 'mini-receipt'}>
      <span className="mini-receipt-hole" />
      {full && <div className="history-receipt-stamp"><time>{classDate(receipt)}</time><b aria-label={receipt.classType ?? 'Class type unavailable'}>{classTypeLabel(receipt)}</b></div>}
      <div className="history-receipt-course">
        <strong>{receipt.courseCode}</strong>
        <span>{receipt.courseName}</span>
        {!full && <span className="receipt-class-line"><b aria-label={receipt.classType ?? 'Class type unavailable'}>{classTypeLabel(receipt)}</b><span><strong>{classDate(receipt)}</strong><i>{classTime(receipt)}</i></span></span>}
        {full && <div className="history-class-facts"><span>{classTime(receipt)}</span><span>{receipt.venue || 'Venue unavailable'}</span><span>{receipt.lecturer}</span></div>}
      </div>
      <div className="receipt-meta">
        <span>Punched {punchTime(receipt)}</span>
        {receipt.percentageAfter !== null && full && <span>{receipt.percentageAfter}% after punch</span>}
        {receipt.code && <button type="button" onClick={onReveal}>{revealed ? <span className="copyable-text">{receipt.code}</span> : 'Reveal code'}</button>}
      </div>
    </article>
  );
}

function FullHistory({ accountId, demoReceipts, revision }: { accountId: string; demoReceipts?: AttendanceReceipt[]; revision: string }) {
  const [classType, setClassType] = useState<AttendanceHistoryClassType | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [items, setItems] = useState<AttendanceReceipt[]>([]);
  const [cursor, setCursor] = useState<AttendanceHistoryCursor | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const requestId = useRef(0);
  const invalidRange = Boolean(from && to && from > to);
  const rangeErrorId = 'attendance-history-range-error';

  useEffect(() => {
    const id = ++requestId.current;
    setItems([]);
    setCursor(null);
    setHasMore(false);
    setRevealed(new Set());
    if (invalidRange) {
      setLoading(false);
      setError('Start date cannot be after end date.');
      return;
    }
    setLoading(true);
    setError(null);
    void (async () => {
      const result = demoReceipts
        ? { ok: true as const, data: demoPage(demoReceipts, classType, from, to) }
        : await window.tendo.listAttendanceHistory({ accountId, limit: 20, classType, from: from || null, to: to || null });
      if (id !== requestId.current) return;
      setLoading(false);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setItems(result.data.items);
      setCursor(result.data.nextCursor);
      setHasMore(result.data.hasMore);
    })();
  }, [accountId, classType, demoReceipts, from, invalidRange, revision, to]);

  async function loadMore() {
    if (!cursor || loading || demoReceipts) return;
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    const result = await window.tendo.listAttendanceHistory({ accountId, limit: 20, cursor, classType, from: from || null, to: to || null });
    if (id !== requestId.current) return;
    setLoading(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setItems((current) => [...current, ...result.data.items]);
    setCursor(result.data.nextCursor);
    setHasMore(result.data.hasMore);
  }

  return (
    <div className="attendance-history-workspace">
      <div className="history-filter-desk">
        <fieldset>
          <legend>Class type</legend>
          <div className="history-type-filter">
            {([
              [null, 'All'], ['lecture', 'L'], ['tutorial', 'T'], ['practical', 'P'],
            ] as Array<[AttendanceHistoryClassType | null, string]>).map(([value, label]) => (
              <button type="button" key={label} aria-pressed={classType === value} onClick={() => setClassType(value)}>{label}</button>
            ))}
          </div>
        </fieldset>
        <HistoryDateField label="Start date" value={from} max={to || undefined} invalid={invalidRange} describedBy={invalidRange ? rangeErrorId : undefined} onChange={setFrom} />
        <span className="history-range-mark">to</span>
        <HistoryDateField label="End date" value={to} min={from || undefined} invalid={invalidRange} describedBy={invalidRange ? rangeErrorId : undefined} onChange={setTo} />
        <button className="quiet-button history-clear" type="button" disabled={!classType && !from && !to} onClick={() => { setClassType(null); setFrom(''); setTo(''); }}>Clear</button>
      </div>

      <div className="history-result-line"><strong>{items.length}</strong>{' '}<span>punch{items.length === 1 ? '' : 'es'} loaded · newest first</span></div>
      {error && <div id={invalidRange ? rangeErrorId : undefined} className="cache-banner" role="alert">{error}</div>}
      {!error && loading && items.length === 0 && <div className="empty-receipts">Loading Paper Trail…</div>}
      {!error && !loading && items.length === 0 && <div className="empty-receipts"><strong>No punches match these filters.</strong><span>Change the class type or date range to widen the trail.</span></div>}
      {items.length > 0 && <div className="history-receipt-list">{items.map((receipt) => (
        <ReceiptCard
          key={receipt.id}
          receipt={receipt}
          full
          revealed={revealed.has(receipt.id)}
          onReveal={() => setRevealed((current) => {
            const next = new Set(current);
            next.has(receipt.id) ? next.delete(receipt.id) : next.add(receipt.id);
            return next;
          })}
        />
      ))}</div>}
      {hasMore && <button className="secondary-button history-load-more" type="button" disabled={loading} onClick={() => void loadMore()}>{loading ? 'Loading…' : 'Load 20 more'}</button>}
      {!hasMore && items.length > 0 && <p className="history-end">End of Paper Trail</p>}
    </div>
  );
}

export function AttendanceHistorySection({ accountId, receipts, demo }: { accountId: string; receipts: AttendanceReceipt[]; demo: boolean }) {
  const [full, setFull] = useState(false);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());

  return (
    <section className={`section-block receipts-section${full ? ' is-full-history' : ''}`}>
      <div className="section-heading history-heading">
        <div><span className="eyebrow">Paper trail</span><h2>{full ? 'Attendance history' : 'Recent successful punches'}</h2></div>
        {full
          ? <button className="quiet-button" type="button" onClick={() => setFull(false)}>← Back to recent</button>
          : <div className="history-heading-actions"><button className="secondary-button" type="button" onClick={() => setFull(true)}>View full history →</button></div>}
      </div>
      {full ? <FullHistory accountId={accountId} demoReceipts={demo ? receipts : undefined} revision={receipts[0]?.id ?? 'empty'} /> : receipts.length === 0 ? (
        <div className="empty-receipts">Successful punches made in Tendo will collect here.</div>
      ) : (
        <div className="receipt-history-preview">
          <div className="receipt-list">{receipts.slice(0, 4).map((receipt) => (
            <ReceiptCard
              key={receipt.id}
              receipt={receipt}
              full
              revealed={revealed.has(receipt.id)}
              onReveal={() => setRevealed((current) => {
                const next = new Set(current);
                next.has(receipt.id) ? next.delete(receipt.id) : next.add(receipt.id);
                return next;
              })}
            />
          ))}</div>
          <footer>Showing the latest {Math.min(4, receipts.length)} punch{Math.min(4, receipts.length) === 1 ? '' : 'es'}{receipts.length > 4 ? ` of ${receipts.length} loaded` : ''} · newest first</footer>
        </div>
      )}
    </section>
  );
}
