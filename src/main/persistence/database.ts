import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import type {
  AccountSummary,
  AttendanceReceipt,
  AttendanceHistoryPage,
  AttendanceHistoryQuery,
  ClassSession,
  CourseCatalogEntry,
  CourseAttendanceDetails,
  DashboardData,
  ExamRecord,
  ExamTimetable,
  SemesterWorkspace,
  SemesterArchive,
  GradeCoursePlan,
  GradeSettings,
  LocalCourseInput,
  OfficialResults,
  OfficialTermResult,
  NotificationPreferences,
  PlannerAttachmentReference,
  PlannerItem,
} from '../../shared/contracts';
import { normalizeReceiptTimestamp } from '../attendance-receipt-time';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../../shared/reminder-preferences';
import { notificationPreferencesSchema } from '../../shared/validation';
import { applyOfficialExamToPlannerItem } from '../../shared/exam-link';
import { plannerItemFromCloud, plannerSyncPayload } from '../../shared/planner-sync';
import type { PaActionRef, PaActivity, PaAttachmentRequest, PaBrief, PaCalendarProposal, PaChat, PaFollowUp, PaFollowUpProposal, PaGradeSettingsProposal, PaMarksBatch, PaMarksPlanProposal, PaMemory, PaMessage, PaMessageRole, PaNotificationBatch, PaPlannerBatch, PaPreferences, PaResultLabelProposal, PaRevisionBatch, PaSemesterProposal, PaSourceRef } from '../../shared/pa';
import type { PaGoogleCalendar, PaGoogleEvent } from '../../shared/pa';
import type { PaSchedulePlan } from '../../shared/pa';
import { semesterIdentifierConfirmation } from '../../shared/semesters';
import type {
  CloudConfiguration,
  CloudInstallationBinding,
  CloudLink,
  CloudTarumtProfile,
  LocalWorkspaceRecord,
  SyncConflict,
  SyncConflictStatus,
  SyncEntityType,
  SyncMutation,
  WorkspaceCloudChange,
  SyncRecordVersion,
  SyncState,
} from '../../shared/sync';

export interface PrivateAccount extends AccountSummary {
  encryptedPassword: string;
  encryptedToken: string | null;
}

interface AccountRow {
  id: string;
  label: string;
  student_id: string;
  full_name: string | null;
  email: string | null;
  campus_code: string | null;
  device_id: string;
  device_model: string;
  device_identity_setup_pending: number;
  encrypted_password: string;
  encrypted_token: string | null;
  session_state: AccountSummary['sessionState'];
  last_used_at: string | null;
  archived: number;
}

interface ReceiptRow {
  id: string;
  account_id: string;
  attendance_code: string | null;
  course_code: string;
  course_name: string;
  class_details: string;
  lecturer: string;
  venue: string | null;
  class_time: string | null;
  class_type: AttendanceReceipt['classType'];
  class_starts_at: string | null;
  class_ends_at: string | null;
  taken_at: string;
  percentage_after: number | null;
  source: AttendanceReceipt['source'];
  created_at: string;
}

type StoredCourseSource = 'tarumt' | 'planner' | 'grades' | 'manual';

interface CourseRow {
  account_id: string;
  course_code: string;
  course_name: string | null;
  class_types_json: string;
  sources_json: string;
  pinned: number;
  updated_at: string;
  task_count?: number;
}

function normalizeCourseCode(value: string): string {
  return value.trim().toUpperCase();
}

function parseStringArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function mapAccount(row: AccountRow): PrivateAccount {
  return {
    id: row.id,
    label: row.label,
    studentId: row.student_id,
    fullName: row.full_name,
    email: row.email,
    campusCode: row.campus_code,
    deviceId: row.device_id,
    deviceModel: row.device_model,
    deviceIdentitySetupPending: row.device_identity_setup_pending === 1,
    encryptedPassword: row.encrypted_password,
    encryptedToken: row.encrypted_token,
    sessionState: row.session_state,
    lastUsedAt: row.last_used_at,
  };
}

function publicAccount(account: PrivateAccount): AccountSummary {
  const { encryptedPassword: _password, encryptedToken: _token, ...summary } = account;
  return summary;
}

function mapReceipt(row: ReceiptRow): AttendanceReceipt {
  return {
    id: row.id,
    accountId: row.account_id,
    code: row.attendance_code,
    courseCode: row.course_code,
    courseName: row.course_name,
    classDetails: row.class_details,
    lecturer: row.lecturer,
    venue: row.venue,
    classTime: row.class_time,
    classType: row.class_type ?? inferReceiptClassType(row.class_details),
    classStartsAt: row.class_starts_at,
    classEndsAt: row.class_ends_at,
    takenAt: row.taken_at,
    percentageAfter: row.percentage_after,
    source: row.source,
  };
}

function inferReceiptClassType(details: string): NonNullable<AttendanceReceipt['classType']> {
  const value = details.trim().toUpperCase();
  if (/\bLECTURE\b|^L(?:\d|\b)/.test(value)) return 'lecture';
  if (/\bTUTORIAL\b|^T(?:\d|\b)/.test(value)) return 'tutorial';
  if (/\bPRACTICAL\b|\bLAB\b|^P(?:\d|\b)/.test(value)) return 'practical';
  return 'other';
}

function normalizeStoredOfficialTerm(value: unknown): OfficialTermResult {
  const item = value as Record<string, unknown>;
  return {
    id: String(item.id ?? ''),
    session: String(item.session ?? ''),
    semesterCredits: String(item.semesterCredits ?? item.scheme ?? ''),
    totalEarnedCredits: String(item.totalEarnedCredits ?? item.term ?? ''),
    examTypeCode: String(item.examTypeCode ?? item.examType ?? ''),
    upstreamTermCode: String(item.upstreamTermCode ?? item.status ?? ''),
    customLabel: typeof item.customLabel === 'string' ? item.customLabel : null,
    gpa: String(item.gpa ?? ''),
    cgpa: String(item.cgpa ?? ''),
    releaseDate: String(item.releaseDate ?? ''),
    deanList: String(item.deanList ?? ''),
    courses: Array.isArray(item.courses) ? item.courses as OfficialTermResult['courses'] : [],
  };
}

export class DatabaseService {
  readonly connection: DatabaseSync;

  constructor(path: string) {
    this.connection = new DatabaseSync(path);
    this.connection.exec('PRAGMA foreign_keys = ON');
    if (path !== ':memory:') this.connection.exec('PRAGMA journal_mode = WAL');
    this.migrate();
  }

