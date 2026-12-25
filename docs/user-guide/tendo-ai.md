# Tendo AI

Tendo AI is an academic personal assistant available from Courses, Planner,
and Marks. It can explain your records, prepare study plans, summarize notices,
save requested follow-ups, and prepare supported changes for review. It does
not submit attendance or change official TARUMT results.

## What leaves your device

When you use AI, Tendo sends prompts, relevant chat excerpts, preferences and
selected academic context to Google's hosted models. Context may include
Planner notes, attendance, grades, exams and events from connected calendars.
An enabled scheduled brief can also send context. Files you submit for AI
analysis, including PDFs and screenshots, can be sent in full. Remove other
people's details first. A normal Planner attachment is separate from AI intake.

Your saved chat history stays on this device. Optional Cloud sync can share
preferences, briefs and follow-ups with your other devices. Read the
[security policy](../../SECURITY.md) before connecting services.

## Set up Gemini

Open General settings and find **Tendo AI**. Paste your own Google AI Studio
API key, press **Save key**, then **Check connection**. One encrypted key
serves every Profile on this device; records and chats stay Profile-specific.
Enter the key separately on another device. Never put it in a chat or a shared
repository.

Tendo uses the configured hosted Gemini models and labels each answer with
the model that produced it. You can optionally enable **Use Gemma when free
Gemini requests run out**. That fallback only explains supplied facts; it
cannot create an Apply preview or save a change. If the available context
cannot cover the question, ask about a narrower course, item, or date range.
Without an available model, the PA reports the error. Ordinary Tendo features
and saved reminder delivery continue to work.

Tendo does not configure billing or buy extra quota for you. Your Google
project's plan and API settings remain your responsibility.

## Connect Google Calendar, optionally

Each Profile can connect its own Google account. You supply a Google Cloud
project with the Calendar API enabled and a Desktop OAuth client JSON.
Set up a consent screen and, if your project is in testing, add your
Google account as a test user. Keep the downloaded JSON private.
Tendo requests permission to list calendars and read and edit events.
Connect only calendars whose content you can share with your chosen AI provider.

In General settings, press **Choose client JSON and connect**, select the
downloaded JSON, and sign in through your browser. Return to Tendo to check
the connection, choose calendars, and save the selection. Tendo never asks
for your Google password. The event read/write permission is granted together,
but Tendo only performs supported Calendar writes after your Apply click.

A second device needs its own local Google sign-in. Cloud can preselect the
same calendars; it does not transfer your Google tokens. Disconnecting Calendar
clears this device's connection and cache, not your events in Google or another
device's connection.

Tendo checks the selected Profile's saved Google authorization at startup,
on returning to the window, after wake, and on Profile changes. Healthy checks
are reused for five minutes. If access expired or was revoked, a
**Reconnect Google Calendar** modal offers one button that launches Google
sign-in using the saved client. No settings visit, manual disconnect, or JSON
reimport is needed for normal expiry. **Later** leaves a warning and a
reconnect action in the app and AI panel without repeated popups in that app
session. **Cancel sign-in** keeps the previous configuration intact.

After sign-in, matching calendar choices are restored and events refreshed.
If the available calendars or known Google account identity changed, choose
calendars in the same modal before proceeding. Offline and rate-limited
connections show Retry rather than wrongly asking for a new sign-in. A broken
OAuth client is a setup problem and may still require updated client JSON.
Reconnection never automatically applies an old Calendar proposal.

Ordinary briefs and catch-ups are academic. Personal calendars may contain
academic commitments, so their relevant events can appear too. Ask
"Brief me on the next seven days, including personal events" to include
non-academic events. Scheduling considers personal appointments, but a
reminder such as a subscription cancellation is not automatically a busy slot.
A genuinely uncertain event may prompt a question about whether it occupies
your time. Calendar-dependent answers require a fresh check; if Google is
unavailable, Tendo reports that and may answer the independently useful Tendo
portion without using old Calendar events.

## Chat, review, and correct

Opening the panel resumes the selected chat. Changing pages updates the page
hint without replacing the conversation. Use the chat list and explicit
New chat control to organize conversations. Deleting a chat removes its
messages and chat-derived memory, not already saved Planner or Calendar work.

New chat stays an unsaved draft until you send its first request. Gemini names
the conversation from that request in the background; a naming failure does
not stop the answer. The list shows the title, latest user request, and a date
such as Oct 1. Hover or focus a row to reveal its three-dot menu with Rename
chat and Delete chat.

