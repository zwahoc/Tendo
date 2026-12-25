import { createHash } from 'node:crypto';
import type { OfficialCourseResult, OfficialResults, OfficialTermResult } from '../../shared/contracts';
import type { CurrentResultsResponse, OverallResultsResponse } from '../../shared/validation';

type ResultTerm = NonNullable<CurrentResultsResponse['rec']>['exams'][number];

function course(item: ResultTerm['courses'][number]): OfficialCourseResult {
  return {
    courseCode: String(item.funits ?? ''), courseName: item.fdesc ?? 'Unnamed course',
    grade: item.fgrade ?? '', previousGrade: item.fpgrade ?? '', paperType: item.fpaptype ?? '',
    sitting: item.fsitting ?? '', failed: item.ffailind === 'Y',
  };
}

function term(item: ResultTerm): OfficialTermResult {
  const identity = [item.fsession, item.fsche, item.ftche, item.fexmtype].join('|');
  return {
    id: createHash('sha256').update(identity).digest('hex').slice(0, 24),
    session: item.fsession ?? '', semesterCredits: item.fsche ?? '', totalEarnedCredits: item.ftche ?? '',
    examTypeCode: item.fexmtype ?? '', upstreamTermCode: item.ftermstatus ?? '', gpa: item.fgpa ?? '',
    cgpa: item.fcgpa ?? '', releaseDate: item.fdaterel ?? '', deanList: item.fdeanlist ?? '',
    courses: item.courses.map(course),
  };
}

export function normalizeOfficialResults(current: CurrentResultsResponse | null, overall: OverallResultsResponse | null, previous: OfficialResults | null = null): OfficialResults {
  const currentTerms = current ? current.rec?.exams.map(term) ?? [] : previous?.current ?? [];
  const history = overall ? overall.rec?.examresult.flatMap((group) => group.examsession.map(term)) ?? [] : previous?.history ?? [];
  const unique = new Map(history.map((item) => [item.id, item]));
  return { current: currentTerms, history: [...unique.values()], updatedAt: new Date().toISOString(), source: 'live' };
}