  private migrate(): void {
    this.connection.exec(`
      CREATE TABLE IF NOT EXISTS schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        student_id TEXT NOT NULL UNIQUE,
        full_name TEXT,
        email TEXT,
        campus_code TEXT,
        device_id TEXT NOT NULL,
        device_model TEXT NOT NULL,
        device_identity_setup_pending INTEGER NOT NULL DEFAULT 0,
        encrypted_password TEXT NOT NULL,
        encrypted_token TEXT,
        session_state TEXT NOT NULL DEFAULT 'reauth_required',
        last_used_at TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS semester_workspaces (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        session_key TEXT,
        status TEXT NOT NULL CHECK(status IN ('current', 'closed')),
        created_at TEXT NOT NULL,
        closed_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS semester_one_current ON semester_workspaces(account_id) WHERE status = 'current';
      CREATE UNIQUE INDEX IF NOT EXISTS semester_account_session ON semester_workspaces(account_id, session_key) WHERE session_key IS NOT NULL;

      CREATE TABLE IF NOT EXISTS semester_archives (
        semester_id TEXT PRIMARY KEY REFERENCES semester_workspaces(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        local_payload_json TEXT NOT NULL,
        cloud_payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT
      );

      CREATE TABLE IF NOT EXISTS dashboard_cache (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS courses (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        course_code TEXT NOT NULL,
        course_name TEXT,
        class_types_json TEXT NOT NULL DEFAULT '[]',
        sources_json TEXT NOT NULL DEFAULT '[]',
        pinned INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, course_code)
      );

      CREATE TABLE IF NOT EXISTS attendance_receipts (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        attendance_code TEXT,
        course_code TEXT NOT NULL,
        course_name TEXT NOT NULL,
        class_details TEXT NOT NULL,
        lecturer TEXT NOT NULL,
        venue TEXT,
        class_time TEXT,
        class_type TEXT,
        class_starts_at TEXT,
        class_ends_at TEXT,
        taken_at TEXT NOT NULL,
        percentage_after REAL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS attendance_receipts_account_taken
        ON attendance_receipts(account_id, taken_at DESC);

      CREATE INDEX IF NOT EXISTS attendance_receipts_account_history
        ON attendance_receipts(account_id, COALESCE(class_starts_at, taken_at) DESC, id DESC);

      CREATE INDEX IF NOT EXISTS attendance_receipts_account_type_history
        ON attendance_receipts(account_id, class_type, COALESCE(class_starts_at, taken_at) DESC, id DESC);

      CREATE TABLE IF NOT EXISTS class_sessions (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        course_code TEXT NOT NULL,
        course_name TEXT NOT NULL,
        class_type TEXT NOT NULL,
        starts_at TEXT NOT NULL,
        ends_at TEXT NOT NULL,
        venue TEXT NOT NULL,
        lecturer TEXT NOT NULL,
        status TEXT NOT NULL,
        status_source TEXT NOT NULL,
        duration_minutes INTEGER NOT NULL,
        replacement INTEGER NOT NULL DEFAULT 0,
        taken_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS class_sessions_account_time
        ON class_sessions(account_id, starts_at);

      CREATE TABLE IF NOT EXISTS planner_items (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        course_code TEXT,
        due_date TEXT NOT NULL,
        due_time TEXT,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS planner_items_account_due
        ON planner_items(account_id, due_date, due_time);

      CREATE TABLE IF NOT EXISTS grade_courses (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS grade_settings (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        prior_cgpa REAL NOT NULL DEFAULT 0,
        total_earned_credits REAL NOT NULL DEFAULT 0,
        transferred_credits REAL NOT NULL DEFAULT 0,
        other_ungraded_credits REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS exam_timetable_state (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        availability TEXT NOT NULL DEFAULT 'unavailable',
        session_description TEXT,
        candidate_index TEXT,
        last_attempted_at TEXT,
        last_successful_at TEXT,
        message TEXT
      );

      CREATE TABLE IF NOT EXISTS exam_timetable_records (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        exam_date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS exam_timetable_records_account_date ON exam_timetable_records(account_id, exam_date, start_time);

      CREATE TABLE IF NOT EXISTS notification_deliveries (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        target_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        scheduled_for TEXT NOT NULL,
        notified_at TEXT NOT NULL,
        PRIMARY KEY(account_id, target_id, kind, scheduled_for)
      );

      CREATE INDEX IF NOT EXISTS notification_deliveries_account_time
        ON notification_deliveries(account_id, scheduled_for);

      CREATE TABLE IF NOT EXISTS notification_state (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        target_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        state TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, target_id, kind)
      );

      CREATE TABLE IF NOT EXISTS attendance_details (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        course_code TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, course_code)
      );

      CREATE TABLE IF NOT EXISTS official_results (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS result_term_labels (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        session TEXT NOT NULL,
        label TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, session)
      );

      CREATE TABLE IF NOT EXISTS cloud_links (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        cloud_user_id TEXT NOT NULL,
        cloud_profile_id TEXT NOT NULL,
        cloud_device_id TEXT NOT NULL,
        linked_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_outbox (
        mutation_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        base_revision INTEGER,
        changed_fields_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );

      CREATE INDEX IF NOT EXISTS sync_outbox_account_created
        ON sync_outbox(account_id, created_at, mutation_id);

      CREATE UNIQUE INDEX IF NOT EXISTS sync_outbox_account_entity
        ON sync_outbox(account_id, entity_type, entity_id);

      CREATE TABLE IF NOT EXISTS sync_state (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        pull_cursor INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'disabled',
        last_sync_at TEXT,
        last_error TEXT
      );

      CREATE TABLE IF NOT EXISTS sync_record_versions (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        field_versions_json TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, entity_type, entity_id)
      );

      CREATE TABLE IF NOT EXISTS sync_conflicts (
        id TEXT PRIMARY KEY,
        mutation_id TEXT NOT NULL UNIQUE,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        base_revision INTEGER NOT NULL,
        cloud_revision INTEGER NOT NULL,
        changed_fields_json TEXT NOT NULL,
        local_payload_json TEXT NOT NULL,
        cloud_payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE INDEX IF NOT EXISTS sync_conflicts_account_status
        ON sync_conflicts(account_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS cloud_configuration (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        project_url TEXT NOT NULL,
        publishable_key TEXT NOT NULL,
        project_ref TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cloud_auth_storage (
        key TEXT PRIMARY KEY,
        encrypted_value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cloud_installation_binding (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        project_url TEXT NOT NULL,
        project_ref TEXT,
        cloud_user_id TEXT NOT NULL,
        email TEXT NOT NULL,
        cloud_device_id TEXT NOT NULL,
        generation INTEGER NOT NULL CHECK (generation > 0),
        sync_paused INTEGER NOT NULL DEFAULT 0,
        initial_cloud_restore INTEGER NOT NULL DEFAULT 0,
        bound_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS planner_attachment_refs (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        planner_item_id TEXT NOT NULL REFERENCES planner_items(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        filename TEXT NOT NULL,
        source_device_id TEXT NOT NULL,
        source_device_label TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(account_id, planner_item_id, path, source_device_id)
      );

      CREATE INDEX IF NOT EXISTS planner_attachment_refs_item
        ON planner_attachment_refs(account_id, planner_item_id, created_at);

      CREATE TABLE IF NOT EXISTS sync_dirty_accounts (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        dirty_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pa_chats (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_chats_account_updated
        ON pa_chats(account_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS pa_messages (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
        text TEXT NOT NULL,
        model_id TEXT,
        sources_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_messages_chat_created
        ON pa_messages(chat_id, created_at);

      CREATE TABLE IF NOT EXISTS pa_action_anchors (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL REFERENCES pa_messages(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        proposal_id TEXT NOT NULL,
        PRIMARY KEY(account_id, kind, proposal_id)
      );
      CREATE INDEX IF NOT EXISTS pa_action_anchors_message
        ON pa_action_anchors(account_id, chat_id, message_id);

      CREATE TABLE IF NOT EXISTS pa_action_reports (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        source_message_id TEXT NOT NULL REFERENCES pa_messages(id) ON DELETE CASCADE,
        result_message_id TEXT NOT NULL REFERENCES pa_messages(id) ON DELETE CASCADE,
        outcome_fingerprint TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY(account_id, source_message_id)
      );

      CREATE TABLE IF NOT EXISTS pa_memories (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        source_chat_id TEXT,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_memories_account_source
        ON pa_memories(account_id, source_chat_id);

      CREATE TABLE IF NOT EXISTS pa_activity (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('created', 'updated', 'removed')),
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_activity_account_observed ON pa_activity(account_id, observed_at);

      CREATE TABLE IF NOT EXISTS pa_observed_records (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        payload_json TEXT,
        title TEXT NOT NULL,
        PRIMARY KEY(account_id, entity_type, entity_id)
      );

      CREATE TABLE IF NOT EXISTS pa_catchup_position (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        last_read_at TEXT NOT NULL,
        all_last_read_at TEXT
      );

      CREATE TABLE IF NOT EXISTS pa_preferences (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        assistant_name TEXT NOT NULL DEFAULT 'Tendo AI',
        daily_brief_enabled INTEGER NOT NULL DEFAULT 0,
        daily_brief_time TEXT NOT NULL DEFAULT '08:00',
        important_changes_enabled INTEGER NOT NULL DEFAULT 0,
        time_zone TEXT NOT NULL DEFAULT 'Asia/Kuala_Lumpur',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pa_briefs (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        brief_date TEXT NOT NULL,
        text TEXT NOT NULL,
        model_id TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        read_at TEXT,
        PRIMARY KEY(account_id, brief_date)
      );

      CREATE TABLE IF NOT EXISTS pa_followups (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('pending', 'delivered', 'dismissed')),
        due_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_followups_due ON pa_followups(account_id, state, due_at);

      CREATE TABLE IF NOT EXISTS pa_followup_proposals (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_followup_proposals_chat ON pa_followup_proposals(account_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS pa_grade_settings_proposals (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_grade_settings_proposals_chat ON pa_grade_settings_proposals(account_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS pa_result_label_proposals (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_result_label_proposals_chat ON pa_result_label_proposals(account_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS pa_calendar_proposals (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('pending', 'applied', 'dismissed')),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_calendar_proposals_chat ON pa_calendar_proposals(account_id, chat_id, created_at);

      CREATE TABLE IF NOT EXISTS pa_schedule_plans (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_schedule_plans_chat ON pa_schedule_plans(account_id, chat_id, created_at);

      CREATE TABLE IF NOT EXISTS pa_revision_batches (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_revision_batches_chat ON pa_revision_batches(account_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS pa_planner_batches (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_planner_batches_chat ON pa_planner_batches(account_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS pa_marks_batches (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_marks_batches_chat ON pa_marks_batches(account_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS pa_notification_batches (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_notification_batches_chat ON pa_notification_batches(account_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS pa_semester_proposals (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_semester_proposals_chat ON pa_semester_proposals(account_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS pa_marks_plan_proposals (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_marks_plan_proposals_chat ON pa_marks_plan_proposals(account_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS pa_attachment_requests (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL REFERENCES pa_chats(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pa_attachment_requests_chat ON pa_attachment_requests(account_id, chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS pa_chat_selection (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        chat_id TEXT REFERENCES pa_chats(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS pa_google_connections (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        client_id TEXT NOT NULL,
        encrypted_client_secret TEXT NOT NULL,
        encrypted_refresh_token TEXT NOT NULL,
        connected_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pa_google_calendars (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        calendar_id TEXT NOT NULL,
        name TEXT NOT NULL,
        access_role TEXT NOT NULL,
        selected INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, calendar_id)
      );

      CREATE TABLE IF NOT EXISTS pa_google_events (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        calendar_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        sync_entity_id TEXT NOT NULL,
        summary TEXT NOT NULL,
        description TEXT,
        location TEXT,
        transparency TEXT,
        starts_at TEXT NOT NULL,
        ends_at TEXT NOT NULL,
        etag TEXT,
        status TEXT NOT NULL,
        recurring_event_id TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, calendar_id, event_id)
      );
      CREATE INDEX IF NOT EXISTS pa_google_events_account_time ON pa_google_events(account_id, starts_at);

      CREATE TABLE IF NOT EXISTS pa_calendar_time_decisions (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        calendar_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        sync_entity_id TEXT NOT NULL,
        event_fingerprint TEXT NOT NULL,
        decision TEXT NOT NULL CHECK(decision IN ('busy', 'reminder')),
        updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, calendar_id, event_id)
      );

      CREATE TABLE IF NOT EXISTS pa_google_sync_state (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        calendar_id TEXT NOT NULL,
        sync_token TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id, calendar_id)
      );

      -- notification_deliveries replaced notification_log in schema version 10.
      -- Its pre-version-10 rows carry no account identity and were never read
      -- again, so upgraded databases drop the table instead of retaining orphans.
      DROP TABLE IF EXISTS notification_log;

    `);

    const paEventColumns = this.connection.prepare('PRAGMA table_info(pa_google_events)')
      .all() as unknown as Array<{ name: string }>;
    if (!paEventColumns.some((column) => column.name === 'sync_entity_id')) {
      this.connection.exec('ALTER TABLE pa_google_events ADD COLUMN sync_entity_id TEXT');
    }
    if (!paEventColumns.some((column) => column.name === 'transparency')) {
      this.connection.exec('ALTER TABLE pa_google_events ADD COLUMN transparency TEXT');
    }
    const paEventRows = this.connection.prepare('SELECT account_id, calendar_id, event_id FROM pa_google_events WHERE sync_entity_id IS NULL')
      .all() as unknown as Array<{ account_id: string; calendar_id: string; event_id: string }>;
    for (const row of paEventRows) {
      const identity = createHash('sha256').update(`${row.calendar_id}\0${row.event_id}`).digest('hex');
      this.connection.prepare('UPDATE pa_google_events SET sync_entity_id = ? WHERE account_id = ? AND calendar_id = ? AND event_id = ?')
        .run(identity, row.account_id, row.calendar_id, row.event_id);
    }
    this.connection.exec('CREATE UNIQUE INDEX IF NOT EXISTS pa_google_events_sync_identity ON pa_google_events(account_id, sync_entity_id)');

    const decisionColumns = this.connection.prepare('PRAGMA table_info(pa_calendar_time_decisions)')
      .all() as unknown as Array<{ name: string }>;
    if (!decisionColumns.some((column) => column.name === 'sync_entity_id')) {
      this.connection.exec('ALTER TABLE pa_calendar_time_decisions ADD COLUMN sync_entity_id TEXT');
      const decisions = this.connection.prepare('SELECT account_id, calendar_id, event_id FROM pa_calendar_time_decisions')
        .all() as unknown as Array<{ account_id: string; calendar_id: string; event_id: string }>;
      for (const decision of decisions) this.connection.prepare(`UPDATE pa_calendar_time_decisions SET sync_entity_id = ?
        WHERE account_id = ? AND calendar_id = ? AND event_id = ?`)
        .run(createHash('sha256').update(`${decision.calendar_id}\0${decision.event_id}`).digest('hex'),
          decision.account_id, decision.calendar_id, decision.event_id);
    }
    this.connection.exec('CREATE UNIQUE INDEX IF NOT EXISTS pa_calendar_time_decision_sync_identity ON pa_calendar_time_decisions(account_id, sync_entity_id)');

    const semesterColumns = this.connection.prepare('PRAGMA table_info(semester_workspaces)').all() as unknown as Array<{ name: string }>;
    if (!semesterColumns.some((column) => column.name === 'identifier_revision')) {
      this.connection.exec('ALTER TABLE semester_workspaces ADD COLUMN identifier_revision TEXT');
    }
    const paMessageColumns = this.connection.prepare('PRAGMA table_info(pa_messages)')
      .all() as unknown as Array<{ name: string }>;
    if (!paMessageColumns.some((column) => column.name === 'sources_json')) {
      this.connection.exec("ALTER TABLE pa_messages ADD COLUMN sources_json TEXT NOT NULL DEFAULT '[]'");
    }
    const reportColumns = this.connection.prepare('PRAGMA table_info(pa_action_reports)')
      .all() as unknown as Array<{ name: string }>;
    if (!reportColumns.some((column) => column.name === 'outcome_fingerprint')) {
      this.connection.exec("ALTER TABLE pa_action_reports ADD COLUMN outcome_fingerprint TEXT NOT NULL DEFAULT ''");
    }
    const catchupColumns = this.connection.prepare('PRAGMA table_info(pa_catchup_position)')
      .all() as unknown as Array<{ name: string }>;
    if (!catchupColumns.some((column) => column.name === 'all_last_read_at')) {
      this.connection.exec('ALTER TABLE pa_catchup_position ADD COLUMN all_last_read_at TEXT');
    }
    const paPreferenceColumns = this.connection.prepare('PRAGMA table_info(pa_preferences)')
      .all() as unknown as Array<{ name: string }>;
    if (!paPreferenceColumns.some((column) => column.name === 'important_changes_enabled')) {
      this.connection.exec('ALTER TABLE pa_preferences ADD COLUMN important_changes_enabled INTEGER NOT NULL DEFAULT 0');
    }
    const paObservedColumns = this.connection.prepare('PRAGMA table_info(pa_observed_records)')
      .all() as unknown as Array<{ name: string }>;
    if (!paObservedColumns.some((column) => column.name === 'payload_json')) {
      this.connection.exec('ALTER TABLE pa_observed_records ADD COLUMN payload_json TEXT');
    }

    const outboxColumns = this.connection
      .prepare('PRAGMA table_info(sync_outbox)')
      .all() as unknown as Array<{ name: string }>;
    if (!outboxColumns.some((column) => column.name === 'generation')) {
      this.connection.exec('ALTER TABLE sync_outbox ADD COLUMN generation INTEGER NOT NULL DEFAULT 1');
    }
    const syncStateColumns = this.connection
      .prepare('PRAGMA table_info(sync_state)')
      .all() as unknown as Array<{ name: string }>;
    if (!syncStateColumns.some((column) => column.name === 'generation')) {
      this.connection.exec('ALTER TABLE sync_state ADD COLUMN generation INTEGER NOT NULL DEFAULT 1');
    }
    const versionColumns = this.connection
      .prepare('PRAGMA table_info(sync_record_versions)')
      .all() as unknown as Array<{ name: string }>;
    if (!versionColumns.some((column) => column.name === 'payload_json')) {
      this.connection.exec('ALTER TABLE sync_record_versions ADD COLUMN payload_json TEXT');
    }
    if (!versionColumns.some((column) => column.name === 'payload_hash')) {
      this.connection.exec('ALTER TABLE sync_record_versions ADD COLUMN payload_hash TEXT');
    }
    const bindingColumns = this.connection
      .prepare('PRAGMA table_info(cloud_installation_binding)')
      .all() as unknown as Array<{ name: string }>;
    if (!bindingColumns.some((column) => column.name === 'initial_cloud_restore')) {
      this.connection.exec('ALTER TABLE cloud_installation_binding ADD COLUMN initial_cloud_restore INTEGER NOT NULL DEFAULT 0');
    }

    const accountColumns = this.connection
      .prepare('PRAGMA table_info(accounts)')
      .all() as unknown as Array<{ name: string }>;
    if (!accountColumns.some((column) => column.name === 'archived')) {
      this.connection.exec('ALTER TABLE accounts ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
    }
    if (!accountColumns.some((column) => column.name === 'device_identity_setup_pending')) {
      this.connection.exec('ALTER TABLE accounts ADD COLUMN device_identity_setup_pending INTEGER NOT NULL DEFAULT 0');
      this.connection.exec("UPDATE accounts SET device_identity_setup_pending = 1 WHERE device_id = '' AND device_model = '' AND archived = 0");
    }

    const plannerColumns = this.connection
      .prepare('PRAGMA table_info(planner_items)')
      .all() as unknown as Array<{ name: string }>;
    if (!plannerColumns.some((column) => column.name === 'course_code')) {
      this.connection.exec('ALTER TABLE planner_items ADD COLUMN course_code TEXT');
    }
    this.connection.exec('CREATE INDEX IF NOT EXISTS planner_items_account_course ON planner_items(account_id, course_code)');

    const gradeSettingsColumns = this.connection
      .prepare('PRAGMA table_info(grade_settings)')
      .all() as unknown as Array<{ name: string }>;
    if (gradeSettingsColumns.some((column) => column.name === 'completed_credits')
      && !gradeSettingsColumns.some((column) => column.name === 'total_earned_credits')) {
      this.connection.exec('ALTER TABLE grade_settings RENAME COLUMN completed_credits TO total_earned_credits');
    }
    if (!gradeSettingsColumns.some((column) => column.name === 'transferred_credits')) {
      this.connection.exec('ALTER TABLE grade_settings ADD COLUMN transferred_credits REAL NOT NULL DEFAULT 0');
    }
    if (!gradeSettingsColumns.some((column) => column.name === 'other_ungraded_credits')) {
      this.connection.exec('ALTER TABLE grade_settings ADD COLUMN other_ungraded_credits REAL NOT NULL DEFAULT 0');
    }

    const courseColumns = this.connection
      .prepare('PRAGMA table_info(courses)')
      .all() as unknown as Array<{ name: string }>;
    if (!courseColumns.some((column) => column.name === 'pinned')) {
      this.connection.exec('ALTER TABLE courses ADD COLUMN pinned INTEGER NOT NULL DEFAULT 1');
    }

    const receiptColumns = this.connection
      .prepare('PRAGMA table_info(attendance_receipts)')
      .all() as unknown as Array<{ name: string }>;
    if (!receiptColumns.some((column) => column.name === 'class_type')) {
      this.connection.exec('ALTER TABLE attendance_receipts ADD COLUMN class_type TEXT');
    }
    if (!receiptColumns.some((column) => column.name === 'class_starts_at')) {
      this.connection.exec('ALTER TABLE attendance_receipts ADD COLUMN class_starts_at TEXT');
    }
    if (!receiptColumns.some((column) => column.name === 'class_ends_at')) {
      this.connection.exec('ALTER TABLE attendance_receipts ADD COLUMN class_ends_at TEXT');
    }
    const legacyReceiptRows = this.connection
      .prepare('SELECT id, class_details FROM attendance_receipts WHERE class_type IS NULL')
      .all() as unknown as Array<{ id: string; class_details: string }>;
    const backfillReceiptType = this.connection.prepare('UPDATE attendance_receipts SET class_type = ? WHERE id = ?');
    legacyReceiptRows.forEach((row) => backfillReceiptType.run(inferReceiptClassType(row.class_details), row.id));

    const receiptTimeRows = this.connection
      .prepare('SELECT id, class_starts_at, class_ends_at, taken_at, created_at FROM attendance_receipts')
      .all() as unknown as Array<Pick<ReceiptRow, 'id' | 'class_starts_at' | 'class_ends_at' | 'taken_at' | 'created_at'>>;
    const backfillReceiptTimes = this.connection.prepare(`
      UPDATE attendance_receipts
      SET class_starts_at = ?, class_ends_at = ?, taken_at = ?
      WHERE id = ?
    `);
    receiptTimeRows.forEach((row) => {
      const classStartsAt = normalizeReceiptTimestamp(row.class_starts_at, row.created_at);
      const classEndsAt = normalizeReceiptTimestamp(row.class_ends_at, row.created_at);
      const takenAt = normalizeReceiptTimestamp(row.taken_at, row.created_at) ?? row.created_at;
      if (classStartsAt !== row.class_starts_at || classEndsAt !== row.class_ends_at || takenAt !== row.taken_at) {
        backfillReceiptTimes.run(classStartsAt, classEndsAt, takenAt, row.id);
      }
    });

    const versionRow = this.connection
      .prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'")
      .get() as { value: string } | undefined;
    if (Number(versionRow?.value ?? 0) < 5) this.backfillCourseCatalog();
    if (Number(versionRow?.value ?? 0) < 14) {
      const plannerRows = this.connection.prepare('SELECT payload_json FROM planner_items').all() as unknown as Array<{ payload_json: string }>;
      for (const row of plannerRows) {
        try {
          this.syncPlannerAttachmentReferences(JSON.parse(row.payload_json) as PlannerItem);
        } catch {
          // Keep an unreadable legacy Planner item isolated from attachment migration.
        }
      }
    }
    const existingAccounts = this.connection.prepare('SELECT id, student_id FROM accounts').all() as unknown as Array<{ id: string; student_id: string }>;
    for (const account of existingAccounts) this.ensureInitialSemester(account.id, account.student_id);
    this.connection.prepare(`
      INSERT INTO schema_meta(key, value) VALUES ('schema_version', '39')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run();
  }

  private upsertCourse(
    accountId: string,
    courseCode: string,
    courseName: string | null,
    classTypes: ClassSession['classType'][],
    source: StoredCourseSource,
  ): void {
    const code = normalizeCourseCode(courseCode);
    if (!code) return;
    const existing = this.connection
      .prepare('SELECT * FROM courses WHERE account_id = ? AND course_code = ?')
      .get(accountId, code) as CourseRow | undefined;
    const candidateName = courseName?.trim() || null;
    const usefulCandidate = candidateName && candidateName.toLowerCase() !== 'unnamed course' && candidateName.toUpperCase() !== code
      ? candidateName
      : null;
    const mergedTypes = [...new Set([
      ...(existing ? parseStringArray(existing.class_types_json) : []),
      ...classTypes.filter((value) => value !== 'other'),
    ])].sort((left, right) => ['lecture', 'tutorial', 'practical', 'other'].indexOf(left) - ['lecture', 'tutorial', 'practical', 'other'].indexOf(right));
    const mergedSources = [...new Set([
      ...(existing ? parseStringArray(existing.sources_json) : []),
      source,
    ])].sort();
    const mergedName = usefulCandidate ?? existing?.course_name ?? null;
    if (
      existing
      && existing.course_name === mergedName
      && existing.class_types_json === JSON.stringify(mergedTypes)
      && existing.sources_json === JSON.stringify(mergedSources)
    ) return;
    const now = new Date().toISOString();
    this.connection.prepare(`
      INSERT INTO courses (
        account_id, course_code, course_name, class_types_json, sources_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, course_code) DO UPDATE SET
        course_name = excluded.course_name,
        class_types_json = excluded.class_types_json,
        sources_json = excluded.sources_json,
        updated_at = excluded.updated_at
    `).run(
      accountId,
      code,
      mergedName,
      JSON.stringify(mergedTypes),
      JSON.stringify(mergedSources),
      now,
      now,
    );
  }

  private backfillCourseCatalog(): void {
    const plannerRows = this.connection
      .prepare('SELECT id, account_id, payload_json FROM planner_items')
      .all() as unknown as Array<{ id: string; account_id: string; payload_json: string }>;
    plannerRows.forEach((row) => {
      try {
        const item = JSON.parse(row.payload_json) as PlannerItem;
        if (!item.courseCode) return;
        const courseCode = normalizeCourseCode(item.courseCode);
        this.connection.prepare('UPDATE planner_items SET course_code = ? WHERE id = ?').run(courseCode, row.id);
        this.upsertCourse(row.account_id, courseCode, null, [], 'planner');
      } catch {
        // Keep an unreadable legacy Planner payload isolated from the course migration.
      }
    });

    const sessionRows = this.connection
      .prepare('SELECT account_id, course_code, course_name, class_type, status_source FROM class_sessions')
      .all() as unknown as Array<{ account_id: string; course_code: string; course_name: string; class_type: ClassSession['classType']; status_source: ClassSession['statusSource'] }>;
    sessionRows.forEach((row) => this.upsertCourse(
      row.account_id,
      row.course_code,
      row.course_name,
      [row.class_type],
      row.status_source === 'manual' ? 'manual' : 'tarumt',
    ));

    const receiptRows = this.connection
      .prepare('SELECT account_id, course_code, course_name FROM attendance_receipts')
      .all() as unknown as Array<{ account_id: string; course_code: string; course_name: string }>;
    receiptRows.forEach((row) => this.upsertCourse(row.account_id, row.course_code, row.course_name, [], 'tarumt'));

    const dashboardRows = this.connection
      .prepare('SELECT account_id, payload_json FROM dashboard_cache')
      .all() as unknown as Array<{ account_id: string; payload_json: string }>;
    dashboardRows.forEach((row) => {
      try {
        const dashboard = JSON.parse(row.payload_json) as DashboardData;
        dashboard.courses.forEach((course) => this.upsertCourse(row.account_id, course.courseCode, course.courseName, [], 'tarumt'));
        dashboard.today.forEach((course) => this.upsertCourse(row.account_id, course.courseCode, course.courseName, [course.classType], 'tarumt'));
      } catch {
        // The cache remains usable independently if an older payload cannot be catalogued.
      }
    });

    const attendanceRows = this.connection
      .prepare('SELECT account_id, payload_json FROM attendance_details')
      .all() as unknown as Array<{ account_id: string; payload_json: string }>;
    attendanceRows.forEach((row) => {
      try {
        const details = JSON.parse(row.payload_json) as CourseAttendanceDetails;
        const classTypes = [...details.totals.map((item) => item.classType), ...details.records.map((item) => item.classType)];
        this.upsertCourse(row.account_id, details.courseCode, null, classTypes, 'tarumt');
      } catch {
        // Ignore only the malformed catalog source, not the persisted response itself.
      }
    });

    const resultRows = this.connection
      .prepare('SELECT account_id, payload_json FROM official_results')
      .all() as unknown as Array<{ account_id: string; payload_json: string }>;
    resultRows.forEach((row) => {
      try {
        const results = JSON.parse(row.payload_json) as OfficialResults;
        [...results.current, ...results.history].flatMap((term) => term.courses).forEach((course) => {
          this.upsertCourse(row.account_id, course.courseCode, course.courseName, [], 'tarumt');
        });
      } catch {
        // Ignore only the malformed catalog source, not the persisted response itself.
      }
    });

    const gradeRows = this.connection
      .prepare('SELECT account_id, payload_json FROM grade_courses')
      .all() as unknown as Array<{ account_id: string; payload_json: string }>;
    gradeRows.forEach((row) => {
      try {
        const course = JSON.parse(row.payload_json) as GradeCoursePlan;
        this.upsertCourse(row.account_id, course.courseCode, course.courseName, [], 'grades');
      } catch {
        // Ignore only the malformed catalog source, not the persisted grade plan itself.
      }
    });
  }

  listCourses(accountId: string): CourseCatalogEntry[] {
    const rows = this.connection.prepare(`
      SELECT c.*, COUNT(p.id) AS task_count
      FROM courses c
      LEFT JOIN planner_items p
        ON p.account_id = c.account_id AND p.course_code = c.course_code
      WHERE c.account_id = ?
      GROUP BY c.account_id, c.course_code
      ORDER BY c.course_code ASC
    `).all(accountId) as unknown as CourseRow[];
    return rows.map((row) => {
      const sources = parseStringArray(row.sources_json);
      const hasTarumt = sources.includes('tarumt');
      const hasManual = sources.some((source) => source !== 'tarumt');
      return {
        courseCode: row.course_code,
        courseName: row.course_name,
        classTypes: parseStringArray(row.class_types_json) as CourseCatalogEntry['classTypes'],
        taskCount: Number(row.task_count ?? 0),
        pinned: Number(row.pinned) === 1,
        source: hasTarumt && hasManual ? 'mixed' : hasTarumt ? 'tarumt' : 'manual',
        updatedAt: row.updated_at,
      };
    });
  }

  saveLocalCourse(course: LocalCourseInput): void {
    this.upsertCourse(
      course.accountId,
      course.courseCode,
      course.courseName,
      course.classTypes,
      'manual',
    );
    if (course.pinned !== undefined) {
      this.connection.prepare('UPDATE courses SET pinned = ?, updated_at = ? WHERE account_id = ? AND course_code = ?')
        .run(course.pinned ? 1 : 0, new Date().toISOString(), course.accountId, normalizeCourseCode(course.courseCode));
    }
  }

  setCoursePinned(accountId: string, courseCode: string, pinned: boolean): void {
    this.connection.prepare('UPDATE courses SET pinned = ?, updated_at = ? WHERE account_id = ? AND course_code = ?')
      .run(pinned ? 1 : 0, new Date().toISOString(), accountId, normalizeCourseCode(courseCode));
  }

  saveCloudConfiguration(configuration: Omit<CloudConfiguration, 'source'>): void {
    this.connection.prepare(`
      INSERT INTO cloud_configuration(
        singleton, project_url, publishable_key, project_ref, updated_at
      ) VALUES (1, ?, ?, ?, ?)
      ON CONFLICT(singleton) DO UPDATE SET
        project_url = excluded.project_url,
        publishable_key = excluded.publishable_key,
        project_ref = excluded.project_ref,
        updated_at = excluded.updated_at
    `).run(
      configuration.projectUrl,
      configuration.publishableKey,
      configuration.projectRef,
      new Date().toISOString(),
    );
  }

  getCloudConfiguration(): CloudConfiguration | null {
    const row = this.connection.prepare(`
      SELECT project_url, publishable_key, project_ref
      FROM cloud_configuration WHERE singleton = 1
    `).get() as Record<string, unknown> | undefined;
    return row ? {
      projectUrl: String(row.project_url),
      publishableKey: String(row.publishable_key),
      projectRef: row.project_ref === null ? null : String(row.project_ref),
      source: 'settings',
    } : null;
  }

  clearCloudConfiguration(): void {
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare('DELETE FROM cloud_configuration WHERE singleton = 1').run();
      this.connection.prepare('DELETE FROM cloud_auth_storage').run();
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  getCloudAuthValue(key: string): string | null {
    const row = this.connection.prepare('SELECT encrypted_value FROM cloud_auth_storage WHERE key = ?').get(key) as { encrypted_value: string } | undefined;
    return row?.encrypted_value ?? null;
  }

  setCloudAuthValue(key: string, encryptedValue: string): void {
    this.connection.prepare(`
      INSERT INTO cloud_auth_storage(key, encrypted_value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        encrypted_value = excluded.encrypted_value,
        updated_at = excluded.updated_at
    `).run(key, encryptedValue, new Date().toISOString());
  }

  removeCloudAuthValue(key: string): void {
    this.connection.prepare('DELETE FROM cloud_auth_storage WHERE key = ?').run(key);
  }

  clearCloudAuthStorage(): void {
    this.connection.prepare('DELETE FROM cloud_auth_storage').run();
  }

  getCloudInstallationBinding(): CloudInstallationBinding | null {
    const row = this.connection.prepare('SELECT * FROM cloud_installation_binding WHERE singleton = 1').get() as Record<string, unknown> | undefined;
    return row ? {
      projectUrl: String(row.project_url),
      projectRef: row.project_ref === null ? null : String(row.project_ref),
      cloudUserId: String(row.cloud_user_id),
      email: String(row.email),
      cloudDeviceId: String(row.cloud_device_id),
      generation: Number(row.generation),
      syncPaused: Number(row.sync_paused) === 1,
      initialCloudRestore: Number(row.initial_cloud_restore) === 1,
      boundAt: String(row.bound_at),
    } : null;
  }

  saveCloudInstallationBinding(binding: CloudInstallationBinding): void {
    const existing = this.getCloudInstallationBinding();
    if (existing && (existing.cloudUserId !== binding.cloudUserId || existing.projectUrl !== binding.projectUrl)) {
      throw new Error('This Tendo installation is already connected to another Cloud workspace.');
    }
    this.connection.prepare(`
      INSERT INTO cloud_installation_binding(
        singleton, project_url, project_ref, cloud_user_id, email,
        cloud_device_id, generation, sync_paused, initial_cloud_restore, bound_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(singleton) DO UPDATE SET
        email = excluded.email,
        cloud_device_id = excluded.cloud_device_id,
        generation = excluded.generation,
        sync_paused = excluded.sync_paused,
        initial_cloud_restore = excluded.initial_cloud_restore
    `).run(
      binding.projectUrl,
      binding.projectRef,
      binding.cloudUserId,
      binding.email,
      binding.cloudDeviceId,
      binding.generation,
      binding.syncPaused ? 1 : 0,
      binding.initialCloudRestore ? 1 : 0,
      binding.boundAt,
    );
    this.connection.prepare('UPDATE cloud_links SET cloud_device_id = ? WHERE cloud_user_id = ?')
      .run(binding.cloudDeviceId, binding.cloudUserId);
  }

  needsCloudDeviceRegistration(): boolean {
    return Boolean(this.connection.prepare("SELECT 1 FROM app_settings WHERE key = 'cloud_registration_pending'").get());
  }

  setCloudDeviceRegistrationPending(pending: boolean): void {
    if (pending) {
      this.connection.prepare("INSERT OR IGNORE INTO app_settings(key, value) VALUES ('cloud_registration_pending', '1')").run();
    } else {
      this.connection.prepare("DELETE FROM app_settings WHERE key = 'cloud_registration_pending'").run();
    }
  }

  setCloudSyncPaused(paused: boolean): void {
    this.connection.prepare('UPDATE cloud_installation_binding SET sync_paused = ? WHERE singleton = 1').run(paused ? 1 : 0);
    this.connection.prepare('UPDATE sync_state SET status = ?').run(paused ? 'paused' : 'offline');
  }

  updateCloudGeneration(generation: number): void {
    this.connection.prepare('UPDATE cloud_installation_binding SET generation = ? WHERE singleton = 1').run(generation);
    this.connection.prepare('UPDATE sync_state SET generation = ?').run(generation);
  }

  completeInitialCloudRestore(): void {
    this.connection.prepare('UPDATE cloud_installation_binding SET initial_cloud_restore = 0 WHERE singleton = 1').run();
  }

  setInitialCloudRestore(value: boolean): void {
    this.connection.prepare('UPDATE cloud_installation_binding SET initial_cloud_restore = ? WHERE singleton = 1').run(value ? 1 : 0);
  }

  countWorkspaceRecords(): number {
    return this.listAccounts().reduce((total, account) => total + this.listWorkspaceRecords(account.id).length, 0);
  }

  listPrivateAccounts(): PrivateAccount[] {
    return this.listAccounts().flatMap((account) => {
      const privateAccount = this.getPrivateAccount(account.id);
      return privateAccount ? [privateAccount] : [];
    });
  }

  clearLocalWorkspaceForCloud(): void {
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare('DELETE FROM accounts').run();
      this.connection.prepare("DELETE FROM app_settings WHERE key = 'selected_account_id' OR key GLOB 'campus_detection:*'").run();
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  clearCloudLinksAndSyncMetadata(): void {
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare('DELETE FROM sync_outbox').run();
      this.connection.prepare('DELETE FROM sync_state').run();
      this.connection.prepare('DELETE FROM sync_record_versions').run();
      this.connection.prepare('DELETE FROM sync_conflicts').run();
      this.connection.prepare('DELETE FROM cloud_links').run();
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  factoryReset(): void {
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare('DELETE FROM accounts').run();
      this.connection.prepare('DELETE FROM app_settings').run();
      this.connection.prepare('DELETE FROM cloud_configuration').run();
      this.connection.prepare('DELETE FROM cloud_auth_storage').run();
      this.connection.prepare('DELETE FROM cloud_installation_binding').run();
      this.connection.prepare('DELETE FROM sync_dirty_accounts').run();
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  getOrCreateInstallationId(): string {
    const key = 'local_installation_id';
    const row = this.connection.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string | null } | undefined;
    if (row?.value) return row.value;
    const value = randomUUID();
    this.connection.prepare('INSERT INTO app_settings(key, value) VALUES (?, ?)').run(key, value);
    return value;
  }

  getPaEncryptedApiKey(): string | null {
    const row = this.connection.prepare("SELECT value FROM app_settings WHERE key = 'pa_gemini_api_key'")
      .get() as { value: string | null } | undefined;
    return row?.value ?? null;
  }

  setPaEncryptedApiKey(encryptedKey: string | null): void {
    if (encryptedKey === null) {
      this.connection.prepare("DELETE FROM app_settings WHERE key = 'pa_gemini_api_key'").run();
      return;
    }
    this.connection.prepare(`
      INSERT INTO app_settings(key, value) VALUES ('pa_gemini_api_key', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(encryptedKey);
  }

  getPaGemmaFallbackEnabled(): boolean {
    const row = this.connection.prepare("SELECT value FROM app_settings WHERE key = 'pa_gemma_fallback_enabled'")
      .get() as { value: string | null } | undefined;
    return row?.value === 'true';
  }

  setPaGemmaFallbackEnabled(enabled: boolean): void {
    this.connection.prepare(`
      INSERT INTO app_settings(key, value) VALUES ('pa_gemma_fallback_enabled', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(String(enabled));
  }

  setLocalDeviceLabel(label: string): void {
    const normalized = label.trim() || 'Tendo device';
    this.connection.prepare(`
      INSERT INTO app_settings(key, value) VALUES ('local_device_label', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(normalized);
    this.connection.prepare('UPDATE planner_attachment_refs SET source_device_label = ?, updated_at = ? WHERE source_device_id = ?')
      .run(normalized, new Date().toISOString(), this.getOrCreateInstallationId());
  }

  getLocalDeviceLabel(): string {
    const row = this.connection.prepare("SELECT value FROM app_settings WHERE key = 'local_device_label'").get() as { value: string | null } | undefined;
    return row?.value || 'Tendo device';
  }

  campusDetectionEnabled(accountId: string): boolean {
    return Boolean(this.connection.prepare("SELECT 1 FROM app_settings WHERE key = ? AND value = '1'")
      .get(`campus_detection:${accountId}`));
  }

  setCampusDetection(accountId: string, enabled: boolean): void {
    const key = `campus_detection:${accountId}`;
    if (enabled) {
      this.connection.prepare("INSERT INTO app_settings(key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run(key);
    } else {
      this.connection.prepare('DELETE FROM app_settings WHERE key = ?').run(key);
    }
  }

  getNotificationPreferences(accountId: string): NotificationPreferences {
    const row = this.connection.prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(`notification_preferences:${accountId}`) as { value: string | null } | undefined;
    if (!row?.value) return structuredClone(DEFAULT_NOTIFICATION_PREFERENCES);
    try {
      return notificationPreferencesSchema.parse({ ...DEFAULT_NOTIFICATION_PREFERENCES, ...JSON.parse(row.value) });
    } catch {
      return structuredClone(DEFAULT_NOTIFICATION_PREFERENCES);
    }
  }

  getExamTimetable(accountId: string): ExamTimetable {
    const state = this.connection.prepare('SELECT * FROM exam_timetable_state WHERE account_id = ?').get(accountId) as {
      availability: ExamTimetable['availability']; session_description: string | null; candidate_index: string | null;
      last_attempted_at: string | null; last_successful_at: string | null; message: string | null;
    } | undefined;
    const rows = this.connection.prepare('SELECT payload_json FROM exam_timetable_records WHERE account_id = ? ORDER BY exam_date, start_time')
      .all(accountId) as unknown as Array<{ payload_json: string }>;
    const records = rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as ExamRecord]; } catch { return []; } });
    return {
      accountId, availability: state?.availability ?? 'unavailable', sessionDescription: state?.session_description ?? records[0]?.sessionDescription ?? null,
      candidateIndex: state?.candidate_index ?? records[0]?.candidateIndex ?? null,
      records, lastAttemptedAt: state?.last_attempted_at ?? null, lastSuccessfulAt: state?.last_successful_at ?? null, message: state?.message ?? null,
    };
  }

  private initialSemesterId(studentId: string): string {
    return createHash('md5').update(`${studentId}|tendo-first-semester`).digest('hex');
  }

  private getInitialSemesterForAccount(accountId: string): string {
    const account = this.getPrivateAccount(accountId);
    return account ? this.initialSemesterId(account.studentId) : '';
  }

  private ensureInitialSemester(accountId: string, studentId: string): void {
    const existing = this.connection.prepare('SELECT 1 AS found FROM semester_workspaces WHERE account_id = ? LIMIT 1').get(accountId);
    if (existing) return;
    const now = new Date().toISOString();
    this.connection.prepare(`
      INSERT INTO semester_workspaces(id, account_id, label, session_key, status, created_at, closed_at, updated_at)
      VALUES (?, ?, 'Current semester', NULL, 'current', ?, NULL, ?)
    `).run(this.initialSemesterId(studentId), accountId, now, now);
  }

  listSemesters(accountId: string): SemesterWorkspace[] {
    const rows = this.connection.prepare("SELECT * FROM semester_workspaces WHERE account_id = ? ORDER BY status = 'current' DESC, created_at DESC")
      .all(accountId) as unknown as Array<{ id: string; account_id: string; label: string; session_key: string | null; identifier_revision: string | null; status: SemesterWorkspace['status']; created_at: string; closed_at: string | null; updated_at: string }>;
    return rows.map((row) => ({ id: row.id, accountId: row.account_id, label: row.label, sessionKey: row.session_key,
      ...(row.identifier_revision ? { identifierRevision: row.identifier_revision } : {}),
      status: row.status, createdAt: row.created_at, closedAt: row.closed_at, updatedAt: row.updated_at }));
  }

  getCurrentSemester(accountId: string): SemesterWorkspace | null {
    return this.listSemesters(accountId).find((semester) => semester.status === 'current') ?? null;
  }

  observeTimetableSession(accountId: string, sessionKey: string | null): 'accepted' | 'old_session' | 'new_session_pending' | 'identity_required' | 'unknown' {
    const current = this.getCurrentSemester(accountId);
    if (!current) return 'unknown';
    const key = sessionKey?.trim() || null;
    if (!key) return this.listSemesters(accountId).some((semester) => semester.status === 'closed') ? 'unknown' : 'accepted';
    if (key === current.sessionKey) return 'accepted';
    if (this.listSemesters(accountId).some((semester) => semester.status === 'closed' && semester.sessionKey === key)) return 'old_session';
    if (current.sessionKey) return 'new_session_pending';
    if (!/^\d{4}(?:0[1-9]|1[0-2])$/.test(key)) return 'unknown';
    if (this.listPlannerItems(accountId).length || this.listGradeCourses(accountId).length
      || this.listReceipts(accountId, 1).length || this.listSessions(accountId).length) return 'identity_required';
    this.connection.prepare('UPDATE semester_workspaces SET session_key = ?, label = ?, updated_at = ? WHERE id = ? AND status = ?')
      .run(key, key, new Date().toISOString(), current.id, 'current');
    return 'accepted';
  }

  setSemesterIdentifier(accountId: string, semesterId: string, identifier: string, confirmation: string): SemesterWorkspace[] {
    if (typeof identifier !== 'string' || !/^\d{4}(?:0[1-9]|1[0-2])$/.test(identifier)) throw new Error('Enter a semester identifier such as 202605 or 202609.');
    const semesters = this.listSemesters(accountId);
    const semester = semesters.find((item) => item.id === semesterId);
    if (!semester) throw new Error('This semester is unavailable for the Profile.');
    if (semester.sessionKey === identifier) return semesters;
    if (confirmation !== semesterIdentifierConfirmation(semester.sessionKey, identifier)) throw new Error('Confirm the exact identifier change shown in the dialog.');
    if (semesters.some((item) => item.id !== semesterId && item.sessionKey === identifier)) throw new Error('That identifier already belongs to another semester. Correct that semester first.');
    const archive = semester.status === 'closed' ? this.getSemesterArchive(accountId, semester.id) : null;
    this.connection.exec('BEGIN');
    try {
      const updated = { ...semester, label: identifier, sessionKey: identifier, identifierRevision: randomUUID(), updatedAt: new Date().toISOString() };
      this.connection.prepare('UPDATE semester_workspaces SET label=?,session_key=?,identifier_revision=?,updated_at=? WHERE account_id=? AND id=?')
        .run(identifier, identifier, updated.identifierRevision, updated.updatedAt, accountId, semesterId);
      if (archive) this.saveSemesterArchive({ ...archive, semester: updated });
      this.connection.exec('COMMIT'); return this.listSemesters(accountId);
    } catch (error) { this.connection.exec('ROLLBACK'); throw error; }
  }

  repairMixedSemesterAssignment(accountId: string, archivedId: string, oldIdentifier: string, newIdentifier: string,
    confirmation: string): { semesters: SemesterWorkspace[]; movedSessions: number } {
    if (confirmation !== `REPAIR ${oldIdentifier} ${newIdentifier}`
      || !/^\d{4}(?:0[1-9]|1[0-2])$/.test(oldIdentifier) || !/^\d{4}(?:0[1-9]|1[0-2])$/.test(newIdentifier)
      || oldIdentifier === newIdentifier) throw new Error('Explicit repair confirmation is required.');
    const archive = this.getSemesterArchive(accountId, archivedId), current = this.getCurrentSemester(accountId);
    if (!archive || archive.semester.status !== 'closed' || !archive.semester.closedAt || !current
      || archive.semester.sessionKey !== newIdentifier || current.sessionKey) throw new Error('The repair preconditions changed. Review the current semesters before retrying.');
    if (this.listPlannerItems(accountId).length || this.listGradeCourses(accountId).length || this.listSessions(accountId).length) {
      throw new Error('The new workspace is not empty. Automatic repair would risk mixing existing work.');
    }
    if (this.listSemesters(accountId).some((item) => item.id !== archivedId && item.sessionKey === oldIdentifier)) {
      throw new Error('The completed identifier already belongs to another workspace.');
    }
    const official = this.getOfficialResults(accountId, true);
    const terms = [...(official?.current ?? []), ...(official?.history ?? [])].filter((term) => term.session === oldIdentifier);
    const grades = new Set(archive.gradeCourses.map((course) => course.courseCode));
    if (!grades.size || !terms.some((term) => term.courses.length === grades.size
      && term.courses.every((course) => grades.has(course.courseCode)))) throw new Error('The completed term cannot be verified against the archived grade plans.');
    const moving = archive.sessions.filter((session) => session.statusSource !== 'manual'
      && Date.parse(session.startsAt) > Date.parse(archive.semester.closedAt!));
    if (!moving.length || moving.some((session) => grades.has(session.courseCode))) {
      throw new Error('The future timetable cannot be cleanly separated from the completed grade-plan courses.');
    }
    const movedIds = new Set(moving.map((session) => session.id));
    const futureCodes = new Set(moving.map((session) => session.courseCode));
    this.connection.exec('BEGIN');
    try {
      const now = new Date().toISOString();
      for (const [semester, identifier] of [[archive.semester, oldIdentifier], [current, newIdentifier]] as const) {
        this.connection.prepare('UPDATE semester_workspaces SET session_key=?,label=?,identifier_revision=?,updated_at=? WHERE account_id=? AND id=?')
          .run(identifier, identifier, randomUUID(), now, accountId, semester.id);
      }
      const repaired = this.listSemesters(accountId).find((semester) => semester.id === archivedId)!;
      this.saveSemesterArchive({ ...archive, semester: repaired,
        sessions: archive.sessions.filter((session) => !movedIds.has(session.id)),
        courses: archive.courses.filter((course) => !futureCodes.has(course.courseCode) || grades.has(course.courseCode)),
        officialResults: official ? { ...official,
          current: official.current.filter((term) => term.session === oldIdentifier),
          history: official.history.filter((term) => term.session === oldIdentifier) } : archive.officialResults });
      for (const session of moving) this.saveSession({ ...session, accountId });
      this.connection.exec('COMMIT');
      return { semesters: this.listSemesters(accountId), movedSessions: moving.length };
    } catch (error) { this.connection.exec('ROLLBACK'); throw error; }
  }

  isWaitingForNewSemesterSession(accountId: string): boolean {
    const current = this.getCurrentSemester(accountId);
    return Boolean(current && !current.sessionKey && this.listSemesters(accountId).some((semester) => semester.status === 'closed'));
  }

  currentSessionCourseCodes(accountId: string): Set<string> {
    const rows = this.connection.prepare("SELECT DISTINCT course_code FROM class_sessions WHERE account_id = ? AND status_source != 'manual'")
      .all(accountId) as unknown as Array<{ course_code: string }>;
    return new Set(rows.map((row) => row.course_code));
  }

  private snapshotCurrentSemester(semester: SemesterWorkspace): SemesterArchive {
    const accountId = semester.accountId;
    return {
      semester, dashboard: this.getDashboard(accountId), courses: this.listCourses(accountId),
      sessions: this.listSessions(accountId), receipts: this.listReceipts(accountId, 100_000),
      attendanceDetails: this.listAttendanceDetails(accountId), plannerItems: this.listPlannerItems(accountId),
      gradeCourses: this.listGradeCourses(accountId), gradeSettings: this.getGradeSettings(accountId),
      officialResults: this.getOfficialResults(accountId), exams: this.getExamTimetable(accountId),
    };
  }

  private archiveForCloud(archive: SemesterArchive): Record<string, unknown> {
    const withoutCode = (receipt: AttendanceReceipt): AttendanceReceipt => ({ ...receipt, code: null });
    const copy: SemesterArchive = {
      ...archive,
      dashboard: archive.dashboard ? { ...archive.dashboard, recentReceipts: archive.dashboard.recentReceipts.map(withoutCode) } : null,
      receipts: archive.receipts.map(withoutCode),
      plannerItems: archive.plannerItems.map((item) => ({
        ...item,
        attachmentPaths: [],
        attachmentReferences: item.attachmentReferences?.map((reference) => ({ ...reference, accessible: false })),
      })),
    };
    const payload = structuredClone(copy) as unknown as Record<string, unknown>;
    const stripAccountId = (item: unknown) => {
      if (item && typeof item === 'object') delete (item as Record<string, unknown>).accountId;
    };
    stripAccountId(payload.semester);
    stripAccountId(payload.exams);
    for (const key of ['sessions', 'receipts', 'plannerItems', 'gradeCourses']) {
      for (const item of payload[key] as unknown[]) stripAccountId(item);
    }
    const dashboard = payload.dashboard as Record<string, unknown> | null;
    if (dashboard) {
      delete dashboard.account;
      for (const receipt of dashboard.recentReceipts as unknown[]) stripAccountId(receipt);
    }
    const exams = payload.exams as Record<string, unknown>;
    for (const item of exams.records as unknown[]) stripAccountId(item);
    return payload;
  }

  private saveSemesterArchive(archive: SemesterArchive): void {
    this.connection.prepare(`
      INSERT INTO semester_archives(semester_id, account_id, local_payload_json, cloud_payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(semester_id) DO UPDATE SET local_payload_json = excluded.local_payload_json,
        cloud_payload_json = excluded.cloud_payload_json, updated_at = excluded.updated_at
    `).run(archive.semester.id, archive.semester.accountId, JSON.stringify(archive), JSON.stringify(this.archiveForCloud(archive)), new Date().toISOString());
  }

  getSemesterArchive(accountId: string, semesterId: string): SemesterArchive | null {
    const row = this.connection.prepare('SELECT local_payload_json FROM semester_archives WHERE account_id = ? AND semester_id = ?').get(accountId, semesterId) as { local_payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.local_payload_json) as SemesterArchive; } catch { return null; }
  }

  private clearCurrentSemesterRecords(accountId: string): void {
    const tables = ['dashboard_cache', 'courses', 'attendance_receipts', 'class_sessions', 'planner_items', 'grade_courses', 'grade_settings', 'attendance_details', 'official_results', 'exam_timetable_records', 'exam_timetable_state', 'notification_state'];
    for (const table of tables) this.connection.prepare(`DELETE FROM ${table} WHERE account_id = ?`).run(accountId);
  }

  closeSemester(accountId: string, nextLabel: string): SemesterWorkspace[] {
    const current = this.getCurrentSemester(accountId);
    if (!current) throw new Error('This Profile has no current semester.');
    const normalized = nextLabel.trim();
    if (!normalized || normalized.length > 80) throw new Error('Enter a new semester name of at most 80 characters.');
    const now = new Date().toISOString();
    const closed: SemesterWorkspace = { ...current, status: 'closed', closedAt: now, updatedAt: now };
    this.connection.exec('BEGIN');
    try {
      this.saveSemesterArchive(this.snapshotCurrentSemester(closed));
      this.connection.prepare("UPDATE semester_workspaces SET status = 'closed', closed_at = ?, updated_at = ? WHERE id = ?")
        .run(now, now, current.id);
      this.connection.prepare(`
        INSERT INTO semester_workspaces(id, account_id, label, session_key, status, created_at, closed_at, updated_at)
        VALUES (?, ?, ?, NULL, 'current', ?, NULL, ?)
      `).run(randomUUID(), accountId, normalized, now, now);
      this.clearCurrentSemesterRecords(accountId);
      this.connection.prepare("DELETE FROM sync_outbox WHERE account_id = ? AND entity_type NOT IN ('semester_state', 'semester_archive')")
        .run(accountId);
      this.connection.exec('COMMIT');
      return this.listSemesters(accountId);
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  applyCloudSemesterState(accountId: string, payload: Record<string, unknown>): void {
    const incoming = Array.isArray(payload.semesters) ? payload.semesters as SemesterWorkspace[] : [];
    const currentId = String(payload.activeSemesterId ?? '');
    if (!incoming.some((semester) => semester.id === currentId && semester.status === 'current')) throw new Error('Cloud Semester Workspace has no valid current semester.');
    const localSemesters = new Map(this.listSemesters(accountId).map((semester) => [semester.id, semester]));
    const current = this.getCurrentSemester(accountId);
    if (current && current.id !== currentId) {
      if (!this.getSemesterArchive(accountId, current.id)) {
        this.saveSemesterArchive(this.snapshotCurrentSemester({ ...current, status: 'closed', closedAt: new Date().toISOString() }));
      }
      this.clearCurrentSemesterRecords(accountId);
      this.connection.prepare("DELETE FROM sync_outbox WHERE account_id = ? AND entity_type NOT IN ('semester_state', 'semester_archive')")
        .run(accountId);
    }
    if (current && current.id !== currentId) {
      this.connection.prepare("UPDATE semester_workspaces SET status = 'closed', closed_at = COALESCE(closed_at, ?), updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), new Date().toISOString(), current.id);
    }
    for (const semester of incoming) {
      const local = localSemesters.get(semester.id);
      const explicitCorrection = Boolean(semester.identifierRevision && semester.identifierRevision !== local?.identifierRevision);
      const preserveKnown = Boolean(local?.sessionKey && local.sessionKey !== semester.sessionKey && !explicitCorrection);
      const key = preserveKnown ? local!.sessionKey : semester.sessionKey;
      const revision = preserveKnown ? local?.identifierRevision : semester.identifierRevision ?? local?.identifierRevision;
      this.connection.prepare(`
        INSERT INTO semester_workspaces(id, account_id, label, session_key, status, created_at, closed_at, updated_at, identifier_revision)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET label = excluded.label, session_key = excluded.session_key,
          status = excluded.status, created_at = excluded.created_at, closed_at = excluded.closed_at, updated_at = excluded.updated_at,
          identifier_revision = excluded.identifier_revision
      `).run(semester.id, accountId, key || semester.label, key, semester.status, semester.createdAt, semester.closedAt, semester.updatedAt, revision ?? null);
    }
  }

  applyCloudSemesterArchive(accountId: string, payload: Record<string, unknown>): void {
    const incoming = payload as unknown as SemesterArchive;
    if (!incoming.semester?.id || !Array.isArray(incoming.plannerItems) || !Array.isArray(incoming.receipts)) throw new Error('Cloud Semester Archive is incomplete.');
    const canonicalSemester = this.listSemesters(accountId).find((semester) => semester.id === incoming.semester.id);
    incoming.semester = canonicalSemester ?? { ...incoming.semester, accountId };
    const localAccount = this.getPrivateAccount(accountId);
    if (incoming.dashboard && localAccount) incoming.dashboard = {
      ...incoming.dashboard,
      account: publicAccount(localAccount),
      recentReceipts: incoming.dashboard.recentReceipts.map((receipt) => ({ ...receipt, accountId, code: null })),
    };
    incoming.sessions = incoming.sessions.map((session) => ({ ...session, accountId }));
    incoming.receipts = incoming.receipts.map((receipt) => ({ ...receipt, accountId }));
    const localDeviceId = this.getCloudInstallationBinding()?.cloudDeviceId ?? this.getOrCreateInstallationId();
    incoming.plannerItems = incoming.plannerItems.map((item) => ({
      ...item,
      accountId,
      attachmentReferences: item.attachmentReferences?.map((reference) => ({ ...reference, accessible: reference.sourceDeviceId === localDeviceId })),
    }));
    incoming.gradeCourses = incoming.gradeCourses.map((course) => ({ ...course, accountId }));
    incoming.exams = { ...incoming.exams, accountId, records: incoming.exams.records.map((record) => ({ ...record, accountId })) };
    const existing = this.getSemesterArchive(accountId, incoming.semester.id);
    if (existing) {
      const localCodes = new Map(existing.receipts.filter((receipt) => receipt.code).map((receipt) => [receipt.id, receipt.code]));
      incoming.receipts = incoming.receipts.map((receipt) => ({ ...receipt, code: localCodes.get(receipt.id) ?? null }));
      const localPaths = new Map(existing.plannerItems.map((item) => [item.id, item.attachmentPaths]));
      incoming.plannerItems = incoming.plannerItems.map((item) => ({ ...item, attachmentPaths: localPaths.get(item.id) ?? [] }));
    }
    this.saveSemesterArchive(incoming);
  }

  updateArchivedExams(accountId: string, semesterId: string, records: ExamRecord[], source: ExamTimetable): void {
    const archive = this.getSemesterArchive(accountId, semesterId);
    if (!archive) return;
    const byId = new Map(archive.exams.records.map((record) => [record.id, record]));
    const materiallyChanged = records.some((record) => {
      const previous = byId.get(record.id);
      if (!previous) return true;
      const { observedAt: _previousObserved, ...before } = previous;
      const { observedAt: _currentObserved, ...after } = record;
      return JSON.stringify(before) !== JSON.stringify(after);
    });
    if (!materiallyChanged) return;
    const combined = new Map(archive.exams.records.map((record) => [record.id, record]));
    for (const record of records) combined.set(record.id, record);
    const incomingById = new Map(records.map((record) => [record.id, record]));
    const plannerItems = archive.plannerItems.map((item) => {
      const record = item.officialExamLink ? incomingById.get(item.officialExamLink.examId) : null;
      return record ? applyOfficialExamToPlannerItem(item, record) : item;
    });
    this.saveSemesterArchive({ ...archive, plannerItems, exams: { ...archive.exams, availability: source.availability, records: [...combined.values()].sort((a, b) => a.examDate.localeCompare(b.examDate)), candidateIndex: source.candidateIndex, sessionDescription: source.sessionDescription, lastAttemptedAt: source.lastAttemptedAt, lastSuccessfulAt: source.lastSuccessfulAt } });
  }

  archivedSemesterForCourse(accountId: string, courseCode: string): SemesterWorkspace | null {
    const matches = this.listSemesters(accountId).filter((semester) => semester.status === 'closed' && this.getSemesterArchive(accountId, semester.id)?.courses.some((course) => course.courseCode === courseCode));
    return matches.length === 1 ? matches[0] : null;
  }

  wasCourseInClosedSemester(accountId: string, courseCode: string): boolean {
    return this.listSemesters(accountId).some((semester) => semester.status === 'closed'
      && this.getSemesterArchive(accountId, semester.id)?.courses.some((course) => course.courseCode === courseCode));
  }

  listUpcomingArchivedExams(accountId: string): ExamRecord[] {
    return this.listSemesters(accountId).filter((semester) => semester.status === 'closed')
      .flatMap((semester) => this.getSemesterArchive(accountId, semester.id)?.exams.records ?? []);
  }

  saveExamTimetable(accountId: string, timetable: ExamTimetable): void {
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare(`
        INSERT INTO exam_timetable_state(account_id, availability, session_description, candidate_index, last_attempted_at, last_successful_at, message)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id) DO UPDATE SET availability=excluded.availability, session_description=excluded.session_description,
          candidate_index=excluded.candidate_index, last_attempted_at=excluded.last_attempted_at,
          last_successful_at=excluded.last_successful_at, message=excluded.message
      `).run(accountId, timetable.availability, timetable.sessionDescription, timetable.candidateIndex, timetable.lastAttemptedAt, timetable.lastSuccessfulAt, timetable.message);
      if (timetable.availability === 'available') {
        const ids = new Set(timetable.records.map((record) => record.id));
        const existing = this.connection.prepare('SELECT id FROM exam_timetable_records WHERE account_id = ?').all(accountId) as unknown as Array<{ id: string }>;
        for (const row of existing) if (!ids.has(row.id)) this.connection.prepare('DELETE FROM exam_timetable_records WHERE account_id = ? AND id = ?').run(accountId, row.id);
        for (const record of timetable.records) this.saveExamRecord(record);
      }
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  saveExamRecord(record: ExamRecord): void {
    this.connection.prepare(`
      INSERT INTO exam_timetable_records(id, account_id, payload_json, exam_date, start_time, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json=excluded.payload_json, exam_date=excluded.exam_date,
        start_time=excluded.start_time, updated_at=excluded.updated_at
    `).run(record.id, record.accountId, JSON.stringify(record), record.examDate, record.startTime, record.observedAt);
    this.upsertCourse(record.accountId, record.courseCode, record.courseName, [], 'tarumt');
  }

  saveNotificationPreferences(accountId: string, preferences: NotificationPreferences): void {
    if (!this.getPrivateAccount(accountId)) throw new Error('The TARUMT Profile is unavailable.');
    const checked = notificationPreferencesSchema.parse(preferences);
    this.connection.prepare(`
      INSERT INTO app_settings(key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(`notification_preferences:${accountId}`, JSON.stringify(checked));
  }

  saveCloudLink(link: CloudLink): void {
    const existing = this.getCloudLink(link.accountId);
    if (existing && (existing.cloudUserId !== link.cloudUserId || existing.cloudProfileId !== link.cloudProfileId)) {
      throw new Error('That local TARUMT Profile is already connected to another Cloud workspace.');
    }
    this.connection.prepare(`
      INSERT INTO cloud_links(account_id, cloud_user_id, cloud_profile_id, cloud_device_id, linked_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET
        cloud_user_id = excluded.cloud_user_id,
        cloud_profile_id = excluded.cloud_profile_id,
        cloud_device_id = excluded.cloud_device_id,
        linked_at = excluded.linked_at
    `).run(link.accountId, link.cloudUserId, link.cloudProfileId, link.cloudDeviceId, link.linkedAt);
    this.connection.prepare(`
      INSERT INTO sync_state(account_id, generation, pull_cursor, status)
      VALUES (?, ?, 0, 'offline')
      ON CONFLICT(account_id) DO NOTHING
    `).run(link.accountId, this.getCloudInstallationBinding()?.generation ?? 1);
  }

  getCloudLink(accountId: string): CloudLink | null {
    const row = this.connection.prepare(`
      SELECT account_id, cloud_user_id, cloud_profile_id, cloud_device_id, linked_at
      FROM cloud_links WHERE account_id = ?
    `).get(accountId) as Record<string, unknown> | undefined;
    return row ? {
      accountId: String(row.account_id),
      cloudUserId: String(row.cloud_user_id),
      cloudProfileId: String(row.cloud_profile_id),
      cloudDeviceId: String(row.cloud_device_id),
      linkedAt: String(row.linked_at),
    } : null;
  }

  getCloudLinkByProfileId(cloudProfileId: string): CloudLink | null {
    const row = this.connection.prepare(`
      SELECT account_id, cloud_user_id, cloud_profile_id, cloud_device_id, linked_at
      FROM cloud_links WHERE cloud_profile_id = ?
    `).get(cloudProfileId) as Record<string, unknown> | undefined;
    return row ? {
      accountId: String(row.account_id),
      cloudUserId: String(row.cloud_user_id),
      cloudProfileId: String(row.cloud_profile_id),
      cloudDeviceId: String(row.cloud_device_id),
      linkedAt: String(row.linked_at),
    } : null;
  }

  listCloudLinks(): CloudLink[] {
    const rows = this.connection.prepare(`
      SELECT account_id, cloud_user_id, cloud_profile_id, cloud_device_id, linked_at
      FROM cloud_links ORDER BY linked_at ASC
    `).all() as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      accountId: String(row.account_id),
      cloudUserId: String(row.cloud_user_id),
      cloudProfileId: String(row.cloud_profile_id),
      cloudDeviceId: String(row.cloud_device_id),
      linkedAt: String(row.linked_at),
    }));
  }

  getCloudDeviceId(cloudUserId: string): string | null {
    const binding = this.getCloudInstallationBinding();
    if (binding?.cloudUserId === cloudUserId) return binding.cloudDeviceId;
    const key = `cloud_device_id:${cloudUserId}`;
    const row = this.connection.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string | null } | undefined;
    if (row?.value) return row.value;

    const linked = this.connection.prepare(`
      SELECT cloud_device_id FROM cloud_links
      WHERE cloud_user_id = ? ORDER BY linked_at ASC LIMIT 1
    `).get(cloudUserId) as { cloud_device_id: string } | undefined;
    if (!linked) return null;
    this.saveCloudDeviceId(cloudUserId, linked.cloud_device_id);
    return linked.cloud_device_id;
  }

  saveCloudDeviceId(cloudUserId: string, deviceId: string): void {
    this.connection.prepare(`
      INSERT INTO app_settings(key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(`cloud_device_id:${cloudUserId}`, deviceId);
  }

  removeCloudLink(accountId: string): void {
    this.connection.prepare('DELETE FROM cloud_links WHERE account_id = ?').run(accountId);
  }


  removeForeignPilotLinks(cloudUserId: string): void {
    const rows = this.connection.prepare('SELECT account_id FROM cloud_links WHERE cloud_user_id != ?').all(cloudUserId) as unknown as Array<{ account_id: string }>;
    this.connection.exec('BEGIN');
    try {
      for (const row of rows) {
        this.connection.prepare('DELETE FROM sync_outbox WHERE account_id = ?').run(row.account_id);
        this.connection.prepare('DELETE FROM sync_state WHERE account_id = ?').run(row.account_id);
        this.connection.prepare('DELETE FROM sync_record_versions WHERE account_id = ?').run(row.account_id);
        this.connection.prepare('DELETE FROM sync_conflicts WHERE account_id = ?').run(row.account_id);
        this.connection.prepare('DELETE FROM cloud_links WHERE account_id = ?').run(row.account_id);
      }
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  clearAcademicDataForCloudRestore(accountId: string): void {
    const tables = [
      'dashboard_cache', 'courses', 'attendance_receipts', 'class_sessions',
      'planner_items', 'grade_courses', 'grade_settings', 'notification_deliveries',
      'notification_state', 'attendance_details', 'official_results',
      'result_term_labels', 'sync_outbox', 'sync_state', 'sync_record_versions',
      'sync_conflicts', 'pa_chats', 'pa_memories', 'pa_activity', 'pa_observed_records',
      'pa_catchup_position', 'pa_google_calendars',
      'pa_google_events', 'pa_google_sync_state', 'pa_preferences', 'pa_briefs',
      'pa_calendar_proposals', 'pa_schedule_plans', 'pa_calendar_time_decisions', 'pa_revision_batches', 'pa_planner_batches', 'pa_marks_batches', 'pa_notification_batches', 'pa_semester_proposals', 'pa_marks_plan_proposals', 'pa_attachment_requests', 'pa_followups', 'pa_followup_proposals', 'pa_grade_settings_proposals', 'pa_result_label_proposals',
    ];
    this.connection.exec('BEGIN');
    try {
      for (const table of tables) this.connection.prepare(`DELETE FROM ${table} WHERE account_id = ?`).run(accountId);
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  enqueueSyncMutation(mutation: SyncMutation): void {
    const existingRow = this.connection.prepare(`
      SELECT * FROM sync_outbox
      WHERE account_id = ? AND entity_type = ? AND entity_id = ?
    `).get(mutation.accountId, mutation.entityType, mutation.entityId) as Record<string, unknown> | undefined;

    if (existingRow) {
      const existingOperation = existingRow.operation as SyncMutation['operation'];
      if (existingOperation === 'create' && mutation.operation === 'delete') {
        this.connection.prepare('DELETE FROM sync_outbox WHERE mutation_id = ?').run(String(existingRow.mutation_id));
        return;
      }

      const existingFields = parseStringArray(String(existingRow.changed_fields_json));
      const existingPayload = JSON.parse(String(existingRow.payload_json)) as Record<string, unknown>;
      const operation = existingOperation === 'create'
        ? 'create'
        : mutation.operation === 'delete'
          ? 'delete'
          : 'update';
      const changedFields = operation === 'delete'
        ? ['deletedAt']
        : [...new Set([...existingFields, ...mutation.changedFields])];
      const payload = operation === 'delete' ? mutation.payload : { ...existingPayload, ...mutation.payload };

      this.connection.prepare(`
        UPDATE sync_outbox
        SET operation = ?, changed_fields_json = ?, payload_json = ?, last_error = NULL
        WHERE mutation_id = ?
      `).run(operation, JSON.stringify(changedFields), JSON.stringify(payload), String(existingRow.mutation_id));
      return;
    }

    this.connection.prepare(`
      INSERT INTO sync_outbox(
        mutation_id, account_id, entity_type, entity_id, operation, base_revision,
        changed_fields_json, payload_json, created_at, attempt_count, last_error, generation
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      mutation.mutationId,
      mutation.accountId,
      mutation.entityType,
      mutation.entityId,
      mutation.operation,
      mutation.baseRevision,
      JSON.stringify(mutation.changedFields),
      JSON.stringify(mutation.payload),
      mutation.createdAt,
      mutation.attemptCount,
      mutation.lastError,
      mutation.generation ?? this.getCloudInstallationBinding()?.generation ?? 1,
    );
  }

  listPendingSyncMutations(accountId: string, limit = 50): SyncMutation[] {
    const rows = this.connection.prepare(`
      SELECT * FROM sync_outbox
      WHERE account_id = ?
      ORDER BY created_at ASC, mutation_id ASC
      LIMIT ?
    `).all(accountId, Math.max(1, Math.min(limit, 100))) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      mutationId: String(row.mutation_id),
      accountId: String(row.account_id),
      entityType: row.entity_type as SyncEntityType,
      entityId: String(row.entity_id),
      operation: row.operation as SyncMutation['operation'],
      baseRevision: row.base_revision === null ? null : Number(row.base_revision),
      changedFields: parseStringArray(String(row.changed_fields_json)),
      payload: JSON.parse(String(row.payload_json)) as Record<string, unknown>,
      createdAt: String(row.created_at),
      attemptCount: Number(row.attempt_count),
      lastError: row.last_error === null ? null : String(row.last_error),
      generation: Number(row.generation ?? 1),
    }));
  }

  getPendingSyncMutation(accountId: string, entityType: SyncEntityType, entityId: string): SyncMutation | null {
    const row = this.connection.prepare(`
      SELECT * FROM sync_outbox
      WHERE account_id = ? AND entity_type = ? AND entity_id = ?
    `).get(accountId, entityType, entityId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      mutationId: String(row.mutation_id),
      accountId: String(row.account_id),
      entityType: row.entity_type as SyncEntityType,
      entityId: String(row.entity_id),
      operation: row.operation as SyncMutation['operation'],
      baseRevision: row.base_revision === null ? null : Number(row.base_revision),
      changedFields: parseStringArray(String(row.changed_fields_json)),
      payload: JSON.parse(String(row.payload_json)) as Record<string, unknown>,
      createdAt: String(row.created_at),
      attemptCount: Number(row.attempt_count),
      lastError: row.last_error === null ? null : String(row.last_error),
      generation: Number(row.generation ?? 1),
    };
  }

  rebasePendingCreate(mutationId: string, baseRevision: number, changedFields: string[]): void {
    this.connection.prepare(`
      UPDATE sync_outbox
      SET operation = 'update', base_revision = ?, changed_fields_json = ?,
          attempt_count = 0, last_error = NULL
      WHERE mutation_id = ? AND operation = 'create'
    `).run(baseRevision, JSON.stringify(changedFields), mutationId);
  }

  hasPendingSyncMutation(accountId: string, entityType: SyncEntityType, entityId: string): boolean {
    return Boolean(this.connection.prepare(`
      SELECT 1 AS found FROM sync_outbox
      WHERE account_id = ? AND entity_type = ? AND entity_id = ?
    `).get(accountId, entityType, entityId));
  }

  recordSyncMutationAttempt(mutationId: string, error: string | null): void {
    this.connection.prepare(`
      UPDATE sync_outbox
      SET attempt_count = attempt_count + 1, last_error = ?
      WHERE mutation_id = ?
    `).run(error, mutationId);
  }

  acknowledgeSyncMutation(mutationId: string): void {
    this.connection.prepare('DELETE FROM sync_outbox WHERE mutation_id = ?').run(mutationId);
  }

  saveSyncState(state: SyncState): void {
    this.connection.prepare(`
      INSERT INTO sync_state(account_id, generation, pull_cursor, status, last_sync_at, last_error)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET
        generation = excluded.generation,
        pull_cursor = excluded.pull_cursor,
        status = excluded.status,
        last_sync_at = excluded.last_sync_at,
        last_error = excluded.last_error
    `).run(state.accountId, state.generation, state.pullCursor, state.status, state.lastSyncAt, state.lastError);
  }

  getSyncState(accountId: string): SyncState {
    const row = this.connection.prepare('SELECT * FROM sync_state WHERE account_id = ?').get(accountId) as Record<string, unknown> | undefined;
    return row ? {
      accountId: String(row.account_id),
      generation: Number(row.generation ?? 1),
      pullCursor: Number(row.pull_cursor),
      status: row.status as SyncState['status'],
      lastSyncAt: row.last_sync_at === null ? null : String(row.last_sync_at),
      lastError: row.last_error === null ? null : String(row.last_error),
    } : { accountId, generation: this.getCloudInstallationBinding()?.generation ?? 1, pullCursor: 0, status: 'disabled', lastSyncAt: null, lastError: null };
  }

  saveSyncRecordVersion(record: SyncRecordVersion): void {
    this.connection.prepare(`
      INSERT INTO sync_record_versions(
        account_id, entity_type, entity_id, revision, field_versions_json, deleted,
        updated_at, payload_json, payload_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, entity_type, entity_id) DO UPDATE SET
        revision = excluded.revision,
        field_versions_json = excluded.field_versions_json,
        deleted = excluded.deleted,
        updated_at = excluded.updated_at,
        payload_json = excluded.payload_json,
        payload_hash = excluded.payload_hash
    `).run(
      record.accountId,
      record.entityType,
      record.entityId,
      record.revision,
      JSON.stringify(record.fieldVersions),
      record.deleted ? 1 : 0,
      record.updatedAt,
      record.payload == null ? null : JSON.stringify(record.payload),
      record.payloadHash ?? null,
    );
  }

  getSyncRecordVersion(accountId: string, entityType: SyncEntityType, entityId: string): SyncRecordVersion | null {
    const row = this.connection.prepare(`
      SELECT * FROM sync_record_versions
      WHERE account_id = ? AND entity_type = ? AND entity_id = ?
    `).get(accountId, entityType, entityId) as Record<string, unknown> | undefined;
    return row ? {
      accountId: String(row.account_id),
      entityType: row.entity_type as SyncEntityType,
      entityId: String(row.entity_id),
      revision: Number(row.revision),
      fieldVersions: JSON.parse(String(row.field_versions_json)) as Record<string, number>,
      deleted: Number(row.deleted) === 1,
      updatedAt: String(row.updated_at),
      payload: row.payload_json === null || row.payload_json === undefined ? null : JSON.parse(String(row.payload_json)) as Record<string, unknown>,
      payloadHash: row.payload_hash === null || row.payload_hash === undefined ? null : String(row.payload_hash),
    } : null;
  }

  listSyncRecordVersions(accountId: string): SyncRecordVersion[] {
    const rows = this.connection.prepare('SELECT * FROM sync_record_versions WHERE account_id = ?').all(accountId) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      accountId: String(row.account_id),
      entityType: row.entity_type as SyncEntityType,
      entityId: String(row.entity_id),
      revision: Number(row.revision),
      fieldVersions: JSON.parse(String(row.field_versions_json)) as Record<string, number>,
      deleted: Number(row.deleted) === 1,
      updatedAt: String(row.updated_at),
      payload: row.payload_json === null || row.payload_json === undefined ? null : JSON.parse(String(row.payload_json)) as Record<string, unknown>,
      payloadHash: row.payload_hash === null || row.payload_hash === undefined ? null : String(row.payload_hash),
    }));
  }

  listWorkspaceRecords(accountId: string): LocalWorkspaceRecord[] {
    const records: LocalWorkspaceRecord[] = [];
    const currentSemester = this.getCurrentSemester(accountId);
    const semesterScoped = new Set<SyncEntityType>(['course', 'planner_item', 'planner_attachment', 'grade_course', 'grade_component', 'grade_settings', 'manual_session', 'class_session', 'attendance_receipt', 'attendance_course_summary', 'attendance_type_total', 'attendance_detail_record', 'official_result_term', 'exam_timetable_record']);
    const nameScoped = new Set<SyncEntityType>(['course', 'grade_settings', 'attendance_course_summary', 'attendance_type_total', 'attendance_detail_record', 'official_result_term', 'exam_timetable_record']);
    const add = (entityType: SyncEntityType, entityId: string, payload: Record<string, unknown>) => records.push({
      entityType,
      entityId: currentSemester && currentSemester.id !== this.getInitialSemesterForAccount(accountId) && nameScoped.has(entityType) ? `${currentSemester.id}:${entityId}` : entityId,
      payload: currentSemester && semesterScoped.has(entityType) ? { ...payload, semesterId: currentSemester.id } : payload,
    });

    if (currentSemester) add('semester_state', 'state', {
      activeSemesterId: currentSemester.id,
      semesters: this.listSemesters(accountId).map(({ accountId: _accountId, ...semester }) => semester),
    });
    const archives = this.connection.prepare('SELECT semester_id, cloud_payload_json FROM semester_archives WHERE account_id = ? ORDER BY semester_id')
      .all(accountId) as unknown as Array<{ semester_id: string; cloud_payload_json: string }>;
    for (const archive of archives) {
      try { add('semester_archive', archive.semester_id, JSON.parse(archive.cloud_payload_json) as Record<string, unknown>); } catch { /* Preserve local archive if a Cloud payload is unreadable. */ }
    }

    const courseRows = this.connection.prepare('SELECT * FROM courses WHERE account_id = ?').all(accountId) as unknown as CourseRow[];
    for (const row of courseRows) add('course', row.course_code, {
      courseCode: row.course_code,
      courseName: row.course_name,
      classTypes: parseStringArray(row.class_types_json),
      sources: parseStringArray(row.sources_json),
      pinned: Number(row.pinned) === 1,
      updatedAt: row.updated_at,
    });

    for (const item of this.listPlannerItems(accountId)) {
      add('planner_item', item.id, plannerSyncPayload(item));
    }
    const attachmentRows = this.connection.prepare('SELECT * FROM planner_attachment_refs WHERE account_id = ?').all(accountId) as unknown as Array<Record<string, unknown>>;
    for (const row of attachmentRows) add('planner_attachment', String(row.id), {
      id: String(row.id),
      plannerItemId: String(row.planner_item_id),
      path: String(row.path),
      filename: String(row.filename),
      sourceDeviceId: String(row.source_device_id),
      sourceDeviceLabel: String(row.source_device_label),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    });

    for (const course of this.listGradeCourses(accountId)) {
      const { accountId: _accountId, ...payload } = course;
      add('grade_course', course.id, payload as unknown as Record<string, unknown>);
      for (const component of course.components) add('grade_component', component.id, {
        ...component,
        gradeCourseId: course.id,
        updatedAt: course.updatedAt,
      });
    }
    const settingsRow = this.connection.prepare('SELECT updated_at FROM grade_settings WHERE account_id = ?').get(accountId) as { updated_at: string } | undefined;
    if (settingsRow) add('grade_settings', 'settings', { ...this.getGradeSettings(accountId), updatedAt: settingsRow.updated_at });

    for (const session of this.listSessions(accountId)) {
      const { accountId: _accountId, attendanceDetail: _detail, ...payload } = session;
      add(session.statusSource === 'manual' ? 'manual_session' : 'class_session', session.id, payload as unknown as Record<string, unknown>);
    }
    for (const receipt of this.listReceipts(accountId, 100_000)) {
      const { accountId: _accountId, code: _code, ...payload } = receipt;
      add('attendance_receipt', receipt.id, payload as unknown as Record<string, unknown>);
    }
    for (const details of this.listAttendanceDetails(accountId)) {
      add('attendance_detail_record', details.courseCode, details as unknown as Record<string, unknown>);
      for (const total of details.totals) add('attendance_type_total', `${details.courseCode}:${total.classType}`, {
        courseCode: details.courseCode,
        ...total,
        updatedAt: details.updatedAt,
      });
    }

    const dashboard = this.getDashboard(accountId);
    for (const summary of dashboard?.courses ?? []) add('attendance_course_summary', summary.courseCode, {
      ...summary,
      observedAt: dashboard?.updatedAt,
    });
    // Synchronize the full provider cache, not the semester-filtered display.
    const results = this.getOfficialResults(accountId, true);
    if (results) {
      add('official_result_term', 'official-results', results as unknown as Record<string, unknown>);
      for (const term of [...results.current, ...results.history]) {
        for (const [index, course] of term.courses.entries()) add('official_result_course', `${term.id}:${index}:${course.courseCode}`, {
          termId: term.id,
          resultScope: results.current.some((candidate) => candidate.id === term.id) ? 'current' : 'history',
          ...course,
          observedAt: results.updatedAt,
        });
      }
    }
    const labelRows = this.connection.prepare('SELECT session, label, updated_at FROM result_term_labels WHERE account_id = ?').all(accountId) as unknown as Array<{ session: string; label: string; updated_at: string }>;
    for (const row of labelRows) add('result_term_label', row.session, { session: row.session, label: row.label, updatedAt: row.updated_at });
    for (const record of this.getExamTimetable(accountId).records) {
      const { accountId: _accountId, ...payload } = record;
      add('exam_timetable_record', record.id, payload as unknown as Record<string, unknown>);
    }
    for (const memory of this.listPaMemories(accountId)) {
      const { accountId: _accountId, ...payload } = memory;
      add('pa_memory', memory.id, payload as unknown as Record<string, unknown>);
    }
    for (const activity of this.listPaActivityForSync(accountId)) {
      const { accountId: _accountId, ...payload } = activity;
      add('pa_activity', activity.id, payload as unknown as Record<string, unknown>);
    }
    const catchup = this.getPaCatchupPosition(accountId);
    if (catchup) add('pa_catchup_position', 'position', {
      lastReadAt: catchup, allLastReadAt: this.getPaCatchupPosition(accountId, 'all'),
    });
    const preferences = this.getStoredPaPreferences(accountId);
    if (preferences) add('pa_preferences', 'preferences', preferences as unknown as Record<string, unknown>);
    const briefRows = this.connection.prepare('SELECT brief_date, text, model_id, generated_at, read_at FROM pa_briefs WHERE account_id = ?')
      .all(accountId) as unknown as Array<{ brief_date: string; text: string; model_id: string; generated_at: string; read_at: string | null }>;
    for (const brief of briefRows) {
      add('pa_brief', brief.brief_date, { date: brief.brief_date, text: brief.text, modelId: brief.model_id,
        generatedAt: brief.generated_at, readAt: brief.read_at });
    }
    for (const followUp of this.listPaFollowUps(accountId, 100_000)) {
      const { accountId: _accountId, ...payload } = followUp;
      add('pa_followup', followUp.id, payload as unknown as Record<string, unknown>);
    }
    const calendarChoices = this.listPaGoogleCalendars(accountId);
    if (calendarChoices.length > 0) add('pa_calendar_selection', 'selection', { calendars: calendarChoices });
    const selectedCalendarIds = new Set(calendarChoices.filter((calendar) => calendar.selected).map((calendar) => calendar.id));
    const paEventRows = this.connection.prepare('SELECT * FROM pa_google_events WHERE account_id = ?')
      .all(accountId) as unknown as Array<Record<string, unknown>>;
    for (const row of paEventRows) {
      if (!selectedCalendarIds.has(String(row.calendar_id))) continue;
      add('pa_calendar_event', String(row.sync_entity_id), {
        id: String(row.event_id), calendarId: String(row.calendar_id), summary: String(row.summary),
        description: row.description == null ? null : String(row.description),
        location: row.location == null ? null : String(row.location),
        transparency: row.transparency === 'transparent' ? 'transparent' : row.transparency === 'opaque' ? 'opaque' : null,
        startsAt: String(row.starts_at), endsAt: String(row.ends_at),
        etag: row.etag == null ? null : String(row.etag), status: String(row.status),
        recurringEventId: row.recurring_event_id == null ? null : String(row.recurring_event_id),
        updatedAt: String(row.updated_at),
      });
    }
    const timeDecisions = this.connection.prepare(`SELECT calendar_id, event_id, sync_entity_id,
      event_fingerprint, decision, updated_at FROM pa_calendar_time_decisions WHERE account_id = ?`)
      .all(accountId) as unknown as Array<{ calendar_id: string; event_id: string; sync_entity_id: string;
        event_fingerprint: string; decision: string; updated_at: string }>;
    for (const decision of timeDecisions) add('pa_calendar_time_decision', decision.sync_entity_id, {
      calendarId: decision.calendar_id, eventId: decision.event_id,
      fingerprint: decision.event_fingerprint, decision: decision.decision, updatedAt: decision.updated_at,
    });
    return records;
  }

  private deleteWorkspaceRecord(accountId: string, entityType: SyncEntityType, entityId: string): void {
    const statements: Partial<Record<SyncEntityType, string>> = {
      course: 'DELETE FROM courses WHERE account_id = ? AND course_code = ?',
      planner_item: 'DELETE FROM planner_items WHERE account_id = ? AND id = ?',
      planner_attachment: 'DELETE FROM planner_attachment_refs WHERE account_id = ? AND id = ?',
      grade_course: 'DELETE FROM grade_courses WHERE account_id = ? AND id = ?',
      manual_session: "DELETE FROM class_sessions WHERE account_id = ? AND id = ? AND status_source = 'manual'",
      class_session: "DELETE FROM class_sessions WHERE account_id = ? AND id = ? AND status_source != 'manual'",
      attendance_receipt: 'DELETE FROM attendance_receipts WHERE account_id = ? AND id = ?',
      attendance_detail_record: 'DELETE FROM attendance_details WHERE account_id = ? AND course_code = ?',
      result_term_label: 'DELETE FROM result_term_labels WHERE account_id = ? AND session = ?',
      exam_timetable_record: 'DELETE FROM exam_timetable_records WHERE account_id = ? AND id = ?',
      semester_archive: 'DELETE FROM semester_archives WHERE account_id = ? AND semester_id = ?',
      pa_memory: 'DELETE FROM pa_memories WHERE account_id = ? AND id = ?',
      pa_activity: 'DELETE FROM pa_activity WHERE account_id = ? AND id = ?',
      pa_brief: 'DELETE FROM pa_briefs WHERE account_id = ? AND brief_date = ?',
      pa_followup: 'DELETE FROM pa_followups WHERE account_id = ? AND id = ?',
      pa_calendar_event: 'DELETE FROM pa_google_events WHERE account_id = ? AND sync_entity_id = ?',
      pa_calendar_time_decision: 'DELETE FROM pa_calendar_time_decisions WHERE account_id = ? AND sync_entity_id = ?',
    };
    const sql = statements[entityType];
    if (sql) this.connection.prepare(sql).run(accountId, entityId);
    if (entityType === 'grade_settings') this.connection.prepare('DELETE FROM grade_settings WHERE account_id = ?').run(accountId);
    if (entityType === 'official_result_term' && entityId === 'official-results') this.connection.prepare('DELETE FROM official_results WHERE account_id = ?').run(accountId);
    if (entityType === 'pa_calendar_selection') {
      this.connection.prepare('DELETE FROM pa_google_calendars WHERE account_id = ?').run(accountId);
      this.connection.prepare('DELETE FROM pa_google_events WHERE account_id = ?').run(accountId);
    }
    if (entityType === 'pa_catchup_position') this.connection.prepare('DELETE FROM pa_catchup_position WHERE account_id = ?').run(accountId);
    if (entityType === 'pa_preferences') this.connection.prepare('DELETE FROM pa_preferences WHERE account_id = ?').run(accountId);
  }

  applyWorkspaceCloudChanges(accountId: string, changes: WorkspaceCloudChange[], pullCursor: number): void {
    this.connection.exec('BEGIN');
    try {
      for (const change of changes) {
        if (this.hasPendingSyncConflict(accountId, change.entityType, change.entityId)) continue;
        if (this.hasPendingSyncMutation(accountId, change.entityType, change.entityId)) continue;
        const currentSemesterId = this.getCurrentSemester(accountId)?.id;
        const priorVersion = this.getSyncRecordVersion(accountId, change.entityType, change.entityId);
        const priorSemesterId = typeof priorVersion?.payload?.semesterId === 'string' ? priorVersion.payload.semesterId : this.getInitialSemesterForAccount(accountId);
        const localEntityId = currentSemesterId && change.entityId.startsWith(`${currentSemesterId}:`)
          ? change.entityId.slice(currentSemesterId.length + 1) : change.entityId;
        if (change.deleted || !change.payload) {
          if (!currentSemesterId || priorSemesterId === currentSemesterId || ['pa_memory', 'pa_activity', 'pa_catchup_position', 'pa_preferences', 'pa_brief', 'pa_followup', 'pa_calendar_selection', 'pa_calendar_event', 'pa_calendar_time_decision'].includes(change.entityType)) {
            this.deleteWorkspaceRecord(accountId, change.entityType, localEntityId);
          }
        } else {
          const payload = change.payload;
          const scopedType = !['semester_state', 'semester_archive', 'official_result_course', 'result_term_label', 'pa_memory', 'pa_activity', 'pa_catchup_position', 'pa_preferences', 'pa_brief', 'pa_followup', 'pa_calendar_selection', 'pa_calendar_event', 'pa_calendar_time_decision'].includes(change.entityType);
          const targetSemesterId = typeof payload.semesterId === 'string' ? payload.semesterId : this.getInitialSemesterForAccount(accountId);
          if (scopedType && currentSemesterId && targetSemesterId !== currentSemesterId) {
            this.saveSyncRecordVersion({ accountId, entityType: change.entityType, entityId: change.entityId, revision: change.revision, fieldVersions: change.fieldVersions, deleted: change.deleted, updatedAt: new Date().toISOString(), payload: change.payload, payloadHash: change.payloadHash });
            continue;
          }
          switch (change.entityType) {
            case 'semester_state':
              this.applyCloudSemesterState(accountId, payload);
              break;
            case 'semester_archive':
              this.applyCloudSemesterArchive(accountId, structuredClone(payload));
              break;
            case 'course': {
              const now = String(payload.updatedAt ?? new Date().toISOString());
              this.connection.prepare(`
                INSERT INTO courses(account_id, course_code, course_name, class_types_json, sources_json, pinned, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(account_id, course_code) DO UPDATE SET course_name = excluded.course_name,
                  class_types_json = excluded.class_types_json, sources_json = excluded.sources_json,
                  pinned = excluded.pinned, updated_at = excluded.updated_at
              `).run(accountId, String(payload.courseCode), payload.courseName == null ? null : String(payload.courseName), JSON.stringify(payload.classTypes ?? []), JSON.stringify(payload.sources ?? []), payload.pinned ? 1 : 0, now, now);
              break;
            }
            case 'planner_item': {
              const existing = this.getPlannerItem(accountId, change.entityId);
              this.savePlannerItem(plannerItemFromCloud(accountId, { ...payload, id: change.entityId }, existing));
              break;
            }
            case 'planner_attachment':
              this.connection.prepare(`
                INSERT INTO planner_attachment_refs(id, account_id, planner_item_id, path, filename, source_device_id, source_device_label, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET path = excluded.path, filename = excluded.filename,
                  source_device_id = excluded.source_device_id, source_device_label = excluded.source_device_label,
                  updated_at = excluded.updated_at
              `).run(change.entityId, accountId, String(payload.plannerItemId), String(payload.path), String(payload.filename), String(payload.sourceDeviceId), String(payload.sourceDeviceLabel), String(payload.createdAt), String(payload.updatedAt));
              break;
            case 'grade_course':
              this.saveGradeCourse({ ...(payload as unknown as GradeCoursePlan), id: change.entityId, accountId });
              break;
            case 'grade_settings':
              this.saveGradeSettings(accountId, payload as unknown as GradeSettings, String(payload.updatedAt ?? new Date().toISOString()));
              break;
            case 'manual_session':
            case 'class_session':
              this.saveSession({ ...(payload as unknown as ClassSession), id: change.entityId, accountId });
              break;
            case 'attendance_receipt':
              this.connection.prepare('DELETE FROM attendance_receipts WHERE account_id = ? AND id = ?').run(accountId, change.entityId);
              this.saveReceipt({ ...(payload as unknown as AttendanceReceipt), id: change.entityId, accountId, code: null });
              break;
            case 'attendance_detail_record':
              this.saveAttendanceDetails(accountId, [payload as unknown as CourseAttendanceDetails]);
              break;
            case 'official_result_term':
              if (localEntityId === 'official-results') this.saveOfficialResults(accountId, payload as unknown as OfficialResults);
              break;
            case 'result_term_label':
              this.saveResultTermLabel(accountId, String(payload.session), String(payload.label), String(payload.updatedAt ?? new Date().toISOString()));
              break;
            case 'exam_timetable_record':
              this.saveExamRecord({ ...(payload as unknown as ExamRecord), id: localEntityId, accountId });
              this.connection.prepare(`
                INSERT INTO exam_timetable_state(account_id, availability, session_description, candidate_index, last_attempted_at, last_successful_at, message)
                VALUES (?, 'available', ?, ?, ?, ?, null)
                ON CONFLICT(account_id) DO UPDATE SET availability='available',
                  session_description=excluded.session_description, candidate_index=excluded.candidate_index,
                  last_successful_at=excluded.last_successful_at
              `).run(accountId, String(payload.sessionDescription ?? ''), payload.candidateIndex == null ? null : String(payload.candidateIndex), String(payload.observedAt ?? new Date().toISOString()), String(payload.observedAt ?? new Date().toISOString()));
              break;
            case 'pa_memory':
              this.connection.prepare(`
                INSERT INTO pa_memories(id, account_id, source_chat_id, text, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET source_chat_id = excluded.source_chat_id,
                  text = excluded.text, updated_at = excluded.updated_at
              `).run(localEntityId, accountId, payload.sourceChatId == null ? null : String(payload.sourceChatId),
                String(payload.text ?? ''), String(payload.createdAt ?? new Date().toISOString()), String(payload.updatedAt ?? new Date().toISOString()));
              break;
            case 'pa_activity':
              this.connection.prepare(`
                INSERT INTO pa_activity(id, account_id, entity_type, entity_id, title, kind, observed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO NOTHING
              `).run(localEntityId, accountId, String(payload.entityType), String(payload.entityId),
                String(payload.title ?? ''), String(payload.kind), String(payload.observedAt));
              break;
            case 'pa_catchup_position':
              this.advancePaCatchupPosition(accountId, String(payload.lastReadAt));
              if (typeof payload.allLastReadAt === 'string') this.advancePaCatchupPosition(accountId, payload.allLastReadAt, 'all');
              break;
            case 'pa_preferences':
              this.savePaPreferences(accountId, {
                assistantName: String(payload.assistantName ?? 'Tendo AI'),
                dailyBriefEnabled: payload.dailyBriefEnabled === true,
                dailyBriefTime: String(payload.dailyBriefTime ?? '08:00'),
                importantChangesEnabled: payload.importantChangesEnabled === true,
                timeZone: String(payload.timeZone ?? 'Asia/Kuala_Lumpur'),
                updatedAt: String(payload.updatedAt ?? new Date().toISOString()),
              });
              break;
            case 'pa_brief':
              this.connection.prepare(`
                INSERT INTO pa_briefs(account_id, brief_date, text, model_id, generated_at, read_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(account_id, brief_date) DO UPDATE SET text = excluded.text,
                  model_id = excluded.model_id, generated_at = excluded.generated_at,
                  read_at = CASE
                    WHEN pa_briefs.read_at IS NULL THEN excluded.read_at
                    WHEN excluded.read_at IS NULL THEN pa_briefs.read_at
                    ELSE max(pa_briefs.read_at, excluded.read_at)
                  END
              `).run(accountId, String(payload.date ?? localEntityId), String(payload.text ?? ''),
                String(payload.modelId ?? ''), String(payload.generatedAt ?? new Date().toISOString()),
                payload.readAt == null ? null : String(payload.readAt));
              break;
            case 'pa_followup': {
              const incoming = { ...payload, id: localEntityId, accountId } as unknown as PaFollowUp;
              if (!['time', 'exam_venue', 'exam_seating', 'exam_index'].includes(incoming.condition)
                || !['pending', 'delivered', 'dismissed'].includes(incoming.state)
                || typeof incoming.text !== 'string' || incoming.text.length > 300) break;
              const local = this.getPaFollowUp(accountId, localEntityId);
              const newest = (left: string | null, right: string | null) => [left, right]
                .filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
              this.savePaFollowUp({ ...incoming,
                state: local?.state === 'dismissed' || incoming.state === 'dismissed' ? 'dismissed'
                  : local?.state === 'delivered' || incoming.state === 'delivered' ? 'delivered' : 'pending',
                deliveredAt: newest(local?.deliveredAt ?? null, incoming.deliveredAt ?? null),
                readAt: newest(local?.readAt ?? null, incoming.readAt ?? null),
                updatedAt: newest(local?.updatedAt ?? null, incoming.updatedAt) ?? new Date().toISOString() });
              break;
            }
            case 'pa_calendar_selection': {
              this.connection.prepare('DELETE FROM pa_google_calendars WHERE account_id = ?').run(accountId);
              const calendars = Array.isArray(payload.calendars) ? payload.calendars as Array<Record<string, unknown>> : [];
              for (const calendar of calendars) {
                this.connection.prepare('INSERT INTO pa_google_calendars(account_id, calendar_id, name, access_role, selected, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
                  .run(accountId, String(calendar.id), String(calendar.name ?? calendar.id), String(calendar.accessRole ?? 'reader'), calendar.selected === true ? 1 : 0, new Date().toISOString());
              }
              break;
            }
            case 'pa_calendar_event':
              if (!this.getPaGoogleConnection(accountId)) break;
              this.connection.prepare(`
                INSERT INTO pa_google_events(account_id, calendar_id, event_id, sync_entity_id, summary, description, location, transparency, starts_at, ends_at, etag, status, recurring_event_id, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(account_id, calendar_id, event_id) DO UPDATE SET summary = excluded.summary,
                  description = excluded.description, location = excluded.location, transparency = excluded.transparency, starts_at = excluded.starts_at,
                  ends_at = excluded.ends_at, etag = excluded.etag, status = excluded.status,
                  recurring_event_id = excluded.recurring_event_id, updated_at = excluded.updated_at
              `).run(accountId, String(payload.calendarId), String(payload.id), change.entityId,
                String(payload.summary ?? ''), payload.description == null ? null : String(payload.description),
                payload.location == null ? null : String(payload.location), payload.transparency === 'transparent' ? 'transparent' : payload.transparency === 'opaque' ? 'opaque' : null,
                String(payload.startsAt), String(payload.endsAt),
                payload.etag == null ? null : String(payload.etag), String(payload.status ?? 'confirmed'),
                payload.recurringEventId == null ? null : String(payload.recurringEventId), String(payload.updatedAt ?? new Date().toISOString()));
              break;
            case 'pa_calendar_time_decision':
              if (!['busy', 'reminder'].includes(String(payload.decision))) break;
              this.connection.prepare(`INSERT INTO pa_calendar_time_decisions
                (account_id, calendar_id, event_id, sync_entity_id, event_fingerprint, decision, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(account_id, calendar_id, event_id) DO UPDATE SET
                  sync_entity_id = excluded.sync_entity_id, event_fingerprint = excluded.event_fingerprint,
                  decision = excluded.decision, updated_at = excluded.updated_at`)
                .run(accountId, String(payload.calendarId), String(payload.eventId), change.entityId,
                  String(payload.fingerprint), String(payload.decision), String(payload.updatedAt ?? new Date().toISOString()));
              break;
            default:
              // Component and normalized child records are represented by their parent aggregate locally.
              break;
          }
        }
        this.saveSyncRecordVersion({
          accountId,
          entityType: change.entityType,
          entityId: change.entityId,
          revision: change.revision,
          fieldVersions: change.fieldVersions,
          deleted: change.deleted,
          updatedAt: new Date().toISOString(),
          payload: change.payload,
          payloadHash: change.payloadHash,
        });
      }
      const previous = this.getSyncState(accountId);
      this.saveSyncState({ ...previous, pullCursor, status: 'up_to_date', lastSyncAt: new Date().toISOString(), lastError: null });
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  saveSyncConflict(conflict: SyncConflict): void {
    this.connection.prepare(`
      INSERT INTO sync_conflicts(
        id, mutation_id, account_id, entity_type, entity_id, operation, base_revision,
        cloud_revision, changed_fields_json, local_payload_json,
        cloud_payload_json, status, created_at, resolved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        cloud_revision = excluded.cloud_revision,
        changed_fields_json = excluded.changed_fields_json,
        local_payload_json = excluded.local_payload_json,
        cloud_payload_json = excluded.cloud_payload_json,
        status = excluded.status,
        resolved_at = excluded.resolved_at
    `).run(
      conflict.id,
      conflict.mutationId,
      conflict.accountId,
      conflict.entityType,
      conflict.entityId,
      conflict.operation,
      conflict.baseRevision,
      conflict.cloudRevision,
      JSON.stringify(conflict.changedFields),
      JSON.stringify(conflict.localPayload),
      JSON.stringify(conflict.cloudPayload),
      conflict.status,
      conflict.createdAt,
      conflict.resolvedAt,
    );
  }

  listSyncConflicts(accountId: string, status: SyncConflictStatus = 'pending'): SyncConflict[] {
    const rows = this.connection.prepare(`
      SELECT * FROM sync_conflicts
      WHERE account_id = ? AND status = ?
      ORDER BY created_at ASC
    `).all(accountId, status) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      mutationId: String(row.mutation_id),
      accountId: String(row.account_id),
      entityType: row.entity_type as SyncEntityType,
      entityId: String(row.entity_id),
      operation: row.operation as SyncMutation['operation'],
      baseRevision: Number(row.base_revision),
      cloudRevision: Number(row.cloud_revision),
      changedFields: parseStringArray(String(row.changed_fields_json)),
      localPayload: JSON.parse(String(row.local_payload_json)) as Record<string, unknown>,
      cloudPayload: JSON.parse(String(row.cloud_payload_json)) as Record<string, unknown>,
      status: row.status as SyncConflictStatus,
      createdAt: String(row.created_at),
      resolvedAt: row.resolved_at === null ? null : String(row.resolved_at),
    }));
  }

  hasPendingSyncConflict(accountId: string, entityType: SyncEntityType, entityId: string): boolean {
    return Boolean(this.connection.prepare(`
      SELECT 1 AS found FROM sync_conflicts
      WHERE account_id = ? AND entity_type = ? AND entity_id = ? AND status = 'pending'
    `).get(accountId, entityType, entityId));
  }

  countMetadataOnlySyncConflicts(accountId: string): number {
    const result = this.connection.prepare(`
      SELECT COUNT(*) AS total
      FROM sync_conflicts
      WHERE account_id = ?
        AND status = 'pending'
        AND json_array_length(changed_fields_json) > 0
        AND NOT EXISTS (
          SELECT 1 FROM json_each(changed_fields_json)
          WHERE value NOT IN ('updatedAt', 'observedAt')
        )
    `).get(accountId) as { total: number };
    return Number(result.total);
  }

  dismissMetadataOnlySyncConflicts(accountId: string): number {
    const result = this.connection.prepare(`
      UPDATE sync_conflicts
      SET status = 'resolved_cloud', resolved_at = ?
      WHERE account_id = ?
        AND status = 'pending'
        AND json_array_length(changed_fields_json) > 0
        AND NOT EXISTS (
          SELECT 1 FROM json_each(changed_fields_json)
          WHERE value NOT IN ('updatedAt', 'observedAt')
        )
    `).run(new Date().toISOString(), accountId);
    const dismissed = Number(result.changes);
    if (dismissed > 0) {
      this.connection.prepare(`
        INSERT INTO app_settings(key, value) VALUES (?, 'pending')
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(`cloud_inventory_repair:${accountId}`);
    }
    return dismissed;
  }

  needsSyncInventoryRepair(accountId: string): boolean {
    return Boolean(this.connection.prepare(`
      SELECT 1 AS found FROM app_settings
      WHERE key = ? AND value = 'pending'
    `).get(`cloud_inventory_repair:${accountId}`));
  }

  finishSyncInventoryRepair(accountId: string): void {
    this.connection.prepare('DELETE FROM app_settings WHERE key = ?')
      .run(`cloud_inventory_repair:${accountId}`);
  }

  resolveSyncConflict(id: string, status: Exclude<SyncConflictStatus, 'pending'>, resolvedAt = new Date().toISOString()): void {
    this.connection.prepare(`
      UPDATE sync_conflicts SET status = ?, resolved_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(status, resolvedAt, id);
  }

  applyPlannerCloudChanges(accountId: string, changes: WorkspaceCloudChange[], pullCursor: number): void {
    this.connection.exec('BEGIN');
    try {
      for (const change of changes) {
        if (this.hasPendingSyncConflict(accountId, 'planner_item', change.entityId)) continue;
        if (change.deleted) {
          this.removePlannerItem(accountId, change.entityId);
        } else if (change.payload) {
          const existing = this.getPlannerItem(accountId, change.entityId);
          const payload = change.payload;
          this.savePlannerItem({
            id: change.entityId,
            accountId,
            type: payload.type as PlannerItem['type'],
            title: String(payload.title),
            courseCode: payload.courseCode === null || payload.courseCode === undefined ? null : String(payload.courseCode),
            dueDate: String(payload.dueDate),
            dueTime: payload.dueTime === null || payload.dueTime === undefined ? null : String(payload.dueTime).slice(0, 5),
            priority: payload.priority as PlannerItem['priority'],
            status: payload.status as PlannerItem['status'],
            notes: String(payload.notes ?? ''),
            link: payload.link === null || payload.link === undefined ? null : String(payload.link),
            submissionUrl: payload.submissionUrl === null || payload.submissionUrl === undefined ? null : String(payload.submissionUrl),
            attachmentPaths: existing?.attachmentPaths ?? [],
            pinnedAt: payload.pinnedAt === null || payload.pinnedAt === undefined ? null : String(payload.pinnedAt),
            remindersEnabled: payload.remindersEnabled !== false,
            reminders: Array.isArray(payload.reminders) ? payload.reminders as PlannerItem['reminders'] : existing?.reminders,
            notificationText: payload.notificationText === undefined ? existing?.notificationText ?? null
              : typeof payload.notificationText === 'string' ? payload.notificationText : null,
            officialExamLink: payload.officialExamLink && typeof payload.officialExamLink === 'object'
              ? payload.officialExamLink as PlannerItem['officialExamLink'] : existing?.officialExamLink,
            createdAt: String(payload.createdAt),
            updatedAt: String(payload.updatedAt),
          });
        }
        this.saveSyncRecordVersion({
          accountId,
          entityType: 'planner_item',
          entityId: change.entityId,
          revision: change.revision,
          fieldVersions: change.fieldVersions,
          deleted: change.deleted,
          updatedAt: new Date().toISOString(),
          payload: change.payload,
          payloadHash: change.payloadHash,
        });
      }
      const previous = this.getSyncState(accountId);
      this.saveSyncState({ ...previous, pullCursor, status: 'up_to_date', lastSyncAt: new Date().toISOString(), lastError: null });
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void {
    this.connection.close();
  }

  createPaChat(accountId: string, title = 'New chat'): PaChat {
    const now = new Date().toISOString();
    const chat: PaChat = { id: randomUUID(), accountId, title: title.trim() || 'New chat', createdAt: now, updatedAt: now };
    this.connection.prepare('INSERT INTO pa_chats(id, account_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(chat.id, chat.accountId, chat.title, now, now);
    this.setSelectedPaChat(accountId, chat.id);
    return chat;
  }

  listPaChats(accountId: string): PaChat[] {
    const rows = this.connection.prepare(`SELECT c.id, c.account_id, c.title, c.created_at, c.updated_at,
      (SELECT substr(m.text, 1, 500) FROM pa_messages m WHERE m.chat_id = c.id AND m.account_id = c.account_id
        AND m.role = 'user' ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS latest_prompt,
      (SELECT value FROM app_settings WHERE key = 'pa_chat_title:' || c.id) AS title_revision
      FROM pa_chats c WHERE c.account_id = ? ORDER BY c.updated_at DESC, c.created_at DESC`)
      .all(accountId) as unknown as Array<{ id: string; account_id: string; title: string; created_at: string; updated_at: string; latest_prompt: string | null; title_revision: string | null }>;
    return rows.map((row) => ({ id: row.id, accountId: row.account_id, title: row.title, createdAt: row.created_at, updatedAt: row.updated_at,
      latestUserPrompt: row.latest_prompt?.replace(/\s+/g, ' ').trim() ?? '', titleRevision: row.title_revision ?? '' }));
  }

  createPaChatWithFirstMessage(accountId: string, text: string): PaChat {
    if (!this.getPrivateAccount(accountId) || !text.trim()) throw new Error('A saved chat needs a Profile and first request.');
    const now = new Date().toISOString();
    const chat: PaChat = { id: randomUUID(), accountId, title: 'New chat', createdAt: now, updatedAt: now };
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare('INSERT INTO pa_chats(id, account_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(chat.id, accountId, chat.title, now, now);
      this.connection.prepare("INSERT INTO pa_messages(id, account_id, chat_id, role, text, model_id, sources_json, created_at) VALUES (?, ?, ?, 'user', ?, NULL, '[]', ?)")
        .run(randomUUID(), accountId, chat.id, text.trim(), now);
      this.connection.prepare('INSERT INTO pa_chat_selection(account_id, chat_id) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET chat_id=excluded.chat_id')
        .run(accountId, chat.id);
      this.connection.exec('COMMIT');
    } catch (error) { this.connection.exec('ROLLBACK'); throw error; }
    return chat;
  }

  claimPaChatNaming(accountId: string, chatId: string): string | null {
    const chat = this.getPaChat(accountId, chatId);
    if (!chat || chat.title !== 'New chat' || chat.titleRevision) return null;
    const revision = randomUUID();
    const claimed = this.connection.prepare('INSERT OR IGNORE INTO app_settings(key,value) VALUES (?,?)')
      .run(`pa_chat_title:${chatId}`, revision);
    return claimed.changes ? revision : null;
  }

  renamePaChat(accountId: string, chatId: string, title: string, expectedRevision: string): boolean {
    const chat = this.getPaChat(accountId, chatId);
    if (!chat || (chat.titleRevision ?? '') !== expectedRevision) return false;
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare('UPDATE pa_chats SET title = ? WHERE id = ? AND account_id = ?').run(title, chatId, accountId);
      this.connection.prepare('INSERT INTO app_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
        .run(`pa_chat_title:${chatId}`, randomUUID());
      this.connection.exec('COMMIT');
    } catch (error) { this.connection.exec('ROLLBACK'); throw error; }
    return true;
  }

  getPaChat(accountId: string, chatId: string): PaChat | null {
    return this.listPaChats(accountId).find((chat) => chat.id === chatId) ?? null;
  }

  setSelectedPaChat(accountId: string, chatId: string | null): void {
    if (chatId && !this.getPaChat(accountId, chatId)) throw new Error('This Tendo AI chat does not belong to the selected Profile.');
    this.connection.prepare(`
      INSERT INTO pa_chat_selection(account_id, chat_id) VALUES (?, ?)
      ON CONFLICT(account_id) DO UPDATE SET chat_id = excluded.chat_id
    `).run(accountId, chatId);
  }

  getSelectedPaChatId(accountId: string): string | null {
    const row = this.connection.prepare('SELECT chat_id FROM pa_chat_selection WHERE account_id = ?')
      .get(accountId) as { chat_id: string | null } | undefined;
    return row?.chat_id ?? null;
  }

  addPaMessage(accountId: string, chatId: string, role: PaMessageRole, text: string, modelId: string | null = null, sources: PaSourceRef[] = []): PaMessage {
    if (!this.getPaChat(accountId, chatId)) throw new Error('This Tendo AI chat does not belong to the selected Profile.');
    if (!text.trim()) throw new Error('A Tendo AI message cannot be empty.');
    const message: PaMessage = {
      id: randomUUID(), accountId, chatId, role, text: text.trim(), modelId: role === 'assistant' ? modelId : null,
      sources: role === 'assistant' ? sources : [], createdAt: new Date().toISOString(),
    };
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare('INSERT INTO pa_messages(id, account_id, chat_id, role, text, model_id, sources_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(message.id, accountId, chatId, message.role, message.text, message.modelId, JSON.stringify(message.sources), message.createdAt);
      this.connection.prepare('UPDATE pa_chats SET updated_at = ? WHERE id = ? AND account_id = ?')
        .run(message.createdAt, chatId, accountId);
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
    return message;
  }

  listPaMessages(accountId: string, chatId: string): PaMessage[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare('SELECT id, account_id, chat_id, role, text, model_id, sources_json, created_at FROM pa_messages WHERE account_id = ? AND chat_id = ? ORDER BY created_at, rowid')
      .all(accountId, chatId) as unknown as Array<{ id: string; account_id: string; chat_id: string; role: PaMessageRole; text: string; model_id: string | null; sources_json: string; created_at: string }>;
    const refs = this.connection.prepare(`SELECT message_id, kind, proposal_id FROM pa_action_anchors
      WHERE account_id = ? AND chat_id = ?`).all(accountId, chatId) as unknown as Array<{
        message_id: string; kind: PaActionRef['kind']; proposal_id: string }>;
    return rows.map((row) => ({ id: row.id, accountId: row.account_id, chatId: row.chat_id, role: row.role, text: row.text,
      modelId: row.model_id, sources: JSON.parse(row.sources_json) as PaSourceRef[], createdAt: row.created_at,
      actionRefs: refs.filter((ref) => ref.message_id === row.id).map((ref) => ({ kind: ref.kind, id: ref.proposal_id })) }));
  }

  listRecentPaActionAnchors(accountId: string, excludeChatId: string, limit = 16): Array<PaActionRef & { messageId: string }> {
    const rows = this.connection.prepare(`SELECT a.kind, a.proposal_id, a.message_id
      FROM pa_action_anchors a JOIN pa_messages m
        ON m.id = a.message_id AND m.account_id = a.account_id
      WHERE a.account_id = ? AND a.chat_id <> ?
      ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`)
      .all(accountId, excludeChatId, Math.max(1, Math.min(limit, 40))) as unknown as Array<{
        kind: PaActionRef['kind']; proposal_id: string; message_id: string }>;
    return rows.map((row) => ({ kind: row.kind, id: row.proposal_id, messageId: row.message_id }));
  }

  anchorPaAction(accountId: string, chatId: string, messageId: string, kind: PaActionRef['kind'], proposalId: string): void {
    const message = this.connection.prepare(`SELECT role FROM pa_messages WHERE id = ? AND account_id = ? AND chat_id = ?`)
      .get(messageId, accountId, chatId) as { role: PaMessageRole } | undefined;
    if (message?.role !== 'assistant') throw new Error('A Tendo AI action must belong to an assistant reply.');
    this.connection.prepare(`INSERT INTO pa_action_anchors(account_id, chat_id, message_id, kind, proposal_id)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id, kind, proposal_id)
      DO UPDATE SET message_id = excluded.message_id, chat_id = excluded.chat_id`)
      .run(accountId, chatId, messageId, kind, proposalId);
  }

  getPaActionReport(accountId: string, chatId: string, sourceMessageId: string): {
    message: PaMessage; outcomeFingerprint: string;
  } | null {
    const row = this.connection.prepare(`SELECT result_message_id, outcome_fingerprint FROM pa_action_reports
      WHERE account_id = ? AND chat_id = ? AND source_message_id = ?`)
      .get(accountId, chatId, sourceMessageId) as { result_message_id: string; outcome_fingerprint: string } | undefined;
    const message = row ? this.listPaMessages(accountId, chatId).find((item) => item.id === row.result_message_id) : null;
    return message && row ? { message, outcomeFingerprint: row.outcome_fingerprint } : null;
  }

  addPaActionReport(accountId: string, chatId: string, sourceMessageId: string,
    outcomeFingerprint: string, text: string, modelId: string): PaMessage | null {
    if (!text.trim() || !outcomeFingerprint || this.getPaActionReport(accountId, chatId, sourceMessageId)?.outcomeFingerprint === outcomeFingerprint) return null;
    const source = this.listPaMessages(accountId, chatId).find((message) => message.id === sourceMessageId);
    if (source?.role !== 'assistant' || !source.actionRefs?.length) return null;
    const message: PaMessage = { id: randomUUID(), accountId, chatId, role: 'assistant',
      text: text.trim(), modelId, sources: [], createdAt: new Date().toISOString() };
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare(`INSERT INTO pa_messages(id, account_id, chat_id, role, text, model_id, sources_json, created_at)
        VALUES (?, ?, ?, 'assistant', ?, ?, '[]', ?)`)
        .run(message.id, accountId, chatId, message.text, modelId, message.createdAt);
      this.connection.prepare(`INSERT INTO pa_action_reports(account_id, chat_id, source_message_id, result_message_id, outcome_fingerprint, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id, source_message_id) DO UPDATE SET
          result_message_id = excluded.result_message_id,
          outcome_fingerprint = excluded.outcome_fingerprint,
          created_at = excluded.created_at`)
        .run(accountId, chatId, sourceMessageId, message.id, outcomeFingerprint, message.createdAt);
      this.connection.prepare('UPDATE pa_chats SET updated_at = ? WHERE id = ? AND account_id = ?')
        .run(message.createdAt, chatId, accountId);
      this.connection.exec('COMMIT');
      return message;
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  createPaMemory(accountId: string, text: string, sourceChatId: string | null): PaMemory {
    if (sourceChatId && !this.getPaChat(accountId, sourceChatId)) throw new Error('The source chat does not belong to the selected Profile.');
    if (!text.trim()) throw new Error('A Tendo AI memory cannot be empty.');
    const now = new Date().toISOString();
    const memory: PaMemory = { id: randomUUID(), accountId, sourceChatId, text: text.trim(), createdAt: now, updatedAt: now };
    this.connection.prepare('INSERT INTO pa_memories(id, account_id, source_chat_id, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(memory.id, accountId, sourceChatId, memory.text, now, now);
    return memory;
  }

  listPaMemories(accountId: string): PaMemory[] {
    const rows = this.connection.prepare('SELECT id, account_id, source_chat_id, text, created_at, updated_at FROM pa_memories WHERE account_id = ? ORDER BY updated_at DESC')
      .all(accountId) as unknown as Array<{ id: string; account_id: string; source_chat_id: string | null; text: string; created_at: string; updated_at: string }>;
    return rows.map((row) => ({ id: row.id, accountId: row.account_id, sourceChatId: row.source_chat_id, text: row.text, createdAt: row.created_at, updatedAt: row.updated_at }));
  }

  listPaActivity(accountId: string, after: string | null, limit = 100): PaActivity[] {
    const rows = this.connection.prepare(`
      SELECT id, account_id, entity_type, entity_id, title, kind, observed_at
      FROM pa_activity WHERE account_id = ? AND (? IS NULL OR observed_at > ?)
      ORDER BY observed_at DESC, id DESC LIMIT ?
    `).all(accountId, after, after, Math.max(1, Math.min(limit, 500))) as unknown as Array<{
      id: string; account_id: string; entity_type: string; entity_id: string; title: string;
      kind: PaActivity['kind']; observed_at: string;
    }>;
    return rows.map((row) => ({ id: row.id, accountId: row.account_id, entityType: row.entity_type,
      entityId: row.entity_id, title: row.title, kind: row.kind, observedAt: row.observed_at }));
  }

  listPaActivityForSync(accountId: string): PaActivity[] {
    const rows = this.connection.prepare(`SELECT id, account_id, entity_type, entity_id, title,
      kind, observed_at FROM pa_activity WHERE account_id = ? ORDER BY observed_at DESC, id DESC`)
      .all(accountId) as unknown as Array<{ id: string; account_id: string; entity_type: string;
        entity_id: string; title: string; kind: PaActivity['kind']; observed_at: string }>;
    return rows.map((row) => ({ id: row.id, accountId: row.account_id,
      entityType: row.entity_type, entityId: row.entity_id, title: row.title,
      kind: row.kind, observedAt: row.observed_at }));
  }

  private pruneReadPaActivity(accountId: string): void {
    const academic = this.getPaCatchupPosition(accountId, 'academic');
    const all = this.getPaCatchupPosition(accountId, 'all');
    if (!academic || !all) return;
    const oldestUnreadCutoff = academic < all ? academic : all;
    this.connection.prepare(`DELETE FROM pa_activity WHERE account_id = ?
      AND observed_at <= ? AND id NOT IN (
        SELECT id FROM pa_activity WHERE account_id = ? ORDER BY observed_at DESC, id DESC LIMIT 250
      )`).run(accountId, oldestUnreadCutoff, accountId);
  }

  listPaActivityPage(accountId: string, after: string | null, page: number,
    options: { from?: string; to?: string; query?: string } = {}): {
    items: PaActivity[]; page: number; total: number; hasMore: boolean;
  } {
    const size = 16;
    const from = options.from ?? null;
    const to = options.to ?? null;
    const query = options.query?.trim() ?? '';
    const where = `account_id = ? AND (? IS NULL OR observed_at > ?)
      AND (? IS NULL OR observed_at >= ?) AND (? IS NULL OR observed_at <= ?)
      AND (? = '' OR instr(lower(title), lower(?)) > 0)`;
    const parameters = [accountId, after, after, from, from, to, to, query, query];
    const count = this.connection.prepare(`SELECT count(*) AS total FROM pa_activity WHERE ${where}`)
      .get(...parameters) as { total: number };
    const rows = this.connection.prepare(`SELECT id, account_id, entity_type, entity_id, title, kind, observed_at
      FROM pa_activity WHERE ${where} ORDER BY observed_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...parameters, size, page * size) as unknown as Array<{
        id: string; account_id: string; entity_type: string; entity_id: string;
        title: string; kind: PaActivity['kind']; observed_at: string;
      }>;
    return { items: rows.map((row) => ({ id: row.id, accountId: row.account_id,
      entityType: row.entity_type, entityId: row.entity_id, title: row.title,
      kind: row.kind, observedAt: row.observed_at })), page, total: count.total,
    hasMore: (page + 1) * size < count.total };
  }

  getPaCatchupPosition(accountId: string, scope: 'academic' | 'all' = 'academic'): string | null {
    const row = this.connection.prepare('SELECT last_read_at, all_last_read_at FROM pa_catchup_position WHERE account_id = ?')
      .get(accountId) as { last_read_at: string; all_last_read_at: string | null } | undefined;
    return scope === 'all' ? row?.all_last_read_at ?? null : row?.last_read_at ?? null;
  }

  getPaPreferences(accountId: string): PaPreferences {
    return this.getStoredPaPreferences(accountId) ?? {
      assistantName: 'Tendo AI', dailyBriefEnabled: false, dailyBriefTime: '08:00',
      importantChangesEnabled: false,
      timeZone: 'Asia/Kuala_Lumpur', updatedAt: '',
    };
  }

  private getStoredPaPreferences(accountId: string): PaPreferences | null {
    const row = this.connection.prepare('SELECT assistant_name, daily_brief_enabled, daily_brief_time, important_changes_enabled, time_zone, updated_at FROM pa_preferences WHERE account_id = ?')
      .get(accountId) as { assistant_name: string; daily_brief_enabled: number; daily_brief_time: string; important_changes_enabled: number; time_zone: string; updated_at: string } | undefined;
    return row ? { assistantName: row.assistant_name, dailyBriefEnabled: row.daily_brief_enabled === 1,
      dailyBriefTime: row.daily_brief_time, importantChangesEnabled: row.important_changes_enabled === 1,
      timeZone: row.time_zone, updatedAt: row.updated_at } : null;
  }

  savePaPreferences(accountId: string, preferences: PaPreferences): void {
    if (!this.getPrivateAccount(accountId)) throw new Error('The TARUMT Profile is unavailable.');
    const assistantName = preferences.assistantName.trim();
    if (!assistantName || assistantName.length > 40 || !/^([01]\d|2[0-3]):[0-5]\d$/.test(preferences.dailyBriefTime)
      || preferences.timeZone !== 'Asia/Kuala_Lumpur') throw new Error('Check the Tendo AI preferences.');
    this.connection.prepare(`
      INSERT INTO pa_preferences(account_id, assistant_name, daily_brief_enabled, daily_brief_time, important_changes_enabled, time_zone, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET assistant_name = excluded.assistant_name,
        daily_brief_enabled = excluded.daily_brief_enabled, daily_brief_time = excluded.daily_brief_time,
        important_changes_enabled = excluded.important_changes_enabled,
        time_zone = excluded.time_zone, updated_at = excluded.updated_at
    `).run(accountId, assistantName, preferences.dailyBriefEnabled ? 1 : 0,
      preferences.dailyBriefTime, preferences.importantChangesEnabled === true ? 1 : 0,
      preferences.timeZone, preferences.updatedAt);
  }

  savePaBrief(brief: PaBrief): void {
    if (!this.getPrivateAccount(brief.accountId)) throw new Error('The TARUMT Profile is unavailable.');
    this.connection.prepare(`
      INSERT INTO pa_briefs(account_id, brief_date, text, model_id, generated_at, read_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, brief_date) DO UPDATE SET text = excluded.text,
        model_id = excluded.model_id, generated_at = excluded.generated_at, read_at = excluded.read_at
    `).run(brief.accountId, brief.date, brief.text, brief.modelId, brief.generatedAt, brief.readAt);
  }

  getPaBrief(accountId: string, date: string): PaBrief | null {
    const row = this.connection.prepare('SELECT brief_date, text, model_id, generated_at, read_at FROM pa_briefs WHERE account_id = ? AND brief_date = ?')
      .get(accountId, date) as { brief_date: string; text: string; model_id: string; generated_at: string; read_at: string | null } | undefined;
    return row ? { accountId, date: row.brief_date, text: row.text, modelId: row.model_id, generatedAt: row.generated_at, readAt: row.read_at } : null;
  }

  listPaBriefs(accountId: string, limit = 30): PaBrief[] {
    const rows = this.connection.prepare('SELECT brief_date, text, model_id, generated_at, read_at FROM pa_briefs WHERE account_id = ? ORDER BY brief_date DESC LIMIT ?')
      .all(accountId, Math.max(1, Math.min(limit, 100))) as unknown as Array<{ brief_date: string; text: string; model_id: string; generated_at: string; read_at: string | null }>;
    return rows.map((row) => ({ accountId, date: row.brief_date, text: row.text, modelId: row.model_id, generatedAt: row.generated_at, readAt: row.read_at }));
  }

  markPaBriefRead(accountId: string, date: string): void {
    this.connection.prepare('UPDATE pa_briefs SET read_at = coalesce(read_at, ?) WHERE account_id = ? AND brief_date = ?')
      .run(new Date().toISOString(), accountId, date);
  }

  /** One atomic read receipt for this Profile, including items outside the displayed page. */
  markAllPaInboxRead(accountId: string): boolean {
    const now = new Date().toISOString();
    this.connection.exec('BEGIN');
    try {
      const briefs = this.connection.prepare('UPDATE pa_briefs SET read_at = ? WHERE account_id = ? AND read_at IS NULL')
        .run(now, accountId);
      const followUps = this.connection.prepare(`UPDATE pa_followups
        SET payload_json = json_set(payload_json, '$.readAt', ?, '$.updatedAt', ?), updated_at = ?
        WHERE account_id = ? AND state = 'delivered' AND json_extract(payload_json, '$.readAt') IS NULL`)
        .run(now, now, now, accountId);
      this.connection.exec('COMMIT');
      return Number(briefs.changes) + Number(followUps.changes) > 0;
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  savePaFollowUp(followUp: PaFollowUp): void {
    if (!this.getPrivateAccount(followUp.accountId)) throw new Error('The TARUMT Profile is unavailable.');
    this.connection.prepare(`INSERT INTO pa_followups(id, account_id, payload_json, state, due_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json,
        state = excluded.state, due_at = excluded.due_at, updated_at = excluded.updated_at`)
      .run(followUp.id, followUp.accountId, JSON.stringify(followUp),
        followUp.state, followUp.dueAt, followUp.updatedAt);
  }

  getPaFollowUp(accountId: string, id: string): PaFollowUp | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_followups WHERE account_id = ? AND id = ?')
      .get(accountId, id) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaFollowUp; } catch { return null; }
  }

  listPaFollowUps(accountId: string, limit = 200): PaFollowUp[] {
    const rows = this.connection.prepare('SELECT payload_json FROM pa_followups WHERE account_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?')
      .all(accountId, Math.max(1, Math.min(limit, 100_000))) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaFollowUp]; } catch { return []; } });
  }

  savePaFollowUpProposal(proposal: PaFollowUpProposal): void {
    if (!this.getPaChat(proposal.accountId, proposal.chatId)) throw new Error('The follow-up chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_followup_proposals(id, account_id, chat_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`)
      .run(proposal.id, proposal.accountId, proposal.chatId, JSON.stringify(proposal), proposal.createdAt);
  }

  getPaFollowUpProposal(accountId: string, id: string): PaFollowUpProposal | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_followup_proposals WHERE account_id = ? AND id = ?')
      .get(accountId, id) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaFollowUpProposal; } catch { return null; }
  }

  listPaFollowUpProposals(accountId: string, chatId: string): PaFollowUpProposal[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare(`SELECT payload_json FROM pa_followup_proposals
      WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaFollowUpProposal]; } catch { return []; } });
  }

  savePaGradeSettingsProposal(proposal: PaGradeSettingsProposal): void {
    if (!this.getPaChat(proposal.accountId, proposal.chatId)) throw new Error('The Marks baseline chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_grade_settings_proposals(id, account_id, chat_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`)
      .run(proposal.id, proposal.accountId, proposal.chatId, JSON.stringify(proposal), proposal.createdAt);
  }

  getPaGradeSettingsProposal(accountId: string, id: string): PaGradeSettingsProposal | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_grade_settings_proposals WHERE account_id = ? AND id = ?')
      .get(accountId, id) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaGradeSettingsProposal; } catch { return null; }
  }

  listPaGradeSettingsProposals(accountId: string, chatId: string): PaGradeSettingsProposal[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare(`SELECT payload_json FROM pa_grade_settings_proposals
      WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaGradeSettingsProposal]; } catch { return []; } });
  }

  savePaResultLabelProposal(proposal: PaResultLabelProposal): void {
    if (!this.getPaChat(proposal.accountId, proposal.chatId)) throw new Error('The result-label chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_result_label_proposals(id, account_id, chat_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`)
      .run(proposal.id, proposal.accountId, proposal.chatId, JSON.stringify(proposal), proposal.createdAt);
  }

  getPaResultLabelProposal(accountId: string, id: string): PaResultLabelProposal | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_result_label_proposals WHERE account_id = ? AND id = ?')
      .get(accountId, id) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaResultLabelProposal; } catch { return null; }
  }

  listPaResultLabelProposals(accountId: string, chatId: string): PaResultLabelProposal[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare(`SELECT payload_json FROM pa_result_label_proposals
      WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaResultLabelProposal]; } catch { return []; } });
  }

  savePaCalendarProposal(proposal: PaCalendarProposal): void {
    if (!this.getPaChat(proposal.accountId, proposal.chatId)) throw new Error('The proposal chat is not available for this Profile.');
    this.connection.prepare(`
      INSERT INTO pa_calendar_proposals(id, account_id, chat_id, payload_json, state, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, state = excluded.state,
        expires_at = excluded.expires_at
    `).run(proposal.id, proposal.accountId, proposal.chatId, JSON.stringify(proposal),
      proposal.state, proposal.createdAt, proposal.expiresAt);
  }

  savePaSchedulePlan(plan: PaSchedulePlan): void {
    if (!this.getPaChat(plan.accountId, plan.chatId)) throw new Error('The plan chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_schedule_plans(id,account_id,chat_id,payload_json,created_at)
      VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload_json=excluded.payload_json`)
      .run(plan.id, plan.accountId, plan.chatId, JSON.stringify(plan), plan.createdAt);
  }
  getPaSchedulePlan(accountId: string, id: string): PaSchedulePlan | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_schedule_plans WHERE account_id=? AND id=?')
      .get(accountId, id) as { payload_json: string } | undefined;
    return row ? JSON.parse(row.payload_json) as PaSchedulePlan : null;
  }
  listPaSchedulePlans(accountId: string, chatId?: string): PaSchedulePlan[] {
    const rows = chatId ? this.connection.prepare('SELECT payload_json FROM pa_schedule_plans WHERE account_id=? AND chat_id=? ORDER BY created_at,rowid').all(accountId, chatId)
      : this.connection.prepare('SELECT payload_json FROM pa_schedule_plans WHERE account_id=? ORDER BY created_at,rowid').all(accountId);
    return (rows as unknown as Array<{ payload_json: string }>).map((row) => JSON.parse(row.payload_json) as PaSchedulePlan);
  }

  getPaCalendarProposal(accountId: string, proposalId: string): PaCalendarProposal | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_calendar_proposals WHERE account_id = ? AND id = ?')
      .get(accountId, proposalId) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaCalendarProposal; } catch { return null; }
  }

  listPaCalendarProposals(accountId: string, chatId: string): PaCalendarProposal[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare('SELECT payload_json FROM pa_calendar_proposals WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaCalendarProposal]; } catch { return []; } });
  }

  supersedePaReviews(accountId: string, chatId: string, replacements: Array<{
    kind: 'plannerBatch' | 'calendarProposal' | 'revisionBatch' | 'marksBatch' | 'marksPlanProposal'
      | 'notificationBatch' | 'gradeSettingsProposal' | 'resultLabelProposal' | 'semesterProposal'
      | 'attachmentRequest' | 'schedulePlan';
    oldId: string; newId: string;
  }>, discards: Array<{ kind: 'plannerBatch' | 'calendarProposal'; id: string }> = []): boolean {
    if (!this.getPaChat(accountId, chatId) || !replacements.length
      || new Set([...replacements.map((item) => `${item.kind}:${item.oldId}`),
        ...discards.map((item) => `${item.kind}:${item.id}`)]).size !== replacements.length + discards.length) return false;
    type Kind = typeof replacements[number]['kind'];
    const load = (kind: Kind, id: string) => {
      switch (kind) {
        case 'plannerBatch': return this.getPaPlannerBatch(accountId, id);
        case 'calendarProposal': return this.getPaCalendarProposal(accountId, id);
        case 'revisionBatch': return this.getPaRevisionBatch(accountId, id);
        case 'marksBatch': return this.getPaMarksBatch(accountId, id);
        case 'marksPlanProposal': return this.getPaMarksPlanProposal(accountId, id);
        case 'notificationBatch': return this.getPaNotificationBatch(accountId, id);
        case 'gradeSettingsProposal': return this.getPaGradeSettingsProposal(accountId, id);
        case 'resultLabelProposal': return this.getPaResultLabelProposal(accountId, id);
        case 'semesterProposal': return this.getPaSemesterProposal(accountId, id);
        case 'attachmentRequest': return this.getPaAttachmentRequest(accountId, id);
        case 'schedulePlan': return this.getPaSchedulePlan(accountId, id);
      }
    };
    const verified = replacements.map((item) => ({ ...item,
      oldReview: load(item.kind, item.oldId), newReview: load(item.kind, item.newId) }));
    if (verified.some((item) => item.kind === 'calendarProposal'
      && (item.oldReview as PaCalendarProposal | null)?.deletion?.attemptedAt)) return false;
    if (verified.some((item) => item.oldId === item.newId || item.oldReview?.chatId !== chatId
      || item.newReview?.chatId !== chatId
      || item.oldReview?.state !== (item.kind === 'attachmentRequest' ? 'awaiting_file' : 'pending')
      || item.newReview?.state !== (item.kind === 'attachmentRequest' ? 'awaiting_file' : 'pending'))) return false;
    const discarded = discards.map((item) => ({ ...item, review: item.kind === 'plannerBatch'
      ? this.getPaPlannerBatch(accountId, item.id) : this.getPaCalendarProposal(accountId, item.id) }));
    if (discarded.some((item) => item.kind === 'calendarProposal'
      && (item.review as PaCalendarProposal | null)?.deletion?.attemptedAt)) return false;
    if (discarded.some((item) => item.review?.chatId !== chatId || item.review?.state !== 'pending')) return false;
    this.connection.exec('BEGIN');
    try {
      for (const item of verified) {
        if (item.kind === 'schedulePlan') this.savePaSchedulePlan({ ...item.oldReview as PaSchedulePlan,
          state: 'dismissed', supersededBy: item.newId });
        else if (item.kind === 'plannerBatch') this.savePaPlannerBatch({ ...item.oldReview as PaPlannerBatch,
          state: 'dismissed', supersededBy: item.newId });
        else if (item.kind === 'calendarProposal') this.savePaCalendarProposal({ ...item.oldReview as PaCalendarProposal,
          state: 'dismissed', supersededBy: item.newId });
        else if (item.kind === 'revisionBatch') this.savePaRevisionBatch({ ...item.oldReview as PaRevisionBatch,
          state: 'dismissed', supersededBy: item.newId });
        else if (item.kind === 'marksBatch') this.savePaMarksBatch({ ...item.oldReview as PaMarksBatch,
          state: 'dismissed', supersededBy: item.newId });
        else if (item.kind === 'marksPlanProposal') this.savePaMarksPlanProposal({ ...item.oldReview as PaMarksPlanProposal,
          state: 'dismissed', supersededBy: item.newId });
        else if (item.kind === 'notificationBatch') this.savePaNotificationBatch({ ...item.oldReview as PaNotificationBatch,
          state: 'dismissed', supersededBy: item.newId });
        else if (item.kind === 'gradeSettingsProposal') this.savePaGradeSettingsProposal({ ...item.oldReview as PaGradeSettingsProposal,
          state: 'dismissed', supersededBy: item.newId });
        else if (item.kind === 'resultLabelProposal') this.savePaResultLabelProposal({ ...item.oldReview as PaResultLabelProposal,
          state: 'dismissed', supersededBy: item.newId });
        else if (item.kind === 'semesterProposal') this.savePaSemesterProposal({ ...item.oldReview as PaSemesterProposal,
          state: 'dismissed', supersededBy: item.newId });
        else this.savePaAttachmentRequest({ ...item.oldReview as PaAttachmentRequest,
          state: 'dismissed', supersededBy: item.newId });
      }
      for (const item of discarded) {
        if (item.kind === 'plannerBatch') this.savePaPlannerBatch({ ...item.review as PaPlannerBatch, state: 'dismissed' });
        else this.savePaCalendarProposal({ ...item.review as PaCalendarProposal, state: 'dismissed' });
      }
      this.connection.exec('COMMIT');
      return true;
    } catch {
      this.connection.exec('ROLLBACK');
      return false;
    }
  }

  savePaRevisionBatch(batch: PaRevisionBatch): void {
    if (!this.getPaChat(batch.accountId, batch.chatId)) throw new Error('The revision chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_revision_batches(id, account_id, chat_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`)
      .run(batch.id, batch.accountId, batch.chatId, JSON.stringify(batch), batch.createdAt);
  }

  getPaRevisionBatch(accountId: string, batchId: string): PaRevisionBatch | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_revision_batches WHERE account_id = ? AND id = ?')
      .get(accountId, batchId) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaRevisionBatch; } catch { return null; }
  }

  listPaRevisionBatches(accountId: string, chatId: string): PaRevisionBatch[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare(`SELECT payload_json FROM pa_revision_batches
      WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaRevisionBatch]; } catch { return []; } });
  }

  savePaPlannerBatch(batch: PaPlannerBatch): void {
    if (!this.getPaChat(batch.accountId, batch.chatId)) throw new Error('The Planner action chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_planner_batches(id, account_id, chat_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`)
      .run(batch.id, batch.accountId, batch.chatId, JSON.stringify(batch), batch.createdAt);
  }

  getPaPlannerBatch(accountId: string, batchId: string): PaPlannerBatch | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_planner_batches WHERE account_id = ? AND id = ?')
      .get(accountId, batchId) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaPlannerBatch; } catch { return null; }
  }

  listPaPlannerBatches(accountId: string, chatId: string): PaPlannerBatch[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare(`SELECT payload_json FROM pa_planner_batches
      WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaPlannerBatch]; } catch { return []; } });
  }

  savePaMarksBatch(batch: PaMarksBatch): void {
    if (!this.getPaChat(batch.accountId, batch.chatId)) throw new Error('The Marks action chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_marks_batches(id, account_id, chat_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`)
      .run(batch.id, batch.accountId, batch.chatId, JSON.stringify(batch), batch.createdAt);
  }

  getPaMarksBatch(accountId: string, batchId: string): PaMarksBatch | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_marks_batches WHERE account_id = ? AND id = ?')
      .get(accountId, batchId) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaMarksBatch; } catch { return null; }
  }

  listPaMarksBatches(accountId: string, chatId: string): PaMarksBatch[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare(`SELECT payload_json FROM pa_marks_batches
      WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaMarksBatch]; } catch { return []; } });
  }

  savePaNotificationBatch(batch: PaNotificationBatch): void {
    if (!this.getPaChat(batch.accountId, batch.chatId)) throw new Error('The notification action chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_notification_batches(id, account_id, chat_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`)
      .run(batch.id, batch.accountId, batch.chatId, JSON.stringify(batch), batch.createdAt);
  }

  getPaNotificationBatch(accountId: string, batchId: string): PaNotificationBatch | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_notification_batches WHERE account_id = ? AND id = ?')
      .get(accountId, batchId) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaNotificationBatch; } catch { return null; }
  }

  listPaNotificationBatches(accountId: string, chatId: string): PaNotificationBatch[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare(`SELECT payload_json FROM pa_notification_batches
      WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaNotificationBatch]; } catch { return []; } });
  }

  savePaSemesterProposal(proposal: PaSemesterProposal): void {
    if (!this.getPaChat(proposal.accountId, proposal.chatId)) throw new Error('The semester action chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_semester_proposals(id, account_id, chat_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`)
      .run(proposal.id, proposal.accountId, proposal.chatId, JSON.stringify(proposal), proposal.createdAt);
  }

  getPaSemesterProposal(accountId: string, proposalId: string): PaSemesterProposal | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_semester_proposals WHERE account_id = ? AND id = ?')
      .get(accountId, proposalId) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaSemesterProposal; } catch { return null; }
  }

  listPaSemesterProposals(accountId: string, chatId: string): PaSemesterProposal[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare(`SELECT payload_json FROM pa_semester_proposals
      WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaSemesterProposal]; } catch { return []; } });
  }

  savePaMarksPlanProposal(proposal: PaMarksPlanProposal): void {
    if (!this.getPaChat(proposal.accountId, proposal.chatId)) throw new Error('The Marks plan chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_marks_plan_proposals(id, account_id, chat_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`)
      .run(proposal.id, proposal.accountId, proposal.chatId, JSON.stringify(proposal), proposal.createdAt);
  }

  getPaMarksPlanProposal(accountId: string, proposalId: string): PaMarksPlanProposal | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_marks_plan_proposals WHERE account_id = ? AND id = ?')
      .get(accountId, proposalId) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaMarksPlanProposal; } catch { return null; }
  }

  listPaMarksPlanProposals(accountId: string, chatId: string): PaMarksPlanProposal[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare(`SELECT payload_json FROM pa_marks_plan_proposals
      WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaMarksPlanProposal]; } catch { return []; } });
  }

  savePaAttachmentRequest(request: PaAttachmentRequest): void {
    if (!this.getPaChat(request.accountId, request.chatId)) throw new Error('The attachment chat is unavailable.');
    this.connection.prepare(`INSERT INTO pa_attachment_requests(id, account_id, chat_id, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`)
      .run(request.id, request.accountId, request.chatId, JSON.stringify(request), request.createdAt);
  }

  getPaAttachmentRequest(accountId: string, requestId: string): PaAttachmentRequest | null {
    const row = this.connection.prepare('SELECT payload_json FROM pa_attachment_requests WHERE account_id = ? AND id = ?')
      .get(accountId, requestId) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return JSON.parse(row.payload_json) as PaAttachmentRequest; } catch { return null; }
  }

  listPaAttachmentRequests(accountId: string, chatId: string): PaAttachmentRequest[] {
    if (!this.getPaChat(accountId, chatId)) return [];
    const rows = this.connection.prepare(`SELECT payload_json FROM pa_attachment_requests
      WHERE account_id = ? AND chat_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(accountId, chatId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as PaAttachmentRequest]; } catch { return []; } });
  }

