import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { _electron as playwrightElectron } from 'playwright';

const root = process.cwd();
const packagedDirectory = path.join(root, 'out', `Tendo-${process.platform}-${process.arch}`);
const defaultExecutable = process.platform === 'darwin'
  ? path.join(packagedDirectory, 'Tendo.app', 'Contents', 'MacOS', 'Tendo')
  : path.join(packagedDirectory, 'Tendo.exe');
const executable = process.env.TENDO_SMOKE_EXECUTABLE
  ? path.resolve(process.env.TENDO_SMOKE_EXECUTABLE)
  : defaultExecutable;
const artifacts = path.join(root, '.artifacts');
const dataDirectory = path.join(root, '.tendo-dev', 'smoke-user-data');
const electronUserDataDirectory = path.join(root, '.tendo-dev', 'smoke-electron-user-data');
const validateLoginItem = process.env.TENDO_SMOKE_VALIDATE_LOGIN_ITEM === 'true';
const smokeWindowHeight = Number.parseInt(process.env.TENDO_SMOKE_WINDOW_HEIGHT ?? '720', 10);
await mkdir(artifacts, { recursive: true });
await mkdir(dataDirectory, { recursive: true });
await mkdir(electronUserDataDirectory, { recursive: true });

if (!existsSync(executable)) {
  throw new Error(`Packaged Electron app is missing: ${executable}. Run npm run package first.`);
}

if (process.platform === 'win32') {
  const migrationsDirectory = path.join(path.dirname(executable), 'resources', 'migrations');
  if (!existsSync(migrationsDirectory)) {
    throw new Error(`Packaged Supabase migrations are missing: ${migrationsDirectory}.`);
  }
}

function waitForExit(child, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`Secondary Tendo process did not exit within ${timeoutMs}ms.`));
    }, timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      resolve(code);
    });
  });
}

