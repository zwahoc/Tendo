import { createHash } from 'node:crypto';
import type { ExamRecord } from '../../shared/contracts';
import type { ExamTimetableResponse } from '../../shared/validation';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function value(record: Record<string, unknown>, ...fields: string[]): string {
  for (const field of fields) {
    const raw = record[field];
    if (typeof raw === 'string' || typeof raw === 'number') {
      const text = String(raw).trim();
      if (text && text !== '-') return text;
    }
  }
  return '';
}

function examDate(record: Record<string, unknown>): string | null {
  const year = Number(value(record, 'fexyear'));
  const rawMonth = value(record, 'fexmonth');
  const month = /^\d+$/.test(rawMonth) ? Number(rawMonth) : MONTHS.indexOf(rawMonth.toLowerCase().slice(0, 3)) + 1;
  const day = Number(value(record, 'fexday'));
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${candidate}T12:00:00+08:00`);
  return Number.isNaN(parsed.valueOf()) || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed) !== candidate ? null : candidate;
}

function examStartTime(record: Record<string, unknown>): string | null {
  const input = value(record, 'ftime', 'fsummary');
  const match = input.match(/\b(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  const marker = match[3]?.toUpperCase();
  if (marker === 'PM' && hour < 12) hour += 12;
  if (marker === 'AM' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function duration(record: Record<string, unknown>): number {
  const hours = Number(value(record, 'fhour') || 0);
  const minutes = Number(value(record, 'fminute') || 0);
  const combined = hours * 60 + minutes;
  if (combined > 0 && combined <= 1440) return combined;
  const summary = value(record, 'fsummary');
  const hourMatch = summary.match(/\((\d+(?:\.\d+)?)h\)/i);
  return hourMatch ? Number(hourMatch[1]) * 60 : 0;
}

function venueAndRange(record: Record<string, unknown>): { venue: string | null; seatingRange: string | null } {
  const summary = value(record, 'fsummary');
  const summaryMatch = summary.match(/,\s*([^,()]+?)\s*\((\d+\s*[-–]\s*\d+)\)/);
  const venue = value(record, 'fvenue', 'fvenue_label', 'froom', 'froom_label', 'flocation', 'fplace') || summaryMatch?.[1]?.trim() || null;
  const from = value(record, 'ffrsit');
  const to = value(record, 'ftosit');
  const range = from && to ? `${from}–${to}` : value(record, 'fseatingrange', 'fseat_range') || summaryMatch?.[2]?.replace(/\s*[-–]\s*/, '–') || null;
  return { venue, seatingRange: range };
}

export function normalizeExamTimetable(accountId: string, response: ExamTimetableResponse, observedAt: string, identityKey = accountId): ExamRecord[] {
  if (response.msg !== 'success') return [];
  const sessionDescription = response.sessionDesc?.trim() ?? '';
  const periodIdentity = sessionDescription.toLowerCase().replace(/\b(?:provisional|final)\b/g, '').replace(/\s+/g, ' ').trim();
  const candidateIndex = response.findexno?.trim() && response.findexno.trim() !== '-' ? response.findexno.trim() : null;
  const records = response.rec ?? [];
  const occurrences = new Map<string, number>();
  const normalized = records.map((record, index) => {
    const courseCode = value(record, 'funits');
    const date = examDate(record);
    const startTime = examStartTime(record);
    const durationMinutes = duration(record);
    if (!courseCode || !date || !startTime || durationMinutes <= 0) {
      throw new Error(`Exam record ${index + 1} is missing its course, date, start time, or duration.`);
    }
    const examCode = value(record, 'fexmtype');
    const paperCode = value(record, 'fpaptype');
    const sittingCode = value(record, 'fsitting');
    const identity = [identityKey, periodIdentity, courseCode, examCode, paperCode, sittingCode].join('|');
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    const id = createHash('sha256').update(`${identity}|${occurrence}`).digest('hex').slice(0, 32);
    return {
      id, accountId, sessionDescription, candidateIndex, courseCode,
      courseName: value(record, 'fdesc') || courseCode,
      examDate: date, startTime, durationMinutes,
      summary: value(record, 'fsummary'), examCode, paperCode,
      ...venueAndRange(record), observedAt,
    } satisfies ExamRecord;
  });
  return normalized.sort((left, right) => `${left.examDate}${left.startTime}`.localeCompare(`${right.examDate}${right.startTime}`));
}
