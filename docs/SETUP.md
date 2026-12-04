# Setting up your projects with Kiro Overdrive

This guide sets up Kiro Overdrive in your own projects with the installer script. The quickest route is the Get started page on the site, which gives you one command to paste; use this guide if you'd rather run the script, or want the full picture. The pack lives in `pack/`: every steering file, skill and hook, the second brain, and an installer. Follow the steps below once per machine, then once per repo. Budget about 30 minutes for the first repo and 5 for each one after.

## What's in this folder

```
pack/
├─ install/
│  ├─ install.ps1          Windows installer
│  ├─ install.sh           macOS / Linux installer
│  └─ README.md            reference: every file, flag and troubleshooting tip
├─ steering/               rules (no-surprises, explain-mode)
├─ skills/                 #commands (standup, meeting-notes, sql-review, ticket-to-spec, handoff, …)
├─ hooks/                  automatic checks (destructive guard, Guardian scan, SQL check, file header, docs reminder)
├─ scripts/                guardian.py, the secret and command scanner
└─ second-brain/           memory: your global brain + a brain per repo
```

## Step 1: Get your machine ready (once)

- [ ] Install Kiro and sign in.
- [ ] Install git, and make sure you can clone your repos.
- [ ] Install Python 3.8 or later (`python3 --version`, or `python --version` on Windows). Guardian's scanner and commit scan need it. No packages required.
- [ ] Optional, but some skills get better with them:
  - GitHub CLI (`gh`), signed in: `#changelog` reads PR descriptions; `#metric-align` searches code across the org.
  - `openpyxl` for Python: `#metric-align` reads Excel formulas.
- [ ] Connect MCP servers. After Step 2 installs the pack, type these in a Kiro chat; each walks you through it with OAuth in your browser:
  - **`/atlassian-setup`** (Jira and Confluence): used by `#standup`, `#ticket-to-spec`, `#handoff` and `#metric-align`.
  - **`/databricks-setup`**: used by `#sql-review` checks, `#metric-align` and the SQL guard.
  - Keep API keys and tokens in your user-level config. Never commit them.

Every skill still works without these connections; it says what it skipped.

## Step 2: Install a package into each repo

Pick a package. Each one includes the one before it, so you can start small and upgrade later by running a bigger package: it only adds what's new.

| Package | What you get | Best for |
|---|---|---|
| `starter` | Guardian (safety rules, destructive guard, secret scanner and commit scan), Overdrive Help, Standard File Header, Standup, Meeting Notes, Second Brain, Changelog and Docs, Onboard, Explain This | Your first week in Kiro |
| `intermediate` | Starter + SQL Review, Databricks Setup, Atlassian Setup | Shipping SQL and working Jira tickets weekly |
| `advanced` | Intermediate + Repo Hygiene (Steering Doctor, Future Purge), Handoff, Metric Align | Leads and power users |
| `all` (default) | Advanced + Response Style, your personal files: Explain Mode, Brief Mode | Migrating everything at once |

From the project root, run:

**Windows (PowerShell)**
```powershell
# See what it will do first
.\pack\install\install.ps1 -Repo C:\code\your-repo -DryRun
# Then install everything
.\pack\install\install.ps1 -Repo C:\code\your-repo
```

**macOS / Linux**
```bash
./pack/install/install.sh --repo ~/code/your-repo --dry-run
./pack/install/install.sh --repo ~/code/your-repo
```

Use `-Package starter` (or `--package starter`) to install a smaller set. If PowerShell blocks the script, run it once with `powershell -ExecutionPolicy Bypass -File .\pack\install\install.ps1 -Repo C:\code\your-repo`.

The installer also adds Guardian's git pre-commit hook, which scans every commit in that clone for secrets, including commits from GitHub Desktop. Add `-NoGitHook` (or `--no-git-hook`) to skip it.

Existing files are skipped unless you add `-Force`. Your brain notes (`project-brain.md`, `decisions-log.md`, `brain-index.md`) are never overwritten.

## Step 3: First session in each repo (about 10 minutes)

