---
inclusion: manual
name: meeting-notes
description: "#meeting-notes <file>: imports a Teams or Slack meeting transcript, keeps the original, and sorts it into to-dos, decisions, project-brain and global-brain entries under meeting-notes/, then merges it into meeting-notes/knowledge.md."
---

# #meeting-notes

Run this when I type `#meeting-notes`, followed by a file path or pasted text. I can add a title and a date: `#meeting-notes exports/forecast-sync.vtt "Forecast sync" 2026-11-28`.

Target: one triage round with me, then the writes. Write nothing before I answer the triage questions in step 3.

## 1. Read and clean up
- **Accepted input:** Teams `.vtt` or `.docx` transcripts, Slack huddle notes or canvases saved as `.txt` or `.md`, or text pasted after the command. For `.docx`, extract the text. If you can't read the file, ask me to paste the text instead.
- **Keep the source text unchanged.** Step 4 saves it as received. Do the cleanup below on a working copy only.
- **Clean the working copy:** drop VTT cue numbers, `WEBVTT` headers and `-->` timing lines; turn `<v Name>` tags and `Name:` prefixes into speaker labels; join consecutive lines from the same speaker. Keep the start time of each turn as a short ref like `[00:14:32]` so items can point back to the source.
- **Meeting date**, in this order: the date I gave → a date in the transcript header → a date in the filename. If none of these gives one, ask in step 3. Never use today's date silently.
- **Title:** the one I gave, else the meeting subject in the file, else a 3–5 word title you propose in step 3.
- **Attendees:** every speaker label, plus names listed as attendees in the header.
- **Which speaker is me:** match `git config user.name` against the speaker labels. If nothing matches, or more than one does, ask in step 3.
- **Secrets:** if anyone said or pasted a password, token, key, or connection string, never copy it into a summary, to-do or brain entry. Note the kind of secret and where it was, for the redaction in step 4.

## 2. Sort into groups
Go through the working copy and put every useful item in exactly one group. Each item keeps its ref (`[00:14:32]`) or a quote of eight words or fewer.

| Group | What goes in | Fields |
|---|---|---|
| **My to-dos** | Things I said I'd do, or that were assigned to me | task, due date if one was said, ref |
| **Others' to-dos** | Things someone else will do | owner, task, due date, ref. Mark it **waiting on** if my work depends on it |
| **Decisions** | Choices the meeting made, with the reason | decision, because, ref |
| **Project brain** | Facts true only in this repo: a decision, a convention to repeat, a gotcha, or what a term or metric means here | type (`decision`, `convention`, `gotcha`, `definition`), note with "because …", ref |
| **Global brain** | Facts that would still be true in a different repo: how I like to work, cross-project conventions, definitions shared across projects | note, proposed topic file, ref |
| **Open questions and risks** | Raised but not settled | question or risk, who raised it, ref |
| **Dropped** | Small talk, personal chat, status already in Jira, anything still undecided, anything already in the code | count only |

Rules for the brain groups:
- **Which brain?** Ask: would this still be true in a different repo? Yes → global. No → project.
- **Global items must pass all four checks** in the second brain README: it recurs, it corrects a default the agent would get wrong, it can be written as "When X, do Y (because Z)", and it's stable (not still being decided). If it fails any check, move it to Project brain or drop it.
- A decision can be both in **Decisions** (the meeting record) and in **Project brain** (the log entry), if it's durable. Everything else goes in one group only.
- Don't put people's personal details in any brain entry. Work preferences ("Priya reviews SQL before merge") are fine.

## 3. Show me, then ask once
Show one numbered list, grouped as in the table above, with the dropped count at the end. Number items straight through (1, 2, 3 …) across groups so I can refer to them.

Then ask, in one batch:
1. Drop or move any items? (for example "drop 4, move 9 to global")
2. Which **global** items should I write to your global brain? (numbers, "all" or "none"). Your answer counts as "promote to global" for those items only.
3. Is this right: date `<date>`, title `<title>`, you are `<speaker>`? (only the parts you had to guess)

Wait for my answer. If I say "cancel", write nothing.

## 4. Write
Filenames: `<slug>` is the title in lowercase kebab case, at most five words. If a target filename already exists, add `-2`, `-3` … to both the original-notes file and the meeting file so they keep matching.

If `meeting-notes/` doesn't exist in the workspace root, ask once before creating it, along with its `original-meeting-notes/` subfolder.

