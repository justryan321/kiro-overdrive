// Compares the clone with Incorta and writes the change document.
// A folder here is a Map: path -> { text } or { dataUrl }.
const GENERATED = new Set(["src/routeTree.gen.ts", "db/snapshot.json", "bun.lock"]);
const PLATFORM = {
  "src/server/auth.ts": "is marked PLATFORM-OWNED, do not edit or delete",
  "src/server.ts": "holds the Incorta login gate that must run before every request",
  "src/server/incorta.ts": "is the platform's connection layer to Incorta data",
  "bunfig.toml": "holds the platform's package safety settings",
  "run.sh": "is how the platform starts the app",
  "vite.config.ts": "is how the platform builds the app",
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const contentOf = (root, rel) => {
  const f = root.get(rel);
  return f ? (f.text ?? f.dataUrl) : null;
};

export function compare(from, to) {
  const out = { added: [], removed: [], modified: [] };
  for (const rel of [...new Set([...from.keys(), ...to.keys()])].sort()) {
    if (GENERATED.has(rel)) continue;
    if (!from.has(rel)) out.added.push(rel);
    else if (!to.has(rel)) out.removed.push(rel);
    else if (contentOf(from, rel) !== contentOf(to, rel)) out.modified.push(rel);
  }
  out.all = [...out.added, ...out.modified, ...out.removed];
  return out;
}

// ---------- line diff -> find/replace steps ----------

const splitLines = (text) => text.split("\n");

/** Changed ranges as { a0, a1, b0, b1 } line indexes; null if too big to diff. */
function diffLines(a, b) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const n = a.length - s - e;
  const m = b.length - s - e;
  if (n * m > 9_000_000) return null;
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i * w + j] =
        a[s + i] === b[s + j]
          ? lcs[(i + 1) * w + j + 1] + 1
          : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
  const ranges = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[s + i] === b[s + j]) {
      i++;
      j++;
      continue;
    }
    const start = [i, j];
    while ((i < n || j < m) && !(i < n && j < m && a[s + i] === b[s + j])) {
      if (j >= m || (i < n && lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) i++;
      else j++;
    }
    ranges.push({ a0: s + start[0], a1: s + i, b0: s + start[1], b1: s + j });
  }
  return ranges;
}

const occurrences = (text, find) => {
  let count = 0;
  for (let at = text.indexOf(find); at !== -1; at = text.indexOf(find, at + 1)) count++;
  return count;
};

/**
 * Steps that turn `before` into `after`. Every `find` occurs exactly once at the
 * moment it is applied. Returns null when a full replacement is the better (or
 * only safe) instruction. The steps are replayed here before being trusted.
 */
export function editSteps(before, after) {
  const a = splitLines(before);
  const b = splitLines(after);
  const ranges = diffLines(a, b);
  if (!ranges) return null;
  const touched = ranges.reduce((t, r) => t + Math.max(r.a1 - r.a0, r.b1 - r.b0), 0);
  if (touched > 0.6 * Math.max(a.length, b.length)) return null;

  let blocks = ranges.map((r) => ({ ...r, pad: 2 }));
  for (let round = 0; round < 200; round++) {
    const grown = [];
    for (const r of blocks) {
      const up = Math.min(r.pad, r.a0);
      const down = Math.min(r.pad, a.length - r.a1);
      const next = { a0: r.a0 - up, a1: r.a1 + down, b0: r.b0 - up, b1: r.b1 + down, pad: 0 };
      const last = grown[grown.length - 1];
      if (last && next.a0 <= last.a1) {
        last.a1 = Math.max(last.a1, next.a1);
        last.b1 = Math.max(last.b1, next.b1);
      } else grown.push(next);
    }
    let text = before;
    let clash = -1;
    const steps = grown.map((g, i) => {
      const [x, y] = [a.slice(g.a0, g.a1), b.slice(g.b0, g.b1)];
      // Blank edge lines are easily lost in copy and paste, so leave them out.
      const blankAt = (k) => x.length > 1 && y.length > 1 && !x.at(k).trim() && x.at(k) === y.at(k);
      while (blankAt(0)) x.shift(), y.shift();
      while (blankAt(-1)) x.pop(), y.pop();
      const [find, replace] = [x.join("\n"), y.join("\n")];
      if (clash === -1 && (!find.trim() || occurrences(text, find) !== 1)) clash = i;
      if (clash === -1) text = text.replace(find, () => replace);
      return { find, replace, line: g.a0 + 1, where: enclosing(a, g.a0) };
    });
    if (clash === -1) return text === after ? steps : null;
    grown[clash].pad = 2;
    blocks = grown;
  }
  return null;
}

function enclosing(lines, index) {
  for (let i = Math.min(index + 2, lines.length - 1); i >= 0; i--) {
    const m = lines[i].match(
      /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|const|let|class|interface|type)\s+([A-Za-z_$][\w$]*)/,
    );
    if (m) return m[1];
  }
  return "";
}


const fenced = (text, lang = "") => {
  const longest = Math.max(2, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}${lang}\n${text}\n${ticks}`;
};
const langOf = (rel) =>
  ({ ts: "ts", tsx: "tsx", js: "js", css: "css", json: "json", md: "md", sh: "bash" })[rel.split(".").pop()] ?? "";

function packageChanges(incorta, dev) {
  const [was, now] = [incorta, dev].map((r) => JSON.parse(contentOf(r, "package.json") ?? "{}"));
  return ["dependencies", "devDependencies"].flatMap((group) => {
    const [x, y] = [was[group] ?? {}, now[group] ?? {}];
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].sort().flatMap((name) => {
      if (x[name] === y[name]) return [];
      if (!x[name]) return [`add \`${name}\` \`${y[name]}\``];
      if (!y[name]) return [`remove \`${name}\``];
      return [`change \`${name}\` from \`${x[name]}\` to \`${y[name]}\``];
    });
  });
}

