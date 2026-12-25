import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type GuidePage = 'courses' | 'planner' | 'marks' | 'settings';

interface GuideSlide {
  eyebrow: string;
  title: string;
  description: string;
  notes: string[];
  visual: string;
}

const guides: Record<GuidePage, { title: string; slides: GuideSlide[] }> = {
  courses: {
    title: 'Using Courses',
    slides: [
      { eyebrow: 'Start here', title: 'Take attendance', description: 'Enter the six-digit code from your class. Tendo sends it using the active account and records a successful punch locally.', notes: ['Check the active account first', 'The response identifies the class'], visual: 'punch' },
      { eyebrow: 'Attendance desk', title: 'Read your course punchcards', description: 'Each course card combines the official TARUMT attendance record with your remaining absence room.', notes: ['Green is safely above 80%', 'Red means attention is needed'], visual: 'cards' },
      { eyebrow: 'Session map', title: 'Understand the punch holes', description: 'Every hole represents a class session. Filled, missed, on-leave, upcoming, and cancelled sessions have different treatments.', notes: ['Cancelled classes are not absences', 'Select a hole for details'], visual: 'holes' },
      { eyebrow: 'Allowance', title: 'Know your absence room', description: 'The allowance shows how many hours remain before the course reaches the 80% attendance threshold.', notes: ['Class counts are equivalent alternatives', 'Hours determine the percentage'], visual: 'allowance' },
      { eyebrow: 'Details', title: 'Inspect a session', description: 'Open a punch hole to see its date, time, class type, venue, lecturer, and attendance status when the API provides them.', notes: ['L = lecture · T = tutorial · P = practical'], visual: 'session' },
      { eyebrow: 'Paper Trail', title: 'Review successful punches', description: 'Paper Trail keeps the successful attendance codes entered through Tendo, with the exact class date, time, and type.', notes: ['Newest records appear first', 'Use filters in full history'], visual: 'trail' },
      { eyebrow: 'Enrolment desk', title: 'Fill gaps in course data', description: 'Pin current courses and manually add a course when TARUMT does not expose it, such as an FYP without attendance sessions.', notes: ['Pinned courses appear first in pickers', 'Archived courses stay expandable'], visual: 'enrolment' },
    ],
  },
  planner: {
    title: 'Using Planner',
    slides: [
      { eyebrow: 'Deadline desk', title: 'See what needs attention next', description: 'With no pins, the live desk counts down to the closest planned or started deadline, including overdue work. Pin tasks to choose exactly what appears there.', notes: ['Date-only items count down to 11:59 pm', 'The counter switches between pinned tasks'], visual: 'views' },
      { eyebrow: 'Plan the work', title: 'Create a planner item', description: 'Add the deadline, optional time, course, priority, notes, links, and attachments. Only the title, type, and date are essential.', notes: ['Pinned courses are listed first', 'No priority is available'], visual: 'item' },
      { eyebrow: 'Semester map', title: 'Choose a deadline visually', description: 'Open the date picker to see semester weeks, timetable sessions, and existing deadlines before choosing a day.', notes: ['Select any day to use it', 'Nothing scrolls sideways'], visual: 'calendar' },
      { eyebrow: 'Workflow', title: 'Move and pin important work', description: 'Update an item directly from its card: Planned, Started, Submitted, then Graded. The All filter keeps only active work visible; completed stages stay in their own filters.', notes: ['Pin up to three items into the Deadline Desk', 'A fourth pin replaces the oldest'], visual: 'status' },
      { eyebrow: 'Calendar + timetable', title: 'Read the academic schedule', description: 'Planner deadlines and classes share the calendar. Class colors distinguish lectures, tutorials, and practicals.', notes: ['Items are ordered by time', 'Open a day for its full agenda'], visual: 'schedule' },
      { eyebrow: 'Runway', title: 'See deadline pressure', description: 'Timeline groups work by due date and shows the number of days between deadlines, making busy stretches easier to spot.', notes: ['Overdue and today use stronger markers', 'Reminders run while Tendo is open'], visual: 'timeline' },
    ],
  },
  marks: {
    title: 'Using Marks',
    slides: [
      { eyebrow: 'Local grade planner', title: 'Create a grade route', description: 'Choose a course, enter its credit hours, target, coursework weight, and final-exam weight. This calculator is separate from enrolment.', notes: ['A currently starts at 80%', 'A 0% final means full coursework'], visual: 'route' },
      { eyebrow: 'Coursework', title: 'Build the assessment mix', description: 'Add midterms, assignments, presentations, tests, or other components and give each its share of coursework.', notes: ['Coursework component weights should total 100%'], visual: 'components' },
      { eyebrow: 'Actual + expected', title: 'Plan before marks arrive', description: 'Leave actual scores blank until results arrive. Add an expected score to keep a useful projection in the meantime.', notes: ['Expected values never replace actual marks'], visual: 'expected' },
      { eyebrow: 'Route to A', title: 'See the final mark needed', description: 'Once coursework marks exist, Tendo calculates what the final exam must contribute to reach your target.', notes: ['Coursework needs 50%; finals need 40%', 'Pending inputs do not show fake numbers'], visual: 'target' },
      { eyebrow: 'Projection', title: 'Try what-if marks and GPA', description: 'Move the expected final mark to test outcomes. Course credit hours turn projected grades into a projected semester GPA.', notes: ['Manual grade points are optional overrides'], visual: 'whatif' },
      { eyebrow: 'Academic record', title: 'Set the CGPA baseline', description: 'Transferred and pass/fail credits count toward progress but not the CGPA divisor. Official TARUMT result history remains at the bottom.', notes: ['Name result terms in your own words', 'Sync when you want fresh official results'], visual: 'results' },
    ],
  },
  settings: {
    title: 'Profiles and Cloud',
    slides: [
      { eyebrow: 'Profiles', title: 'Keep each student separate', description: 'Every TARUMT Profile keeps its own login, attendance records, Planner work, grade plans, and notification state.', notes: ['Switch Profiles from the header', 'Labels are private to this device and workspace'], visual: 'settings-profiles' },
      { eyebrow: 'Device identity', title: 'Use the identity TARUMT expects', description: 'TARUMT may associate API activity with the saved device ID and model. Incorrect values may make official intranet activity look unusual or trigger additional checks.', notes: ['Do not copy another person’s identity without authorization', 'Contact the Tendo developer for help obtaining the correct device identity'], visual: 'settings-device' },
      { eyebrow: 'Private server', title: 'Connect your own Supabase project', description: 'Tendo Cloud uses the Project URL and publishable key from a Supabase project controlled by you or your trusted server operator.', notes: ['Never enter a secret or service-role key', 'Local-only use remains available'], visual: 'settings-cloud' },
      { eyebrow: 'Cloud account', title: 'Restore Profiles on another device', description: 'A Tendo Cloud account synchronizes academic records and imports Profile identities. TARUMT passwords still stay local and must be entered once on each device.', notes: ['Attachment files remain on their source device', 'Cloud and TARUMT passwords are separate'], visual: 'settings-restore' },
      { eyebrow: 'Synchronization', title: 'Pause, resume, and review', description: 'The header Cloud button pauses or resumes synchronization directly. When two devices change the same field, its numbered badge opens the decision review.', notes: ['Resume immediately checks Cloud', 'Unrelated records continue syncing during a conflict'], visual: 'settings-sync' },
      { eyebrow: 'Data controls', title: 'Know what each reset removes', description: 'Reset this device erases only its Local Replica. Erase Cloud workspace removes the shared workspace and makes every connected device reset when it reconnects.', notes: ['Both actions require typed confirmation', 'External attachment files are never deleted'], visual: 'settings-reset' },
    ],
  },
};

