import type { DatabaseService } from '../persistence/database';
import type { CloudService } from './cloud-service';
import type { PaService } from './pa-service';

export interface PaBriefSchedulerOptions {
  now?: () => Date;
  scanIntervalMs?: number;
  notify?: (title: string, body: string, accountId: string) => void;
  onChanged?: (accountId: string) => void;
}

export function paBriefClock(now: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const field = (name: string) => parts.find((part) => part.type === name)?.value ?? '';
  return { date: `${field('year')}-${field('month')}-${field('day')}`, time: `${field('hour')}:${field('minute')}` };
}

export class PaBriefScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly inFlight = new Set<string>();
  private readonly delivered = new Set<string>();
  private readonly now: () => Date;

  constructor(
    private readonly database: DatabaseService,
    private readonly pa: PaService,
    private readonly cloud: Pick<CloudService, 'claimDailyBrief' | 'completeDailyBrief' | 'releaseDailyBrief'>,
    private readonly options: PaBriefSchedulerOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
  }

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
    const preferences = this.database.getPaPreferences(accountId);
    if (!preferences.dailyBriefEnabled) return;
    const clock = paBriefClock(this.now());
    if (clock.time < preferences.dailyBriefTime) return;
    const binding = this.database.getCloudInstallationBinding();
    const link = this.database.getCloudLink(accountId);
    if (!(binding && link) && this.database.getPaBrief(accountId, clock.date)) return;
    const identity = `${accountId}:${clock.date}`;
    if (this.inFlight.has(identity) || this.delivered.has(identity)) return;
    this.inFlight.add(identity);
    let cloudToken: string | null = null;
    try {
      if (binding && link) {
        const claim = await this.cloud.claimDailyBrief(accountId, clock.date);
        if (!claim.ok || !claim.data.claimed || !claim.data.token) return;
        cloudToken = claim.data.token;
      }
      const generated = await this.pa.generateScheduledBrief(accountId, clock.date);
      if (!generated.ok) {
        if (cloudToken) await this.cloud.releaseDailyBrief(accountId, clock.date, cloudToken);
        return;
      }
      this.options.onChanged?.(accountId);
      if (cloudToken) {
        const completed = await this.cloud.completeDailyBrief(accountId, clock.date, cloudToken);
        if (!completed.ok || !completed.data) return;
      }
      if (this.database.getSelectedAccountId() === accountId) {
        this.options.notify?.(`${preferences.assistantName}: your daily brief is ready`,
          generated.data.text.slice(0, 180), accountId);
      }
      this.delivered.add(identity);
    } finally {
      this.inFlight.delete(identity);
    }
  }
}