Double-click the conversation title beneath the assistant name to rename that
chat. The sparkle button suggests a name using up to the latest ten
prompt-and-reply exchanges. It fills the field only; edit it if needed, then
Save. Cancel leaves the previous title intact. Double-click the assistant
name itself to rename the selected Profile's PA with no Gemini call. This
works from the conversation, chat list, and inbox. "Chats on this device" is
a plain view label and has no click action. Keyboard users can focus the
editable name and press Enter or F2 instead of double-clicking.

Your message appears immediately. The PA can request more records in several
rounds before answering. A second message is blocked while the current one is
being processed. **Stop** cancels a read/generation turn; no partial assistant
answer is saved. **Retry** retries that message without adding a duplicate.

Supported edits produce an exact review under their originating reply. A
five-second countdown opens the review; click it to open immediately. Opening
a review never applies it. Reply in chat to correct a draft, or press Apply
when it is right. A valid correction supersedes the old draft; an unclear or
invalid correction leaves it pending. Destructive supported actions also
require the displayed typed confirmation.

During Apply, the dialog closes and the chat reports actual saving steps.
Tendo records the outcome before asking Gemini to explain it. A combined
Planner/Calendar save reports each part separately; Calendar failure does not
undo or repeat a completed Planner save. If Google did not confirm an attempt,
the PA must not claim that the event was unchanged. Discarded and superseded
previews are recorded for later conversation context.

The compact **Sources** row opens cited records and the facts used by that
answer. Rechecking an old source can show that it changed or was removed; its
original snapshot stays available.

## Find study time through chat

Ask "Find a one-hour study slot for my Blockchain Finals tomorrow after 2 PM."
The item must be unfinished with a future deadline. Tendo returns up to three
alternatives before that deadline within the next fourteen days, considering
known classes, exams, Planner study sessions, and freshly checked selected
Calendar commitments. It reports when Calendar is not connected and only
Tendo records were considered. A failed Calendar refresh stops the finder.

These alternatives are not saved sessions and can overlap each other. Reply
"Add option 2 to my Google Calendar" to request an exact reviewed creation.
Nothing changes until Apply. Ordinary Calendar create/move requests also use
chat, for example "Move my study event tomorrow to 8:30 PM for one hour."
The old study-time and Calendar form shortcuts have been removed. Uncertain
Calendar commitments can still ask whether they occupy time; answering can
resume the request and open its normal review.

Saved Profile preferences now reach action interpretation and drafting as
well as answers. "Before noon this time" can override a saved afternoon
preference without changing it. Ask explicitly to remember a new preference
if you want a lasting change. If an older reference cannot be identified,
the assistant should ask for clarification.

## Multi-day plans and recurring events

Ask for a finite date range, number and length of sessions, and destinations.
For example: "Plan two one-hour LeetCode sessions each day through November 1,
after 2 PM, avoiding dinner from 6 to 7 PM. Use flexible times, save in Planner
and my selected Google Calendar." This does not require a linked Final Exam.

For fixed repeating times, say so explicitly. Tendo can create true Google
recurring series with daily, weekly, same-date monthly, or same-date yearly
patterns. For an ambiguous request, Gemini asks whether you want recurring
events or flexible independent sessions. Missing dates, destinations, or
important meal constraints are clarified in chat. There is no arbitrary
total session/day-range cap; Tendo reads and processes the requested finite
range in manageable chunks. Failed or incomplete reads never become a
silently truncated plan. More complex ordinal repeat patterns need clarification
instead of substitution; overnight session windows are not silently invented.
Inviting guests, all-day recurring creation, and editing an existing series
are not handled by this personal-session planning tool.

Review lists the exact sessions by day with pagination. Flexible sessions can
be excluded individually. Recurring series keep their exact pattern; change
that pattern through chat rather than unchecking individual occurrences.
A valid pending correction replaces the old preview. If sessions cannot fit,
Tendo asks you to choose different constraints before preparing a review.

Apply approves the selected plan once and starts the local queue. Progress
shows saved Planner sessions and confirmed Google events/series. Pause stops
further work, though an in-flight write may finish. Retry rechecks current
records and stable IDs, skipping completed work. Cancel remaining work does
not undo anything already saved. A restart leaves interrupted work paused
until you choose Retry; it never silently repeats an approval.

Planner creation precedes its optional Google copies. Partial failure is
recorded and explained in chat. The queue stays on its originating device;
saved Planner sessions and their group/event identities sync normally. That
link is not proof that Google creation finished. Other devices do not replay
the approval. Update both devices before testing the grouped sessions.
Live Gemini/Google and physical cross-device acceptance remain pending.

