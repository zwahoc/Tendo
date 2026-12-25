import type { SemesterWorkspace } from './contracts';
export function semesterName(semester: Pick<SemesterWorkspace, 'sessionKey' | 'label'> | null | undefined): string {
  return semester?.sessionKey || 'Pending identifier';
}
export function semesterIdentifierConfirmation(previous: string | null, next: string): string {
  return previous ? `CHANGE ${previous} TO ${next}` : `SET ${next}`;
}
