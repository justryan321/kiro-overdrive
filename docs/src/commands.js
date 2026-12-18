/* Install command builder. Pure functions: no DOM, no global state.
   `o` is { os: 'mac' | 'win', scope: 'project' | 'global' }.
   Every command ends with a setup check (checks.js) that confirms the install worked. */
import { buildCheckBlock, buildPackageCheckBlock } from './checks.js';

export function fileName(e) { return (e.path || '').split(/\s+or\s+|\s{2,}/)[0].split(/[\\/]/).pop() || 'the-file.md'; }
export function isKit(e) { return Array.isArray(e && e.files) && e.files.length > 0; }
export function kitFiles(e) { return (Array.isArray(e.files) ? e.files : []).filter(f => f && f.path && typeof f.content === 'string'); }
export const isHomePath = p => /^~|^%USERPROFILE%/.test(p || '');

export function target(e, explicitPath, o) {
  let p = (explicitPath || e.path || '').split(/\s+or\s+|\s{2,}/)[0].trim();
  if (!p && e.category === 'steering') p = '.kiro/steering/' + (e.id || 'steering') + '.md';
  if (!p || !/\.[a-z0-9]+$/i.test(p)) return null;
  const homePath = /^~|^%USERPROFILE%/.test(p);
  p = p.replace(/^%USERPROFILE%[\\/]?|^~[\\/]?/, '');
  const global = homePath || e.scope === 'global' || (e.scope !== 'project' && !explicitPath && o.scope === 'global');
  const parts = p.split(/[\\/]/).filter(Boolean);
  const file = parts.pop();
  return { dirParts: parts, file, global };
}
export function displayDir(t, o) {
  const rel = t.dirParts.join(o.os === 'win' ? '\\' : '/');
  if (o.os === 'win') return (t.global ? '%USERPROFILE%\\' : '') + rel + '\\';
  return (t.global ? '~/' : '') + rel + '/';
}
function osContent(content) {
  return (content || '').replace(/\r\n/g, '\n').replace(/\n*$/, '\n');
}
export function cmt(text, o) { return o.os === 'mac' ? ': ' + shq(text) : '# ' + text; }
function shq(x) { return "'" + String(x).replace(/'/g, "'\\''") + "'"; }
function psq(x) { return "'" + String(x).replace(/'/g, "''") + "'"; }
export function postInstall(e, o) {
  const cmd = e && e.postInstall && e.postInstall[o.os === 'mac' ? 'mac' : 'win'];
  return cmd ? ['', cmt(`${e.title}: one more step`, o), cmd] : [];
}
export function fileBlock(content, t, o) {
  const body = osContent(content);
  if (o.os === 'mac') {
    const dir = (t.global ? '"$HOME/' : '"') + t.dirParts.join('/') + '"';
    let eof = 'KIRO_EOF'; while (body.includes(eof)) eof += '_';
    return [
      `dir=${dir}; f="$dir/${t.file}"`,
      `mkdir -p "$dir" && { [ -f "$f" ] && cp "$f" "$f.bak"; true; }`,
      `cat > "$f" <<'${eof}'`,
      body + eof,
      `echo "Installed: $f"`
    ].join('\n');
  }
  const dir = t.global ? `Join-Path $HOME '${t.dirParts.join('\\')}'` : `'${t.dirParts.join('\\')}'`;
  const safe = body.replace(/^'@/gm, " '@");
  return [
    `$dir = ${dir}; New-Item -ItemType Directory -Force -Path $dir | Out-Null`,
    `$f = Join-Path (Resolve-Path $dir) '${t.file}'; if (Test-Path $f) { Copy-Item $f "$f.bak" -Force }`,
    `$content = @'`,
    safe + `'@`,
    `[IO.File]::WriteAllText($f, $content)  # UTF-8, no BOM, so the front matter stays first`,
    `Write-Host "Installed: $f"`
  ].join('\n');
}
function updateBlock(content, t, o) {
  const body = osContent(content);
  if (o.os === 'mac') {
    const dir = (t.global ? '"$HOME/' : '"') + t.dirParts.join('/') + '"';
    let eof = 'KIRO_EOF'; while (body.includes(eof)) eof += '_';
    return [
      `dir=${dir}; f="$dir/${t.file}"`,
      `if [ -e "$f" ]; then echo "Kept (already there): $f"; else`,
      `mkdir -p "$dir"`,
      `cat > "$f" <<'${eof}'`,
      body + eof,
      `echo "Added: $f"; fi`
    ].join('\n');
  }
  const dir = t.global ? `Join-Path $HOME '${t.dirParts.join('\\')}'` : `'${t.dirParts.join('\\')}'`;
  const safe = body.replace(/^'@/gm, " '@");
  return [
    `$dir = ${dir}; New-Item -ItemType Directory -Force -Path $dir | Out-Null`,
    `$f = Join-Path (Resolve-Path $dir) '${t.file}'`,
    `if (Test-Path $f) { Write-Host "Kept (already there): $f" } else {`,
    `$content = @'`,
    safe + `'@`,
    `[IO.File]::WriteAllText($f, $content); Write-Host "Added: $f" }`
  ].join('\n');
}
/* Files you fill in yourself. Update never replaces them (the installers keep the same list). */
export const PROTECTED = ['brain-index.md', 'project-brain.md', 'decisions-log.md'];
/* Update: add the file if it's missing, replace it if Overdrive's copy has changed (old copy kept as .bak),
   leave it if it's the same. A hook you turned off stays off. */
function refreshBlock(content, t, o) {
  const body = osContent(content);
  const hook = /\.json$/i.test(t.file);
  if (o.os === 'mac') {
    const dir = (t.global ? '"$HOME/' : '"') + t.dirParts.join('/') + '"';
    let eof = 'KIRO_EOF'; while (body.includes(eof)) eof += '_';
    return [
      `dir=${dir}; f="$dir/${t.file}"`,
      `mkdir -p "$dir"`,
      `cat > "$f.new" <<'${eof}'`,
      body + eof,
      `if [ ! -e "$f" ]; then mv "$f.new" "$f"; echo "Added: $f"`,
      'else',
      ...(hook ? [`  if grep -Eq '"enabled"[[:space:]]*:[[:space:]]*false' "$f"; then sed 's/"enabled": true/"enabled": false/' "$f.new" > "$f.tmp" && mv "$f.tmp" "$f.new"; fi`] : []),
      `  if cmp -s "$f" "$f.new"; then rm -f "$f.new"; echo "Already up to date: $f"`,
      `  else cp "$f" "$f.bak" && mv "$f.new" "$f" && echo "Updated: $f (old copy kept as $f.bak)"; fi`,
      'fi'
    ].join('\n');
  }
  const dir = t.global ? `Join-Path $HOME '${t.dirParts.join('\\')}'` : `'${t.dirParts.join('\\')}'`;
  const safe = body.replace(/^'@/gm, " '@");
  return [
    `$dir = ${dir}; New-Item -ItemType Directory -Force -Path $dir | Out-Null`,
    `$f = Join-Path (Resolve-Path $dir) '${t.file}'`,
    `$content = @'`,
    safe + `'@`,
    `if (-not (Test-Path $f)) { [IO.File]::WriteAllText($f, $content); Write-Host "Added: $f" }`,
    `else {`,
    `  $old = [IO.File]::ReadAllText($f)`,
    ...(hook ? [`  if ($old -match '"enabled"\\s*:\\s*false') { $content = $content.Replace('"enabled": true', '"enabled": false') }`] : []),
    `  if ($old -ceq $content) { Write-Host "Already up to date: $f" }`,
    `  else { Copy-Item $f "$f.bak" -Force; [IO.File]::WriteAllText($f, $content); Write-Host "Updated: $f (old copy kept as $f.bak)" }`,
    `}`
  ].join('\n');
}
function patchBlock(p, t, o) {
  if (o.os === 'mac') {
    const f = (t.global ? '"$HOME/' : '"') + t.dirParts.join('/') + '/' + t.file + '"';
    return [
      `f=${f}; after=${shq(p.after)}; line=${shq(p.line)}`,
      `if grep -qxF -- "$line" "$f"; then echo "Already up to date: ${t.file}";`,
      `elif grep -qxF -- "$after" "$f"; then awk -v a="$after" -v l="$line" '{print} $0==a{print l}' "$f" > "$f.tmp" && mv "$f.tmp" "$f" && echo "Updated: ${t.file} (added 1 line)";`,
      `else echo "Couldn't find the \\"$after\\" heading in ${t.file}. Add this line yourself: $line"; fi`
    ].join('\n');
  }
  const fp = t.global ? `Join-Path $HOME '${t.dirParts.join('\\')}\\${t.file}'` : `'${t.dirParts.join('\\')}\\${t.file}'`;
  return [
    `$f = ${fp}; $after = ${psq(p.after)}; $line = ${psq(p.line)}`,
    `$c = [IO.File]::ReadAllText((Resolve-Path $f)); $nl = if ($c.Contains("\`r\`n")) { "\`r\`n" } else { "\`n" }`,
    `if ($c.Contains($line)) { Write-Host "Already up to date: ${t.file}" }`,
    `elseif ($c.Contains($after + $nl)) { [IO.File]::WriteAllText((Resolve-Path $f), $c.Replace($after + $nl, $after + $nl + $line + $nl)); Write-Host "Updated: ${t.file} (added 1 line)" }`,
    `else { Write-Host "Couldn't find the '$after' heading in ${t.file}. Add this line yourself: $line" }`
  ].join('\n');
}
/* Retired files: ones a newer version replaced. If present, they're moved to <name>.bak (Kiro only loads
   .md and .json, so they stop running, and nothing is lost) and the command prints why. */
export function retiredFiles(entries) {
  const seen = new Set();
  return entries.flatMap(e => (Array.isArray(e.retiredFiles) ? e.retiredFiles : []).filter(r => r && r.path && r.why).map(r => ({ ...r, entry: e })))
    .filter(r => !seen.has(r.path) && seen.add(r.path));
}
function retireBlock(r, o) {
  const t = target(r.entry, r.path, o);
  if (!t) return '';
  const why = r.why.replace(/\*\*|`/g, '');
  if (o.os === 'mac') {
    const f = (t.global ? '"$HOME/' : '"') + [...t.dirParts, t.file].join('/') + '"';
    return [
      `f=${f}; why=${shq(why)}`,
      `if [ -f "$f" ]; then mv -f "$f" "$f.bak" && echo "Removed: $f ($why). A copy is kept as $f.bak"; fi`
    ].join('\n');
  }
  const rel = [...t.dirParts, t.file].join('\\');
  const fp = t.global ? `Join-Path $HOME '${rel}'` : `'${rel}'`;
  return [
    `$f = ${fp}; $why = ${psq(why)}`,
    `if (Test-Path $f) { Move-Item -Force $f "$f.bak"; Write-Host "Removed: $f ($why). A copy is kept as $f.bak" }`
  ].join('\n');
}
function retireLines(entries, o) {
  const list = retiredFiles(entries);
  if (!list.length) return [];
  return ['', cmt('Old files that newer versions replaced: removed if you have them, each kept as a .bak copy', o), ...list.map(r => retireBlock(r, o)).filter(Boolean)];
}
export function buildUpdateCommand(e, o, all = [e]) {
  const lines = [cmt(`${e.title}: update. Adds missing files and replaces changed ones (old copy kept as .bak). Your brain files are kept as they are.`, o)];
  kitFiles(e).forEach(f => {
    const t = target(e, f.path, o);
    lines.push('', cmt(f.path, o), PROTECTED.includes(t.file) ? updateBlock(f.content, t, o) : refreshBlock(f.content, t, o));
  });
  (Array.isArray(e.updatePatches) ? e.updatePatches : []).forEach(p => { if (p && p.path && p.after && p.line) lines.push('', cmt(`add a missing line to ${p.path}`, o), patchBlock(p, target(e, p.path, o), o)); });
  lines.push(...retireLines([e], o));
  lines.push(...postInstall(e, o));
  lines.push('', buildCheckBlock([e], o, all));
  return lines.join('\n');
}
/* `all` is every entry: the check needs them to tell whether a tool this one depends on is installed. */
export function buildCommand(e, t, o, all = [e]) {
  if (!isKit(e)) return [fileBlock(e.content, t, o), ...retireLines([e], o), '', buildCheckBlock([e], o, all)].join('\n');
  const files = kitFiles(e);
  const needsRepo = files.some(f => !isHomePath(f.path));
  const lines = [cmt(`${e.title}: installs ${files.length} files${needsRepo ? '. Run from your repo’s root folder.' : '.'}`, o)];
  files.forEach(f => lines.push('', cmt(f.path, o), fileBlock(f.content, target(e, f.path, o), o)));
  lines.push(...retireLines([e], o));
  lines.push(...postInstall(e, o));
  lines.push('', buildCheckBlock([e], o, all));
  return lines.join('\n');
}
/* `data` is { entries, packages }: everything, so the check script written into the repo is the full one. */
export function buildPackageCommand(p, entries, o, data = { entries, packages: [p] }) {
  const lines = [cmt(`${p.name} package: adds every file you don't have yet. Files you already have are kept. Run from your repo's root folder.`, o)];
  entries.forEach(e => {
    if (isKit(e)) {
      lines.push('', cmt(`${e.title} (${kitFiles(e).length} files)`, o));
      kitFiles(e).forEach(f => { const t = target(e, f.path, o); if (t) lines.push(updateBlock(f.content, t, o)); });
      (Array.isArray(e.updatePatches) ? e.updatePatches : []).forEach(pt => { if (pt && pt.path && pt.after && pt.line) { const t = target(e, pt.path, o); if (t) lines.push(patchBlock(pt, t, o)); } });
    } else if (e.content && e.path) {
      const t = target(e, e.path, o);
      if (t) lines.push('', cmt(e.title, o), updateBlock(e.content, t, o));
    }
  });
  lines.push(...retireLines(entries, o));
  entries.forEach(e => lines.push(...postInstall(e, o)));
  lines.push('', buildPackageCheckBlock(p, data.entries, data.packages, o));
  return lines.join('\n');
}

/* Packages: each one includes the package it extends. */
export function pkgItems(p, packages, depth = 0) {
  if (!p || depth > 5) return [];
  const parent = p.extends ? packages.find(x => x.id === p.extends) : null;
  const inherited = parent ? pkgItems(parent, packages, depth + 1).map(x => ({ ...x, own: false, from: x.from || parent.name })) : [];
  const own = (Array.isArray(p.items) ? p.items : []).filter(x => x && x.id).map(x => ({ ...x, own: true, from: p.name }));
  const seen = new Set(); const out = [];
  [...inherited, ...own].forEach(x => { if (!seen.has(x.id)) { seen.add(x.id); out.push(x); } });
  return out;
}
/* The "Required:" lines from each entry's installSteps, in order. */
export function requiredSteps(entries) {
  const out = [];
  entries.forEach(e => (e.installSteps || '').split('\n').map(s => s.trim()).filter(s => /^required:/i.test(s)).forEach(s => out.push({ entry: e, text: s.replace(/^required:\s*/i, '') })));
  return out;
}
