import type { DatabaseService } from '../persistence/database';
import type { PaFollowUp } from '../../shared/pa';
import type { CloudService } from './cloud-service';
import type { PaService } from './pa-service';

export interface PaFollowUpSchedulerOptions {
  now?: () => Date;
  scanIntervalMs?: number;
  notify?: (title: string, body: string, accountId: string) => void;
  onChanged?: (accountId: string) => void;
}

export function followUpIsDue(followUp: PaFollowUp, database: DatabaseService, now: Date): boolean {
  if (followUp.state !== 'pending') return false;
  if (followUp.condition === 'time') return Boolean(followUp.dueAt && Date.parse(followUp.dueAt) <= now.valueOf());
  if (!followUp.courseCode) return false;
  const exam = database.getExamTimetable(followUp.accountId).records
    .find((candidate) => candidate.courseCode.toUpperCase() === followUp.courseCode!.toUpperCase());
  if (!exam) return false;
  if (followUp.condition === 'exam_venue') return Boolean(exam.venue);
  if (followUp.condition === 'exam_seating') return Boolean(exam.seatingRange);
  return Boolean(exam.candidateIndex);
}

export class PaFollowUpScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly inFlight = new Set<string>();
  private readonly now: () => Date;

  constructor(
    private readonly database: DatabaseService,
    private readonly pa: Pick<PaService, 'deliverFollowUp'>,
    private readonly cloud: Pick<CloudService, 'claimFollowUp' | 'completeFollowUp' | 'releaseFollowUp'>,
    private readonly options: PaFollowUpSchedulerOptions = {},
  ) { this.now = options.now ?? (() => new Date()); }

  start(): void {
    if (this.timer) return;
    void this.scanNow();
    this.timer = setInterval(() => void this.scanNow(), this.options.scanIntervalMs ?? 60_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  accountChanged(): void { void this.scanNow(); }
  resumed(): void { void this.scanNow(); }

  async scanNow(): Promise<void> {
    const accountId = this.database.getSelectedAccountId();
    if (!accountId) return;
    const account = this.database.getPrivateAccount(accountId);
    if (!account || account.sessionState === 'logged_out' || account.sessionState === 'cloud_locked') return;
    const due = this.database.listPaFollowUps(accountId, 100_000)
      .filter((item) => followUpIsDue(item, this.database, this.now()));
    for (const item of due) await this.deliver(accountId, item);
  }

  private async deliver(accountId: string, item: PaFollowUp): Promise<void> {
    if (this.inFlight.has(item.id)) return;
    this.inFlight.add(item.id);
    let token: string | null = null;
    try {
      const cloudConnected = Boolean(this.database.getCloudInstallationBinding() && this.database.getCloudLink(accountId));
      if (cloudConnected) {
        const claim = await this.cloud.claimFollowUp(accountId, item.id);
        if (claim.ok) {
          if (!claim.data.claimed || !claim.data.token) return;
          token = claim.data.token;
        }
        // If Cloud is unreachable, the local reminder still fires. A second
        // offline device may also notify before either device can sync.
      }
      const result = this.pa.deliverFollowUp(accountId, item.id);
      if (!result.ok) {
        if (token) await this.cloud.releaseFollowUp(accountId, item.id, token);
        return;
      }
      this.options.onChanged?.(accountId);
      if (token) {
        try {
          await this.cloud.completeFollowUp(accountId, item.id, token);
        } catch {
          // The local inbox entry is already delivered. Notify on this device
          // even when Cloud confirmation becomes unavailable mid-delivery.
        }
      }
      if (this.database.getSelectedAccountId() === accountId) {
        this.options.notify?.('Tendo AI follow-up', result.data.text.slice(0, 180), accountId);
      }
    } finally {
      this.inFlight.delete(item.id);
    }
  }
}