function mentions(root) {
  const tables = new Set();
  const settings = new Set();
  for (const [rel, f] of root) {
    if (!/^src\/.*\.tsx?$/.test(rel)) continue;
    const code = f.text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    for (const m of code.matchAll(/"(\w+)"\."(\w+)"/g)) tables.add(`${m[1]}.${m[2]}`);
    for (const m of code.matchAll(/(?:process|import\.meta)\.env\.(\w+)/g)) settings.add(m[1]);
  }
  return { tables, settings };
}

export function writeUp({ incorta, dev, app, title, notes, date }) {
  const diff = compare(incorta, dev);
  const [before, after] = [mentions(incorta), mentions(dev)];
  const newTables = [...after.tables].filter((t) => !before.tables.has(t));
  const newSettings = [...after.settings].filter((t) => !before.settings.has(t));
  const packages = packageChanges(incorta, dev);
  const list = (names) => names.map((t) => `\`${t}\``).join(", ");

  const notice = [];
  for (const f of diff.all)
    if (PLATFORM[f]) notice.push(`**Platform file changed:** \`${f}\` ${PLATFORM[f]}. Ask me to confirm before editing it.`);
  if (newTables.length) notice.push(`**New Incorta tables used:** ${list(newTables)}. They must exist, and users need access to them.`);
  if (newSettings.length) notice.push(`**New settings needed:** ${list(newSettings)}. Set them in Incorta; values are not in this document.`);
  if (packages.length) notice.push(`**Packages changed:** ${packages.join("; ")}. Run \`bun install\` afterwards so \`bun.lock\` updates itself.`);
  if (diff.all.includes("db/schema.ts")) notice.push("**App database changed:** after editing `db/schema.ts`, run `appdb push`. It also updates `db/snapshot.json`.");
  if ([...diff.added, ...diff.removed].some((f) => f.startsWith("src/routes/")))
    notice.push("Pages were added or removed. `src/routeTree.gen.ts` regenerates itself; do not edit it.");

  let number = 0;
  const heading = (rel, action) => `### ${++number}. \`${rel}\` (${action})`;
  const first = (f) => (f === "package.json" ? 0 : 1); // later files may import what it adds
  const sections = [...diff.all]
    .sort((x, y) => first(x) - first(y) || x.localeCompare(y))
    .map((rel) => {
      if (diff.removed.includes(rel)) return `${heading(rel, "delete")}\n\nDelete this file.`;
      const isNew = diff.added.includes(rel);
      const action = isNew ? "new file" : "replace whole file";
      const { text } = dev.get(rel);
      if (text === undefined || text.length > 60_000)
        return `${heading(rel, action)}\n\nToo large to print here. I will upload it separately as \`${rel}\`. Ask me for it if it is missing.`;
      const steps = isNew ? null : editSteps(contentOf(incorta, rel), text);
      if (!steps)
        return `${heading(rel, action)}\n\n${isNew ? "Create this file with exactly this content:" : "Replace the whole file with:"}\n\n${fenced(text.replace(/\n$/, ""), langOf(rel))}`;
      const body = steps.map(
        (s, i) =>
          `**Edit ${i + 1} of ${steps.length}** (near line ${s.line}${s.where ? `, at \`${s.where}\`` : ""})\n\nFind:\n\n${fenced(s.find, langOf(rel))}\n\nReplace with:\n\n${fenced(s.replace, langOf(rel))}`,
      );
      return `${heading(rel, plural(steps.length, "edit"))}\n\n${body.join("\n\n")}`;
    });
  const rows = [
    ...diff.modified.map((f) => `| \`${f}\` | changed |`),
    ...diff.added.map((f) => `| \`${f}\` | new |`),
    ...diff.removed.map((f) => `| \`${f}\` | deleted |`),
  ];

  return `# ${title}

${app ? `**Incorta app: ${app}.** These edits are for this app only. If this is a different app, stop and tell me.\n\n` : ""}Update this app with the edits below. They were written and tried in a local copy of this app on ${date}. ${plural(diff.all.length, "file")} to update.

## Rules

- Make exactly these edits and nothing else. Do not reformat, rename, tidy or improve other code.
- Work from top to bottom. Each "Find" text appears exactly once in its file at the point you reach it.
- If a "Find" text is missing or appears more than once, stop and tell me which one. The app has changed since this was prepared, so do not guess.

## What changes and why

${notes || "_No notes were written for this change._"}

## Files

| File | Action |
| --- | --- |
${rows.join("\n")}

## Needs attention

${notice.length ? notice.map((n) => `- ${n}`).join("\n") : "Nothing special: no new packages, tables, settings or platform files."}

## Edits

${sections.join("\n\n")}

## After applying

1. ${packages.length ? "Run `bun install`, then run" : "Run"} \`bun run build\`. This is the first full type-check of these edits. If it reports a type error, make the smallest fix and tell me what you changed.
2. Reply with the list of files you changed and anything that differs from the edits above.
`;
}