async function assertNoHorizontalScroll(page, label) {
  const report = await page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    const horizontalScrollers = [...document.querySelectorAll('*')].flatMap((element) => {
      if (!(element instanceof HTMLElement) || element.clientWidth === 0 || element.clientHeight === 0) return [];
      const style = getComputedStyle(element);
      if (!['auto', 'scroll'].includes(style.overflowX) || element.scrollWidth <= element.clientWidth + 1) return [];
      return [{
        element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${[...element.classList].map((name) => `.${name}`).join('')}`,
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      }];
    });
    return {
      documentClientWidth: root.clientWidth,
      documentScrollWidth: root.scrollWidth,
      horizontalScrollers,
    };
  });
  if (report.documentScrollWidth > report.documentClientWidth + 1 || report.horizontalScrollers.length > 0) {
    throw new Error(`${label} has horizontal overflow: ${JSON.stringify(report)}`);
  }
}

async function assertSemesterMapFits(page, label) {
  const report = await page.locator('.academic-date-picker').evaluate((picker) => {
    const pickerRect = picker.getBoundingClientRect();
    const controls = [...picker.querySelectorAll('.academic-picker-day, .date-navigation button')];
    const clipped = controls.flatMap((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.left >= pickerRect.left - 1 && rect.right <= pickerRect.right + 1) return [];
      return [{ text: element.textContent?.trim().slice(0, 40), left: rect.left, right: rect.right }];
    });
    return { pickerLeft: pickerRect.left, pickerRight: pickerRect.right, viewportWidth: window.innerWidth, clipped };
  });
  if (report.pickerLeft < -1 || report.pickerRight > report.viewportWidth + 1 || report.clipped.length > 0) {
    throw new Error(`${label} clips controls: ${JSON.stringify(report)}`);
  }
}

async function showDemoAugustCalendar(page) {
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const target = 2026 * 12 + 7;
  for (let attempt = 0; attempt < 36; attempt += 1) {
    const label = await page.getByRole('grid').getAttribute('aria-label');
    const match = label?.match(/^([A-Za-z]+)\s+(\d{4})/);
    const month = match ? monthNames.indexOf(match[1]) : -1;
    if (month < 0) throw new Error(`Could not read the Planner calendar month: ${label}.`);
    const current = Number(match[2]) * 12 + month;
    if (current === target) return;
    await page.getByRole('button', { name: current > target ? 'Previous month' : 'Next month' }).click();
  }
  throw new Error('Could not reach the August 2026 demo calendar within 36 months.');
}

async function showDemoAugustPicker(page) {
  const picker = page.getByRole('dialog', { name: /choose deadline from academic calendar/i });
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const target = 2026 * 12 + 7;
  for (let attempt = 0; attempt < 36; attempt += 1) {
    const label = await picker.locator('h3').textContent();
    const match = label?.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/);
    if (!match) throw new Error(`Could not read the semester picker month: ${label}.`);
    const current = Number(match[2]) * 12 + monthNames.indexOf(match[1]);
    if (current === target) return;
    await picker.getByRole('button', { name: current > target ? 'Previous month' : 'Next month' }).click();
  }
  throw new Error('Could not reach August 2026 in the semester picker.');
}

const electronApp = await playwrightElectron.launch({
  executablePath: executable,
  args: [`--user-data-dir=${electronUserDataDirectory}`, ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : [])],
  env: {
    ...process.env,
    TENDO_DATA_DIR: dataDirectory,
    TENDO_DISABLE_LOGIN_ITEM: validateLoginItem ? 'false' : 'true',
  },
});

try {
  const window = await electronApp.firstWindow();
  await electronApp.evaluate(({ BrowserWindow }, height) => BrowserWindow.getAllWindows()[0]?.setSize(940, height), smokeWindowHeight);
  await window.waitForLoadState('domcontentloaded');
  window.on('console', (message) => console.log(`[renderer:${message.type()}] ${message.text()}`));
  window.on('pageerror', (error) => console.error(`[renderer:error] ${error.message}`));
  await window.screenshot({ path: path.join(artifacts, '00-boot.png'), fullPage: true });
  console.log(`Loaded ${window.url()} · ${await window.title()}`);

  if (process.platform === 'win32') {
    const applicationMenu = await electronApp.evaluate(({ Menu }) => Menu.getApplicationMenu());
    if (applicationMenu !== null) throw new Error('Windows packaged app still exposes an application menu.');

    const secureStorage = await electronApp.evaluate(({ safeStorage }) => {
      if (!safeStorage.isEncryptionAvailable()) return { available: false, roundTrip: null };
      const encrypted = safeStorage.encryptString('tendo-packaged-smoke');
      return { available: true, roundTrip: safeStorage.decryptString(encrypted) };
    });
    if (!secureStorage.available || secureStorage.roundTrip !== 'tendo-packaged-smoke') {
      throw new Error(`Windows safeStorage round trip failed: ${JSON.stringify(secureStorage)}.`);
    }

    const secondInstance = spawn(executable, [`--user-data-dir=${electronUserDataDirectory}`], {
      env: {
        ...process.env,
        TENDO_DATA_DIR: dataDirectory,
        TENDO_DISABLE_LOGIN_ITEM: validateLoginItem ? 'false' : 'true',
      },
      stdio: 'ignore',
    });
    const secondExitCode = await waitForExit(secondInstance);
    if (secondExitCode !== 0) throw new Error(`Secondary Tendo instance exited with code ${secondExitCode}.`);
    await window.waitForTimeout(250);
    const windowCount = await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    if (windowCount !== 1) throw new Error(`Single-instance launch created ${windowCount} windows.`);
  }
  await window.getByRole('heading', { name: /know every class/i }).waitFor();
  await window.getByRole('button', { name: /preview with demo data/i }).waitFor();
  const preview = await window.getByRole('heading', { name: 'Explore Tendo' }).isVisible();
  if (process.env.TENDO_RELEASE_BUILD === 'true' && preview !== (process.env.TENDO_RELEASE_PROFILE === 'preview')) {
    throw new Error('Welcome screen does not match the selected download profile.');
  }
  if (preview) {
    if (await window.locator('input[type=password]').count()) throw new Error('Preview requested credentials.');
    const isolated = await electronApp.evaluate(({ app }) => app.getPath('userData').endsWith('preview'));
    if (!isolated) throw new Error('Preview must use its own application data.');
  } else {
    await window.getByRole('heading', { name: /student id and password/i }).waitFor();
    await window.getByRole('button', { name: /continue with tendo cloud/i }).waitFor();
    const loginPlaceholderSize = await window.getByLabel(/student id/i).evaluate((input) => getComputedStyle(input, '::placeholder').fontSize);
    if (loginPlaceholderSize !== '14px') throw new Error(`Expected login placeholder text at 14px, got ${loginPlaceholderSize}.`);
  }
  await assertNoHorizontalScroll(window, 'Welcome');
  await window.screenshot({ path: path.join(artifacts, '01-welcome.png'), fullPage: true });

  await window.getByRole('button', { name: /preview with demo data/i }).click();
  await window.getByRole('heading', { name: /demo student/i }).waitFor();
  await assertNoHorizontalScroll(window, 'Dashboard');
  const paperTrail = window.locator('.receipts-section');
  await paperTrail.getByText('8 Aug 2026').waitFor();
  if (await paperTrail.getByLabel('practical').textContent() !== 'P') throw new Error('Paper Trail did not render the practical class as P.');
  await paperTrail.getByText(/2:00 pm.*4:00 pm/i).waitFor();
  await window.screenshot({ path: path.join(artifacts, '02-dashboard.png'), fullPage: true });
  await window.getByRole('button', { name: /open courses guide/i }).click();
  const coursesGuide = window.getByRole('dialog', { name: /using courses/i });
  await coursesGuide.getByRole('heading', { name: /take attendance/i }).waitFor();
  await assertNoHorizontalScroll(window, 'Courses guide');
  const guideFit = await coursesGuide.evaluate((dialog) => ({ clientWidth: dialog.clientWidth, scrollWidth: dialog.scrollWidth }));
  if (guideFit.scrollWidth > guideFit.clientWidth + 1) throw new Error(`Courses guide clips horizontally: ${JSON.stringify(guideFit)}.`);
  const guideLockedOverflow = await window.evaluate(() => ({ html: getComputedStyle(document.documentElement).overflow, body: getComputedStyle(document.body).overflow }));
  if (guideLockedOverflow.html !== 'hidden' || guideLockedOverflow.body !== 'hidden') throw new Error(`Expected background scroll lock while guide is open, got ${JSON.stringify(guideLockedOverflow)}.`);
  await window.keyboard.press('ArrowRight');
  await coursesGuide.getByRole('heading', { name: /read your course punchcards/i }).waitFor();
  await window.waitForTimeout(250);
  await window.screenshot({ path: path.join(artifacts, '02-guide-courses.png'), fullPage: true });
  await window.keyboard.press('Escape');
  await coursesGuide.waitFor({ state: 'detached' });
  await window.getByRole('button', { name: /manual session/i }).click();
  const manualDialog = window.getByRole('dialog', { name: /add a session/i });
  await manualDialog.waitFor();
  const manualDialogFit = await manualDialog.evaluate((dialog) => ({ clientWidth: dialog.clientWidth, scrollWidth: dialog.scrollWidth }));
  if (manualDialogFit.scrollWidth > manualDialogFit.clientWidth + 1) throw new Error(`Manual-session dialog clips horizontally: ${JSON.stringify(manualDialogFit)}.`);
  await window.getByText(/saved only in tendo/i).waitFor();
  const manualActionFit = await manualDialog.evaluate((dialog) => {
    const footer = dialog.querySelector('.manual-session-footer');
    const dialogRect = dialog.getBoundingClientRect();
    const footerRect = footer?.getBoundingClientRect();
    return { dialogBottom: dialogRect.bottom, footerBottom: footerRect?.bottom ?? Number.POSITIVE_INFINITY };
  });
  if (manualActionFit.footerBottom > manualActionFit.dialogBottom + 1) throw new Error(`Manual-session action falls below the visible dialog: ${JSON.stringify(manualActionFit)}.`);
  await window.waitForTimeout(350);
  await window.screenshot({ path: path.join(artifacts, '02a-manual-session.png'), fullPage: true });
  await manualDialog.getByRole('button', { name: 'Close' }).click();
  await paperTrail.getByRole('button', { name: /view full history/i }).click();
  await window.getByRole('heading', { name: /attendance history/i }).waitFor();
  await window.getByLabel('Start date').waitFor();
  await window.getByLabel('End date').waitFor();
  await window.getByRole('button', { name: 'P', exact: true }).click();
  await window.getByText(/1 punch loaded/i).waitFor();
  const historyColumns = await window.locator('.history-receipt-list').evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(' ').length);
  if (historyColumns !== 2) throw new Error(`Expected two Paper Trail columns, got ${historyColumns}.`);
  await assertNoHorizontalScroll(window, 'Full Paper Trail');
  await window.screenshot({ path: path.join(artifacts, '02a-paper-trail.png'), fullPage: true });
  await window.getByRole('button', { name: /back to recent/i }).click();
  await window.getByRole('heading', { name: /my courses/i }).waitFor();
  const courseSectionFollowsPaperTrail = await window.evaluate(() => {
    const headings = [...document.querySelectorAll('h2')];
    const paper = headings.find((heading) => heading.textContent?.includes('Recent successful punches'));
    const courses = headings.find((heading) => heading.textContent?.includes('My courses'));
    return Boolean(paper && courses && (paper.compareDocumentPosition(courses) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  if (!courseSectionFollowsPaperTrail) throw new Error('My courses should render after Paper Trail.');
  await window.getByRole('button', { name: /add course/i }).click();
  const modalScrollbar = await window.locator('.course-editor').evaluate((dialog) => getComputedStyle(dialog).scrollbarWidth);
  if (modalScrollbar !== 'none') throw new Error(`Expected modal scrollbar to be hidden, got ${modalScrollbar}.`);
  await window.getByLabel('Course code').fill('BACS4003');
  await window.getByLabel('Course name').fill('Final Year Project');
  await window.getByLabel('Tutorial').check({ force: true });
  await window.getByRole('button', { name: /save course/i }).click();
  await window.getByRole('heading', { name: 'Final Year Project' }).waitFor();
  await window.getByRole('button', { name: 'Unpin BACS2173' }).click();
  await window.getByText('Other courses').click();
  await window.getByRole('button', { name: 'Pin', exact: true }).waitFor();
  await assertNoHorizontalScroll(window, 'Collapsed course archive');
  await window.screenshot({ path: path.join(artifacts, '02a-course-roster.png'), fullPage: true });

  const courseSummaryTags = await window.locator('.monitor-card-summary').evaluateAll((items) => items.map((item) => item.tagName));
  if (courseSummaryTags.some((tag) => tag === 'BUTTON')) throw new Error('Course summaries must be informational, not hidden session-ledger triggers.');
  if (await window.locator('.session-ledger').count()) throw new Error('The removed bulk session-status ledger is still rendered.');
  await window.getByRole('button', { name: /show details/i }).first().click();
  const sessionDialog = window.getByRole('dialog');
  await sessionDialog.getByText('TARUMT record').waitFor();
  await sessionDialog.getByText(/Week \d+/).waitFor();
  await sessionDialog.getByRole('button', { name: /adjust local status/i }).click();
  await sessionDialog.getByLabel('Local status').waitFor();
  await window.waitForTimeout(350);
  await window.screenshot({ path: path.join(artifacts, '02b-attendance-detail.png'), fullPage: true });
  await window.getByRole('button', { name: /close details/i }).click();

  await window.getByRole('button', { name: /take attendance/i }).click();
  const backgroundScrollBefore = await window.evaluate(() => window.scrollY);
  const lockedOverflow = await window.evaluate(() => ({ html: getComputedStyle(document.documentElement).overflow, body: getComputedStyle(document.body).overflow }));
  if (lockedOverflow.html !== 'hidden' || lockedOverflow.body !== 'hidden') throw new Error(`Expected background scroll lock while modal is open, got ${JSON.stringify(lockedOverflow)}.`);
  await window.mouse.wheel(0, 600);
  await window.waitForTimeout(120);
  const backgroundScrollAfter = await window.evaluate(() => window.scrollY);
  if (backgroundScrollAfter !== backgroundScrollBefore) throw new Error(`Modal allowed background page movement: ${backgroundScrollBefore} → ${backgroundScrollAfter}.`);
  await window.getByLabel(/six-digit code/i).fill('123456');
  await window.screenshot({ path: path.join(artifacts, '03-attendance-ticket.png'), fullPage: true });

  await window.getByRole('button', { name: 'Close' }).click();
  await window.getByRole('button', { name: 'Planner' }).click();
  await window.getByRole('heading', { name: 'Planner' }).waitFor();
  await window.getByRole('button', { name: /open planner guide/i }).click();
  await window.getByRole('dialog', { name: /using planner/i }).getByText('1 of 6').waitFor();
  await window.keyboard.press('Escape');
  await window.getByRole('button', { name: 'calendar' }).click();
  if (await window.getByRole('tab', { name: /all planner items/i }).count()) throw new Error('Planner filters should be hidden in Calendar.');
  await showDemoAugustCalendar(window);
  await window.getByRole('grid', { name: /August 2026 \(Week 7 .* Week 12\)/ }).waitFor();
  await assertNoHorizontalScroll(window, 'Calendar');
  await window.screenshot({ path: path.join(artifacts, '04a-calendar.png'), fullPage: true });
  await window.getByRole('button', { name: 'Previous month' }).click();
  await window.getByRole('button', { name: 'Previous month' }).click();
  await window.getByRole('grid', { name: /June 2026 \(Week 1 .* Week 3\)/ }).waitFor();
  await window.screenshot({ path: path.join(artifacts, '04a0-june-calendar.png'), fullPage: true });
  await window.getByRole('button', { name: 'Today' }).click();
  await showDemoAugustCalendar(window);
  await window.getByRole('grid', { name: /August 2026 \(Week 7 .* Week 12\)/ }).waitFor();
  await window.getByRole('button', { name: /view all 4 items/i }).click();
  await window.getByRole('dialog', { name: /agenda for Saturday, 15 August 2026/i }).waitFor();
  await assertNoHorizontalScroll(window, 'Day agenda dialog');
  await window.waitForTimeout(350);
  await window.screenshot({ path: path.join(artifacts, '04a2-day-agenda.png'), fullPage: true });
  await window.getByRole('button', { name: 'Close' }).click();
  await window.getByRole('button', { name: 'timetable' }).click();
  if (await window.getByRole('tab', { name: /all planner items/i }).count()) throw new Error('Planner filters should be hidden in Timetable.');
  await window.getByText('Semester timetable').waitFor();
  await assertNoHorizontalScroll(window, 'Timetable');
  await window.screenshot({ path: path.join(artifacts, '04b-timetable.png'), fullPage: true });
  await window.getByRole('heading', { name: 'Examination timetable' }).waitFor();
  await window.getByText(/TARUMT has not released an exam timetable/i).waitFor();
  await window.getByRole('button', { name: 'Configure exam alerts' }).click();
  const examAlerts = window.getByRole('dialog', { name: 'Notification settings' });
  await examAlerts.getByText('Official exams').waitFor();
  await examAlerts.getByText('Timetable released').waitFor();
  await assertNoHorizontalScroll(window, 'Exam notification settings');
  await window.screenshot({ path: path.join(artifacts, '04b1-exam-alerts.png') });
  await examAlerts.getByRole('button', { name: 'Close' }).click();
  await window.getByRole('button', { name: 'timeline' }).click();
  await window.getByRole('tab', { name: /all planner items/i }).waitFor();
  await window.getByRole('heading', { name: /what lands next/i }).waitFor();
  await assertNoHorizontalScroll(window, 'Timeline');
  await window.screenshot({ path: path.join(artifacts, '04b2-deadline-runway.png'), fullPage: true });
  await window.getByRole('button', { name: 'list' }).click();
  await window.getByRole('button', { name: /add item/i }).click();
  const prioritySelect = window.getByLabel('Priority');
  if (!(await prioritySelect.textContent())?.includes('No priority')) throw new Error('New planner item did not default to no priority.');
  await prioritySelect.click();
  await window.getByRole('listbox', { name: 'Priority' }).waitFor();
  await window.waitForTimeout(200);
  await window.screenshot({ path: path.join(artifacts, '04d0-custom-select.png'), fullPage: true });
  await window.getByRole('option', { name: 'No priority' }).click();
  await window.getByRole('button', { name: /choose from semester calendar/i }).waitFor();
  await window.getByRole('button', { name: /choose time/i }).waitFor();
  const plannerLabelSize = await window.getByText('Title', { exact: true }).evaluate((label) => getComputedStyle(label).fontSize);
  if (plannerLabelSize !== '14px') throw new Error(`Expected Planner form labels at 14px, got ${plannerLabelSize}.`);
  await window.screenshot({ path: path.join(artifacts, '04d-planner-form.png'), fullPage: true });
  await window.getByRole('button', { name: /show saved courses/i }).click();
  await window.getByRole('listbox', { name: /saved courses/i }).waitFor();
  await window.screenshot({ path: path.join(artifacts, '04d0-course-picker.png'), fullPage: true });
  await window.getByRole('option', { name: /BACS2063 Software Engineering/i }).click();
  if (await window.getByLabel(/course code/i).inputValue() !== 'BACS2063') throw new Error('Planner course picker did not select the saved course.');
  await window.getByLabel('Title').fill('Smoke-test assignment');
  await window.getByRole('button', { name: /choose from semester calendar/i }).click();
  await window.getByRole('dialog', { name: /choose deadline from academic calendar/i }).waitFor();
  const semesterMapMetrics = await window.locator('.academic-picker-month').evaluate((calendar) => ({
    viewportWidth: window.innerWidth,
    pickerWidth: calendar.closest('.academic-date-picker').clientWidth,
    clientWidth: calendar.clientWidth,
    scrollWidth: calendar.scrollWidth,
    weekCount: calendar.querySelectorAll('.academic-picker-week').length,
    dayCount: calendar.querySelectorAll('.academic-picker-day').length,
    firstWeekColumns: getComputedStyle(calendar.querySelector('.academic-picker-week-days')).gridTemplateColumns,
    layoutColumns: getComputedStyle(calendar.closest('.academic-picker-layout')).gridTemplateColumns,
  }));
  console.log(`Semester map ${JSON.stringify(semesterMapMetrics)}`);
  if (semesterMapMetrics.weekCount !== 6 || semesterMapMetrics.dayCount !== 42 || semesterMapMetrics.scrollWidth > semesterMapMetrics.clientWidth + 1) throw new Error('Semester map week ribbons do not fit without horizontal overflow.');
  await assertNoHorizontalScroll(window, 'Semester map dialog');
  await assertSemesterMapFits(window, 'Semester map dialog');
  await window.screenshot({ path: path.join(artifacts, '04d1-semester-map.png') });
  await showDemoAugustPicker(window);
  await window.getByRole('dialog', { name: /choose deadline from academic calendar/i }).getByRole('button', { name: /Sunday, 30 August 2026/i }).click();
  await window.getByRole('button', { name: /use this date/i }).click();
  await window.getByRole('button', { name: /save to planner/i }).click();
  const smokePlannerTitle = window.locator('.planner-card-title').filter({ hasText: 'Smoke-test assignment' });
  await smokePlannerTitle.waitFor();
  let smokeStatus = window.getByRole('group', { name: 'Update status for Smoke-test assignment' });
  await smokeStatus.getByRole('button', { name: /set smoke-test assignment status to graded/i }).click();
  await smokePlannerTitle.waitFor({ state: 'detached' });
  await window.getByRole('tab', { name: /graded planner items/i }).click();
  await window.locator('.planner-card-title').filter({ hasText: 'Smoke-test assignment' }).waitFor();
  smokeStatus = window.getByRole('group', { name: 'Update status for Smoke-test assignment' });
  if (await smokeStatus.getByRole('button', { name: /set smoke-test assignment status to graded/i }).getAttribute('aria-pressed') !== 'true') throw new Error('Four-box Planner status control did not select Graded.');
  await smokeStatus.getByRole('button', { name: /set smoke-test assignment status to started/i }).click();
  await window.getByRole('tab', { name: /graded planner items/i }).waitFor();
  await window.locator('.planner-card-title').filter({ hasText: 'Smoke-test assignment' }).waitFor({ state: 'detached' });
  await window.getByRole('tab', { name: /started planner items/i }).click();
  await window.getByRole('tab', { name: /started planner items/i }).waitFor();
  await window.locator('.planner-card-title').filter({ hasText: 'Smoke-test assignment' }).waitFor();
  await window.getByRole('tab', { name: /all planner items/i }).click();
  await assertNoHorizontalScroll(window, 'Planner list');
  await window.screenshot({ path: path.join(artifacts, '04-planner.png'), fullPage: true });
  await window.locator('.planner-card').filter({ hasText: 'Smoke-test assignment' }).locator('.planner-card-main').click();
  await window.getByRole('dialog', { name: /^Smoke-test assignment$/i }).waitFor();
  await assertNoHorizontalScroll(window, 'Planner detail dialog');
  await window.waitForTimeout(350);
  await window.screenshot({ path: path.join(artifacts, '04c-planner-detail.png'), fullPage: true });
  await window.getByRole('button', { name: 'Close' }).last().click();

  await window.getByRole('button', { name: 'Marks' }).click();
  await window.getByRole('heading', { name: 'Marks' }).waitFor();
  await window.getByRole('button', { name: /open marks guide/i }).click();
  await window.getByRole('dialog', { name: /using marks/i }).getByRole('heading', { name: /create a grade route/i }).waitFor();
  await window.keyboard.press('Escape');
  await window.getByRole('heading', { name: 'Official TARUMT results' }).waitFor();
  await window.getByText('3.5123').waitFor();
  await window.getByText('Projected GPA').waitFor();
  await window.locator('.grade-threshold-check').getByText('Cleared', { exact: true }).first().waitFor();
  const currentOfficialResult = window.locator('.official-current');
  await currentOfficialResult.getByText('TARUMT session 202605').waitFor();
  await currentOfficialResult.getByText(/18.0 semester credits · 85.0 total earned/i).waitFor();
  if ((await currentOfficialResult.textContent())?.includes('202901')) throw new Error('Opaque TARUMT term code should not be shown as a readable result status.');
  await currentOfficialResult.getByRole('button', { name: 'Rename' }).click();
  await currentOfficialResult.getByLabel('Semester name for 202605').fill('Final Semester');
  await currentOfficialResult.getByRole('button', { name: 'Save', exact: true }).click();
  await currentOfficialResult.getByRole('heading', { name: 'Final Semester' }).waitFor();
  await assertNoHorizontalScroll(window, 'Marks');
  await window.getByLabel('Total earned credits').fill('85');
  await window.getByLabel('Transferred credits').fill('39');
  await window.getByLabel('Other ungraded credits').fill('2');
  await window.getByText('44 graded credits').waitFor();
  await window.getByRole('button', { name: /save baseline/i }).click();
  await window.screenshot({ path: path.join(artifacts, '05-marks.png'), fullPage: true });
  await window.getByRole('button', { name: /add grade plan/i }).click();
  await window.getByRole('button', { name: /show saved courses/i }).click();
  const gradeCourseList = window.getByRole('listbox', { name: /saved courses/i });
  await gradeCourseList.waitFor();
  const firstGradeCourseOption = await gradeCourseList.getByRole('option').first().getAttribute('aria-label');
  if (!firstGradeCourseOption?.startsWith('BACS2063 ')) throw new Error(`Expected a pinned course first in grade picker, got ${firstGradeCourseOption}.`);
  await window.getByRole('option', { name: /BACS2173 Data Science/i }).click();
  if (await window.getByLabel('Course name').inputValue() !== 'Data Science') throw new Error('Grade course picker did not fill the selected course name.');
  if (await window.getByLabel('Component score', { exact: true }).inputValue() !== '') throw new Error('A new grade component should allow a pending score.');
  if (await window.getByLabel('Expected component score').inputValue() !== '') throw new Error('A new grade component should allow a pending expected score.');
  if (await window.getByLabel('Component maximum').inputValue() !== '') throw new Error('A new grade component should allow a pending maximum mark.');
  await window.getByText('Coursework breakdown').waitFor();
  await assertNoHorizontalScroll(window, 'Grade plan editor');
  await window.screenshot({ path: path.join(artifacts, '05a-grade-editor.png'), fullPage: true });
  await window.getByRole('button', { name: /save grade route/i }).click();
  await window.getByText('Data Science').waitFor();
  await window.getByRole('button', { name: /try a what-if mark/i }).waitFor();
  await window.locator('.grade-threshold-check').getByText('Waiting for marks', { exact: true }).last().waitFor();
  await window.screenshot({ path: path.join(artifacts, '06-grade-crud.png'), fullPage: true });

  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(940, 720));
  await window.waitForTimeout(250);
  await window.getByRole('button', { name: 'Courses' }).click();
  await window.getByRole('button', { name: /view full history/i }).click();
  await window.getByRole('heading', { name: /attendance history/i }).waitFor();
  const compactHistoryColumns = await window.locator('.history-receipt-list').evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(' ').length);
  if (compactHistoryColumns !== 2) throw new Error(`Expected two Paper Trail columns at minimum desktop width, got ${compactHistoryColumns}.`);
  await assertNoHorizontalScroll(window, 'Full Paper Trail at minimum window width');
  await window.getByRole('button', { name: /back to recent/i }).click();
  await window.getByRole('button', { name: 'Planner' }).click();
  for (const viewName of ['list', 'calendar', 'timetable', 'timeline']) {
    await window.getByRole('button', { name: viewName, exact: true }).click();
    await assertNoHorizontalScroll(window, `Planner ${viewName} at minimum window width`);
    if (viewName === 'timetable') {
      const clippedClassBlocks = await window.locator('.timetable-class').evaluateAll((blocks) => blocks.filter((block) => block.scrollHeight > block.clientHeight + 1).length);
      if (clippedClassBlocks) throw new Error(`${clippedClassBlocks} timetable class blocks clip their visible content.`);
    }
  }
  await window.getByRole('button', { name: 'list', exact: true }).click();
  await window.getByRole('button', { name: /add item/i }).click();
  await assertNoHorizontalScroll(window, 'Planner editor at minimum window width');
  await window.getByRole('button', { name: /choose from semester calendar/i }).click();
  await window.getByRole('dialog', { name: /choose deadline from academic calendar/i }).waitFor();
  await assertNoHorizontalScroll(window, 'Semester map at minimum window width');
  await assertSemesterMapFits(window, 'Semester map at minimum window width');
  await window.screenshot({ path: path.join(artifacts, '07-minimum-width-semester-map.png') });
  await window.getByRole('dialog', { name: /choose deadline from academic calendar/i }).getByRole('button', { name: 'Close' }).click();
  await window.locator('.editor-dialog.wide').getByRole('button', { name: 'Close' }).click();

  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await window.waitForTimeout(150);
  const hiddenLifecycle = await electronApp.evaluate(({ BrowserWindow }) => ({
    count: BrowserWindow.getAllWindows().length,
    visible: BrowserWindow.getAllWindows()[0]?.isVisible() ?? false,
  }));
  if (hiddenLifecycle.count !== 1 || hiddenLifecycle.visible) throw new Error(`Closing the main window should hide it without quitting: ${JSON.stringify(hiddenLifecycle)}.`);
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.show());
  await window.waitForTimeout(100);

  console.log('Electron smoke flow passed with no horizontal scrolling and verified hide-on-close background lifecycle: welcome → dashboard → attendance → calendar → timetable → Planner views/dialogs → Marks → minimum-width audit.');
} finally {
  await electronApp.close();
}
