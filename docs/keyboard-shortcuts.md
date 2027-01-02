# Keyboard shortcuts

Press `?` outside a text field to open the in-app shortcut reference.

Single-key shortcuts and `g then` chords do not fire while a text field has
focus or while a dialog is open, because they act on the page behind it.
`Cmd/Ctrl K` and `Esc` still work there, and `?` closes the reference it
opened.

## Global

- `?` open the shortcut reference
- `Cmd/Ctrl K` open the command palette
- `Q` focus task capture, or open task capture when no composer is visible
- `g then a` open the "Add a task" dialog
- `f` open focus mode
- `Esc` close the active overlay

## Navigation

- `g then h` Today
- `g then t` Tasks
- `g then p` Projects
- `g then c` Calendar
- `g then k` Board
- `g then i` Inbox
- `g then l` Power Dialer
- `g then n` Notepad
- `g then s` Settings

## Task list

- `/` focus task search

## Capture syntax

- `#tag` add a tag (a tag needs a letter, so `#123` stays in the title)
- `!` set priority 1 (Low)
- `!!` set priority 2 (Important)
- `!!!` (or more) set priority 3 (Critical)
- `tomorrow 3pm` add a natural-language schedule
- `quarter to 5pm`, `quarter past 9am`, or `half past 3pm` a clock time
- `on the 15th` the next 15th of a month (`the 3rd floor` stays in the title)
- `first of the month` or `first of next month` the next 1st, or next month's
- `end of month`, `end of next month`, or `end of year` the last day of it
- `friday after next` the week after the next Friday
- `tuesday week` a week from the next Tuesday
- `2 weeks from friday` or `3 days from tomorrow` counted from that day
- `in a fortnight` two weeks from today
- `tomorrow 3pm-4pm` or `between 2 and 3pm` schedule a time block with an end
  time
- `tomorrow 3pm for 45 minutes` (or `for an hour and a half`) schedule a time
  block of that length
- `Dinner at 7pm with Sam tomorrow` a time before a later day is scheduled on
  that day
- `Cmd/Ctrl Enter` save from supported capture forms

The first date phrase is scheduled and removed from the title, along with a
word that only introduced it (`at`, `on`, `by`, `for`, `from`, `over`,
`during`, `@`, `before`, `until`, `due`, also with a `the` after it as in
`on the 1st of December`, or on its own as in `the 2nd of May`). Next to a
time, a word that only says the time is rough goes too: `around 5pm`, `~5pm`,
`approx. 5pm`, `5pm-ish`. So does a word that says it is exact: `3pm sharp`,
`9am on the dot`.
When the date is the only text left, it stays as the title (`tomorrow #work`
saves as `tomorrow`, tagged `work`).
These stay in the title and do not schedule anything:

- a length of time with no direction and no start time before it:
  `Read 30 minutes`, `Fast 3 days`
  (`in 2 days`, `within 2 days`, and `2 weeks from now` still schedule)
- a past phrase: `Recap yesterday meeting`, `Review last week notes`, or a
  length counted back with `before` or `earlier`: `Call 2 hours before`
- a possessive date: `Prep for tomorrow's demo`, `Review Monday's notes`
  (`in a week's time` still schedules)
- a bare month name (`Lunch with April`) and `24/7`
- a fraction before a unit or `of`: `Add 1/2 cup sugar`, `Fill 2/3 of tank`
- `sun`, `sat`, and `wed` on their own (`Buy sun cream`); use the full weekday
  name, `weds`, or `this sat` / `next sun`
- the end of a week (`Ship end of next week`), since which day ends a week
  depends on the week start setting
- anything inside quotation marks: `Read "Tomorrow and Tomorrow"`

## Whiteboard

These come from tldraw, not from the app's own hotkey table, so the in-app `?`
overlay does not list them.

- `v` select tool
- `d` draw (also `b` or `x`)
- `e` eraser
- `r` rectangle
- `o` ellipse
- `Cmd Z` and `Cmd Shift Z` undo and redo
