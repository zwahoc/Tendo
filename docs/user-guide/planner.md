# Planner

Planner stores academic work locally for the active account. It supports assignments,
midterms, practical tests, presentations, FYP work, final examinations, and special activities.

![Planner demo workspace](../assets/tendo-planner.png)

## Create an item

Select **Add item** and complete the guided form sections:

1. **Item:** type, title, and course code.
2. **Schedule:** required date and optional time.
3. **Planning:** optional priority and workflow status.
4. **Context:** optional notes, reference link, submission URL, and attachments.

The course picker ranks courses pinned for the current semester first. It accepts
an existing course or a new course code. New codes become available to future local choices.

Use the semester date map to inspect academic weeks, timetable classes, and existing
deadlines before choosing a due date.

## Workflow status

Every item moves through four states:

1. Planned
2. Started
3. Submitted
4. Graded

The four Punchcard boxes update status immediately. Moving an item to Submitted or
Graded automatically removes it from the Deadline Desk. Submitted and Graded items remain
available and can be returned to an earlier state. They do not disappear unless the
current filter excludes them.

List and Timeline provide All, Planned, Started, Submitted, and Graded filters with
live counts. **All** is the active-work list: it includes Planned and Started only.
Submitted and Graded records remain available through their dedicated filters. Calendar and Timetable intentionally show the complete relevant schedule.

## Deadline Desk

With no pins, the desk shows the closest active deadline, including overdue work.
Pin up to three Planned/Started items to choose what the desk cycles through.
A fourth pin removes the oldest pin. Pins do not reorder List or Timeline;
Submitted/Graded status removes the pin automatically.

## Views

### List

Groups items for scanning and exposes their deadline, course, type, priority consequence,
and workflow state. Select the card body to open its details. Edit and Remove remain
inside the details dialog rather than competing with the scanning surface.

### Calendar

Combines Planner deadlines and timetable sessions in a month grid. Class colors distinguish
lecture, tutorial, practical, and other sessions. Items within a day are ordered by time.

### Timetable

Displays the selected week as a duration-aware time grid. Select a class to inspect its
course, venue, lecturer, type, and time.

### Timeline

Groups deadlines by exact due date along a semester runway. Gap labels indicate the time
between deadline groups and help reveal crowded periods.

## Details, editing, and removal

Select a Planner card to open a structured details dialog containing its deadline,
status, notes, resources, and attachments. **Edit item** opens the editor. **Remove item**
opens a Punchcard confirmation before deleting the local record.

## Attachments

Attachments store local file paths; Tendo does not copy the files into its database.
Selecting an attachment in item details asks the operating system to open the original file with its
default application. If the file was moved, renamed, deleted, or is no longer readable,
Tendo reports the problem without removing the Planner item.

Remove an attachment from the editor to unlink it; this never deletes the file.
With Cloud enabled, paths and source Device labels synchronize, not file bytes.
Another device displays the reference as unavailable even if a similar path exists
there. Demo attachments do not point to real files.

## Deadline reminders

Create and edit forms include a Notifications section. Add or remove reminder
rows, choose minutes, hours, days, or weeks before the due time, and select a
clock time for day or week reminders. Existing items without saved rules keep
the previous one-week, three-day, one-day, and one-hour schedule. Date-only
items are treated as due at 11:59 pm Malaysia time. Submitted and Graded items
stop remaining reminders. Official exams appear in Timetable, Calendar and
Timeline as read-only TARUMT events, with their own alert bell.

Each Planner item can add optional text to its notifications. Keep it short;
the text may appear on the device lock screen and synchronizes with the item.

## Track an official exam

Open an official exam and select **Create linked Planner item**, or link a
same-course Final Exam item already in Planner. Tendo does not link exams by
guessing.

When exactly one same-course manual Final Exam item exists, tracking selects it
instead of creating a duplicate. If an earlier generated linked item and a
manual item both exist, **Merge items** keeps the manual item's identity and
personal fields, transfers the official link, then removes the generated item.

The linked item uses TARUMT's date, time, course and official logistics. These
fields appear in a permanent read-only block above personal notes. The user can
still edit the item title, progress, priority, personal notes, attachments,
Deadline Desk pin and Planner reminder rules. Later venue, seating, Index No or
schedule changes update the official block without rewriting personal notes.

Planner and exam reminders remain independent. If both are scheduled for the
same minute, Tendo shows one combined notification. Other reminder times stay
separate.

See [Notifications](./notifications.md) for application-lifecycle and permission behavior.
