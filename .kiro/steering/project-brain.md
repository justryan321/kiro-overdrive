---
inclusion: always
---

# Project brain: Kiro Overdrive

This is the always-loaded summary of this repo. Keep it under about 2 KB, and put details in this repo's topic files.

## What this is
A Kiro starter kit that gets any project development-ready in minutes: a pack of steering files, skills and hooks, plus a web app (Get started, Explore, About) that shows what each one does and how to install it.

## Stack and commands
- Stack: Node.js 20+ (no npm dependencies), plain ES-module front end, run locally
- Run locally: `npm run dev` (from `app/`), then http://localhost:8000
- Syntax check: `npm run check`
- Sync pack text into the app: `npm run sync`; drift check: `npm run sync:check`
- Publish: `npm run build` (from `app/`) → `docs/` → justryan321.github.io/kiro-overdrive

## Layout
- `app/`: the directory app (`server.js`, `src/` code and styles, `public/` page and data)
- `pack/`: the Kiro files themselves (steering, skills, hooks, second-brain, install)
- `docs/`: published Pages site (generated) plus the hand-written `SETUP.md` guide
- `tools/`: `sync_entries.mjs`, `build_pages.mjs`

## Topic files (load with #name)
| When working on… | Load |
|---|---|
| add later | |

## Rules
- When you edit anything under `pack/`, run `npm run sync` (because the app embeds copies of those files).
- When you change `packages.json`, update `install.sh` and `install.ps1` to match (because the installers must stay in step with it).
- When you change an entry's `checks` or `app/src/checks.js`, run `npm run sync` then `npm test` (because `pack/scripts/overdrive-check.*` are generated from them, and the bash and PowerShell checks must agree).
- After changing `app/` or `pack/`, end the reply with: "Run `npm run build` from `app/`, then commit with `docs/` in GitHub Desktop and push" (because GitHub Pages serves a built copy from `main` `/docs`). Never hand-edit generated `docs/` files.
- The directory app is read-only and serves `app/public/data/*.json`; to change what it shows, edit the JSON (or `pack/` then sync) and refresh the page (because there is no database behind it).

## Brain
- New learnings go to `.kiro/steering/decisions-log.md`. The hook does this after each spec task, or run `#brain-capture`.
- Run `#brain-review` weekly and `#brain-prune` monthly.