The installer finished with a setup check: a `PASS` line for everything it confirmed (files in place, hooks valid and on, Guardian's scanner blocking a test secret, the commit scan installed), and a `PENDING` line for each step only you can do in Kiro. Open the repo in Kiro and work through those in a new chat:

- [ ] **Start a chat.** Guardian's hooks run when it starts; the check looks for that.
- [ ] **`#brain-setup`** (every package). It reads the repo for the stack, commands and layout, then asks you the rest: your role, working style, active projects, and rules that already matter here.
- [ ] **`/atlassian-setup`** and **`/databricks-setup`** (Intermediate and up), if you haven't connected them yet.
- [ ] **Run the check again** from the repo root: `bash .kiro/scripts/overdrive-check.sh` (Windows: `powershell -ExecutionPolicy Bypass -File .kiro\scripts\overdrive-check.ps1`). You're done when it says **Setup complete: all N checks passed**. A `FAIL` line ends with its fix after `->`.
- [ ] **`#steering-doctor`** (Advanced). Flags conflicts between rules, and catches any hook trigger your Kiro version doesn't recognise.

## Step 4: Bring your existing knowledge across

Most of the value is in what you already know about your work. Move it in deliberately, rather than all at once:

- **Existing `AGENTS.md` files:** keep them. Kiro reads them automatically.
- **Personal conventions you repeat in every project** (naming, SQL style, how you like answers): put them in your global brain during `#brain-setup`, or say "add to my global brain" in any chat.
- **Repo-specific rules** ("use the curated view, not staging", "fiscal weeks start Sunday"): tell Kiro once, then run `#brain-capture` at the end of the chat. `#brain-review` turns the good ones into rules.
- **Metric definitions** that live in Confluence or Excel: run `#metric-align <metric>` once per key metric to find every version and agree on a canonical one.
- **Notes, prompts and snippets from other AI tools:** paste them into a Kiro chat and ask which ones should become steering rules. Keep only what passes the four checks in `second-brain/README.md`: recurs, corrects a default, rule-shaped, stable.
- **Old files you're unsure about:** run `#future-purge` instead of deleting them. They're parked for 14 days first.

## Step 5: Daily and weekly rhythm

| When | Run | What it does |
|---|---|---|
| First chat after installing | `#overdrive-help` | Everything installed, one line each |
| New to a repo, or taking it over | `#onboard` | Business context from meeting notes, then a tour of the code |
| Start of day | `#standup` | Paste-ready Yesterday / Today / Blockers |
| Code you didn't write | `#explain-this` | Plain-language walkthrough of the selection |
| "Didn't we decide…?" | `#brain-recall <topic>` | The answer from your brains and meeting notes, with sources |
| After a meeting | `#meeting-notes <file>` | To-dos, decisions and brain entries from a Teams or Slack transcript, original kept |
| New Jira ticket | `#ticket-to-spec PROJ-123` | A Kiro spec traced to the acceptance criteria |
| Before you trust a query | `#sql-review` | Fan-outs, NULL traps, date bugs, rewrites |
| After a merge | `#changelog` | Plain-English release notes + Teams post |
| End of a chat that taught something | `#brain-capture` | Saves learnings to the decisions log |
| Friday | `#future-purge`, `#brain-review` | Park dead files, promote this week's learnings |
| Monthly | `#brain-prune`, `#steering-doctor` | Keep the brain and steering small and true |
| Before PTO | `#handoff` | A state-of-the-work doc for whoever covers |
| "What do my brains say?" | `#brain-browse` | Every brain on one read-only page in your browser, with search and what needs attention |
| Someone needs the context | `#brain-share page` or `#brain-share starter` | A readable page in `docs/brain/`, or a starter brain for a teammate |

## Step 6 (optional): If others work in the repo too

- You can commit the repo's `.kiro/` folder so everyone who works in it gets the same rules, skills and hooks on their next pull. You don't have to; each person can install the same packages themselves. Your global files (`~/.kiro/steering/`) stay personal.
- If you commit it, review changes to `.kiro/` in pull requests like code. `#brain-review` and `#steering-doctor` already put their changes on a branch.
- Anyone new to the repo: if `.kiro/` is committed, they clone and open in Kiro and get the same setup. They still run `python3 .kiro/scripts/guardian.py install-git-hook` once (Kiro reminds them), plus `/atlassian-setup` and `/databricks-setup` on their own machine. Then `#onboard` gives them the business context from your meeting notes and a tour of the code, and `#brain-share page` writes the same context up for people who don't use Kiro.

## Per-repo checklist

Use this for each repo you set up:

- [ ] Installer run (package: ______)
- [ ] `#brain-setup` done, and the Atlassian / Databricks setups if your package has them
- [ ] Setup check says **Setup complete** (`bash .kiro/scripts/overdrive-check.sh`)
- [ ] `#steering-doctor` clean
- [ ] Key metrics checked with `#metric-align`
- [ ] Optional: `.kiro/` committed and pushed
