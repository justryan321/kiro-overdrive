---
inclusion: manual
name: meeting-knowledge
description: "#meeting-knowledge [rebuild]: keeps meeting-notes/knowledge.md, one file that consolidates what all the meeting summaries say: current decisions, definitions, owners, open questions and a timeline. A hook merges each new summary automatically."
---

# #meeting-knowledge

`meeting-notes/knowledge.md` is the one file to read instead of every meeting summary. It holds what is true **now**, merged across meetings, with each line linking back to the meeting it came from.

It is kept up to date in two ways:
- **Automatically:** the `meeting-knowledge-on-create.json` hook runs "Merge one meeting" below each time the agent creates a meeting summary (for example at the end of `#meeting-notes`).
- **By hand:** type `#meeting-knowledge` to merge any summaries the file doesn't list yet (for example ones you added yourself, since file hooks don't fire on your own edits), or `#meeting-knowledge rebuild` to rebuild it from every summary.

## Inputs
- **Meeting summaries:** files directly in `meeting-notes/` named `YYYY-MM-DD-<slug>.md` (a `-2`, `-3` … suffix is fine).
- **Never read** `meeting-notes/original-meeting-notes/`. Summaries are already triaged and redacted; originals are not.
- **Ignore** `todo.md`, `knowledge.md` and any other file in `meeting-notes/` that doesn't match the name pattern.
- If a summary contains something that looks like a password, token, key or connection string, don't copy it. Write `[REDACTED: <kind>]` and say so in your report.

## File format: `meeting-notes/knowledge.md`
```markdown
# Meeting knowledge

What the meetings in this folder have settled, merged into one place. Kept by #meeting-knowledge and its hook. Each line links to the meeting it came from; the newest meeting wins.

- **Meetings merged:** <n>, <first date> to <last date>
- **Last updated:** YYYY-MM-DD HH:MM

## Topics
### <Topic name>
<Two to four sentences: where this topic stands now, as of the latest meeting that touched it.> ([YYYY-MM-DD](YYYY-MM-DD-<slug>.md), [YYYY-MM-DD](…))

## Decisions in force
- **<Topic>:** <decision> (because <reason>) — [YYYY-MM-DD](YYYY-MM-DD-<slug>.md)

## Definitions and conventions
- **<term or convention>:** <what it means or what to do here> — [YYYY-MM-DD](YYYY-MM-DD-<slug>.md)

## Who owns what
- **<person>:** <area, table, process or deliverable they own or are the contact for> — [YYYY-MM-DD](YYYY-MM-DD-<slug>.md)

## Open questions and risks
- <question or risk> (raised by <who>) — [YYYY-MM-DD](YYYY-MM-DD-<slug>.md)

## Resolved questions
- <question> → <answer> — raised [YYYY-MM-DD](…), settled [YYYY-MM-DD](…)

## Superseded decisions
- ~~<old decision>~~ → replaced by <new decision> — [old date](…) → [new date](…)

## Meetings
| Date | Meeting | Takeaway |
|---|---|---|
| YYYY-MM-DD | [<title>](YYYY-MM-DD-<slug>.md) | <one line> |
```
- Keep every section heading, even when it's empty: write `- None yet.` under it.
- The **Meetings** table is the record of what has been merged. One row per summary file, sorted by date, oldest first.
- Action items are not tracked here, because they go stale. Point to `todo.md` and each meeting's Action items instead; at most, note an owner under **Who owns what** if the action makes them the owner of something lasting.

## Merge one meeting
Used by the hook and by `#meeting-knowledge`. Input: one summary file.

1. **Skip if done.** If the file is already a row in the Meetings table, change nothing and say nothing.
2. **Create if missing.** If `knowledge.md` doesn't exist, create it from the format above with every section at `- None yet.` (Don't ask: `meeting-notes/` already exists, so this was approved when `#meeting-notes` first ran.)
3. **Read the summary's** TL;DR, Decisions, Project brain, Global brain, Open questions and risks, and Attendees. Use its **Date** line as the meeting date.
4. **Merge each item into the right section. Merge, don't append blindly:**
   - **Same fact already there:** don't add a second line. Add this meeting's link to the existing line.
   - **Decisions:** if a decision changes or reverses one in force on the same topic, and this meeting's date is **later**, move the old one to Superseded decisions and put the new one in force. If this meeting is **older** than the one already in force (summaries can be merged out of order), put the older decision straight into Superseded decisions instead.
   - **Open questions:** if this meeting answers one that's open, move it to Resolved questions with the answer. If it raises a new one, add it.
   - **Definitions and conventions:** from the summary's Project brain items of type `definition` or `convention`, and Global brain items that are about this project's work. Same rule as decisions when a definition changes: newest meeting wins, and the old wording goes to Superseded decisions.
   - **Who owns what:** only lasting ownership of work ("Priya owns the holiday calendar table"). No personal details, no one-off tasks.
   - **Topics:** group by subject, not by meeting. Rewrite the paragraph for each topic this meeting touched so it reads as the current state, and add the meeting's link. Start a new topic only when nothing fits; reuse existing topic names.
   - **Drop** anything the summary marks as undecided, gotchas that only matter to the code (they belong in `decisions-log.md`), and anything already said better in the file.
5. **Add the meeting's row** to the Meetings table, in date order, and update **Meetings merged** and **Last updated**.
6. **Only edit `knowledge.md`.** Never change the summary, the original notes, `todo.md`, `decisions-log.md` or any global brain file.

## `#meeting-knowledge` (catch up)
1. List the summary files in `meeting-notes/` and compare them with the Meetings table.
2. Merge each missing one with "Merge one meeting", **oldest first**.
3. A row whose file no longer exists: remove the row, then remove links to that file. Where a line loses its last link, remove the line, and list what you removed in the report.
4. Report: meetings merged, rows removed, and one line per section that changed (for example "Decisions in force: +2, 1 superseded").

## `#meeting-knowledge rebuild`
Use this when the file has drifted, after many summaries were edited by hand, or the first time on a folder that already has many meetings.
1. Say how many summaries you will read and that `knowledge.md` will be rewritten from them. Wait for my OK.
2. Start from an empty file in the format above and merge every summary, **oldest first**, with "Merge one meeting".
3. Before writing, show what changes compared with the current file: lines added, lines removed, decisions that moved. Write after I say yes.

## Keep it readable
- Aim for a file someone can read in five minutes. If it passes about 25 KB, tighten the Topics paragraphs and say so in the report; never drop decisions in force, definitions or open questions to save space.
- Plain sentences, no transcript quotes longer than eight words, no timestamps like `[00:14:32]` (those stay in the summaries).
- `knowledge.md` is committed with the repo like the rest of `meeting-notes/`.
