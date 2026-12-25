// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseService, type PrivateAccount } from '../src/main/persistence/database';

describe('account-scoped SQLite persistence', () => {
  let database: DatabaseService | null = null;

  afterEach(() => {
    database?.close();
    database = null;
  });

  it('stores private account state but returns only public fields from listAccounts', () => {
    database = new DatabaseService(':memory:');
    const account: PrivateAccount = {
      id: '00000000-0000-4000-8000-000000000001',
      label: 'Main',
      studentId: '0000001',
      fullName: 'Test Student',
      email: 'student@example.invalid',
      campusCode: 'KL',
      deviceId: 'device-one',
      deviceModel: 'MacBook Air',
      encryptedPassword: 'encrypted-password',
      encryptedToken: 'encrypted-token',
      sessionState: 'active',
      lastUsedAt: '2026-08-08T00:00:00.000Z',
    };
    database.upsertAccount(account);

    const [listed] = database.listAccounts();
    expect(listed.studentId).toBe('0000001');
    expect(listed).not.toHaveProperty('encryptedPassword');
    expect(listed).not.toHaveProperty('encryptedToken');
    expect(database.getPrivateAccount(account.id)?.encryptedToken).toBe('encrypted-token');
  });

  it('keeps campus opt-in local across restarts and clears it on workspace replacement', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'tendo-campus-'));
    const file = path.join(directory, 'test.sqlite');
    const id = '00000000-0000-4000-8000-000000000001';
    const first = new DatabaseService(file);
    try {
      expect(first.campusDetectionEnabled(id)).toBe(false);
      first.setCampusDetection(id, true);
    } finally {
      first.close();
    }
    const second = new DatabaseService(file);
    try {
      expect(second.campusDetectionEnabled(id)).toBe(true);
      second.clearLocalWorkspaceForCloud();
      expect(second.campusDetectionEnabled(id)).toBe(false);
    } finally {
      second.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('migrates version-2 accounts and flags only a previously blank generated identity choice', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'tendo-migration-'));
    const file = path.join(directory, 'tendo.sqlite');
    const legacy = new DatabaseSync(file);
    legacy.exec(`
      CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO schema_meta VALUES ('schema_version', '4');
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, student_id TEXT NOT NULL UNIQUE,
        full_name TEXT, email TEXT, campus_code TEXT, device_id TEXT NOT NULL,
        device_model TEXT NOT NULL, encrypted_password TEXT NOT NULL, encrypted_token TEXT,
        session_state TEXT NOT NULL, last_used_at TEXT, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE planner_items (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        due_date TEXT NOT NULL, due_time TEXT, status TEXT NOT NULL, payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE grade_settings (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        prior_cgpa REAL NOT NULL DEFAULT 0,
        completed_credits REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      INSERT INTO accounts VALUES
        ('00000000-0000-4000-8000-000000000001', 'Blank', '24BLANK', NULL, NULL, NULL, '', '', 'encrypted', NULL, 'active', NULL, '2026-08-08', '2026-08-08', 0),
        ('00000000-0000-4000-8000-000000000002', 'Ready', '24READY', NULL, NULL, NULL, 'DEVICE', 'Mac', 'encrypted', NULL, 'active', NULL, '2026-08-08', '2026-08-08', 0);
      INSERT INTO grade_settings VALUES
        ('00000000-0000-4000-8000-000000000002', 3.7947, 85, '2026-08-08');
    `);
    legacy.prepare('INSERT INTO planner_items VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      'legacy-task',
      '00000000-0000-4000-8000-000000000002',
      '2026-08-15',
      null,
      'planned',
      JSON.stringify({ courseCode: 'bacs2063' }),
      '2026-08-08',
      '2026-08-08',
    );
    legacy.close();

    try {
      database = new DatabaseService(file);
      const accounts = database.listAccounts();
      expect(accounts.every((account) => !database!.campusDetectionEnabled(account.id))).toBe(true);
      expect(accounts.find((account) => account.studentId === '24BLANK')?.deviceIdentitySetupPending).toBe(true);
      expect(accounts.find((account) => account.studentId === '24READY')?.deviceIdentitySetupPending).toBe(false);
      const version = database.connection.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").get() as { value: string };
      expect(version.value).toBe('39');
      expect(database.getGradeSettings('00000000-0000-4000-8000-000000000002')).toEqual({
        priorCgpa: 3.7947,
        totalEarnedCredits: 85,
        transferredCredits: 0,
        otherUngradedCredits: 0,
      });
      expect(database.listCourses('00000000-0000-4000-8000-000000000002')[0]).toMatchObject({
        courseCode: 'BACS2063', taskCount: 1, source: 'manual',
      });
      database.close();
      database = null;
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('stores public Cloud configuration separately from encrypted Auth storage', () => {
    database = new DatabaseService(':memory:');
    database.saveCloudConfiguration({
      projectUrl: 'https://example.supabase.co',
      publishableKey: 'sb_publishable_example-key-with-enough-length',
      projectRef: 'example',
    });
    database.setCloudAuthValue('sb-example-auth-token', 'encrypted-session');

    expect(database.getCloudConfiguration()).toEqual({
      projectUrl: 'https://example.supabase.co',
      publishableKey: 'sb_publishable_example-key-with-enough-length',
      projectRef: 'example',
      source: 'settings',
    });
    expect(database.getCloudAuthValue('sb-example-auth-token')).toBe('encrypted-session');

    database.clearCloudConfiguration();
    expect(database.getCloudConfiguration()).toBeNull();
    expect(database.getCloudAuthValue('sb-example-auth-token')).toBeNull();
  });

  it('upgrades an early Apply-report table while preserving its existing chat result', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'tendo-report-upgrade-'));
    const file = path.join(directory, 'tendo.sqlite');
    try {
      database = new DatabaseService(file);
      const accountId = '00000000-0000-4000-8000-000000000001';
      database.upsertAccount({ id: accountId, label: 'Demo', studentId: 'SYNTHETIC', fullName: null,
        email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: '',
        encryptedToken: null, sessionState: 'cloud_locked', lastUsedAt: null });
      const chatId = database.createPaChat(accountId).id;
      const original = database.addPaMessage(accountId, chatId, 'assistant', 'Review ready.', 'Tendo local');
      database.anchorPaAction(accountId, chatId, original.id, 'plannerBatch', 'synthetic-review');
      const result = database.addPaActionReport(accountId, chatId, original.id,
        'old-fingerprint', 'Recorded result preserved.', 'Tendo verified');
      expect(result).not.toBeNull();
      database.connection.exec('ALTER TABLE pa_action_reports DROP COLUMN outcome_fingerprint');
      database.close();
      database = new DatabaseService(file);
      expect(database.getPaActionReport(accountId, chatId, original.id)).toMatchObject({
        outcomeFingerprint: '', message: { text: 'Recorded result preserved.' },
      });
      expect(database.listPaMessages(accountId, chatId)).toHaveLength(2);
      database.close();
      database = null;
    } finally {
      database?.close(); database = null;
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('scopes the installation device UUID to each Tendo Cloud account', () => {
    database = new DatabaseService(':memory:');
    database.saveCloudDeviceId('cloud-user-a', 'device-for-a');
    database.saveCloudDeviceId('cloud-user-b', 'device-for-b');

    expect(database.getCloudDeviceId('cloud-user-a')).toBe('device-for-a');
    expect(database.getCloudDeviceId('cloud-user-b')).toBe('device-for-b');
    expect(database.getCloudDeviceId('cloud-user-c')).toBeNull();
  });

  it('binds one installation to one Cloud user and persists Pause sync', () => {
    database = new DatabaseService(':memory:');
    const db = database;
    db.saveCloudInstallationBinding({
      projectUrl: 'https://server.supabase.co',
      projectRef: 'server',
      cloudUserId: '10000000-0000-4000-8000-000000000001',
      email: 'owner@example.test',
      cloudDeviceId: db.getOrCreateInstallationId(),
      generation: 3,
      syncPaused: false,
      initialCloudRestore: false,
      boundAt: '2026-08-25T00:00:00.000Z',
    });
    db.setCloudSyncPaused(true);
    expect(db.getCloudInstallationBinding()).toMatchObject({
      cloudUserId: '10000000-0000-4000-8000-000000000001',
      generation: 3,
      syncPaused: true,
    });
    expect(() => db.saveCloudInstallationBinding({
      ...db.getCloudInstallationBinding()!,
      cloudUserId: '10000000-0000-4000-8000-000000000002',
    })).toThrow('already connected');
  });

  it('imports a Cloud TARUMT Profile as a locked local account shell', () => {
    database = new DatabaseService(':memory:');
    const account = database.upsertCloudProfileShell({
      id: '20000000-0000-4000-8000-000000000001',
      studentId: 'TEST-STUDENT-01',
      label: 'Alex',
      fullName: 'Alex Example',
      preferredDeviceId: 'TARUMT-DEVICE',
      preferredDeviceModel: 'iPhone 15',
    });
    expect(account).toMatchObject({
      id: '20000000-0000-4000-8000-000000000001', studentId: 'TEST-STUDENT-01',
      label: 'Alex', fullName: 'Alex Example', deviceId: 'TARUMT-DEVICE',
      deviceModel: 'iPhone 15', sessionState: 'cloud_locked', encryptedPassword: '',
    });
    expect(database.listAccounts()[0]).toMatchObject({ sessionState: 'cloud_locked', studentId: 'TEST-STUDENT-01' });
  });

  it('separates Use Cloud cleanup from a complete device factory reset', () => {
    database = new DatabaseService(':memory:');
    database.saveCloudConfiguration({ projectUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz', projectRef: 'example' });
    database.saveCloudInstallationBinding({ projectUrl: 'https://example.supabase.co', projectRef: 'example', cloudUserId: 'user', email: 'owner@example.test', cloudDeviceId: 'device', generation: 1, syncPaused: false, initialCloudRestore: false, boundAt: '2026-08-25' });
    database.upsertCloudProfileShell({ id: 'profile', studentId: 'TEST-STUDENT-01', label: 'Alex', fullName: null, preferredDeviceId: null, preferredDeviceModel: null });
    database.clearLocalWorkspaceForCloud();
    expect(database.listAccounts()).toHaveLength(0);
    expect(database.getCloudInstallationBinding()).not.toBeNull();
    expect(database.getCloudConfiguration()).not.toBeNull();
    database.factoryReset();
    expect(database.getCloudInstallationBinding()).toBeNull();
    expect(database.getCloudConfiguration()).toBeNull();
  });

  it('serializes all local aggregate types and marks attachment paths by source device', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.setLocalDeviceLabel('Alex Mac');
    database.upsertAccount({
      id: accountId, label: 'Main', studentId: '24SYNC', fullName: null, email: null,
      campusCode: null, deviceId: 'tarumt-device', deviceModel: 'Mac', encryptedPassword: 'encrypted',
      encryptedToken: null, sessionState: 'active', lastUsedAt: null,
    });
    const now = '2026-08-25T00:00:00.000Z';
    database.savePlannerItem({
      id: 'planner-one', accountId, type: 'assignment', title: 'Report', courseCode: 'BMCS2003',
      dueDate: '2026-09-01', dueTime: '12:00', priority: 'high', status: 'started', notes: '',
      link: null, submissionUrl: null, attachmentPaths: ['/Users/test/report.pdf'], createdAt: now, updatedAt: now,
    });
    database.saveGradeCourse({
      id: 'grade-one', accountId, courseCode: 'BMCS2003', courseName: 'Security', creditHours: 3,
      targetPercent: 80, finalExamWeight: 50, projectedFinalPercent: null, manualGradePoint: null,
      components: [{ id: 'component-one', name: 'Assignment', weight: 100, score: null, maximum: null, confirmed: false }],
      createdAt: now, updatedAt: now,
    });
    const records = database.listWorkspaceRecords(accountId);
    expect(records.map((record) => record.entityType)).toEqual(expect.arrayContaining([
      'course', 'planner_item', 'planner_attachment', 'grade_course', 'grade_component',
    ]));
    expect(records.find((record) => record.entityType === 'planner_attachment')?.payload).toMatchObject({
      path: '/Users/test/report.pdf',
      filename: 'report.pdf',
      sourceDeviceLabel: 'Alex Mac',
    });
    expect(database.listPlannerItems(accountId)[0].attachmentReferences?.[0]).toMatchObject({ accessible: true, sourceDeviceLabel: 'Alex Mac' });
  });

  it('restores a Cloud workspace into another SQLite replica without opening foreign attachment paths', () => {
    const source = new DatabaseService(':memory:');
    const target = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    const account: PrivateAccount = {
      id: accountId, label: 'Main', studentId: '24RESTORE', fullName: null, email: null,
      campusCode: null, deviceId: 'tarumt-device', deviceModel: 'Desktop', encryptedPassword: 'encrypted',
      encryptedToken: null, sessionState: 'active', lastUsedAt: null,
    };
    source.setLocalDeviceLabel('Source Mac');
    target.setLocalDeviceLabel('Target Windows');
    source.upsertAccount(account);
    target.upsertAccount(account);
    const now = '2026-08-25T00:00:00.000Z';
    source.savePlannerItem({
      id: 'planner-restore', accountId, type: 'assignment', title: 'Cloud report', courseCode: 'BMCS2003',
      dueDate: '2026-09-01', dueTime: null, priority: 'medium', status: 'planned', notes: 'Restored',
      link: null, submissionUrl: null, attachmentPaths: ['/Users/source/report.pdf'], createdAt: now, updatedAt: now,
    });
    source.saveGradeCourse({
      id: 'grade-restore', accountId, courseCode: 'BMCS2003', courseName: 'Security', creditHours: 3,
      targetPercent: 80, finalExamWeight: 50, projectedFinalPercent: 75, manualGradePoint: null,
      components: [], createdAt: now, updatedAt: now,
    });
    const changes = source.listWorkspaceRecords(accountId).map((record, index) => ({
      sequence: index + 1,
      entityType: record.entityType,
      entityId: record.entityId,
      revision: 1,
      fieldVersions: Object.fromEntries(Object.keys(record.payload).map((field) => [field, 1])),
      deleted: false,
      payload: record.payload,
      payloadHash: `hash-${index}`,
    }));
    target.applyWorkspaceCloudChanges(accountId, changes, changes.length);
    expect(target.listPlannerItems(accountId)[0]).toMatchObject({ title: 'Cloud report', attachmentPaths: [] });
    expect(target.listPlannerItems(accountId)[0].attachmentReferences?.[0]).toMatchObject({
      filename: 'report.pdf',
      sourceDeviceLabel: 'Source Mac',
      accessible: false,
    });
    expect(target.listGradeCourses(accountId)[0]).toMatchObject({ courseCode: 'BMCS2003', projectedFinalPercent: 75 });
    source.close();
    target.close();
  });

  it('persists cloud links, outbox mutations, cursors, record versions, and conflicts locally', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({
      id: accountId,
      label: 'Main',
      studentId: '24SYNC',
      fullName: null,
      email: null,
      campusCode: null,
      deviceId: 'local-device',
      deviceModel: 'MacBook Air',
      encryptedPassword: 'encrypted',
      encryptedToken: null,
      sessionState: 'active',
      lastUsedAt: null,
    });

    const linkedAt = '2026-08-23T00:00:00.000Z';
    database.saveCloudLink({
      accountId,
      cloudUserId: '10000000-0000-4000-8000-000000000001',
      cloudProfileId: '20000000-0000-4000-8000-000000000001',
      cloudDeviceId: '30000000-0000-4000-8000-000000000001',
      linkedAt,
    });
    expect(database.getCloudLink(accountId)).toMatchObject({ cloudProfileId: '20000000-0000-4000-8000-000000000001' });
    expect(database.getSyncState(accountId).status).toBe('offline');

    database.enqueueSyncMutation({
      mutationId: '40000000-0000-4000-8000-000000000001',
      accountId,
      entityType: 'planner_item',
      entityId: '50000000-0000-4000-8000-000000000001',
      operation: 'create',
      baseRevision: null,
      changedFields: ['title'],
      payload: { title: 'Cloud title' },
      createdAt: linkedAt,
      attemptCount: 0,
      lastError: null,
    });
    database.recordSyncMutationAttempt('40000000-0000-4000-8000-000000000001', 'offline');
    expect(database.listPendingSyncMutations(accountId)[0]).toMatchObject({ attemptCount: 1, lastError: 'offline', changedFields: ['title'] });
    database.rebasePendingCreate('40000000-0000-4000-8000-000000000001', 3, ['title']);
    expect(database.listPendingSyncMutations(accountId)[0]).toMatchObject({ operation: 'update', baseRevision: 3, attemptCount: 0, lastError: null });

    database.saveSyncRecordVersion({
      accountId,
      entityType: 'planner_item',
      entityId: '50000000-0000-4000-8000-000000000001',
      revision: 3,
      fieldVersions: { title: 3 },
      deleted: false,
      updatedAt: linkedAt,
    });
    expect(database.getSyncRecordVersion(accountId, 'planner_item', '50000000-0000-4000-8000-000000000001')).toMatchObject({ revision: 3, fieldVersions: { title: 3 } });

    database.saveSyncConflict({
      id: '60000000-0000-4000-8000-000000000001',
      mutationId: '40000000-0000-4000-8000-000000000001',
      accountId,
      entityType: 'planner_item',
      entityId: '50000000-0000-4000-8000-000000000001',
      operation: 'update',
      baseRevision: 2,
      cloudRevision: 3,
      changedFields: ['title'],
      localPayload: { title: 'Local title' },
      cloudPayload: { title: 'Cloud title' },
      status: 'pending',
      createdAt: linkedAt,
      resolvedAt: null,
    });
    expect(database.listSyncConflicts(accountId)).toHaveLength(1);
    database.resolveSyncConflict('60000000-0000-4000-8000-000000000001', 'resolved_cloud', '2026-08-23T00:01:00.000Z');
    expect(database.listSyncConflicts(accountId)).toHaveLength(0);
    expect(database.listSyncConflicts(accountId, 'resolved_cloud')).toHaveLength(1);

    database.acknowledgeSyncMutation('40000000-0000-4000-8000-000000000001');
    expect(database.listPendingSyncMutations(accountId)).toHaveLength(0);
  });

  it('keeps attendance receipts isolated by account', () => {
    database = new DatabaseService(':memory:');
    for (const suffix of ['1', '2']) {
      database.upsertAccount({
        id: `00000000-0000-4000-8000-00000000000${suffix}`,
        label: `Account ${suffix}`,
        studentId: `240000${suffix}`,
        fullName: null,
        email: null,
        campusCode: null,
        deviceId: `device-${suffix}`,
        deviceModel: 'MacBook Air',
        encryptedPassword: 'encrypted',
        encryptedToken: null,
        sessionState: 'logged_out',
        lastUsedAt: null,
      });
    }
    database.saveReceipt({
      id: 'receipt-one',
      accountId: '00000000-0000-4000-8000-000000000001',
      code: '123456',
      courseCode: 'BACS0001',
      courseName: 'Testing',
      classDetails: 'L1',
      lecturer: 'Lecturer',
      venue: null,
      classTime: null,
      takenAt: '2026-08-08T00:00:00.000Z',
      percentageAfter: 90,
      source: 'app_submission',
    });

    expect(database.listReceipts('00000000-0000-4000-8000-000000000001')).toEqual([
      expect.objectContaining({ id: 'receipt-one', classType: 'lecture', classStartsAt: null, classEndsAt: null }),
    ]);
    expect(database.listReceipts('00000000-0000-4000-8000-000000000002')).toHaveLength(0);
  });

  it('pages attendance history newest first and applies class/date filters in SQLite', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({
      id: accountId, label: 'History', studentId: '24HISTORY', fullName: null, email: null, campusCode: null,
      deviceId: 'device', deviceModel: 'MacBook Air', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'logged_out', lastUsedAt: null,
    });
    for (let index = 0; index < 25; index += 1) {
      const day = String(index + 1).padStart(2, '0');
      database.saveReceipt({
        id: `receipt-${day}`,
        accountId,
        code: String(100000 + index),
        courseCode: `COURSE${index}`,
        courseName: `Course ${index}`,
        classDetails: index % 2 === 0 ? 'L1' : 'T1',
        lecturer: 'Lecturer', venue: null, classTime: null,
        classType: index % 2 === 0 ? 'lecture' : 'tutorial',
        classStartsAt: `2026-08-${day}T10:00:00+08:00`,
        classEndsAt: `2026-08-${day}T11:00:00+08:00`,
        takenAt: `2026-08-${day}T10:05:00+08:00`, percentageAfter: null, source: 'app_submission',
      });
    }

    const first = database.listAttendanceHistory({ accountId, limit: 20 });
    expect(first.items).toHaveLength(20);
    expect(first.items[0].id).toBe('receipt-25');
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).not.toBeNull();

    const second = database.listAttendanceHistory({ accountId, limit: 20, cursor: first.nextCursor });
    expect(second.items.map((item) => item.id)).toEqual(['receipt-05', 'receipt-04', 'receipt-03', 'receipt-02', 'receipt-01']);
    expect(second.hasMore).toBe(false);

    const filtered = database.listAttendanceHistory({ accountId, limit: 20, classType: 'tutorial', from: '2026-08-10', to: '2026-08-14' });
    expect(filtered.items.map((item) => item.id)).toEqual(['receipt-14', 'receipt-12', 'receipt-10']);
  });

  it('persists planner and grade workspaces per account', () => {
    database = new DatabaseService(':memory:');
    database.upsertAccount({
      id: '00000000-0000-4000-8000-000000000001', label: 'Main', studentId: '24TEST',
      fullName: null, email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'logged_out', lastUsedAt: null,
    });
    const now = new Date().toISOString();
    database.savePlannerItem({
      id: 'plan', accountId: '00000000-0000-4000-8000-000000000001', type: 'assignment', title: 'Report',
      courseCode: 'BACS', dueDate: '2026-08-15', dueTime: null, priority: 'high', status: 'planned',
      notes: '', link: null, submissionUrl: null, attachmentPaths: [], pinnedAt: now, createdAt: now, updatedAt: now,
    });
    database.saveGradeCourse({
      id: 'grade', accountId: '00000000-0000-4000-8000-000000000001', courseCode: 'BACS', courseName: 'Course',
      creditHours: 3, targetPercent: 80, finalExamWeight: 50, projectedFinalPercent: 70, manualGradePoint: null,
      components: [], createdAt: now, updatedAt: now,
    });
    database.saveGradeSettings('00000000-0000-4000-8000-000000000001', {
      priorCgpa: 3.2,
      totalEarnedCredits: 85,
      transferredCredits: 39,
      otherUngradedCredits: 2,
    });

    expect(database.listPlannerItems('00000000-0000-4000-8000-000000000001')[0].title).toBe('Report');
    expect(database.listPlannerItems('00000000-0000-4000-8000-000000000001')[0].pinnedAt).toBe(now);
    expect(database.listGradeCourses('00000000-0000-4000-8000-000000000001')[0].courseCode).toBe('BACS');
    expect(database.getGradeSettings('00000000-0000-4000-8000-000000000001')).toEqual({
      priorCgpa: 3.2,
      totalEarnedCredits: 85,
      transferredCredits: 39,
      otherUngradedCredits: 2,
    });
    expect(database.listCourses('00000000-0000-4000-8000-000000000001')).toEqual([
      expect.objectContaining({ courseCode: 'BACS', courseName: 'Course', taskCount: 1, source: 'manual' }),
    ]);
  });

  it('merges TARUMT course metadata with manually linked Planner tasks', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({
      id: accountId, label: 'Main', studentId: '24TEST', fullName: 'Student', email: null, campusCode: null,
      deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null,
    });
    const now = '2026-08-08T03:00:00.000Z';
    database.savePlannerItem({
      id: 'task', accountId, type: 'assignment', title: 'Report', courseCode: 'bacs2063', dueDate: '2026-08-15',
      dueTime: null, priority: 'none', status: 'planned', notes: '', link: null, submissionUrl: null,
      attachmentPaths: [], createdAt: now, updatedAt: now,
    });
    database.saveDashboard({
      account: database.listAccounts()[0], connection: 'online', wifi: 'connected', updatedAt: now, stale: false,
      recentReceipts: [],
      courses: [{ courseCode: 'BACS2063', courseName: 'Software Engineering', rate: 90, passesUpstream: true }],
      today: [{ courseCode: 'BACS2063', courseName: 'Software Engineering', classType: 'tutorial', startsAt: now, endsAt: now, venue: 'A', lecturer: 'L', takenAt: '' }],
    });

    expect(database.listPlannerItems(accountId)[0].courseCode).toBe('BACS2063');
    expect(database.listCourses(accountId)).toEqual([
      expect.objectContaining({
        courseCode: 'BACS2063', courseName: 'Software Engineering', classTypes: ['tutorial'], taskCount: 1, source: 'mixed',
      }),
    ]);
  });

  it('saves local-only enrolled course details into the reusable course catalog', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({
      id: accountId, label: 'Main', studentId: '24TEST', fullName: 'Student', email: null, campusCode: null,
      deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null,
    });

    database.saveLocalCourse({
      accountId,
      courseCode: 'bacs4003',
      courseName: 'Final Year Project',
      classTypes: ['tutorial'],
    });

    expect(database.listCourses(accountId)).toEqual([
      expect.objectContaining({
        courseCode: 'BACS4003', courseName: 'Final Year Project', classTypes: ['tutorial'], taskCount: 0, source: 'manual',
      }),
    ]);
    database.setCoursePinned(accountId, 'BACS4003', false);
    expect(database.listCourses(accountId)[0].pinned).toBe(false);
  });

  it('persists official results and detailed attendance per account', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({
      id: accountId, label: 'Main', studentId: '24TEST', fullName: null, email: null, campusCode: null,
      deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'logged_out', lastUsedAt: null,
    });
    const updatedAt = '2026-08-08T03:00:00.000Z';
    database.saveAttendanceDetails(accountId, [{
      courseCode: 'BACS2063', updatedAt,
      totals: [{ classType: 'lecture', present: 5, absent: 1, onLeave: 0 }],
      records: [{ courseCode: 'BACS2063', date: '08/08/2026', time: '10:00 AM - 12:00 PM', classType: 'lecture', status: 'attended', name: 'Software Engineering', remark: '' }],
    }]);
    database.saveOfficialResults(accountId, {
      source: 'live', updatedAt, current: [], history: [{
        id: 'term', session: '202605', semesterCredits: '18.0', totalEarnedCredits: '85.0', examTypeCode: 'R',
        upstreamTermCode: '202901', gpa: '3.5000', cgpa: '3.4000', releaseDate: '08/08/2026', deanList: 'N', courses: [],
      }],
    });
    database.saveResultTermLabel(accountId, '202605', 'Year 2 Semester 3');

    expect(database.listAttendanceDetails(accountId)[0].totals[0].present).toBe(5);
    expect(database.getOfficialResults(accountId)?.history[0].cgpa).toBe('3.4000');
    expect(database.getOfficialResults(accountId)?.history[0].customLabel).toBe('Year 2 Semester 3');
  });

  it('archives a login without deleting its academic records', () => {
    database = new DatabaseService(':memory:');
    database.upsertAccount({
      id: '00000000-0000-4000-8000-000000000001', label: 'Main', studentId: '24TEST',
      fullName: null, email: null, campusCode: null, deviceId: 'device', deviceModel: 'Mac',
      encryptedPassword: 'encrypted', encryptedToken: null, sessionState: 'logged_out', lastUsedAt: null,
    });
    const now = new Date().toISOString();
    database.savePlannerItem({
      id: 'plan', accountId: '00000000-0000-4000-8000-000000000001', type: 'assignment', title: 'Keep me',
      courseCode: null, dueDate: '2026-08-15', dueTime: null, priority: 'low', status: 'planned', notes: '',
      link: null, submissionUrl: null, attachmentPaths: [], createdAt: now, updatedAt: now,
    });
    database.removeAccount('00000000-0000-4000-8000-000000000001', 'archive');
    expect(database.listAccounts()).toHaveLength(0);
    expect(database.listPlannerItems('00000000-0000-4000-8000-000000000001')).toHaveLength(1);
  });

  it('keeps PA chats per Profile and removes only memory derived from a deleted chat', () => {
    database = new DatabaseService(':memory:');
    const db = database;
    const accountA = '00000000-0000-4000-8000-000000000001';
    const accountB = '00000000-0000-4000-8000-000000000002';
    for (const [id, studentId] of [[accountA, '24A'], [accountB, '24B']]) {
      database.upsertAccount({
        id, label: studentId, studentId, fullName: null, email: null, campusCode: null,
        deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
        sessionState: 'active', lastUsedAt: null,
      });
    }

    const chatA = database.createPaChat(accountA, 'Plan revision');
    const chatB = database.createPaChat(accountB, 'Other Profile');
    expect(database.getSelectedPaChatId(accountA)).toBe(chatA.id);
    expect(database.getSelectedPaChatId(accountB)).toBe(chatB.id);
    database.addPaMessage(accountA, chatA.id, 'user', 'Keep Fridays free.');
    database.addPaMessage(accountA, chatA.id, 'assistant', 'I will remember that.', 'gemini-3.5-flash-lite');
    const sourced = database.createPaMemory(accountA, 'Friday evenings free', chatA.id);
    const explicit = database.createPaMemory(accountA, 'Allow 20 minutes for travel', null);
    database.createPaMemory(accountB, 'A different preference', chatB.id);

    expect(database.listPaMessages(accountA, chatA.id).map((message) => message.modelId)).toEqual([null, 'gemini-3.5-flash-lite']);
    expect(database.listPaMessages(accountB, chatA.id)).toEqual([]);
    expect(() => db.addPaMessage(accountB, chatA.id, 'user', 'Wrong Profile')).toThrow();
    expect(() => db.setSelectedPaChat(accountB, chatA.id)).toThrow();

    expect(database.deletePaChat(accountA, chatA.id)).toBe(true);
    expect(database.getSelectedPaChatId(accountA)).toBeNull();
    expect(database.listPaMessages(accountA, chatA.id)).toEqual([]);
    expect(database.listPaMemories(accountA).map((memory) => memory.id)).toEqual([explicit.id]);
    expect(database.listPaMemories(accountA).some((memory) => memory.id === sourced.id)).toBe(false);
    expect(database.listPaChats(accountB).map((chat) => chat.id)).toEqual([chatB.id]);
    expect(database.listPaMemories(accountB)).toHaveLength(1);
  });

  it('syncs PA memory and selected event details without Cloud-copying chats or Google tokens', () => {
    const source = new DatabaseService(':memory:');
    const target = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    const account = {
      id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null, campusCode: null,
      deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active' as const, lastUsedAt: null,
    };
    try {
      source.upsertAccount(account);
      target.upsertAccount(account);
      const chat = source.createPaChat(accountId);
      source.addPaMessage(accountId, chat.id, 'user', 'PRIVATE-CHAT-MESSAGE');
      const memory = source.createPaMemory(accountId, 'Keep Friday free', chat.id);
      source.setPaEncryptedApiKey('PRIVATE-API-KEY');
      source.savePaGoogleConnection(accountId, 'client-id', 'PRIVATE-CLIENT-SECRET', 'PRIVATE-REFRESH-TOKEN');
      source.savePaGoogleCalendars(accountId, [{ id: 'personal', name: 'Personal', accessRole: 'owner' }]);
      source.setPaSelectedCalendars(accountId, ['personal']);
      source.replacePaGoogleEvents(accountId, 'personal', [{ id: 'study', calendarId: 'personal', summary: 'Study',
        description: 'Review chapter 4', location: null, startsAt: '2026-09-24T10:00:00+08:00',
        endsAt: '2026-09-24T11:00:00+08:00', etag: 'etag-1', status: 'confirmed',
        recurringEventId: null, updatedAt: '2026-09-24T00:00:00.000Z' }]);
      const calendarEvent = source.listPaGoogleEvents(accountId, '2026-09-24T00:00:00Z', '2026-09-25T00:00:00Z')[0];
      source.savePaCalendarTimeDecision(accountId, calendarEvent, 'reminder');
      source.advancePaCatchupPosition(accountId, '2026-09-24T01:00:00.000Z');
      source.advancePaCatchupPosition(accountId, '2026-09-24T00:30:00.000Z', 'all');
      source.savePaBrief({ accountId, date: '2026-09-24', text: 'One exam today.', modelId: 'gemini-3.5-flash-lite',
        generatedAt: '2026-09-24T00:00:00.000Z', readAt: '2026-09-24T00:05:00.000Z' });

      const records = source.listWorkspaceRecords(accountId);
      expect(records.map((record) => record.entityType)).toEqual(expect.arrayContaining([
        'pa_memory', 'pa_calendar_selection', 'pa_calendar_event', 'pa_calendar_time_decision', 'pa_brief',
      ]));
      expect(JSON.stringify(records)).not.toMatch(/PRIVATE-CHAT-MESSAGE|PRIVATE-API-KEY|PRIVATE-CLIENT-SECRET|PRIVATE-REFRESH-TOKEN/);
      target.savePaGoogleConnection(accountId, 'client-id', 'encrypted-secret', 'encrypted-refresh');
      target.applyWorkspaceCloudChanges(accountId, records.map((record, index) => ({
        sequence: index + 1, entityType: record.entityType, entityId: record.entityId,
        revision: 1, fieldVersions: {}, deleted: false, payload: record.payload, payloadHash: null,
      })), records.length);
      expect(target.listPaMemories(accountId)).toMatchObject([{ id: memory.id, text: 'Keep Friday free' }]);
      expect(target.listPaChats(accountId)).toEqual([]);
      expect(target.listPaGoogleCalendars(accountId)).toMatchObject([{ id: 'personal', selected: true }]);
      expect(target.listPaGoogleEvents(accountId, '2026-09-24', '2026-09-25')).toMatchObject([{ id: 'study', summary: 'Study' }]);
      expect(target.getPaCalendarTimeDecision(accountId, calendarEvent)).toBe('reminder');
      expect(target.getPaCatchupPosition(accountId)).toBe('2026-09-24T01:00:00.000Z');
      expect(target.getPaCatchupPosition(accountId, 'all')).toBe('2026-09-24T00:30:00.000Z');
      expect(target.getPaBrief(accountId, '2026-09-24')).toMatchObject({ text: 'One exam today.', readAt: '2026-09-24T00:05:00.000Z' });

      target.applyWorkspaceCloudChanges(accountId, [{ sequence: records.length + 1, entityType: 'pa_memory',
        entityId: memory.id, revision: 2, fieldVersions: {}, deleted: true, payload: null, payloadHash: null }], records.length + 1);
      expect(target.listPaMemories(accountId)).toEqual([]);
    } finally {
      source.close();
      target.close();
    }
  });

  it('captures meaningful Planner changes after a baseline and advances the shared catch-up position', () => {
    database = new DatabaseService(':memory:');
    const accountId = '00000000-0000-4000-8000-000000000001';
    database.upsertAccount({ id: accountId, label: 'Demo', studentId: '24DEMO', fullName: null, email: null,
      campusCode: null, deviceId: 'device', deviceModel: 'Mac', encryptedPassword: 'encrypted', encryptedToken: null,
      sessionState: 'active', lastUsedAt: null });
    expect(database.capturePaWorkspaceChanges(accountId)).toEqual([]);
    const now = new Date().toISOString();
    database.savePlannerItem({ id: 'pa-deadline', accountId, type: 'assignment', title: 'Report',
      courseCode: null, dueDate: '2099-09-24', dueTime: '17:00', priority: 'high', status: 'planned',
      notes: 'Private notes', link: null, submissionUrl: null, attachmentPaths: [], createdAt: now, updatedAt: now });
    expect(database.capturePaWorkspaceChanges(accountId)).toMatchObject([{ entityType: 'planner_item', kind: 'created', title: 'Report' }]);
    expect(database.capturePaWorkspaceChanges(accountId)).toEqual([]);
    const firstRead = '2026-09-24T00:00:00.000Z';
    database.advancePaCatchupPosition(accountId, firstRead);
    database.advancePaCatchupPosition(accountId, '2026-09-23T00:00:00.000Z');
    expect(database.getPaCatchupPosition(accountId)).toBe(firstRead);
    expect(database.listWorkspaceRecords(accountId).map((record) => record.entityType)).toEqual(expect.arrayContaining([
      'pa_activity', 'pa_catchup_position',
    ]));
  });
});