  advancePaCatchupPosition(accountId: string, observedAt: string, scope: 'academic' | 'all' = 'academic'): void {
    if (!Number.isFinite(new Date(observedAt).valueOf())) throw new Error('Invalid catch-up time.');
    if (scope === 'all') this.connection.prepare(`
      INSERT INTO pa_catchup_position(account_id, last_read_at, all_last_read_at) VALUES (?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET
        last_read_at = max(last_read_at, excluded.last_read_at),
        all_last_read_at = CASE WHEN all_last_read_at IS NULL OR all_last_read_at < excluded.all_last_read_at
          THEN excluded.all_last_read_at ELSE all_last_read_at END
    `).run(accountId, observedAt, observedAt);
    else this.connection.prepare(`
      INSERT INTO pa_catchup_position(account_id, last_read_at) VALUES (?, ?)
      ON CONFLICT(account_id) DO UPDATE SET last_read_at = max(last_read_at, excluded.last_read_at)
    `).run(accountId, observedAt);
    this.pruneReadPaActivity(accountId);
  }

  capturePaWorkspaceChanges(accountId: string): PaActivity[] {
    const included = new Set<SyncEntityType>([
      'planner_item', 'exam_timetable_record', 'pa_calendar_event',
      'grade_course', 'attendance_course_summary',
    ]);
    const records = this.listWorkspaceRecords(accountId).filter((record) => included.has(record.entityType));
    const baselineKey = `pa_observation_ready:${accountId}`;
    const baseline = Boolean(this.connection.prepare('SELECT 1 AS ready FROM app_settings WHERE key = ?').get(baselineKey));
    const prior = this.connection.prepare('SELECT entity_type, entity_id, payload_hash, payload_json, title FROM pa_observed_records WHERE account_id = ?')
      .all(accountId) as unknown as Array<{ entity_type: string; entity_id: string; payload_hash: string; payload_json: string | null; title: string }>;
    const priorMap = new Map(prior.map((row) => [`${row.entity_type}:${row.entity_id}`, row]));
    const importantChangesEnabled = this.getPaPreferences(accountId).importantChangesEnabled === true;
    const studentId = this.getPrivateAccount(accountId)?.studentId ?? accountId;
    const semesterId = this.getCurrentSemester(accountId)?.id ?? '';
    const seen = new Set<string>();
    const changed: PaActivity[] = [];
    const now = new Date().toISOString();
    this.connection.exec('BEGIN');
    try {
      for (const record of records) {
        const identity = `${record.entityType}:${record.entityId}`;
        seen.add(identity);
        const payload = Object.fromEntries(Object.entries(record.payload).filter(([field]) => !['updatedAt', 'observedAt', 'createdAt'].includes(field)));
        const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
        const title = String(record.payload.title ?? record.payload.courseName ?? record.payload.summary ?? record.entityId).slice(0, 180);
        const previous = priorMap.get(identity);
        if (baseline && importantChangesEnabled && previous?.payload_json
          && record.entityType === 'exam_timetable_record') {
          let priorExam: Record<string, unknown> | null = null;
          try { priorExam = JSON.parse(previous.payload_json) as Record<string, unknown>; } catch { /* No reliable comparison yet. */ }
          if (priorExam) for (const detail of [
            { field: 'venue', condition: 'exam_venue' as const, label: 'Venue' },
            { field: 'seatingRange', condition: 'exam_seating' as const, label: 'Seating range' },
            { field: 'candidateIndex', condition: 'exam_index' as const, label: 'Exam Index No' },
          ]) {
            const priorValue = String(priorExam[detail.field] ?? '').trim();
            const released = String(record.payload[detail.field] ?? '').trim();
            if (priorValue || !released) continue;
            const alertIdentity = detail.field === 'candidateIndex' ? semesterId : record.entityId;
            const digest = createHash('sha256').update(`pa-important|${studentId}|${alertIdentity}|${detail.field}`).digest('hex');
            const alertId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
            if (this.getPaFollowUp(accountId, alertId)) continue;
            const observedAt = String(record.payload.observedAt ?? now);
            this.savePaFollowUp({ id: alertId, accountId,
              text: `${detail.label} released for ${String(record.payload.courseCode ?? 'your exam')}: ${released}`.slice(0, 300),
              condition: detail.condition, dueAt: null,
              courseCode: String(record.payload.courseCode ?? '').trim().toUpperCase() || null,
              state: 'pending', createdAt: observedAt, updatedAt: observedAt,
              deliveredAt: null, readAt: null });
          }
        }
        if (baseline && previous?.payload_hash !== hash) {
          const kind: PaActivity['kind'] = previous ? 'updated' : 'created';
          const id = createHash('sha256').update(`${identity}|${hash}|${kind}`).digest('hex');
          this.connection.prepare('INSERT INTO pa_activity(id, account_id, entity_type, entity_id, title, kind, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
            .run(id, accountId, record.entityType, record.entityId, title, kind, now);
          changed.push({ id, accountId, entityType: record.entityType, entityId: record.entityId, title, kind, observedAt: now });
        }
        this.connection.prepare(`
          INSERT INTO pa_observed_records(account_id, entity_type, entity_id, payload_hash, payload_json, title) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(account_id, entity_type, entity_id) DO UPDATE SET
            payload_hash = excluded.payload_hash, payload_json = excluded.payload_json, title = excluded.title
        `).run(accountId, record.entityType, record.entityId, hash, JSON.stringify(payload), title);
      }
      for (const row of prior) {
        const identity = `${row.entity_type}:${row.entity_id}`;
        if (seen.has(identity)) continue;
        if (baseline) {
          const id = createHash('sha256').update(`${identity}|${row.payload_hash}|removed`).digest('hex');
          this.connection.prepare('INSERT INTO pa_activity(id, account_id, entity_type, entity_id, title, kind, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
            .run(id, accountId, row.entity_type, row.entity_id, row.title, 'removed', now);
          changed.push({ id, accountId, entityType: row.entity_type, entityId: row.entity_id, title: row.title, kind: 'removed', observedAt: now });
        }
        this.connection.prepare('DELETE FROM pa_observed_records WHERE account_id = ? AND entity_type = ? AND entity_id = ?')
          .run(accountId, row.entity_type, row.entity_id);
      }
      if (!baseline) this.connection.prepare('INSERT INTO app_settings(key, value) VALUES (?, ?)').run(baselineKey, 'true');
      this.pruneReadPaActivity(accountId);
      this.connection.exec('COMMIT');
      return changed;
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  deletePaChat(accountId: string, chatId: string): boolean {
    if (!this.getPaChat(accountId, chatId)) return false;
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare('DELETE FROM pa_memories WHERE account_id = ? AND source_chat_id = ?').run(accountId, chatId);
      this.connection.prepare('DELETE FROM pa_chats WHERE account_id = ? AND id = ?').run(accountId, chatId);
      this.connection.prepare('DELETE FROM app_settings WHERE key = ?').run(`pa_chat_title:${chatId}`);
      this.connection.exec('COMMIT');
      return true;
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  savePaGoogleConnection(accountId: string, clientId: string, encryptedClientSecret: string, encryptedRefreshToken: string): void {
    const now = new Date().toISOString();
    this.connection.prepare(`
      INSERT INTO pa_google_connections(account_id, client_id, encrypted_client_secret, encrypted_refresh_token, connected_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET client_id = excluded.client_id,
        encrypted_client_secret = excluded.encrypted_client_secret,
        encrypted_refresh_token = excluded.encrypted_refresh_token, updated_at = excluded.updated_at
    `).run(accountId, clientId, encryptedClientSecret, encryptedRefreshToken, now, now);
  }

  getPaGooglePrimaryCalendarId(accountId: string): string | null {
    const row = this.connection.prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(`pa_google_primary:${accountId}`) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setPaGooglePrimaryCalendarId(accountId: string, value: string | null): void {
    if (value === null) this.connection.prepare('DELETE FROM app_settings WHERE key = ?').run(`pa_google_primary:${accountId}`);
    else this.connection.prepare('INSERT INTO app_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(`pa_google_primary:${accountId}`, value);
  }

  getPaGoogleConnection(accountId: string): { clientId: string; encryptedClientSecret: string; encryptedRefreshToken: string } | null {
    const row = this.connection.prepare('SELECT client_id, encrypted_client_secret, encrypted_refresh_token FROM pa_google_connections WHERE account_id = ?')
      .get(accountId) as { client_id: string; encrypted_client_secret: string; encrypted_refresh_token: string } | undefined;
    return row ? { clientId: row.client_id, encryptedClientSecret: row.encrypted_client_secret, encryptedRefreshToken: row.encrypted_refresh_token } : null;
  }

  clearPaGoogleConnection(accountId: string): void {
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare('DELETE FROM pa_google_connections WHERE account_id = ?').run(accountId);
      this.connection.prepare('DELETE FROM pa_google_events WHERE account_id = ?').run(accountId);
      this.connection.prepare('DELETE FROM pa_google_sync_state WHERE account_id = ?').run(accountId);
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  savePaGoogleCalendars(accountId: string, calendars: Omit<PaGoogleCalendar, 'selected'>[]): void {
    const previous = new Map(this.listPaGoogleCalendars(accountId).map((calendar) => [calendar.id, calendar.selected]));
    const now = new Date().toISOString();
    this.connection.exec('BEGIN');
    try {
      const currentIds = new Set(calendars.map((calendar) => calendar.id));
      const existing = this.connection.prepare('SELECT calendar_id FROM pa_google_calendars WHERE account_id = ?')
        .all(accountId) as unknown as Array<{ calendar_id: string }>;
      for (const row of existing) {
        if (!currentIds.has(row.calendar_id)) this.connection.prepare('DELETE FROM pa_google_calendars WHERE account_id = ? AND calendar_id = ?').run(accountId, row.calendar_id);
      }
      for (const calendar of calendars) {
        this.connection.prepare(`
          INSERT INTO pa_google_calendars(account_id, calendar_id, name, access_role, selected, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(account_id, calendar_id) DO UPDATE SET name = excluded.name,
            access_role = excluded.access_role, updated_at = excluded.updated_at
        `).run(accountId, calendar.id, calendar.name, calendar.accessRole, previous.get(calendar.id) ? 1 : 0, now);
      }
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  listPaGoogleCalendars(accountId: string): PaGoogleCalendar[] {
    const rows = this.connection.prepare('SELECT calendar_id, name, access_role, selected FROM pa_google_calendars WHERE account_id = ? ORDER BY name')
      .all(accountId) as unknown as Array<{ calendar_id: string; name: string; access_role: string; selected: number }>;
    return rows.map((row) => ({ id: row.calendar_id, name: row.name, accessRole: row.access_role, selected: row.selected === 1 }));
  }

  setPaSelectedCalendars(accountId: string, selectedIds: string[]): void {
    const allowed = new Set(this.listPaGoogleCalendars(accountId).map((calendar) => calendar.id));
    if (selectedIds.some((id) => !allowed.has(id))) throw new Error('Choose calendars from the connected Google account.');
    this.connection.exec('BEGIN');
    try {
      const now = new Date().toISOString();
      this.connection.prepare('UPDATE pa_google_calendars SET selected = 0, updated_at = ? WHERE account_id = ?').run(now, accountId);
      for (const id of new Set(selectedIds)) {
        this.connection.prepare('UPDATE pa_google_calendars SET selected = 1, updated_at = ? WHERE account_id = ? AND calendar_id = ?')
          .run(now, accountId, id);
      }
      this.connection.prepare('DELETE FROM pa_google_events WHERE account_id = ? AND calendar_id IN (SELECT calendar_id FROM pa_google_calendars WHERE account_id = ? AND selected = 0)')
        .run(accountId, accountId);
      this.connection.prepare('DELETE FROM pa_google_sync_state WHERE account_id = ? AND calendar_id IN (SELECT calendar_id FROM pa_google_calendars WHERE account_id = ? AND selected = 0)')
        .run(accountId, accountId);
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  replacePaGoogleEvents(accountId: string, calendarId: string, events: PaGoogleEvent[]): void {
    this.connection.exec('BEGIN');
    try {
      this.connection.prepare('DELETE FROM pa_google_events WHERE account_id = ? AND calendar_id = ?').run(accountId, calendarId);
      for (const event of events) {
        const syncEntityId = createHash('sha256').update(`${calendarId}\0${event.id}`).digest('hex');
        this.connection.prepare('INSERT INTO pa_google_events(account_id, calendar_id, event_id, sync_entity_id, summary, description, location, transparency, starts_at, ends_at, etag, status, recurring_event_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(accountId, calendarId, event.id, syncEntityId, event.summary, event.description, event.location,
            event.transparency ?? null, event.startsAt, event.endsAt, event.etag, event.status, event.recurringEventId, event.updatedAt);
      }
      this.connection.prepare(`
        INSERT INTO pa_google_sync_state(account_id, calendar_id, sync_token, updated_at) VALUES (?, ?, NULL, ?)
        ON CONFLICT(account_id, calendar_id) DO UPDATE SET updated_at = excluded.updated_at
      `).run(accountId, calendarId, new Date().toISOString());
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  listPaGoogleEvents(accountId: string, from: string, to: string): PaGoogleEvent[] {
    const rows = this.connection.prepare(`
      SELECT calendar_id, event_id, summary, description, location, transparency, starts_at, ends_at, etag, status, recurring_event_id, updated_at
      FROM pa_google_events WHERE account_id = ? AND julianday(starts_at) < julianday(?)
        AND julianday(ends_at) > julianday(?) ORDER BY julianday(starts_at)
    `).all(accountId, to, from) as unknown as Array<{ calendar_id: string; event_id: string; summary: string; description: string | null; location: string | null; transparency: 'opaque' | 'transparent' | null; starts_at: string; ends_at: string; etag: string | null; status: string; recurring_event_id: string | null; updated_at: string }>;
    return rows.map((row) => ({ id: row.event_id, calendarId: row.calendar_id, summary: row.summary,
      description: row.description, location: row.location, transparency: row.transparency, startsAt: row.starts_at, endsAt: row.ends_at,
      etag: row.etag, status: row.status, recurringEventId: row.recurring_event_id, updatedAt: row.updated_at }));
  }

  getPaCalendarTimeDecision(accountId: string, event: PaGoogleEvent): 'busy' | 'reminder' | null {
    const row = this.connection.prepare(`SELECT event_fingerprint, decision FROM pa_calendar_time_decisions
      WHERE account_id = ? AND calendar_id = ? AND event_id = ?`).get(accountId, event.calendarId, event.id) as
      { event_fingerprint: string; decision: 'busy' | 'reminder' } | undefined;
    return row?.event_fingerprint === this.paCalendarTimeFingerprint(event) ? row.decision : null;
  }

  savePaCalendarTimeDecision(accountId: string, event: PaGoogleEvent, decision: 'busy' | 'reminder'): void {
    if (!this.getPrivateAccount(accountId) || !['busy', 'reminder'].includes(decision)) throw new Error('Invalid Calendar time decision.');
    this.connection.prepare(`INSERT INTO pa_calendar_time_decisions
      (account_id, calendar_id, event_id, sync_entity_id, event_fingerprint, decision, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, calendar_id, event_id) DO UPDATE SET
        event_fingerprint = excluded.event_fingerprint, decision = excluded.decision, updated_at = excluded.updated_at`)
      .run(accountId, event.calendarId, event.id,
        createHash('sha256').update(`${event.calendarId}\0${event.id}`).digest('hex'),
        this.paCalendarTimeFingerprint(event), decision, new Date().toISOString());
  }

  private paCalendarTimeFingerprint(event: PaGoogleEvent): string {
    return createHash('sha256').update(JSON.stringify([event.summary, event.description, event.location,
      event.startsAt, event.endsAt, event.transparency ?? null])).digest('hex');
  }

  getPaGoogleLastSyncedAt(accountId: string): string | null {
    const row = this.connection.prepare('SELECT max(updated_at) AS updated_at FROM pa_google_sync_state WHERE account_id = ?')
      .get(accountId) as { updated_at: string | null } | undefined;
    return row?.updated_at ?? null;
  }

  listAccounts(): AccountSummary[] {
    const rows = this.connection
      .prepare('SELECT * FROM accounts ORDER BY last_used_at DESC, created_at ASC')
      .all() as unknown as AccountRow[];
    return rows.filter((row) => row.archived !== 1).map(mapAccount).map(publicAccount);
  }

  findAccountByStudentId(studentId: string): PrivateAccount | null {
    const row = this.connection
      .prepare('SELECT * FROM accounts WHERE student_id = ?')
      .get(studentId) as AccountRow | undefined;
    return row ? mapAccount(row) : null;
  }

  getPrivateAccount(id: string): PrivateAccount | null {
    const row = this.connection.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as
      | AccountRow
      | undefined;
    return row ? mapAccount(row) : null;
  }

  upsertAccount(account: PrivateAccount): void {
    const now = new Date().toISOString();
    this.connection
      .prepare(`
        INSERT INTO accounts (
          id, label, student_id, full_name, email, campus_code, device_id, device_model,
          device_identity_setup_pending, encrypted_password, encrypted_token, session_state,
          last_used_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(student_id) DO UPDATE SET
          label = excluded.label,
          full_name = excluded.full_name,
          email = excluded.email,
          campus_code = excluded.campus_code,
          device_id = excluded.device_id,
          device_model = excluded.device_model,
          device_identity_setup_pending = excluded.device_identity_setup_pending,
          encrypted_password = excluded.encrypted_password,
          encrypted_token = excluded.encrypted_token,
          session_state = excluded.session_state,
          last_used_at = excluded.last_used_at,
          archived = 0,
          updated_at = excluded.updated_at
      `)
      .run(
        account.id,
        account.label,
        account.studentId,
        account.fullName,
        account.email,
        account.campusCode,
        account.deviceId,
        account.deviceModel,
        account.deviceIdentitySetupPending ? 1 : 0,
        account.encryptedPassword,
        account.encryptedToken,
        account.sessionState,
        account.lastUsedAt,
        now,
        now,
      );
    this.ensureInitialSemester(account.id, account.studentId);
  }

  upsertCloudProfileShell(profile: CloudTarumtProfile): PrivateAccount {
    const existing = this.findAccountByStudentId(profile.studentId);
    if (existing?.encryptedPassword) return existing;
    const account: PrivateAccount = {
      id: existing?.id ?? profile.id,
      label: profile.label || existing?.label || profile.studentId,
      studentId: profile.studentId,
      fullName: profile.fullName ?? existing?.fullName ?? null,
      email: existing?.email ?? null,
      campusCode: existing?.campusCode ?? null,
      deviceId: profile.preferredDeviceId ?? existing?.deviceId ?? '',
      deviceModel: profile.preferredDeviceModel ?? existing?.deviceModel ?? '',
      deviceIdentitySetupPending: false,
      encryptedPassword: '',
      encryptedToken: null,
      sessionState: 'cloud_locked',
      lastUsedAt: existing?.lastUsedAt ?? null,
    };
    this.upsertAccount(account);
    return this.findAccountByStudentId(profile.studentId) ?? account;
  }

  setSelectedAccount(id: string | null): void {
    this.connection
      .prepare(`
        INSERT INTO app_settings(key, value) VALUES ('selected_account_id', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `)
      .run(id);

    if (id) {
      this.connection
        .prepare('UPDATE accounts SET last_used_at = ?, updated_at = ? WHERE id = ?')
        .run(new Date().toISOString(), new Date().toISOString(), id);
    }
  }

  getSelectedAccountId(): string | null {
    const row = this.connection
      .prepare("SELECT value FROM app_settings WHERE key = 'selected_account_id'")
      .get() as { value: string | null } | undefined;
    return row?.value ?? null;
  }

  updateSession(
    id: string,
    encryptedToken: string | null,
    state: AccountSummary['sessionState'],
  ): void {
    this.connection
      .prepare(
        'UPDATE accounts SET encrypted_token = ?, session_state = ?, updated_at = ? WHERE id = ?',
      )
      .run(encryptedToken, state, new Date().toISOString(), id);
  }

  updateAccountIdentity(id: string, label: string, deviceId: string, deviceModel: string): void {
    this.connection
      .prepare('UPDATE accounts SET label = ?, device_id = ?, device_model = ?, device_identity_setup_pending = 0, updated_at = ? WHERE id = ? AND archived = 0')
      .run(label, deviceId, deviceModel, new Date().toISOString(), id);
  }

  completeDeviceIdentitySetup(id: string): void {
    this.connection
      .prepare('UPDATE accounts SET device_identity_setup_pending = 0, updated_at = ? WHERE id = ? AND archived = 0')
      .run(new Date().toISOString(), id);
  }

  removeAccount(id: string, mode: 'archive' | 'delete'): void {
    this.setCampusDetection(id, false);
    if (this.getSelectedAccountId() === id) this.setSelectedAccount(null);
    if (mode === 'delete') {
      this.connection.prepare('DELETE FROM accounts WHERE id = ?').run(id);
      return;
    }
    this.connection
      .prepare("UPDATE accounts SET encrypted_password = '', encrypted_token = NULL, session_state = 'logged_out', archived = 1, updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
  }

  saveDashboard(data: DashboardData): void {
    const updatedAt = data.updatedAt ?? new Date().toISOString();
    this.connection
      .prepare(`
        INSERT INTO dashboard_cache(account_id, payload_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(account_id) DO UPDATE SET
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at
      `)
      .run(data.account.id, JSON.stringify(data), updatedAt);
    data.courses.forEach((course) => this.upsertCourse(data.account.id, course.courseCode, course.courseName, [], 'tarumt'));
    data.today.forEach((course) => this.upsertCourse(data.account.id, course.courseCode, course.courseName, [course.classType], 'tarumt'));
  }

  getDashboard(accountId: string): DashboardData | null {
    const row = this.connection
      .prepare('SELECT payload_json FROM dashboard_cache WHERE account_id = ?')
      .get(accountId) as { payload_json: string } | undefined;
    if (!row) return null;

    try {
      return JSON.parse(row.payload_json) as DashboardData;
    } catch {
      return null;
    }
  }

  saveReceipt(receipt: AttendanceReceipt): void {
    this.connection
      .prepare(`
        INSERT INTO attendance_receipts (
          id, account_id, attendance_code, course_code, course_name, class_details,
          lecturer, venue, class_time, class_type, class_starts_at, class_ends_at,
          taken_at, percentage_after, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        receipt.id,
        receipt.accountId,
        receipt.code,
        receipt.courseCode,
        receipt.courseName,
        receipt.classDetails,
        receipt.lecturer,
        receipt.venue,
        receipt.classTime,
        receipt.classType ?? inferReceiptClassType(receipt.classDetails),
        receipt.classStartsAt ?? null,
        receipt.classEndsAt ?? null,
        receipt.takenAt,
        receipt.percentageAfter,
        receipt.source,
        new Date().toISOString(),
      );
    this.upsertCourse(receipt.accountId, receipt.courseCode, receipt.courseName, [], 'tarumt');
  }

  listReceipts(accountId: string, limit = 10): AttendanceReceipt[] {
    const rows = this.connection
      .prepare(
        'SELECT * FROM attendance_receipts WHERE account_id = ? ORDER BY taken_at DESC LIMIT ?',
      )
      .all(accountId, limit) as unknown as ReceiptRow[];
    return rows.map(mapReceipt);
  }

  listAttendanceHistory(query: AttendanceHistoryQuery): AttendanceHistoryPage {
    const limit = Math.min(query.limit ?? 20, 20);
    const sortExpression = 'COALESCE(class_starts_at, taken_at)';
    const where = ['account_id = ?'];
    const parameters: Array<string | number> = [query.accountId];

    if (query.classType) {
      where.push('class_type = ?');
      parameters.push(query.classType);
    }
    if (query.from) {
      where.push(`date(${sortExpression}, '+8 hours') >= date(?)`);
      parameters.push(query.from);
    }
    if (query.to) {
      where.push(`date(${sortExpression}, '+8 hours') <= date(?)`);
      parameters.push(query.to);
    }
    if (query.cursor) {
      where.push(`(${sortExpression} < ? OR (${sortExpression} = ? AND id < ?))`);
      parameters.push(query.cursor.sortAt, query.cursor.sortAt, query.cursor.id);
    }

    parameters.push(limit + 1);
    const rows = this.connection.prepare(`
      SELECT *, ${sortExpression} AS history_sort_at
      FROM attendance_receipts
      WHERE ${where.join(' AND ')}
      ORDER BY history_sort_at DESC, id DESC
      LIMIT ?
    `).all(...parameters) as unknown as Array<ReceiptRow & { history_sort_at: string }>;
    const hasMore = rows.length > limit;
    const visibleRows = rows.slice(0, limit);
    const last = visibleRows.at(-1);
    return {
      items: visibleRows.map(mapReceipt),
      hasMore,
      nextCursor: hasMore && last ? { sortAt: last.history_sort_at, id: last.id } : null,
    };
  }

  saveAttendanceDetails(accountId: string, details: CourseAttendanceDetails[]): void {
    const statement = this.connection.prepare(`INSERT INTO attendance_details(account_id, course_code, payload_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, course_code) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`);
    details.forEach((item) => {
      statement.run(accountId, item.courseCode, JSON.stringify(item), item.updatedAt);
      this.upsertCourse(accountId, item.courseCode, null, [...item.totals.map((total) => total.classType), ...item.records.map((record) => record.classType)], 'tarumt');
    });
  }

  listAttendanceDetails(accountId: string): CourseAttendanceDetails[] {
    const rows = this.connection.prepare('SELECT payload_json FROM attendance_details WHERE account_id = ? ORDER BY course_code').all(accountId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => { try { return [JSON.parse(row.payload_json) as CourseAttendanceDetails]; } catch { return []; } });
  }

  saveOfficialResults(accountId: string, results: OfficialResults): void {
    this.connection.prepare(`INSERT INTO official_results(account_id, payload_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`).run(accountId, JSON.stringify(results), results.updatedAt);
    const current = this.getCurrentSemester(accountId);
    const hasClosed = this.listSemesters(accountId).some((semester) => semester.status === 'closed');
    const catalogTerms = hasClosed ? [...results.current, ...results.history].filter((term) => current?.sessionKey && term.session === current.sessionKey) : [...results.current, ...results.history];
    catalogTerms.flatMap((term) => term.courses).forEach((course) => {
      this.upsertCourse(accountId, course.courseCode, course.courseName, [], 'tarumt');
    });
  }

  getOfficialResults(accountId: string, includeAllSemesters = false): OfficialResults | null {
    const row = this.connection.prepare('SELECT payload_json FROM official_results WHERE account_id = ?').get(accountId) as { payload_json: string } | undefined;
    if (!row) return null;
    try {
      const stored = JSON.parse(row.payload_json) as OfficialResults;
      const labels = new Map((this.connection.prepare('SELECT session, label FROM result_term_labels WHERE account_id = ?').all(accountId) as unknown as Array<{ session: string; label: string }>).map((item) => [item.session, item.label]));
      const decorate = (item: unknown) => {
        const normalized = normalizeStoredOfficialTerm(item);
        return { ...normalized, customLabel: labels.get(normalized.session) ?? normalized.customLabel ?? null };
      };
      const currentSemester = this.getCurrentSemester(accountId);
      const hasClosedSemesters = this.listSemesters(accountId).some((semester) => semester.status === 'closed');
      const withinSemester = (item: OfficialTermResult) => includeAllSemesters || !hasClosedSemesters || Boolean(currentSemester?.sessionKey && item.session === currentSemester.sessionKey);
      const allCurrent = stored.current.map(decorate);
      // Overall results belong to the Profile, unlike semester-owned grade plans.
      // A latest published result can lag the newly active academic session.
      const history = new Map(stored.history.map(decorate).map((term) => [term.id, term]));
      for (const term of allCurrent.filter((item) => !withinSemester(item))) {
        const previous = history.get(term.id);
        history.set(term.id, previous ? { ...previous, ...term,
          releaseDate: term.releaseDate || previous.releaseDate,
          courses: term.courses.length ? term.courses : previous.courses } : term);
      }
      return {
        ...stored,
        current: allCurrent.filter(withinSemester),
        history: [...history.values()],
      };
    } catch { return null; }
  }

  saveResultTermLabel(accountId: string, session: string, label: string, updatedAt = new Date().toISOString()): void {
    const normalized = label.trim();
    if (!normalized) {
      this.connection.prepare('DELETE FROM result_term_labels WHERE account_id = ? AND session = ?').run(accountId, session);
      return;
    }
    this.connection.prepare(`INSERT INTO result_term_labels(account_id, session, label, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, session) DO UPDATE SET label = excluded.label, updated_at = excluded.updated_at`).run(accountId, session, normalized, updatedAt);
  }

  replaceUpstreamSessions(accountId: string, sessions: ClassSession[]): void {
    this.connection.exec('BEGIN');
    try {
      this.connection
        .prepare("DELETE FROM class_sessions WHERE account_id = ? AND status_source != 'manual'")
        .run(accountId);
      sessions.forEach((session) => this.saveSession(session));
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  saveSession(session: ClassSession): void {
    const now = new Date().toISOString();
    this.connection.prepare(`
      INSERT INTO class_sessions (
        id, account_id, course_code, course_name, class_type, starts_at, ends_at,
        venue, lecturer, status, status_source, duration_minutes, replacement,
        taken_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        course_code = excluded.course_code,
        course_name = excluded.course_name,
        class_type = excluded.class_type,
        starts_at = excluded.starts_at,
        ends_at = excluded.ends_at,
        venue = excluded.venue,
        lecturer = excluded.lecturer,
        status = excluded.status,
        status_source = excluded.status_source,
        duration_minutes = excluded.duration_minutes,
        replacement = excluded.replacement,
        taken_at = excluded.taken_at,
        updated_at = excluded.updated_at
    `).run(
      session.id, session.accountId, session.courseCode, session.courseName,
      session.classType, session.startsAt, session.endsAt, session.venue,
      session.lecturer, session.status, session.statusSource, session.durationMinutes,
      session.replacement ? 1 : 0, session.takenAt, now, now,
    );
    this.upsertCourse(
      session.accountId,
      session.courseCode,
      session.courseName,
      [session.classType],
      session.statusSource === 'manual' ? 'manual' : 'tarumt',
    );
  }

  listSessions(accountId: string): ClassSession[] {
    const rows = this.connection
      .prepare('SELECT * FROM class_sessions WHERE account_id = ? ORDER BY starts_at ASC')
      .all(accountId) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id), accountId: String(row.account_id),
      courseCode: String(row.course_code), courseName: String(row.course_name),
      classType: row.class_type as ClassSession['classType'], startsAt: String(row.starts_at),
      endsAt: String(row.ends_at), venue: String(row.venue), lecturer: String(row.lecturer),
      status: row.status as ClassSession['status'], statusSource: row.status_source as ClassSession['statusSource'],
      durationMinutes: Number(row.duration_minutes), replacement: Number(row.replacement) === 1,
      takenAt: row.taken_at === null ? null : String(row.taken_at),
    }));
  }

  savePlannerItem(item: PlannerItem): void {
    const courseCode = item.courseCode ? normalizeCourseCode(item.courseCode) : null;
    const normalizedItem = { ...item, courseCode, attachmentReferences: undefined };
    this.connection.prepare(`
      INSERT INTO planner_items (id, account_id, course_code, due_date, due_time, status, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET course_code = excluded.course_code, due_date = excluded.due_date, due_time = excluded.due_time,
        status = excluded.status, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `).run(normalizedItem.id, normalizedItem.accountId, courseCode, normalizedItem.dueDate, normalizedItem.dueTime, normalizedItem.status, JSON.stringify(normalizedItem), normalizedItem.createdAt, normalizedItem.updatedAt);
    this.syncPlannerAttachmentReferences(normalizedItem);
    if (courseCode) this.upsertCourse(normalizedItem.accountId, courseCode, null, [], 'planner');
  }

  private syncPlannerAttachmentReferences(item: PlannerItem): void {
    const sourceDeviceId = this.getCloudInstallationBinding()?.cloudDeviceId ?? this.getOrCreateInstallationId();
    const sourceDeviceLabel = this.getLocalDeviceLabel();
    const targetPaths = new Set(item.attachmentPaths);
    const existing = this.connection.prepare(`
      SELECT id, path FROM planner_attachment_refs
      WHERE account_id = ? AND planner_item_id = ? AND source_device_id = ?
    `).all(item.accountId, item.id, sourceDeviceId) as unknown as Array<{ id: string; path: string }>;
    if (item.attachmentReferences) {
      const retainedIds = new Set(item.attachmentReferences.map((reference) => reference.id));
      const retainedLocalIds = new Set(existing.filter((reference) => targetPaths.has(reference.path)).map((reference) => reference.id));
      const allReferences = this.connection.prepare('SELECT id FROM planner_attachment_refs WHERE account_id = ? AND planner_item_id = ?').all(item.accountId, item.id) as unknown as Array<{ id: string }>;
      for (const reference of allReferences) {
        if (!retainedIds.has(reference.id) && !retainedLocalIds.has(reference.id)) {
          this.connection.prepare('DELETE FROM planner_attachment_refs WHERE id = ?').run(reference.id);
        }
      }
    }
    for (const reference of existing) {
      if (!targetPaths.has(reference.path)) this.connection.prepare('DELETE FROM planner_attachment_refs WHERE id = ?').run(reference.id);
    }
    const now = new Date().toISOString();
    const insert = this.connection.prepare(`
      INSERT INTO planner_attachment_refs(
        id, account_id, planner_item_id, path, filename, source_device_id,
        source_device_label, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, planner_item_id, path, source_device_id) DO UPDATE SET
        filename = excluded.filename,
        source_device_label = excluded.source_device_label,
        updated_at = excluded.updated_at
    `);
    for (const attachmentPath of targetPaths) {
      const filename = attachmentPath.split(/[\\/]/).at(-1) || attachmentPath;
      insert.run(randomUUID(), item.accountId, item.id, attachmentPath, filename, sourceDeviceId, sourceDeviceLabel, now, now);
    }
  }

  listPlannerAttachmentReferences(accountId: string, plannerItemId?: string): PlannerAttachmentReference[] {
    const currentDeviceId = this.getCloudInstallationBinding()?.cloudDeviceId ?? this.getOrCreateInstallationId();
    const rows = this.connection.prepare(`
      SELECT * FROM planner_attachment_refs
      WHERE account_id = ? ${plannerItemId ? 'AND planner_item_id = ?' : ''}
      ORDER BY created_at ASC, id ASC
    `).all(...(plannerItemId ? [accountId, plannerItemId] : [accountId])) as unknown as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      path: String(row.path),
      filename: String(row.filename),
      sourceDeviceId: String(row.source_device_id),
      sourceDeviceLabel: String(row.source_device_label),
      accessible: String(row.source_device_id) === currentDeviceId,
    }));
  }

  private decoratePlannerItem(item: PlannerItem): PlannerItem {
    const references = this.listPlannerAttachmentReferences(item.accountId, item.id);
    const officialRecord = item.officialExamLink
      ? this.getExamTimetable(item.accountId).records.find((record) => record.id === item.officialExamLink?.examId)
      : null;
    const scheduledItem = officialRecord ? applyOfficialExamToPlannerItem(item, officialRecord) : item;
    return {
      ...scheduledItem,
      attachmentPaths: references.filter((reference) => reference.accessible).map((reference) => reference.path),
      attachmentReferences: references,
    };
  }

  savePlannerItemWithSync(item: PlannerItem, mutation: SyncMutation | null): void {
    this.connection.exec('BEGIN');
    try {
      this.savePlannerItem(item);
      if (mutation) this.enqueueSyncMutation(mutation);
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  getPlannerItem(accountId: string, id: string): PlannerItem | null {
    const row = this.connection.prepare('SELECT payload_json FROM planner_items WHERE account_id = ? AND id = ?').get(accountId, id) as { payload_json: string } | undefined;
    if (!row) return null;
    try { return this.decoratePlannerItem(JSON.parse(row.payload_json) as PlannerItem); } catch { return null; }
  }

  listPlannerItems(accountId: string): PlannerItem[] {
    const rows = this.connection
      .prepare('SELECT payload_json FROM planner_items WHERE account_id = ? ORDER BY due_date ASC, due_time ASC')
      .all(accountId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => {
      try { return [this.decoratePlannerItem(JSON.parse(row.payload_json) as PlannerItem)]; } catch { return []; }
    });
  }

  removePlannerItem(accountId: string, id: string): void {
    this.connection.prepare('DELETE FROM planner_items WHERE id = ? AND account_id = ?').run(id, accountId);
  }

  removePlannerItemWithSync(accountId: string, id: string, mutation: SyncMutation | null): void {
    this.connection.exec('BEGIN');
    try {
      this.removePlannerItem(accountId, id);
      if (mutation) this.enqueueSyncMutation(mutation);
      this.connection.exec('COMMIT');
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  saveGradeCourse(course: GradeCoursePlan): void {
    this.connection.prepare(`
      INSERT INTO grade_courses (id, account_id, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `).run(course.id, course.accountId, JSON.stringify(course), course.createdAt, course.updatedAt);
    this.upsertCourse(course.accountId, course.courseCode, course.courseName, [], 'grades');
  }

  listGradeCourses(accountId: string): GradeCoursePlan[] {
    const rows = this.connection
      .prepare('SELECT payload_json FROM grade_courses WHERE account_id = ? ORDER BY created_at ASC')
      .all(accountId) as unknown as Array<{ payload_json: string }>;
    return rows.flatMap((row) => {
      try { return [JSON.parse(row.payload_json) as GradeCoursePlan]; } catch { return []; }
    });
  }

  removeGradeCourse(accountId: string, id: string): void {
    this.connection.prepare('DELETE FROM grade_courses WHERE id = ? AND account_id = ?').run(id, accountId);
  }

  saveGradeSettings(accountId: string, settings: GradeSettings, updatedAt = new Date().toISOString()): void {
    this.connection.prepare(`
      INSERT INTO grade_settings (
        account_id, prior_cgpa, total_earned_credits, transferred_credits,
        other_ungraded_credits, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET prior_cgpa = excluded.prior_cgpa,
        total_earned_credits = excluded.total_earned_credits,
        transferred_credits = excluded.transferred_credits,
        other_ungraded_credits = excluded.other_ungraded_credits,
        updated_at = excluded.updated_at
    `).run(
      accountId,
      settings.priorCgpa,
      settings.totalEarnedCredits,
      settings.transferredCredits,
      settings.otherUngradedCredits,
      updatedAt,
    );
  }

  getGradeSettings(accountId: string): GradeSettings {
    const row = this.connection
      .prepare('SELECT prior_cgpa, total_earned_credits, transferred_credits, other_ungraded_credits FROM grade_settings WHERE account_id = ?')
      .get(accountId) as { prior_cgpa: number; total_earned_credits: number; transferred_credits: number; other_ungraded_credits: number } | undefined;
    return row ? {
      priorCgpa: row.prior_cgpa,
      totalEarnedCredits: row.total_earned_credits,
      transferredCredits: row.transferred_credits,
      otherUngradedCredits: row.other_ungraded_credits,
    } : { priorCgpa: 0, totalEarnedCredits: 0, transferredCredits: 0, otherUngradedCredits: 0 };
  }

  hasNotification(accountId: string, targetId: string, kind: string, scheduledFor: string): boolean {
    return Boolean(this.connection.prepare(`
      SELECT 1 AS found FROM notification_deliveries
      WHERE account_id = ? AND target_id = ? AND kind = ? AND scheduled_for = ?
    `).get(accountId, targetId, kind, scheduledFor));
  }

  recordNotification(accountId: string, targetId: string, kind: string, scheduledFor: string, notifiedAt = new Date().toISOString()): void {
    this.connection.prepare(`
      INSERT OR IGNORE INTO notification_deliveries(account_id, target_id, kind, scheduled_for, notified_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(accountId, targetId, kind, scheduledFor, notifiedAt);
  }

  getNotificationState(accountId: string, targetId: string, kind: string): string | null {
    const row = this.connection.prepare(`
      SELECT state FROM notification_state
      WHERE account_id = ? AND target_id = ? AND kind = ?
    `).get(accountId, targetId, kind) as { state: string } | undefined;
    return row?.state ?? null;
  }

  updateNotificationState(accountId: string, targetId: string, kind: string, state: string, updatedAt = new Date().toISOString()): string | null {
    const previous = this.connection.prepare(`
      SELECT state FROM notification_state WHERE account_id = ? AND target_id = ? AND kind = ?
    `).get(accountId, targetId, kind) as { state: string } | undefined;
    this.connection.prepare(`
      INSERT INTO notification_state(account_id, target_id, kind, state, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(account_id, target_id, kind) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at
    `).run(accountId, targetId, kind, state, updatedAt);
    return previous?.state ?? null;
  }
}
