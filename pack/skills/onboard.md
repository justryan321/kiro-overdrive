---
inclusion: manual
name: onboard
description: "#onboard [business | <area>]: a guided tour of this repo for someone new to it or taking it over: the business context from meeting notes first, then how to run it, the layout, the rules and what's moving now."
---

# #onboard

Run this when I type `#onboard`. I'm new to this repo, or taking it over from someone. Read-only: never change, commit or run anything without my yes.

- `#onboard`: the full tour, business context first.
- `#onboard business`: only part A, the business context.
- `#onboard <area>` (a folder, table, metric or topic): the full tour, narrowed to that area.

Target: one reply I can read in five minutes. Link to sources rather than pasting them.

## 1. Gather (read-only, in parallel)
Note every source that doesn't exist; step 4 says what was skipped.

- **Handoff:** the newest `docs/handoff/*.md`. If there is one, start from it: it was written for exactly this moment. Say who wrote it and when.
- **Meeting notes** (for part A):
  - `meeting-notes/knowledge.md`: Topics, Decisions in force, Definitions and conventions, Who owns what, Open questions and risks, Superseded decisions, Meetings.
  - If there's no `knowledge.md` but there are meeting summaries (`meeting-notes/YYYY-MM-DD-<slug>.md`), read the summaries directly, newest first; where they disagree, the newest meeting wins.
  - `meeting-notes/todo.md`: the Open and Waiting on sections.
  - **Never read** `meeting-notes/original-meeting-notes/`. The summaries are already triaged and redacted; the originals are not.
- **Project brain:** `.kiro/steering/project-brain.md` and the topic files it lists; `docs/brain/*.md` if `#brain-share` made one.
- **Decisions log:** `.kiro/steering/decisions-log.md`, last 30 days. These are unreviewed, so label anything from here "not reviewed yet".
- **Repo docs:** `README`, `CONTRIBUTING`, and anything under `docs/` whose name suggests setup or architecture.
- **Specs:** `.kiro/specs/*/tasks.md` with unchecked tasks.
- **Git (last 90 days):**
  - the most-changed top-level folders: `git log --since="90 days ago" --name-only --pretty=format: | cut -d/ -f1 | sort | uniq -c | sort -rn | head`
  - who commits where: `git shortlog -sn --since="90 days ago" -- <folder>` for the top five folders
  - the last 10 merges or commits on the default branch, for "what's moving"

## 2. Check before you claim
- **Commands:** only list a build, test or run command that you found in `project-brain.md`, `package.json`, `Makefile`, `pyproject.toml`, CI config or the README. Say where each one came from. Never guess one.
- **Owners:** combine `knowledge.md` → Who owns what with the git history. If they disagree (the named owner hasn't committed in 90 days and someone else has), show both.
- **Freshness:** if the newest meeting summary is more than 60 days old, say the business context may be out of date and name who to check with, from Who owns what.

## 3. Write the tour

```markdown
# Welcome to <project>
<one line: what it is and who it's for>. Sources: <handoff by X, dated …> · <n> meetings from <first> to <last> · project brain · git

## A. The business
**What the business needs:** 2–4 lines from knowledge.md Topics and the latest meeting TL;DRs: the problem, who it serves, what success looks like.
**Who's who**
| Area, table or deliverable | Owner or contact | Source |
**Decisions in force**: each with its reason and meeting date, linked: "Returns are excluded from MAPE (because they're booked a week late), [2026-11-28](meeting-notes/2026-11-28-forecast-sync.md)"
**Business terms**: definitions and conventions, one line each
**Changed course**: superseded decisions, so you don't bring them back
**Open questions and risks**
**Open commitments**: from todo.md (Open, Waiting on), labelled "from the previous owner's meeting to-dos"
**Recent meetings**: the last five, date and title, linked

## B. The code
**How to run it**: commands, each with where it came from
**Map**: top-level folders, one line each, the busiest first
**Rules that catch people out**: from the project brain, "When X, do Y (because Z)"
**What's moving now**: recent merges, open specs, unreviewed log entries
**Who to ask**: a merged list from A and the git history

## C. Your first three tasks
Small, real, and safe: an unchecked spec task, an open question from A that the code could answer, a TODO in a busy folder. One line each, with the file or ticket.
```

- Drop a section when it has nothing, rather than writing "None". The one exception is A: if there are no meeting notes, keep the heading and write one line saying so (step 4).
- Each point in A links to its meeting summary or `knowledge.md` line.
- Keep names as they appear in the notes. No personal details beyond role and what they own.

## 4. Say what you skipped
One line at the end listing missing sources and what each would have added, for example:
- "No meeting notes: run `#meeting-notes <file>` after your next meeting to start collecting the business context."
- "Meeting summaries but no knowledge.md: run `#meeting-knowledge` to merge them."
- "Project brain still has placeholders: run `#brain-setup`."

## 5. Offer, don't do
- Save the tour as `docs/onboarding.md` (ask before creating `docs/`).
- Run the test command found in step 2, shown first, so I see the repo working.
- Answer follow-ups: `#brain-recall <topic>` digs into any point with sources.