## Delete Google Calendar events

Ask to delete an event by title and date. For a recurring event, specify only
that occurrence, that occurrence and all following occurrences, or the whole
series. If the target or scope is unclear, the assistant asks in chat before
preparing an Apply review. If guests are invited, it also asks whether Google
should notify them. Clear choices do not need to be asked again.

The review shows the selected event, calendar, exact deletion scope, original
starting occurrence for future-only deletion, and guest notification choice.
Opening Review or answering a clarification never deletes anything. Press
**Apply deletion** only after checking those details. Removing an event from
Google does not automatically remove anything from Planner.

For "remove this session from both Planner and Google Calendar", one combined
review shows both targets. Google deletion is confirmed first; if it fails or
cannot be confirmed, Planner remains unchanged. Existing typed confirmation
for Planner removal remains required. If Google succeeds but Planner fails,
retry only the local part. This is not an all-or-nothing transaction.

Targets are checked again before execution. Changed events, permissions, or
recurring exceptions require a fresh review. A response lost during a write
is recorded as unconfirmed; Retry checks Google before attempting another
write. An already absent event is distinguished from a deletion performed by
Tendo. A partly executed deletion cannot be discarded as though nothing
happened. Its completed and remaining effects stay in the review and chat.

The entire-series scope includes past occurrences. Future-only deletion uses
the selected occurrence's original series position even if it was moved,
preserves earlier recurrence, and includes inspected moved future exceptions.
If the complete exception set or recurrence format cannot be inspected safely,
Tendo stops rather than guessing. Invitation permissions may limit operations
on someone else's meeting; the review distinguishes your copy from an
organizer's meeting. No guest-update request is a guarantee that Google sends
no email. Live acceptance with a disposable Google event/series is still needed.

## Notices, reminders, and the inbox

Use the composer **+** to paste a notice or select a PDF or screenshot. The PA
can summarize it and propose a matching Planner update rather than a duplicate.
Unclear dates need clarification. A selected local attachment requires a
separate file selection and Planner review; attachment bytes are not uploaded
to Tendo Cloud.

"Remind me to check my notes in five minutes" saves a clear PA follow-up
directly. Ask to cancel a matching pending follow-up to remove it. A request
without a subject asks what to remind you about. Planner-item reminder rules
use Planner review instead.

Enable **Prepare a daily brief**, choose the Malaysia-time schedule, and save
preferences for the selected Profile. Missed schedules catch up when Tendo
next opens or wakes. The PA inbox contains briefs and delivered follow-ups,
with an unread badge. Online Cloud-connected devices coordinate one delivery;
offline devices can notify separately before reconciling. On-demand **Brief me**
requests a fresh answer rather than returning yesterday's notification.

Use **Mark all as read** in the PA inbox to clear unread briefs and delivered
follow-ups for the selected Profile. Read receipts are saved locally and sync
through Tendo Cloud when connected. Pending reminders stay scheduled, and new
alerts arriving afterward remain unread. The button is disabled when there is
nothing unread.

Calendar descriptions in the Sources modal display as plain text with line
breaks, without HTML tags or active embedded content. The original citation
snapshot stays unchanged for later source comparisons.

## What leaves your device

For a hosted-model request, Tendo sends your prompt and the scoped academic,
memory, conversation, selected-file, or selected Calendar data needed by that
flow to Google's API. Gemini API calls are stateless: Tendo supplies recent
messages, relevant earlier requests, Profile memory, and recorded action
outcomes again. It does not send every past chat. Model-provider processing
and retention are governed by your API plan's terms, not by Tendo's local
history settings.

Tendo Cloud, when connected, synchronizes Profile preferences, memory,
follow-ups, inbox/read state, catch-up activity/read positions, and selected
Calendar event details. Raw chats, the Gemini key, Google credentials/tokens,
and selected-file bytes stay device-local. Removing the Gemini key stops new
model requests; turn off daily briefs or cancel saved follow-ups separately
if you also want those reminders stopped.

## Current limits

Google Calendar actions create/move one non-recurring event, create a reviewed
finite recurring Schedule Plan, or delete a single event or exact recurring
scope. Recurring movement remains deferred. Revision plans can
create separate linked Planner study sessions with optional Calendar copies.
The model cannot access arbitrary files, other Profiles, or raw database
queries. Reads have bounded pages and turns; an incomplete request asks you
to narrow it rather than silently pretending every record was checked.
