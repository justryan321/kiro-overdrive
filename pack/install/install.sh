#!/usr/bin/env bash
# Kiro Overdrive installer (macOS/Linux). Windows: use install.ps1.
#
# Usage:
#   ./install/install.sh --repo ~/code/dc-forecast                       # everything
#   ./install/install.sh --repo ~/code/dc-forecast --package starter --dry-run
#
# Packages are cumulative: intermediate includes starter, advanced includes intermediate.
# Every package includes the second brain. "all" = advanced + personal files.
# Existing files are skipped unless --force. Files that hold your notes
# (project-brain.md, decisions-log.md, brain-index.md) are never overwritten.
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GLOBAL_KIRO="$HOME/.kiro"
REPO="" PACKAGE="all" PERSONAL=0 FORCE=0 DRY=0 GITHOOK=1
COPIED=0 SKIPPED=0

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) REPO="${2:?--repo needs a path}"; shift 2 ;;
    --package) PACKAGE="${2:?--package needs starter|intermediate|advanced|all}"; shift 2 ;;
    --personal) PERSONAL=1; shift ;;
    --force) FORCE=1; shift ;;
    --dry-run) DRY=1; shift ;;
    --no-git-hook) GITHOOK=0; shift ;;
    -h|--help) usage ;;
    *) echo "Unknown option: $1"; usage ;;
  esac
done

[[ -n "$REPO" ]] || usage
case "$PACKAGE" in
  starter) LEVEL=1 ;; intermediate) LEVEL=2 ;; advanced) LEVEL=3 ;; all) LEVEL=3; PERSONAL=1 ;;
  *) echo "--package must be starter, intermediate, advanced or all"; exit 1 ;;
esac

L1=(steering/no-surprises.md hooks/destructive-guard.json hooks/guardian-scan.json scripts/guardian.py
    hooks/file-header-on-create.json skills/standup.md skills/meeting-notes.md skills/meeting-knowledge.md hooks/meeting-knowledge-on-create.json skills/changelog.md hooks/docs-reminder-on-stop.json)
L2=(skills/sql-review.md hooks/sql-check-on-save.json skills/databricks-setup.md
    skills/atlassian-setup.md)
L3=(skills/steering-doctor.md skills/handoff.md skills/metric-align.md skills/future-purge.md)
PERSONAL_FILES=(steering/explain-mode.md steering/brief-mode.md)
# Old files that newer versions replaced: "path|why". If one is there, it's renamed to .bak so Kiro stops
# loading it. Keep in step with "retiredFiles" in app/public/data/entries.json (npm run sync:check compares them).
RETIRED=(
  ".kiro/hooks/databricks-setup-nudge.json|merged into the SQL quick check on save hook, which now suggests /databricks-setup itself"
)
REMOVED=0

is_protected() { case "$1" in project-brain.md|decisions-log.md|brain-index.md) return 0 ;; *) return 1 ;; esac; }

copy_pack() {  # copy_pack <dest> <file>...
  local dest="$1"; shift
  [[ $DRY -eq 1 ]] || mkdir -p "$dest"
  local f name target verb
  for f in "$@"; do
    [[ -f "$f" ]] || { echo "  warn   missing in pack: $f"; continue; }
    name="$(basename "$f")"; target="$dest/$name"
    if [[ -e "$target" ]] && is_protected "$name"; then echo "  keep   $name (has your notes)"; SKIPPED=$((SKIPPED+1)); continue; fi
    if [[ -e "$target" && $FORCE -eq 0 ]]; then echo "  skip   $name (exists; use --force to overwrite)"; SKIPPED=$((SKIPPED+1)); continue; fi
    if [[ -e "$target" ]]; then verb="update"; else verb="add   "; fi
    if [[ $DRY -eq 1 ]]; then echo "  would $verb $name"; else cp "$f" "$target"; echo "  $verb $name"; fi
    COPIED=$((COPIED+1))
  done
}

retire_old() {
  local item path why f shown=0
  for item in "${RETIRED[@]}"; do
    path="${item%%|*}"; why="${item#*|}"
    case "$path" in "~/"*) f="$HOME/${path#\~/}" ;; *) f="$REPO_ROOT/$path" ;; esac
    [[ -f "$f" ]] || continue
    (( shown )) || { echo; echo "Old files that newer versions replaced"; shown=1; }
    if [[ $DRY -eq 1 ]]; then echo "  would remove $path ($why)"
    else mv -f "$f" "$f.bak"; echo "  remove $path ($why). A copy is kept as $(basename "$f").bak"; fi
    REMOVED=$((REMOVED+1))
  done
}

