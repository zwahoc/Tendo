# Notifications

Tendo uses native macOS or Windows notifications for attendance and academic deadlines.
Notifications are generated only for the account currently selected in Tendo.

## Keep Tendo running

Closing the main window hides it and leaves Tendo in the system tray. Background reminders
continue until Tendo is explicitly quit through the tray menu or `Command-Q`/`Control-Q`.

The configured Mac app can start in the background when you sign in.
The Windows installer offers an optional start-at-sign-in task.
If Tendo is closed, launch it before relying on reminders.

## Attendance timing

For eligible TARUMT and manually created sessions, the default checks are five
minutes before class end and at class end. General Settings, or the bell beside
Course punchcards, lets you change the times or turn the alerts off. Attendance
rate alerts can notify near 80%, below 80%, in a custom percentage range, or
when the course returns above 85%.

A successful local receipt or correlated upstream-present record prevents later missing-attendance
notifications for that session. Course threshold notifications are transition-based and do not
repeat on every background check.

When a reminder becomes due, Tendo briefly refreshes the selected account's attendance state before
showing it. This lets attendance taken through another client suppress a stale reminder. Verification
is throttled while the reminder window remains open; a failed refresh falls back to the last local state.

## Planner timing

Each Planned or Started item has its own reminder rows in the create/edit form.
Existing items without saved rules keep the one-week, three-day, one-day, and
one-hour defaults. The Official exam timetable has separate device-local
reminders and release/change alerts.

Planner items may include up to 200 characters of extra notification text.
This text synchronizes with the item and may be visible on the device lock
screen. For a linked official exam, Planner and exam reminders scheduled for
the same minute appear as one combined notification; other times remain
separate.

Submitted and Graded items stop remaining notifications. Date-only work uses
11:59 pm Malaysia time, not the computer's current timezone.

Cloud Pause does not pause native reminders. Cloud sync and the selected-Profile
reminder scheduler are separate jobs.

## Test notifications

Open the Tendo tray item and choose **Send Test Notification**. If the operating system refuses
delivery, Tendo offers a route to its notification settings.

The first packaged notification establishes Tendo's native notification identity. Windows uses the
Tendo Squirrel application identity; macOS uses the signed application bundle identity.

## Notification clicks

- A five-minute attendance reminder opens attendance entry with class context.
- A class-end reminder opens the relevant course/session details.
- A threshold reminder focuses the relevant course.
- A deadline reminder opens the exact Planner item.

Clicking a notification never submits attendance or changes Planner status automatically.

## Timetable refresh

While running, Tendo refreshes the selected account's timetable every 60 minutes. Future attendance
checks use the updated local session times after a successful refresh. There is no extra pre-class request.

## Sleep and missed reminders

The operating system may suspend Tendo while the computer sleeps. After wake, Tendo shows only still-relevant recent
reminders: an attendance reminder while its class remains in progress or a deadline occurrence
missed by less than one hour. It does not display a backlog of old reminders.