function GuideVisual({ kind }: { kind: string }) {
  if (kind === 'punch') return <div className="guide-demo guide-punch"><span>ATTENDANCE CODE</span><strong>3 8 1 4 0 6</strong><i>READY TO PUNCH</i></div>;
  if (kind === 'cards') return <div className="guide-demo guide-card-stack"><article><b>BMSE3153</b><strong>93.75%</strong><span>9.2h room left</span></article><article><b>BMIT3273</b><strong>82.5%</strong><span>watch this course</span></article></div>;
  if (kind === 'holes') return <div className="guide-demo guide-holes">{['present','present','missed','present','leave','upcoming','cancelled','upcoming'].map((state, index) => <span className={state} key={`${state}-${index}`}><i /></span>)}</div>;
  if (kind === 'allowance') return <div className="guide-demo guide-allowance"><span>ABSENCE ROOM LEFT</span><strong>9.2h</strong><div><b>4 lectures</b><b>9 tutorials</b></div></div>;
  if (kind === 'session') return <div className="guide-demo guide-session"><i>P</i><div><b>BMSE3153</b><strong>Monday · 2:00–3:00 pm</strong><span>D203F · Present</span></div></div>;
  if (kind === 'trail') return <div className="guide-demo guide-trail"><article><i>L</i><div><b>BMSE3003</b><span>8 Aug · 10:00 am</span></div><strong>381406</strong></article><article><i>P</i><div><b>BMSE3153</b><span>6 Aug · 2:00 pm</span></div><strong>742190</strong></article></div>;
  if (kind === 'enrolment') return <div className="guide-demo guide-enrolment"><article><i>◆</i><b>BMCS3404</b><span>Project I</span></article><article><i>◇</i><b>BMSE2013</b><span>Past course</span></article></div>;
  if (kind === 'views') return <div className="guide-demo guide-views">{['List','Calendar','Timetable','Timeline'].map((label, index) => <span className={index === 0 ? 'active' : ''} key={label}><i>{['☷','▦','▥','⌁'][index]}</i>{label}</span>)}</div>;
  if (kind === 'item') return <div className="guide-demo guide-item"><i>ASSIGNMENT</i><strong>Project proposal</strong><span>BMCS3404 · Fri 14 Aug</span><b>PLANNED</b></div>;
  if (kind === 'calendar') return <div className="guide-demo guide-calendar"><header><b>August 2026</b><span>Week 7–12</span></header><div>{Array.from({ length: 14 }, (_, index) => <i className={index === 9 ? 'selected' : index === 5 || index === 11 ? 'has-item' : ''} key={index}>{index + 3}</i>)}</div></div>;
  if (kind === 'status') return <div className="guide-demo guide-status">{['Planned','Started','Submitted','Graded'].map((label, index) => <span className={index === 1 ? 'active' : ''} key={label}>{index + 1}<b>{label}</b></span>)}</div>;
  if (kind === 'schedule') return <div className="guide-demo guide-schedule"><span className="lecture">L · BMSE3003</span><span className="tutorial">T · BMSE3153</span><span className="practical">P · BMIT3273</span><i>＋2 deadlines</i></div>;
  if (kind === 'timeline') return <div className="guide-demo guide-timeline"><span><i /><b>24 JUL</b><small>Proposal</small></span><em>19 days</em><span><i /><b>12 AUG</b><small>Midterm</small></span></div>;
  if (kind === 'route') return <div className="guide-demo guide-route"><span><i>COURSEWORK</i><b>50%</b></span><strong>＋</strong><span><i>FINAL</i><b>50%</b></span><em>→ A</em></div>;
  if (kind === 'components') return <div className="guide-demo guide-components"><span><b>Midterm</b><i>20%</i></span><span><b>Assignment</b><i>64%</i></span><span><b>Presentation</b><i>16%</i></span><strong>100% coursework</strong></div>;
  if (kind === 'expected') return <div className="guide-demo guide-expected"><article><span>ACTUAL</span><strong>—</strong></article><i>or</i><article><span>EXPECTED</span><strong>76</strong></article></div>;
  if (kind === 'target') return <div className="guide-demo guide-target"><span>FINAL NEEDED FOR 80%</span><strong>72.5%</strong><i>ON ROUTE</i></div>;
  if (kind === 'whatif') return <div className="guide-demo guide-whatif"><header><span>What-if final</span><b>78%</b></header><input aria-label="Example what-if mark" type="range" min="0" max="100" value="78" readOnly /><footer><span>Projected GPA</span><strong>3.79</strong></footer></div>;
  if (kind === 'settings-profiles') return <div className="guide-demo guide-settings-cards"><article><i>P</i><span><b>Primary Profile</b><small>Student ID hidden</small></span></article><article><i>S</i><span><b>Study Profile</b><small>Student ID hidden</small></span></article></div>;
  if (kind === 'settings-device') return <div className="guide-demo guide-settings-device"><span>DEVICE ID</span><strong>•••• 8F2A</strong><span>DEVICE MODEL</span><strong>MacBook Air</strong><i>TARUMT identity</i></div>;
  if (kind === 'settings-cloud') return <div className="guide-demo guide-settings-cloud"><i>1</i><span><b>Supabase project</b><small>PostgreSQL database ready</small></span><strong>✓</strong></div>;
  if (kind === 'settings-restore') return <div className="guide-demo guide-settings-route"><span>Mac</span><i>↔</i><strong>Tendo Cloud</strong><i>↔</i><span>Windows</span></div>;
  if (kind === 'settings-sync') return <div className="guide-demo guide-settings-sync"><span className="active">Cloud sync active</span><span>2 decisions</span><i>Review</i></div>;
  if (kind === 'settings-reset') return <div className="guide-demo guide-settings-reset"><article><b>Reset this device</b><small>Cloud stays intact</small></article><article><b>Erase Cloud workspace</b><small>All replicas reset</small></article></div>;
  return <div className="guide-demo guide-results"><div><span>CGPA DIVISOR</span><strong>44 graded credits</strong><small>39 transferred + 2 ungraded excluded</small></div><i>3.7947</i></div>;
}

