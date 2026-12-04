# Change log

**2026-12-04 17:51 CT, Opus 5.5:** Block cards (Meals, Spending in Dinner) and their all-day fallback pills drop the "8 PM": they belong to the block, like Study's classes (Colin).

**2026-12-04 17:50 CT, Opus 5.5:** Home calendar (twin of the Mac): all-day items split the day evenly; today's to-dos there are short pills ("Spending", "Meals") that open the day's list with full titles and Copy. A block's cards go in together or not at all; cards drop "Log (today's)". Copy before it's due and on later days' classes, from the copy's new `calendar.copies` (`data-copytext`).

**2026-12-04 17:40 CT, Opus 5.5:** Home calendar (twin of the Mac): 3 all-day items before "+N more"; a timed to-do with `block` (Health's meals: Dinner) shows as a card inside today's block of that name when it fits, else in the all-day line. `life-home.js` keeps `today.todos[].block`. v143.

**2026-12-04 17:33 CT, Opus 5.5:** Home calendar (twin of the Mac): the all-day row is one line for every day, items side by side with today's to-dos first; "+N more" opens the day's whole list over the calendar. v142.

**2026-12-04 17:27 CT, Opus 5.5:** Home calendar (twin of the Mac): the all-day row keeps one height while swiping (busiest day in the week around today, at most 4 lines unless today needs more; a busier day shows "+N more"), so a swipe no longer refits the hours. v141.

**2026-12-04 17:17 CT, Opus 5.5:** Home calendar (twin of Life's Mac Home): every day shows the same hours, so a swipe no longer moves the hour lines (Colin). New `stableHours` in `life-home.js` replaces `fitHours`: the Mac's usual waking day (`calendar.range`), widened for events today through two weeks ahead; events outside are clipped to the edge. Test added. v139, checked with his real life-phone.json.

**2026-12-02 13:47 CT, Opus 5.5:** Home: To do (heading and list) shows only when something's left, like the Mac; "All caught up." removed (Colin). The hour gaps Colin saw at the start and end of the day were v118's week-wide hours; v120+ fits the day on screen (checked again at 390x844). v121.

**2026-12-02 13:44 CT, Opus 5.5:** Home calendar (twin of Life's Mac Home): the hours fit the day on screen (first start to last end, at least 8 h; new `fitHours` in `life-home.js`), so its last event reaches the bottom; a swipe that settles on a day with other hours redraws. Colin's phone showed v99 (stale, broken layout); v120 checked at phone size with his real life-phone.json.

**2026-12-02 13:38 CT, Opus 5.5:** Home speed (twin of Life's Mac Home): the calendar strip draws events only for the days near its spot plus the two weeks around today, redrawing when a swipe settles near the edge; the other calendar merges by date lookup. v118, pushed (1c720d5).

Oldest first. One line per change: time, model, what changed.

**2026-10-31 09:55 CT, Opus 5.5:** Started this log. Earlier history is in git.
**2026-11-01 19:22 CT, Opus 5.5:** Audit fixes, from a Codex audit checked here. Restore now validates the whole backup first (new `src/validate.js`), keeps the pre-restore data on the device with an Undo Last Restore button, rolls back if a cleanup fails, and reports real counts. "Seated Row Machine" is no longer treated as cardio. A full swipe on a set only reveals Delete. History lists unchecked sets as Skipped.
**2026-11-01 19:22 CT, Opus 5.5:** Added iso-lateral exercises: a checkbox in the exercise form, on by default from the name (Iso-Lateral, Single Arm, Single Leg, Torso Rotation, Bulgarian Split Squat, Glute Kickback, Rear Kick). Sets show as 1A, 1B, 2A, 2B. The B side's goal matches the A side, both sides share a set position, rest runs from the same side's last set, each side is half a set of muscle load, and warm-ups pair up. Goal model version 3.

**2026-11-07 16:03 CT, Opus 5.5:** Workout screen: the per-muscle volume bars now sit in a dropdown under the "lbs total" line, closed by default; tap the total to open or close (state is kept while logging sets).
**2026-11-07 16:48 CT, Opus 5.5:** Suggested exercises: removed the hidden "every muscle's usual is at least 3 sets" floor when comparing against recent same-day workouts (core keeps a floor of 1 set). The floor made rarely trained muscles look 3 sets behind, so Crunch, Torso Rotation and Calf Extension kept showing up. Replay of 430 past add-exercise picks: the muscle he trained next was in the top 3 suggestions 82% of the time (was 63%), core shown 150 times (was 270). Weekly fallback unchanged. "1 set" label fixed. New test in tests/goals.test.mjs. Audit checked by a second Opus 5.5.
**2026-11-09 09:04 CT, Opus 5.5:** Goal reps now come from his own sets (today's previous set of the exercise, else that set last time); the model still picks the weight. End-to-end replay of 1,091 past sets: reps within 1 went 65% to 88%, weight and reps both right 48% to 63%. The goal sheet's old "model vs repeating last time" line (an unfair comparison, scored on the data it was tuned on) is replaced by a replay of the last 20 workouts: how often the goal matched what was lifted vs repeating last time. Goal sheet gets a "Reps" row. Goal model version 4. New tools/goal-replay.mjs; tests updated (44 pass). App v68.
**2026-11-09 09:04 CT, Opus 5.5:** Docs and repo cleanup: README rewritten (14.5 KB to 3.9 KB, stale paths and cache advice removed); CHANGELOG.md and tools/ now in git (tools/model-study/ stays local); smoke/stress scripts use relative paths; CLAUDE.md and private notes updated.

**2026-11-09 14:19 CT, Fable 5:** Notes only, no app change: the verify skill said "no build step" (the app is bundled by `npm run build`), fixed it and added a note for this Mac; CLAUDE.md now points to it. The skill edit and this line are uncommitted: include them in the next push.
**2026-11-11 09:24 CT, Opus 5.5:** No more native iOS/browser UI: added the shared themed kit (src/ui-kit.js + src/ui-kit.css, bundled into dist/, so no new files to cache). The Muscle and Equipment pickers in Create/Edit Exercise now open a themed menu; the volume-bar hover text is a themed tooltip; all 13 confirm/alert/password prompts are themed dialogs (red button for Delete/Discard/Remove/Restore; password field stays masked); the "each side" checkbox, number fields and scrollbars use the themed skins. Chart range slider keeps its own look. Left native (OS-level): the backup file chooser and the backup download/share sheet. Tests (44) and smoke pass. App v69. Uncommitted, needs push.
**2026-11-11 09:26 CT, Opus 5.5:** Second check of the themed-kit change (no code change): re-searched all source for native popups, lists, pickers, tooltips and dialogs and found none left; rebuilt (output identical to the v69 build), tests (44) and smoke pass. Uncommitted, goes out with the v69 push.
**2026-11-28 10:13 CT, Opus 5.5:** Fixes from a Codex audit checked here, coded by Codex, verified here (v73). Saves count only once stored; the app reconnects if Safari drops storage; failed saves keep the edit, retry, and show "Not saved, retrying..."; Finish and Discard wait for every save and show an error instead of doing nothing. App updates no longer reload mid-workout. Adding or deleting a set no longer rebuilds all history. Quick tab switches can't paint the old tab over the new one. Unchecked bodyweight sets at 0 lbs count as real sets. History edits refresh the stats behind them. Workout History loads 40 at a time.
**2026-11-29 16:12 CT, Opus 5.5:** The app is now Life on the phone: renamed, Life's icon, and a new first tab, Home (opens on launch unless a workout is in progress). Home shows a copy of Life's Home from the Mac (`life-phone.json`, picked with Update): to-dos with Copy for Claude, the owner's own to-dos (check, add, delete, hide, Nothing to add), notes per area and books. Edits go back with Send to your Mac (`life-changes-*.json`). New `src/life-home.js`, `src/views/home.js`, `tests/life-home.test.mjs`, `tools/sample-life-phone.json` (fake data); `life-*.json` gitignored; smoke check expects 4 tabs and the name Life.

**2026-11-29 16:22 CT, Opus 5.5:** v75: Home's Study, Money, Health and Library names open a read-only page for that app (back returns to Home): sections the Mac app built (stats and rows, e.g. this month's spending, recent purchases, the food log, classes and exams, books), carried in `life-phone.json` as `apps`. Generic renderer; no app-specific code on the phone.

**2026-11-29 16:32 CT, Opus 5.5:** v76: app pages mirror the Mac apps: tabs (Study: Today, Classes, Exams; Money: Overview, Transactions; Health: Overview, Trends, Food, Records; Library), stat cards with sparklines, bar charts (stacked for meals), rows with progress bars and a pace mark, rows that expand to their items (receipt lines, meal items), each app in its Life color. One format (`appPage` in `src/life-home.js`, documented there) and one renderer for all four; the first version's plain section list still reads as one tab.

**2026-11-29 16:42 CT, Opus 5.5:** v77: fix "Render error" on Home after updating from v75: a phone file saved by the first version (app pages as plain section lists) crashed Home before Update could show. Saved files are now converted to the current shape on load (`normalizeStored` in `src/life-home.js`), with a test.

**2026-11-29 16:47 CT, Opus 5.5:** v78: removed custom to-dos from Home (add field, check-off, delete) and their ops; hide and Nothing to add still go back to the Mac. The phone file no longer needs a `mine` list.

**2026-11-30 19:21 CT, Opus 5.5 (code by Codex gpt-6-astra, reviewed):** v79. Gyms (pill on the active workout; new workouts take the last gym), per-gym machine max weight in Edit Exercise (goals and warm-ups stay under it; at the cap the goal adds a rep), smarter Suggested list (compounds first, core last and at most every 72 h, per-muscle session set targets for bodybuilding volume, one New library exercise as an extra row, "Not for me": never or not at this gym). Backup format v5 adds `prefs` (gyms, library dismissals); older backups still restore.

**2026-11-30 19:28 CT, Opus 5.5:** v81. Suggested rows: "Not for me" text replaced by a round three-dot options button (same style as the exercise × button). The options sheet adds **Not today** (hides it for this workout only, saved as `workout.skipSuggest`), and each choice gets a one-line explanation. Any dismissal re-ranks the list so the next-best pick fills the slot.

**2026-11-30 19:42 CT, Opus 5.5:** Home tab: the Library card is now just its heading (opens Library); Reading / Up next removed (Colin: only needed when switching books). v82.

**2026-11-30 19:45 CT, Opus 5.5:** Home tab shows every note (title + one-line short), no Read all toggle; parser keeps the new `short` field. v83.

**2026-11-30 20:12 CT, Opus 5.5:** Life app pages: rows can carry `check` {app, key, done}; tapping the circle records op `check` (latest tap wins, shown right away), and Send is offered on the app page too. Used by Library's Studies.

**2026-12-01 16:52 CT, Opus 5.5:** Home: a Career heading (like Library) opens Life's new Career page.

**2026-12-01 20:28 CT, Opus 5.5:** Home: Today + Next 7 days from the Mac's calendar (life-phone.json `calendar`, read-only) replace the per-app notes; an Apps section lists every app's heading. v86.

**2026-12-01 20:33 CT, Opus 5.5:** Home calendar is a one-day timeline (like the Mac's), ‹ Today › through the copy's days; `calendarDays` and `dayLayout` replace `calendarView`. v87.

**2026-12-01 20:40 CT, Opus 5.5:** Home calendar: solid color blocks like a planner (month, weekday + circled date), the Mac's timed to-dos as pills (`calendar.today`: todos + Study's classes in Study blocks). v88.

**2026-12-01 20:46 CT, Opus 5.5:** Home calendar: Study's classes (Mac's `calendar.today.study` + `studyAt`) show inside that Study block with Copy for Claude and leave the To do list (`placedKeys`). v89.

**2026-12-01 20:49 CT, Opus 5.5:** Home calendar: tapping an event opens a bottom sheet with its details (when, calendar, location, notes, link); locations on every event size. Parser keeps `notes` and web `url`. v91.

**2026-12-01 20:52 CT, Opus 5.5:** Event details: a popup by the tapped event (no dimming; a tap elsewhere or scrolling closes it) with only title, location, notes and link. v92.

**2026-12-01 20:59 CT, Opus 5.5:** Home calendar: Study classes as white cards in the Study block (same as the Mac); now label masks the hour label under it. v93.

**2026-12-01 21:04 CT, Opus 5.5:** Home calendar: day runs over the Mac's `calendar.range` (typical wake to bedtime) and fits the screen once scrolled to the calendar (hour 28-72 px); study cards side by side with a short Copy button. v95.

**2026-12-01 21:12 CT, Opus 5.5:** Home calendar: ‹ steps back into past days (the copy holds the past 2 weeks); `calendarDays` keeps every day, today added if missing. v97.

**2026-12-01 21:22 CT, Opus 5.5:** Home calendar: Study's classes on Study blocks from `calendar.study` (today with Copy, later days planned), exam readiness, and sleep marks (striped actual, dashed usual). v98.

**2026-12-01 21:23 CT, Opus 5.5:** Home calendar: a sideways finger swipe on it steps a day (like the Mac's trackpad). v99.

**2026-12-01 21:33 CT, Opus 5.5:** Home calendar: one strip of days that swipes natively (settles on a day; ‹ Today › slide), today tinted, all-day row sized to the day on screen. v100.

**2026-12-02 08:45 CT, Opus 5.5:** Home calendar: hours from the Mac's event-based `range`, no sleep overlay, no-time to-dos (`calendar.today.allday`) in today's all-day cell, stronger today tint. v104.

**2026-12-02 08:52 CT, Opus 5.5:** Home calendar: no tint on today; all-day row fits its chips. v105.

**2026-12-02 08:53 CT, Opus 5.5:** Home calendar: an hour label the current-time label would overlap is hidden (like Apple Calendar).

**2026-12-02 08:55 CT, Opus 5.5:** Home calendar: timed to-dos (8 PM meals/spending, visit notes) moved from pills over that hour into today's all-day cell with their time (they hid the study pills; Colin).

**2026-12-02 08:59 CT, Opus 5.5:** Home calendar: back-to-back event blocks stay visibly apart (3 px gap plus a 1.5 px ring in the page color).

**2026-12-02 09:00 CT, Opus 5.5:** Home calendar: no top border on the timeline row (it struck through the first hour label in the gutter).

**2026-12-02 10:12 CT, Opus 5.5:** Home calendar: a pill (named by the Mac) adds one more person's calendar from life-phone.json's `calendar.other` (off by default, remembered on the phone; hours from its `range`); birthdays now come through from the Mac.

**2026-12-02 10:16 CT, Opus 5.5:** Home calendar re-fits its hours after a swipe settles, so a day with a shorter all-day row no longer leaves a gap under the last hour.

**2026-12-02 10:43 CT, Opus 5.5:** Home calendar: the Mac now sends a year back and a year ahead (was 2 weeks back, 7 days ahead); the strip skips placing itself while hidden so it can't settle on the first day (082c113).

**2026-12-02 10:56 CT, Opus 5.5:** App colors now match brand colors and Apple Calendar: Study Samford blue #376693, Money Fidelity green #368727, Health Apple Health pink #FF2D55, Career KPMG blue #1E49E2 (new); Study pill rings Samford blue.

**2026-12-02 13:14 CT, Opus 5.5:** Home tab calendar (same as Mac): short events (e.g. 30 min) no longer get their title cut off when the window is not full screen. The block stays inside its slot (12-15 px), uses 11 px text, and draws above the next event.

**2026-12-02 15:53 CT, Opus 5.5:** App pages: a row can carry `tab` (a tab label); tapping it opens that tab, and its items always show. Used by Career's Paths rows. Test in tests/life-home.test.mjs.

**2026-12-02 16:24 CT, GPT-6 Codex:** Library page uses apps.library, with a fallback for older phone files and saved snapshots. Old saved check operations still apply. Rebuilt locally; no commit or push.

**2026-12-02 20:13 CT, Opus 5.5:** Health tab purple, Library tab brown in styles.css (Life color change). Built, tested, pushed.

**2026-12-03 12:01 CT, Opus 5.5:** Calendar exam blocks: when a block is too short for four lines (under ~64px), time and room share one line so "% ready" is no longer cut off. Same change on Mac (Life/app/home.js) and phone (Lift src/views/home.js).

**2026-12-03 12:05 CT, Opus 5.5:** Study blocks that overlap another event (half-width) no longer get more class pills than fit: the Mac plans by the block's real width, and the phone shows only the pills that fit its block (the rest stay in To do today).

**2026-12-03 12:07 CT, Opus 5.5:** Calendar now line easier to see: 3px brighter red with a dark edge and glow, drawn above every event, bigger dot, time in a red pill.

**2026-12-03 12:31 CT, Opus 5.5:** Now line: removed the dot, which covered the time pill.

**2026-12-03 12:41 CT, Opus 5.5:** Now line drawn under the events instead of over them, so it no longer covers their text; the red time pill still marks it.

**2026-12-03 12:42 CT, Opus 5.5:** The calendar event happening now gets a thin red outline (the now line sits under events).

**2026-12-03 12:43 CT, Opus 5.5:** Current-event outline drawn inside the block, so the column edge no longer cuts off its left side.

**2026-12-03 12:45 CT, Opus 5.5:** Current-event outline back outside the block (Colin liked the gap); the block sits 2px further right so the gutter no longer cuts off its left side.

**2026-12-03 12:46 CT, Opus 5.5:** Current-event block nudged 6px right (was 2px) so its outline clears the time column fully.

**2026-12-03 12:48 CT, Opus 5.5:** Home audit: the time column's edge no longer covers the first day's left edges (all-day chips, to-dos, events; cover cut from 3px to 1px), the current-event nudge back to 2px, and blocks show only the place name (first line of the location; the full address stays in the details popup).

**2026-12-04 16:16 CT, Opus 5.5:** v137: removed the build number under the tab bar (still in `version.json` and `<html data-app-version>`) and dropped the tab bar's extra 16px bottom padding so it sits lower, like a native iOS tab bar; content, the calculator button, and toasts moved down to match. If the icons ever clip on the iPhone, add a few px back in `.tab-bar` padding-bottom.

**2026-12-04 16:18 CT, Opus 5.5:** v138: top bar 8px shorter (`--nav-height` 53 to 45), trimmed from its bottom edge only, so content starts higher while the title and buttons stay exactly where they were, clear of the iOS 26 top blur. Moving the title itself higher would put it back in that blur (the 28px `--top-inset` fix from 2026-10-19).