### 4a. Original notes: `meeting-notes/original-meeting-notes/YYYY-MM-DD-<slug>.md`
Always save this, even if every item was dropped.
```markdown
---
imported: YYYY-MM-DD HH:MM
meeting-date: YYYY-MM-DD
title: <title>
source: <original filename and format, or "pasted in chat">
summary: ../YYYY-MM-DD-<slug>.md
redactions: <0, or count and kinds, e.g. "1 (API key)">
---

# Original meeting notes: <title>

Imported <YYYY-MM-DD HH:MM>. This is the source text as received. Edit the summary file, not this one.

<source text>
```
- `imported` is the current local date and time, not the meeting date.
- The body is the source text as received. Convert `.docx` to plain text and leave everything else as it was: no cleanup, no summary, no reordering.
- Put `.vtt` and other timestamped transcripts inside a fenced `text` block so markdown doesn't reformat them. Text that's already markdown goes in as it is.
- **The only change:** replace each secret with `[REDACTED: <kind>]` and count the replacements in `redactions`.

### 4b. Meeting summary: `meeting-notes/YYYY-MM-DD-<slug>.md`
```markdown
# <title>

- **Date:** YYYY-MM-DD
- **Attendees:** <names>
- **Original notes:** [original-meeting-notes/YYYY-MM-DD-<slug>.md](original-meeting-notes/YYYY-MM-DD-<slug>.md)

## TL;DR
<three bullets: the outcomes that matter most>

## Decisions
- <decision> (because <reason>) [ref]

## Action items
- [ ] <owner>: <task> (due <date>) [ref]

## Project brain
- <type>: <note> — logged to `.kiro/steering/decisions-log.md` | <not logged: no project brain in this repo>

## Global brain
- <note> — written to `<topic file>` | <pending: not approved>

## Open questions and risks
- <question or risk> (<who raised it>) [ref]
```
Leave out any section that has no items, except Action items: write "None" there so it's clear nothing was assigned.

### 4c. Rolling to-do list: `meeting-notes/todo.md`
If it doesn't exist, create it with this template:
```markdown
# To-do (from meetings)

Added by #meeting-notes. Tick items off here, or move them to Done.

## Open

## Waiting on

## Done
```
Then:
- Append each of **my to-dos** at the end of `## Open`: `- [ ] <task> (due <date>) — from [YYYY-MM-DD-<slug>](YYYY-MM-DD-<slug>.md)`.
- Append each **waiting on** item at the end of `## Waiting on`: `- [ ] <owner>: <task> (due <date>) — from [YYYY-MM-DD-<slug>](YYYY-MM-DD-<slug>.md)`.
- Append only. Never edit, tick, reorder or delete existing lines. Skip an item whose task text is already in the file, and say how many you skipped.

### 4d. Project brain: `.kiro/steering/decisions-log.md`
- If the file exists, append one line per approved Project brain item at the end of `## Entries`, in the log's format, with the meeting date and this source:
  `- YYYY-MM-DD | <type> | <note> (because …) | meeting YYYY-MM-DD <slug>`
- Append only. Never edit or reorder existing lines.
- If the file doesn't exist, skip this step. Don't create `.kiro/steering/`. The items stay in the meeting summary, marked "not logged". In step 5, say that `#brain-new-project` adds a project brain to this repo (the second brain comes with every package).

### 4e. Global brain: only the items I approved in step 3
- Global steering lives in `~/.kiro/steering/` on Mac and `%USERPROFILE%\.kiro\steering\` on Windows. If `brain-index.md` isn't there, skip this step and say so. The items stay in the meeting summary, marked "pending".
- For each approved item, find the matching row in the `brain-index.md` topic table and append the item to that topic file as a rule: `- When X, do Y (because Z).`
- If no topic file fits, show me the proposed new file (frontmatter `inclusion: manual`, a heading and the rule) and the new row for the `brain-index.md` topic table, and write them only after I say yes. Keep `brain-index.md` under about 2 KB; if the new row would push it over, say so and ask.
- Never write to global anything I didn't approve, and never rewrite or delete existing lines in global files.

### 4f. Consolidated knowledge: `meeting-notes/knowledge.md`
- The `meeting-knowledge-on-create.json` hook merges the new summary into `knowledge.md` when you create it in 4b. Don't do it again.
- If that hook isn't in `.kiro/hooks/` or is turned off, and `.kiro/steering/meeting-knowledge.md` exists, follow its "Merge one meeting" section for this summary yourself. If neither exists, skip this step.

## 5. Report back
- One line of counts: to-dos (mine / others), decisions, project-brain entries logged, global-brain entries written, open questions, dropped.
- The list of files written or changed, original notes first, with `knowledge.md` last and a one-line note of what it gained (for example "+2 decisions, 1 superseded").
- Anything skipped and why (no project brain, no global brain, duplicate to-dos, secrets redacted).
- A reminder that `meeting-notes/` lives in the repo, so it's committed and shared with the repo. If the meeting was confidential, suggest adding `meeting-notes/` to `.gitignore`, and don't do it unless I say yes.
- Offer, don't do: a short recap for Teams or Slack (bold labels, short lines, no headers or tables), or Jira issues for my to-dos. Never commit, post or create tickets on your own.
