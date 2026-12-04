---
inclusion: manual
---

# #brain-recall: find what the brain already knows

Run this when I type `#brain-recall` followed by a topic or a question: `#brain-recall holiday calendar`, `#brain-recall why do we exclude returns from MAPE?`. Target: under a minute. Read-only: never write, move or delete anything.

## 1. Where to look, most trusted first
Search every source below that exists. Note which ones don't, for step 4.

| Tier | Source | What it holds |
|---|---|---|
| 1. Rule | This workspace's `.kiro/steering/project-brain.md` and the topic files it lists | Rules and facts reviewed for this repo |
| 2. Meeting decision | `meeting-notes/knowledge.md`; then the meeting summaries in `meeting-notes/` (files named `YYYY-MM-DD-<slug>.md`) only if `knowledge.md` doesn't cover the topic | What meetings have agreed, newest meeting wins |
| 3. Global | My global `brain-index.md` and the topic files it lists (`~/.kiro/steering/` on Mac, `%USERPROFILE%\.kiro\steering\` on Windows) | What's true for me in any repo |
| 4. Unreviewed | `.kiro/steering/decisions-log.md` | Raw capture. Not rules yet: `#brain-review` hasn't checked them |
| 5. Other docs | `docs/handoff/*.md`, `docs/brain/*.md`, and `requirements.md` and `design.md` in `.kiro/specs/*/` | Context written for a moment in time |

- **Never read** `meeting-notes/original-meeting-notes/`. The summaries are already triaged and redacted; the originals are not.
- Match on meaning, not just the exact words: synonyms, ticket keys, table names and metric names count. A question about "MAPE" should find "forecast accuracy" entries.
- Skip Overdrive's own routine files (`brain-*.md` routines, skills such as `standup.md`): they describe how to do things, not what's true about the work.

## 2. Settle conflicts
- When two sources disagree, the higher tier wins. Within a tier, the newer date wins.
- Tier 4 never overrides tiers 1–3. If the log says something newer that contradicts a rule, report it as "possibly changed, not reviewed yet".
- If `knowledge.md` lists the point under Superseded decisions, give the current decision and mention the old one in one line, so nobody brings it back.

## 3. Answer
```
**Answer:** <2–5 lines, the direct answer first>

**Sources**
- [Rule] .kiro/steering/project-brain.md:14
- [Meeting decision] meeting-notes/knowledge.md:22 (2026-11-28, Forecast sync)
- [Unreviewed] .kiro/steering/decisions-log.md:31 (2026-12-01)
```
- Every claim in the answer comes from a listed source. Don't fill gaps from general knowledge; if you add context of your own, label it "not from the brain".
- Cite `file:line`, with the date where the source has one.
- **Conflict:** add a **Conflict** line naming both sources and which one wins, and suggest `#brain-review` to settle it.
- At most eight sources. If more matched, say how many and offer to list the rest.

## 4. Nothing found
Say so plainly in one line, then list where you looked and which sources don't exist in this workspace. Offer: `#brain-capture` to save the answer once we know it, or `#meeting-knowledge` if `meeting-notes/` has summaries that `knowledge.md` hasn't merged yet. Never guess an answer as if the brain had it.

## 5. Keep it read-only
Don't fix, reword or promote anything you find, even when it's clearly stale. Point to `#brain-review` (promote or correct) or `#brain-prune` (remove) instead.