files_in() { local d="$SRC/$1"; [[ -d "$d" ]] || return 0; find "$d" -maxdepth 1 -type f -name "$2" | sort; }

[[ -d "$REPO" ]] || { echo "Repo path not found: $REPO"; exit 1; }
REPO_ROOT="$(cd "$REPO" && pwd)"; REPO_KIRO="$REPO_ROOT/.kiro"
[[ $DRY -eq 1 ]] && echo "DRY RUN: nothing will be written." && echo

rel=("${L1[@]}"); (( LEVEL >= 2 )) && rel+=("${L2[@]}"); (( LEVEL >= 3 )) && rel+=("${L3[@]}")
steer=() hks=() scr=()
for r in "${rel[@]}"; do
  case "$r" in hooks/*) hks+=("$SRC/$r") ;; scripts/*) scr+=("$SRC/$r") ;; *) steer+=("$SRC/$r") ;; esac
done

echo "${PACKAGE^} package -> $REPO_KIRO"
copy_pack "$REPO_KIRO/steering" "${steer[@]}"
copy_pack "$REPO_KIRO/hooks" "${hks[@]}"
copy_pack "$REPO_KIRO/scripts" "${scr[@]}"

# Guardian's git pre-commit secret scan (also covers commits from GitHub Desktop).
echo; echo "Guardian commit scan -> $REPO/.git/hooks/pre-commit"
PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)" >/dev/null 2>&1; then PY="$c"; break; fi
done
if [[ -z "$PY" ]]; then
  echo "  warn   Python 3.8+ not found. Guardian's hooks and commit scan need it: install Python 3, then run"
  echo "         python3 .kiro/scripts/guardian.py install-git-hook   (from the repo root)"
elif [[ $GITHOOK -eq 0 ]]; then
  echo "  skip   --no-git-hook given"
elif [[ $DRY -eq 1 ]]; then
  echo "  would run: $PY .kiro/scripts/guardian.py install-git-hook"
else
  (cd "$REPO" && "$PY" "$REPO_KIRO/scripts/guardian.py" install-git-hook) | sed 's/^/  /'
fi

if (( LEVEL >= 1 )); then
  echo; echo "Second brain -> $REPO_KIRO and $GLOBAL_KIRO"
  mapfile -t bs < <(files_in second-brain/project/steering '*.md')
  mapfile -t bh < <(files_in second-brain/project/hooks '*.json')
  mapfile -t gs < <(files_in second-brain/global/steering '*.md')
  copy_pack "$REPO_KIRO/steering" "${bs[@]}"
  copy_pack "$REPO_KIRO/hooks" "${bh[@]}"
  copy_pack "$GLOBAL_KIRO/steering" "${gs[@]}"
fi

if [[ $PERSONAL -eq 1 ]]; then
  echo; echo "Personal files -> $GLOBAL_KIRO"
  pf=(); for r in "${PERSONAL_FILES[@]}"; do pf+=("$SRC/$r"); done
  copy_pack "$GLOBAL_KIRO/steering" "${pf[@]}"
fi

retire_old

RM=""; (( REMOVED )) && RM=", $REMOVED $([[ $DRY -eq 1 ]] && echo "would be removed" || echo removed)"
echo; if [[ $DRY -eq 1 ]]; then echo "Done: $COPIED would be copied, $SKIPPED skipped$RM."; else echo "Done: $COPIED copied, $SKIPPED skipped$RM."; fi
echo "Next:"
echo "  1. Open the repo in Kiro and check the Hooks panel lists the new hooks, all turned on."
echo "  2. In a new chat, type #brain-setup to fill in your brain."
(( LEVEL >= 3 )) && echo "  3. Type #steering-doctor to check everything loaded cleanly."
echo "  Optional: commit .kiro/ if others work in this repo too. Your global files stay personal."
echo "  Anyone who clones it runs 'python3 .kiro/scripts/guardian.py install-git-hook' once (Kiro reminds them)."
exit 0