export function PageGuide({ page, plain = false }: { page: GuidePage; plain?: boolean }) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const guide = guides[page];
  const slide = guide.slides[index];

  function close() {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function show(next: number) {
    setIndex(Math.max(0, Math.min(guide.slides.length - 1, next)));
  }

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
      if (event.key === 'ArrowLeft') show(index - 1);
      if (event.key === 'ArrowRight') index === guide.slides.length - 1 ? close() : show(index + 1);
      if (event.key !== 'Tab') return;
      const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, index, guide.slides.length]);

  return <>
    <button ref={triggerRef} className={`page-guide-button${plain ? ' is-plain' : ''}`} type="button" aria-label={`Open ${page} guide`} onClick={() => { setIndex(0); setOpen(true); }}>?</button>
    {open && createPortal(<div className="dialog-backdrop guide-backdrop" data-dialog-focus-portal onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <section ref={dialogRef} className="page-guide-dialog" role="dialog" aria-modal="true" aria-labelledby={`${page}-guide-title`} tabIndex={-1}>
        <button className="dialog-close" type="button" onClick={close} aria-label="Close">×</button>
        <div className="guide-punch-rail" aria-hidden="true">{guide.slides.map((_, hole) => <i className={hole === index ? 'active' : ''} key={hole} />)}</div>
        <header className="guide-header"><div><span className="eyebrow">Punchcard handbook</span><h2 id={`${page}-guide-title`}>{guide.title}</h2></div><strong>{index + 1} of {guide.slides.length}</strong></header>
        <div className="guide-slide" key={`${page}-${index}`}>
          <div className="guide-stage"><GuideVisual kind={slide.visual} /></div>
          <div className="guide-copy"><span className="eyebrow">{slide.eyebrow}</span><h3>{slide.title}</h3><p>{slide.description}</p><ul>{slide.notes.map((note) => <li key={note}>{note}</li>)}</ul></div>
        </div>
        <footer className="guide-footer">
          <button type="button" className="guide-nav-button" onClick={() => show(index - 1)} disabled={index === 0} aria-label="Previous guide page">←</button>
          <div className="guide-pagination" aria-label="Guide pages">{guide.slides.map((item, pageIndex) => <button type="button" className={pageIndex === index ? 'active' : ''} aria-current={pageIndex === index ? 'step' : undefined} aria-label={`Go to guide page ${pageIndex + 1}: ${item.title}`} onClick={() => show(pageIndex)} key={item.title} />)}</div>
          <button type="button" className={`guide-nav-button${index === guide.slides.length - 1 ? ' done' : ''}`} onClick={() => index === guide.slides.length - 1 ? close() : show(index + 1)} aria-label={index === guide.slides.length - 1 ? 'Finish guide' : 'Next guide page'}>{index === guide.slides.length - 1 ? 'Done' : '→'}</button>
        </footer>
      </section>
    </div>, document.body)}
  </>;
}
