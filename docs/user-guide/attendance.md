# Attendance and monitoring

Courses is Tendo's attendance-first workspace. It combines attendance submission,
the next scheduled class, per-course monitoring, successful receipts, and the local
course roster.

![Courses demo workspace](../assets/tendo-courses.png)

## Submit attendance

1. Open **Courses**.
2. Select **Take attendance**.
3. Confirm the active account and class.
4. Enter the six-digit code supplied for the class.
5. Submit and wait for the processed TARUMT response.

Tendo stores only successful attendance codes. The code remains hidden in Paper
Trail until **Reveal code** is selected. A successful submission immediately updates
the receipt history and re-correlates matching session data so other attendance views
can reflect the result.

## Daily punch count

When the daily count is available, Courses shows how many
attendance punches TARUMT has recorded today. This includes punches made
outside Tendo, which do not create a Tendo Paper Trail receipt. The count is
hidden if that optional request fails, the saved dashboard is offline, or its
last successful update was on a previous Malaysia calendar day.

> [!CAUTION]
> A network timeout does not prove that an upstream attendance action failed. Tendo
> does not blindly repeat an attendance submission because the first request may have succeeded.

## Campus network indicator

**Network unchecked** is normal. Detection starts off, including after an
upgrade. Attendance can be submitted regardless of this indicator.

In **General settings → Campus network**, select **Detect campus network**.
Choose **Keep off** to cancel. **Enable detection** permits status requests
on dashboard refresh for this Profile on this device. Uncheck it to stop
future checks. A failed check cannot establish your location.

The check sends your TARUMT session token without verifying the server
certificate and may retry via a network-supplied address. An impersonating
server could capture the token. See [Security](../../SECURITY.md#campus-network-detection).

## Schedule Desk

Schedule Desk shows the next synchronized class and a live countdown. During an
active class it shows the time remaining. Its state changes from waiting when a
successful Tendo receipt or correlated upstream-present record is available.

Tendo refreshes the selected account's dashboard and timetable when opened, on an
explicit refresh, and every 60 minutes while the background process is running.

## Course punchcards

Each course card combines:

- explicit attended, absent, scheduled, and not-counted/cancelled session punches;
- contact hours attended, missed, and remaining;
- current attendance percentage;
- remaining absence room before crossing the 80% threshold; and
- equivalent lecture, tutorial, and practical counts based on observed durations.

Only an explicit TARUMT absent record is shown as missed. An ended timetable session
that disappears from refreshed attendance detail is treated as neutral/not counted,
not automatically as an absence.

Select an individual punch hole to view its week, date, time range, class type,
venue, lecturer, duration, source, and TARUMT status details. Exceptional local
status adjustments are available only from the individual session details.

## Paper Trail

The Courses preview shows the four newest successful Tendo receipts. **View full
history** opens the account's complete local receipt history with:

- newest-first ordering;
- optional start and end date pickers;
- All, Lecture, Tutorial, and Practical filters;
- two receipts per row when space permits; and
- cursor-based **Load 20 more** pagination.

Receipts created before class correlation was available may contain less detail.
Attendance taken outside Tendo cannot expose its original attendance code through
the TARUMT record.

## Manual sessions

Use **Manual session** only when a class is missing from the synchronized timetable.
A manual session is stored in Tendo and does not alter TARUMT. It participates in
the local timetable and attendance reminder schedule and remains distinguishable
from an upstream session.

## My courses

The enrolment desk combines courses observed from TARUMT with local-only courses,
such as an FYP course that does not appear in attendance endpoints. Pin courses for
the current semester; other courses remain in a compact, scrollable archive.

Course records supply reusable course-code choices to Planner and Marks.
