import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountSettingsDialog } from '../src/renderer/AccountSettingsDialog';
import { MarksScreen } from '../src/renderer/MarksScreen';
import { MonitoringSection } from '../src/renderer/MonitoringSection';
import { PlannerScreen, plannerDueState } from '../src/renderer/PlannerScreen';
import { CourseCatalogSection } from '../src/renderer/CourseCatalogSection';
import { CoursePickerField } from '../src/renderer/CoursePickerField';
import { ExamDetailDialog, OfficialExamDetailsBlock } from '../src/renderer/OfficialExamsSection';
import { demoDashboard } from '../src/renderer/demo';
import type { AccountSummary, PlannerItem, TendoApi } from '../src/shared/contracts';

const countdownPlannerItem: PlannerItem = {
  id: 'countdown-test',
  accountId: 'test-account',
  type: 'assignment',
  title: 'Countdown test',
  courseCode: null,
  dueDate: '2026-08-10',
  dueTime: '12:00',
  priority: 'none',
  status: 'planned',
  notes: '',
  link: null,
  submissionUrl: null,
  attachmentPaths: [],
  createdAt: '2026-08-01T00:00:00+08:00',
  updatedAt: '2026-08-01T00:00:00+08:00',
};

describe('academic workspaces', () => {
  beforeEach(() => {
    // Demo calendar fixtures live in August 2026. Keep "today" deterministic so
    // month navigation and urgency labels cannot change when CI crosses midnight.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-08-10T12:00:00+08:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses completed days, then hours, then minutes for Planner due countdowns', () => {
    const now = new Date('2026-08-10T12:00:00+08:00').valueOf();
    const dueIn = (dueDate: string, dueTime: string) => plannerDueState({ ...countdownPlannerItem, dueDate, dueTime }, now);

    expect(dueIn('2026-08-12', '12:00')).toBe('2 days left');
    expect(dueIn('2026-08-12', '11:59')).toBe('1 day left');
    expect(dueIn('2026-08-11', '12:00')).toBe('1 day left');
    expect(dueIn('2026-08-11', '11:59')).toBe('23 hours left');
    expect(dueIn('2026-08-10', '13:00')).toBe('1 hour left');
    expect(dueIn('2026-08-10', '12:45')).toBe('45 minutes left');
  });

  it('renders official exam details as a read-only note block', () => {
    render(<OfficialExamDetailsBlock details={{
      sessionDescription: 'September Examination', candidateIndex: 'W31169MRSW', courseCode: 'BMSE3153',
      courseName: 'Software Project Management', examDate: '2026-09-24', startTime: '14:00', durationMinutes: 120,
      summary: '', examCode: 'M', paperCode: 'P1', venue: 'H3', seatingRange: '1-65', observedAt: '2026-09-23T00:00:00.000Z',
    }} />);

    const block = screen.getByRole('region', { name: 'Official exam details' });
    expect(block).toHaveTextContent('Managed by TARUMT');
    expect(block).toHaveTextContent('H3');
    expect(block).toHaveTextContent('Seat 1-65');
    expect(within(block).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(block).queryByRole('button')).not.toBeInTheDocument();
  });

  it('tracks an official exam only after an explicit Planner action', async () => {
    const user = userEvent.setup();
    const onTrack = vi.fn().mockResolvedValue(undefined);
    render(<ExamDetailDialog record={{
      id: 'exam-1', accountId: 'test-account', sessionDescription: 'September Examination', candidateIndex: 'W31169MRSW',
      courseCode: 'BMSE3153', courseName: 'Software Project Management', examDate: '2026-09-24', startTime: '14:00',
      durationMinutes: 120, summary: '', examCode: 'M', paperCode: 'P1', venue: 'H3', seatingRange: '1-65', observedAt: '2026-09-23T00:00:00.000Z',
    }} linkedItem={null} linkCandidates={[]} tracking={false} onTrack={onTrack} onOpenLinked={vi.fn()} onClose={vi.fn()} />);

    expect(onTrack).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Create linked Planner item' }));
    expect(onTrack).toHaveBeenCalledOnce();
  });

  it('presents a matching Final exam item as the primary link action', async () => {
    const user = userEvent.setup();
    const onTrack = vi.fn().mockResolvedValue(undefined);
    const candidate: PlannerItem = {
      ...countdownPlannerItem, id: 'blockchain-finals', type: 'final_exam', title: 'Blockchain Finals', courseCode: 'BMIS2003',
    };
    render(<ExamDetailDialog record={{
      id: 'exam-2', accountId: 'test-account', sessionDescription: 'September Examination', candidateIndex: 'W31169MRSW',
      courseCode: 'BMIS2003', courseName: 'Blockchain Application Development', examDate: '2026-10-07', startTime: '14:00',
      durationMinutes: 120, summary: '', examCode: 'M', paperCode: 'P1', venue: 'Q2', seatingRange: '1-37', observedAt: '2026-09-23T00:00:00.000Z',
    }} linkedItem={null} linkCandidates={[candidate]} tracking={false} onTrack={onTrack} onOpenLinked={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByText('Suggested existing item')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create a separate Planner item' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Link Blockchain Finals' }));
    expect(onTrack).toHaveBeenCalledWith('blockchain-finals');
  });

  it('offers to merge a generated linked item into the matching manual item', async () => {
    const user = userEvent.setup();
    const onTrack = vi.fn().mockResolvedValue(undefined);
    const candidate: PlannerItem = {
      ...countdownPlannerItem, id: 'spm-finals', type: 'final_exam', title: 'SPM Finals', courseCode: 'BMSE3153',
    };
    const record = {
      id: 'exam-linked', accountId: 'test-account', sessionDescription: 'September Examination', candidateIndex: 'W31169MRSW',
      courseCode: 'BMSE3153', courseName: 'Software Project Management', examDate: '2026-09-24', startTime: '14:00',
      durationMinutes: 120, summary: '', examCode: 'M', paperCode: 'P1', venue: 'H3', seatingRange: '1-65', observedAt: '2026-09-23T00:00:00.000Z',
    };
    const linked: PlannerItem = {
      ...candidate, id: 'generated-item', title: 'Software Project Management final exam',
      officialExamLink: { examId: record.id, linkedAt: record.observedAt, lastKnownDetails: (({ id: _id, accountId: _accountId, ...details }) => details)(record) },
    };
    render(<ExamDetailDialog record={record} linkedItem={linked} linkCandidates={[candidate]} tracking={false} onTrack={onTrack} onOpenLinked={vi.fn()} onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Merge into SPM Finals' }));
    expect(onTrack).toHaveBeenCalledWith('spm-finals');
  });

  it('orders pinned courses before other saved courses in shared course pickers', async () => {
    const user = userEvent.setup();
    render(<CoursePickerField idPrefix="test" options={[
      { courseCode: 'OLD1001', courseName: 'Older Course', classTypes: [], taskCount: 0, pinned: false, source: 'tarumt', updatedAt: '2026-08-08' },
      { courseCode: 'NOW2002', courseName: 'Current Course', classTypes: ['lecture'], taskCount: 1, pinned: true, source: 'mixed', updatedAt: '2026-08-08' },
    ]} />);
    await user.click(screen.getByLabelText('Course code'));
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveAccessibleName(/NOW2002 Current Course/i);
    expect(options[1]).toHaveAccessibleName(/OLD1001 Older Course/i);
  });

  it('keeps only pinned courses expanded and folds the rest into an archive', async () => {
    const user = userEvent.setup();
    render(<CourseCatalogSection dashboard={demoDashboard} />);
    await user.click(screen.getByRole('button', { name: 'Unpin BACS2063' }));
    expect(screen.getByText('Other courses')).toBeInTheDocument();
    await user.click(screen.getByText('Other courses'));
    expect(screen.getByRole('button', { name: 'Pin' })).toBeInTheDocument();
  });

  it('presents saved Planner attachments as openable files with a missing-file message', async () => {
    const user = userEvent.setup();
    render(<PlannerScreen accountId={demoDashboard.account.id} demo />);
    await user.click(screen.getByRole('button', { name: /view details for Final diagram export/i }));
    const details = screen.getByRole('dialog', { name: /Final diagram export/i });
    await user.click(within(details).getByRole('button', { name: /open attachment architecture-diagram.pdf/i }));
    expect(within(details).getByRole('alert')).toHaveTextContent('Demo attachment files are examples');
  });

  it('opens Planner web resources in the device browser', async () => {
    const user = userEvent.setup();
    const openExternalUrl = vi.fn().mockResolvedValue({ ok: true, data: null });
    Object.defineProperty(window, 'tendo', { value: { openExternalUrl } as unknown as TendoApi, configurable: true });
    render(<PlannerScreen accountId={demoDashboard.account.id} demo />);

    await user.click(screen.getByRole('button', { name: /view details for Architecture report/i }));
    const details = screen.getByRole('dialog', { name: /Architecture report/i });
    await user.click(within(details).getByRole('link', { name: /classroom\.google\.com/i }));

    expect(openExternalUrl).toHaveBeenCalledWith('https://classroom.google.com/');
  });

  it('removes a Planner attachment association without hiding the saved file list', async () => {
    const user = userEvent.setup();
    render(<PlannerScreen accountId={demoDashboard.account.id} demo />);

    await user.click(screen.getByRole('button', { name: /view details for Final diagram export/i }));
    await user.click(within(screen.getByRole('dialog', { name: /Final diagram export/i })).getByRole('button', { name: /edit item/i }));
    const editor = screen.getByRole('dialog', { name: /edit deadline/i });
    expect(within(editor).getByText('architecture-diagram.pdf')).toBeInTheDocument();
    expect(within(editor).getByText(/file stays on your device/i)).toBeInTheDocument();

    await user.click(within(editor).getByRole('button', { name: /remove attachment architecture-diagram\.pdf/i }));
    expect(within(editor).queryByText('architecture-diagram.pdf')).not.toBeInTheDocument();
    await user.click(within(editor).getByRole('button', { name: /save to planner/i }));

    await user.click(screen.getByRole('button', { name: /view details for Final diagram export/i }));
    expect(screen.getByRole('dialog', { name: /Final diagram export/i })).toHaveTextContent('No attachments added.');
  });

  it('saves personal text for Planner notifications', async () => {
    const user = userEvent.setup();
    render(<PlannerScreen accountId={demoDashboard.account.id} demo />);

    await user.click(screen.getByRole('button', { name: /view details for Architecture report/i }));
    await user.click(within(screen.getByRole('dialog', { name: /Architecture report/i })).getByRole('button', { name: /edit item/i }));
    const editor = screen.getByRole('dialog', { name: /edit deadline/i });
    await user.type(within(editor).getByLabelText(/extra notification text/i), 'Bring the printed rubric.');
    await user.click(within(editor).getByRole('button', { name: /save to planner/i }));

    await user.click(screen.getByRole('button', { name: /view details for Architecture report/i }));
    expect(screen.getByRole('dialog', { name: /Architecture report/i })).toHaveTextContent('Bring the printed rubric.');
  });

  it('opens the TARUMT/timetable detail behind an attendance punch', async () => {
    const user = userEvent.setup();
    const { container } = render(<MonitoringSection dashboard={demoDashboard} />);
    expect(container.querySelector('.monitor-card-summary')?.tagName).toBe('DIV');
    expect(container.querySelector('.session-ledger')).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: /show details/i })[0]);
    const dialog = screen.getByRole('dialog');
    expect(screen.getByText('Attendance punch')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Week 8');
    expect(dialog).toHaveTextContent('Saturday, 8 August 2026');
    expect(dialog).toHaveTextContent('TARUMT record');
    expect(dialog).toHaveTextContent('Demo Hall A');

    await user.click(within(dialog).getByRole('button', { name: /adjust local status/i }));
    await user.click(within(dialog).getByLabelText('Local status'));
    await user.click(screen.getByRole('option', { name: 'Absent' }));
    expect(dialog).toHaveTextContent('Local adjustment');
    expect(within(dialog).getByRole('heading', { name: 'Absent' })).toBeInTheDocument();
  });

  it('lays out equivalent absence classes as independent alternatives', () => {
    const { container } = render(<MonitoringSection dashboard={demoDashboard} />);
    const budgets = container.querySelectorAll('.absence-class-options');
    expect(budgets.length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.absence-class-option').length).toBeGreaterThan(budgets.length);
    expect(container.querySelector('.absence-class-budget i')).not.toBeInTheDocument();
    expect(screen.getAllByText(/Pick one estimate—each uses the same/i).length).toBe(budgets.length);
  });

  it('adds a manual timetable session in demo mode', async () => {
    const user = userEvent.setup();
    render(<MonitoringSection dashboard={demoDashboard} />);
    await user.click(screen.getByRole('button', { name: /manual session/i }));
    await user.type(screen.getByLabelText('Course code'), 'TEST1001');
    await user.type(screen.getByLabelText('Course name'), 'Test Course');
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '2026-08-10T10:00' } });
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2026-08-10T11:00' } });
    await user.click(screen.getByRole('button', { name: /save session/i }));
    expect(await screen.findByText('Test Course')).toBeInTheDocument();
  });

  it('shows one nearest active deadline on the Deadline Desk when nothing is pinned', async () => {
    const user = userEvent.setup();
    const { container } = render(<PlannerScreen accountId={demoDashboard.account.id} demo />);
    const desk = container.querySelector<HTMLElement>('.deadline-desk')!;

    expect(within(desk).getByRole('heading', { name: /next deadline in \d+:\d{2}:\d{2}:\d{2}/i })).toBeInTheDocument();
    expect(desk).toHaveTextContent('Group draft review');
    expect(within(desk).getByRole('button', { name: /only one active planner item/i })).toBeDisabled();
    await user.click(within(desk).getByRole('button', { name: /view details for group draft review/i }));
    expect(screen.getByRole('dialog', { name: /group draft review/i })).toBeInTheDocument();
  });

  it('keeps up to three Deadline Desk pins and replaces the oldest pin with a fourth', async () => {
    const user = userEvent.setup();
    const { container } = render(<PlannerScreen accountId={demoDashboard.account.id} demo />);
    const desk = container.querySelector<HTMLElement>('.deadline-desk')!;
    const firstListItemBeforePinning = container.querySelector('.planner-list .planner-card')?.textContent;

    expect(desk).toHaveTextContent('Group draft review');
    await user.click(screen.getByRole('button', { name: 'Pin Architecture report to Deadline Desk' }));
    expect(desk).toHaveTextContent('Architecture report');
    expect(container.querySelector('.planner-list .planner-card')?.textContent).toBe(firstListItemBeforePinning);
    await user.click(screen.getByRole('button', { name: 'Pin IoT midterm to Deadline Desk' }));
    await user.click(screen.getByRole('button', { name: 'Pin Data story presentation to Deadline Desk' }));
    await user.click(screen.getByRole('button', { name: 'Pin Library source check to Deadline Desk' }));
    expect(desk).toHaveTextContent('Library source check');
    expect(screen.getByRole('button', { name: 'Pin Architecture report to Deadline Desk' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unpin Library source check from Deadline Desk' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^unpin .* from deadline desk$/i })).toHaveLength(3);

    await user.click(screen.getByRole('button', { name: /timeline/i }));
    expect(container.querySelector('.timeline-pinned-items')).not.toBeInTheDocument();
    expect(container.querySelector('.timeline-runway')).toHaveTextContent('Architecture report');
  });

  it('automatically unpins a Planner item when its status becomes submitted or graded', async () => {
    const user = userEvent.setup();
    render(<PlannerScreen accountId={demoDashboard.account.id} demo />);

    await user.click(screen.getByRole('button', { name: 'Pin Architecture report to Deadline Desk' }));
    expect(screen.getByRole('button', { name: 'Unpin Architecture report from Deadline Desk' })).toBeInTheDocument();

    const status = screen.getByRole('group', { name: 'Update status for Architecture report' });
    await user.click(within(status).getByRole('button', { name: /set architecture report status to submitted/i }));

    await user.click(screen.getByRole('tab', { name: /submitted planner items/i }));
    expect(screen.queryByRole('button', { name: /architecture report .*deadline desk/i })).not.toBeInTheDocument();
  });

  it('supports Planner CRUD, calendar, timetable, and timeline views in demo mode', async () => {
    const user = userEvent.setup();
    const { container } = render(<PlannerScreen accountId={demoDashboard.account.id} demo />);
    const allItemsTab = screen.getByRole('tab', { name: /all planner items/i });
    allItemsTab.focus();
    expect(allItemsTab).toHaveAttribute('aria-selected', 'true');
    expect(allItemsTab).toHaveAttribute('tabindex', '0');
    await user.keyboard('{ArrowRight}');
    const plannedItemsTab = screen.getByRole('tab', { name: /planned planner items/i });
    expect(plannedItemsTab).toHaveFocus();
    expect(plannedItemsTab).toHaveAttribute('aria-selected', 'true');
    expect(allItemsTab).toHaveAttribute('tabindex', '-1');
    await user.keyboard('{ArrowLeft}');
    expect(allItemsTab).toHaveFocus();
    expect(allItemsTab).toHaveAttribute('aria-selected', 'true');
    const status = screen.getByRole('group', { name: 'Update status for Architecture report' });
    await user.click(within(status).getByRole('button', { name: /set architecture report status to submitted/i }));
    expect(screen.queryByText('Architecture report')).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /submitted planner items/i }));
    expect(screen.getByText('Architecture report')).toBeInTheDocument();
    await user.click(within(screen.getByRole('group', { name: 'Update status for Architecture report' })).getByRole('button', { name: /set architecture report status to graded/i }));
    expect(screen.getByRole('tab', { name: /submitted planner items/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('Architecture report')).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /graded planner items/i }));
    expect(screen.getByText('Architecture report')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /all planner items/i }));
    expect(screen.queryByText('Architecture report')).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /graded planner items/i }));
    expect(screen.getByText('Architecture report')).toBeInTheDocument();
    await user.click(within(screen.getByRole('group', { name: 'Update status for Architecture report' })).getByRole('button', { name: /set architecture report status to started/i }));
    expect(screen.getByRole('tab', { name: /graded planner items/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('Architecture report')).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /started planner items/i }));
    expect(screen.getByText('Architecture report')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /all planner items/i }));
    expect(screen.queryByRole('button', { name: 'Edit Architecture report' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Architecture report' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: /view details for Architecture report/i })[0]);
    const plannerDetails = screen.getByRole('dialog', { name: /Architecture report/i });
    expect(plannerDetails).toHaveTextContent('Finish diagrams and proofread the final section.');
    expect(plannerDetails).toHaveTextContent('https://classroom.google.com/');
    expect(within(plannerDetails).getByRole('button', { name: /edit item/i })).toBeInTheDocument();
    const removePlannerItem = within(plannerDetails).getByRole('button', { name: /remove item/i });
    await user.click(removePlannerItem);
    const plannerConfirmation = screen.getByRole('dialog', { name: /remove planner item/i });
    expect(plannerConfirmation).toHaveAccessibleDescription(/cannot be undone/i);
    expect(within(plannerConfirmation).getByRole('button', { name: /keep item/i })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /remove planner item/i })).not.toBeInTheDocument();
    await waitFor(() => expect(removePlannerItem).toHaveFocus());
    await user.click(within(plannerDetails).getByRole('button', { name: /^close$/i }));
    await user.click(screen.getByRole('button', { name: /calendar/i }));
    expect(screen.queryByRole('tab', { name: /all planner items/i })).not.toBeInTheDocument();
    expect(screen.getByRole('grid', { name: /August 2026 \(Week 7 .* Week 12\)/ })).toBeInTheDocument();
    expect(screen.getByText('Week 8')).toBeInTheDocument();
    expect(container.querySelector('.calendar-event.class-lecture')).toBeInTheDocument();
    expect(container.querySelector('.calendar-event.class-tutorial')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByRole('grid', { name: /June 2026 \(Week 1 .* Week 3\)/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Today' }));
    await user.click(screen.getByRole('button', { name: /view all 4 items/i }));
    const agenda = screen.getByRole('dialog', { name: /agenda for Saturday, 15 August 2026/i });
    const agendaItems = Array.from(agenda.querySelectorAll<HTMLButtonElement>('.calendar-event')).map((button) => button.title);
    expect(agendaItems).toEqual([
      'All day · Library source check',
      '8:00 am · Group draft review',
      '7:00 pm · Final diagram export',
      '11:59 pm · Architecture report',
    ]);
    expect(agenda).toHaveTextContent('Architecture report');
    await user.click(screen.getByRole('button', { name: /^close$/i }));
    await user.click(screen.getByRole('button', { name: /timetable/i }));
    expect(screen.queryByRole('tab', { name: /all planner items/i })).not.toBeInTheDocument();
    expect(screen.getByText('Semester timetable')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Week \d+/i })).toBeInTheDocument();
    expect(container.querySelector('.timetable-class .timetable-class-meta')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: /BACS2063 Software Engineering.*show details/i })[0]);
    expect(screen.getByRole('dialog')).toHaveTextContent('Demo Hall A');
    await user.click(screen.getByRole('button', { name: /close details/i }));
    await user.click(screen.getByRole('button', { name: /timeline/i }));
    expect(screen.getByRole('tab', { name: /all planner items/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /what lands next/i })).toBeInTheDocument();
    expect(screen.getByText(/6 days later/i)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Update status for Architecture report' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /add item/i }));
    const priority = screen.getByLabelText('Priority');
    expect(priority).toHaveTextContent('No priority');
    await user.click(priority);
    expect(screen.getByRole('listbox', { name: 'Priority' })).toBeInTheDocument();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(priority).toHaveTextContent('Low');
    await user.click(screen.getByRole('button', { name: /choose from semester calendar/i }));
    const semesterMap = screen.getByRole('dialog', { name: /choose deadline from academic calendar/i });
    expect(semesterMap).toHaveTextContent('Semester map');
    expect(semesterMap).toHaveTextContent('BACS2063');
    await user.click(within(semesterMap).getByRole('button', { name: /Saturday, 29 August 2026/i }));
    await user.click(within(semesterMap).getByRole('button', { name: /use this date/i }));
    expect(screen.getByRole('button', { name: /choose time/i })).toBeInTheDocument();
    const courseToggle = screen.getByRole('button', { name: /(show|hide) saved courses/i });
    if (courseToggle.getAttribute('aria-label')?.startsWith('Show')) await user.click(courseToggle);
    expect(screen.getByRole('listbox', { name: /saved courses/i })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /BACS2063 Software Engineering/i }));
    expect(screen.getByLabelText(/Course code/i)).toHaveValue('BACS2063');
    await user.type(screen.getByLabelText('Title'), 'New deadline');
    await user.click(screen.getByRole('button', { name: /save to planner/i }));
    await user.click(screen.getByRole('button', { name: /^list$/i }));
    expect(await screen.findByText('New deadline')).toBeInTheDocument();
  }, 20_000);

  it('contains Planner editor focus and restores it across the nested semester calendar', async () => {
    const user = userEvent.setup();
    const { container } = render(<PlannerScreen accountId={demoDashboard.account.id} demo />);
    const opener = screen.getByRole('button', { name: /add item/i });
    await user.click(opener);

    const editor = screen.getByRole('dialog', { name: /add a deadline/i });
    expect(editor).toHaveAccessibleDescription(/add or update the deadline/i);
    expect(screen.getByLabelText('Title')).toHaveFocus();
    expect(container).toHaveAttribute('aria-hidden', 'true');
    expect(container.inert).toBe(true);

    const dateTrigger = within(editor).getByRole('button', { name: /choose from semester calendar/i });
    fireEvent.submit(editor.closest('form')!);
    const dateError = within(editor).getByRole('alert');
    expect(dateError).toHaveTextContent('Choose a due date from the semester map.');
    expect(dateTrigger).toHaveAttribute('aria-describedby', dateError.id);
    expect(dateTrigger).toHaveAttribute('aria-invalid', 'true');
    await user.click(dateTrigger);
    const calendar = screen.getByRole('dialog', { name: /choose deadline from academic calendar/i });
    expect(calendar).toHaveAccessibleDescription(/see classes, deadlines, and semester weeks/i);
    expect(editor.closest('[data-tendo-dialog-layer]')).toHaveAttribute('aria-hidden', 'true');
    expect(calendar.querySelector('.academic-picker-day.selected')).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /choose deadline from academic calendar/i })).not.toBeInTheDocument();
    await waitFor(() => expect(dateTrigger).toHaveFocus());

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /add a deadline/i })).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
    expect(container).not.toHaveAttribute('aria-hidden');
    expect(container.inert).toBe(false);
  });

  it('adds a grade route and exposes what-if controls in demo mode', async () => {
    const user = userEvent.setup();
    render(<MarksScreen accountId={demoDashboard.account.id} demo />);
    const localPlanner = screen.getByText('Local grade planner');
    const officialRecord = screen.getByRole('heading', { name: 'Official TARUMT results' });
    expect(localPlanner.compareDocumentPosition(officialRecord) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: /sync official results/i })).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Total earned credits'));
    await user.type(screen.getByLabelText('Total earned credits'), '85');
    await user.clear(screen.getByLabelText('Transferred credits'));
    await user.type(screen.getByLabelText('Transferred credits'), '39');
    await user.clear(screen.getByLabelText('Other ungraded credits'));
    await user.type(screen.getByLabelText('Other ungraded credits'), '2');
    expect(screen.getByText('44 graded credits')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Total earned credits'));
    await user.type(screen.getByLabelText('Total earned credits'), '20');
    const creditsError = screen.getByRole('alert');
    expect(creditsError).toHaveTextContent('Excluded credits cannot exceed total earned credits.');
    expect(screen.getByLabelText('Total earned credits')).toHaveAttribute('aria-describedby', creditsError.id);
    expect(screen.getByLabelText('Transferred credits')).toHaveAttribute('aria-invalid', 'true');
    await user.clear(screen.getByLabelText('Total earned credits'));
    await user.type(screen.getByLabelText('Total earned credits'), '85');
    await user.click(screen.getByRole('button', { name: /save baseline/i }));
    await user.click(screen.getByRole('button', { name: /add grade plan/i }));
    const gradeCourseToggle = screen.getByRole('button', { name: /(show|hide) saved courses/i });
    if (gradeCourseToggle.getAttribute('aria-label')?.startsWith('Show')) await user.click(gradeCourseToggle);
    await user.click(screen.getByRole('option', { name: /BACS2173 Data Science/i }));
    expect(screen.getByLabelText('Course code')).toHaveValue('BACS2173');
    expect(screen.getByLabelText('Course name')).toHaveValue('Data Science');
    expect(screen.getByLabelText('Component score')).toHaveValue(null);
    expect(screen.getByLabelText('Expected component score')).toHaveValue(null);
    expect(screen.getByLabelText('Component maximum')).toHaveValue(null);
    expect(screen.getByRole('button', { name: /remove coursework component/i })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Component score'), '64');
    const maximumError = screen.getByRole('alert');
    expect(maximumError).toHaveTextContent('Enter “Out of” for each component that already has a score.');
    expect(screen.getByLabelText('Component score')).toHaveAttribute('aria-describedby', maximumError.id);
    expect(screen.getByLabelText('Component maximum')).toHaveAttribute('aria-invalid', 'true');
    await user.clear(screen.getByLabelText('Component score'));
    fireEvent.submit(screen.getByRole('button', { name: /save grade route/i }).closest('form')!);
    expect(await screen.findByText('Data Science')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /try a what-if mark/i }));
    expect(screen.getByLabelText('Projected final for BACS2173')).toBeInTheDocument();
  });

  it('contains Marks editor focus, dismisses its course popover first, and restores its opener', async () => {
    const user = userEvent.setup();
    const { container } = render(<MarksScreen accountId={demoDashboard.account.id} demo />);
    const opener = screen.getByRole('button', { name: /add grade plan/i });
    await user.click(opener);

    const editor = screen.getByRole('dialog', { name: /add course plan/i });
    expect(editor).toHaveAccessibleDescription(/set the course assessment split/i);
    expect(within(editor).getByRole('button', { name: 'Close' })).toHaveFocus();
    expect(container.inert).toBe(true);
    expect(screen.queryByRole('listbox', { name: /saved courses/i })).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Course code'));
    expect(screen.getByRole('listbox', { name: /saved courses/i })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: /saved courses/i })).not.toBeInTheDocument();
    expect(editor).toBeInTheDocument();

    const save = within(editor).getByRole('button', { name: /save grade route/i });
    save.focus();
    await user.tab();
    expect(within(editor).getByRole('button', { name: 'Close' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /add course plan/i })).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
    expect(container.inert).toBe(false);
  });

  it('uses the shared confirmation dialog before removing a grade plan', async () => {
    const user = userEvent.setup();
    render(<MarksScreen accountId={demoDashboard.account.id} demo />);
    const gradeCard = screen.getByRole('heading', { name: 'Software Engineering' }).closest('article');
    expect(gradeCard).not.toBeNull();
    await user.click(within(gradeCard!).getByRole('button', { name: 'Remove' }));
    const confirmation = screen.getByRole('dialog', { name: /remove grade plan/i });
    expect(confirmation).toHaveAccessibleDescription(/published TARUMT results are not affected/i);
    expect(within(confirmation).getByRole('button', { name: /keep plan/i })).toHaveFocus();
    await user.click(within(confirmation).getByRole('button', { name: /remove grade plan/i }));
    await waitFor(() => expect(gradeCard).not.toBeInTheDocument());
  });

  it('lets the user name an official result session in readable language', async () => {
    const user = userEvent.setup();
    render(<MarksScreen accountId={demoDashboard.account.id} demo />);
    expect(screen.getByText('TARUMT session 202605')).toBeInTheDocument();
    expect(screen.getByText(/18.0 semester credits · 85.0 total earned/i)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Rename' })[0]);
    const input = screen.getByLabelText('Semester name for 202605');
    await user.clear(input);
    await user.type(input, 'Final Semester');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { name: 'Final Semester' })).toBeInTheDocument();
  });

  it('saves edited account identity through the narrow desktop API', async () => {
    const user = userEvent.setup();
    const account: AccountSummary = { ...demoDashboard.account, id: '00000000-0000-4000-8000-000000000099', label: 'Main' };
    const updated = { ...account, label: 'Renamed' };
    const updateAccount = vi.fn().mockResolvedValue({ ok: true, data: [updated] });
    Object.defineProperty(window, 'tendo', { value: { updateAccount } as unknown as TendoApi, configurable: true });
    const onSaved = vi.fn();
    render(<AccountSettingsDialog account={account} onClose={vi.fn()} onSaved={onSaved} onRemoved={vi.fn()} />);
    const label = screen.getByLabelText('Account label');
    await user.clear(label);
    await user.type(label, 'Renamed');
    await user.click(screen.getByRole('button', { name: /save account/i }));
    expect(updateAccount).toHaveBeenCalledWith(expect.objectContaining({ label: 'Renamed' }));
    expect(onSaved).toHaveBeenCalledWith([updated]);
  });
});
