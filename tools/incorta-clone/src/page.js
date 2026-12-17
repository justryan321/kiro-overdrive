import { PGlite, types } from "@electric-sql/pglite";

import { compileScripts, compileStyles } from "./compile.js";
import { compare, writeUp } from "./handoff.js";
import { loadSampleData, tablesIn } from "./sample-data.js";

const $ = (id) => document.getElementById(id);
const bytesOf = (id) => Uint8Array.from(atob($(id).textContent.trim()), (c) => c.charCodeAt(0));
const unzip = (bytes) => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")));

const state = {
  incorta: new Map(), // what is live
  dev: new Map(), // the working copy
  samples: new Map(), // "Sample data" CSVs
  notes: "",
  folder: null, // directory handle, when the browser supports live reading
  name: "", // the clone being worked on, which is also its folder name
  app: "", // the app it belongs to: the name of the folder around it
  root: "", // path of that folder inside the one that was picked
  dir: null, // the folder that was picked, when the browser supports live reading
  several: false, // more than one app to switch to
  connected: false,
  url: "/",
  errors: [],
};

// ---------- reading the folder ----------
const SKIP = /(^|\/)(node_modules|\.DS_Store|Thumbs\.db|\.env(\..+)?)(\/|$)|^(\.kiro|\.vscode|\.idea|\.git|dist|\.output|\.tanstack|\.nitro|CHANGE-NOTES\.md)(\/|$)/;
const TEXT = /\.(tsx?|jsx?|mjs|cjs|json|css|md|html|toml|lock|sh|txt|ya?ml|csv|sql)$/i;
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", ico: "image/x-icon", woff2: "font/woff2" };

const seen = new Map(); // path -> { stamp, entry }, so unchanged files aren't re-read
async function readEntry(path, file) {
  const stamp = `${file.lastModified}:${file.size}`;
  const old = seen.get(path);
  if (old?.stamp === stamp) return old.entry;
  let entry;
  if (TEXT.test(path)) entry = { text: (await file.text()).replace(/\r\n/g, "\n") };
  else {
    let bin = "";
    for (const b of new Uint8Array(await file.arrayBuffer())) bin += String.fromCharCode(b);
    entry = { dataUrl: `data:${MIME[path.split(".").pop().toLowerCase()] ?? "application/octet-stream"};base64,${btoa(bin)}` };
  }
  seen.set(path, { stamp, entry });
  return entry;
}

async function* walk(dir, prefix = "") {
  for await (const [name, handle] of dir.entries()) {
    const path = prefix + name;
    if (handle.kind === "directory") {
      const inApp = /(^|\/)src\//.test(`${prefix}`);
      if (inApp || !/^(node_modules|\.git|dist|Backups)$/.test(name)) yield* walk(handle, `${path}/`);
    } else yield [path, await handle.getFile()];
  }
}

/**
 * Every clone in the picked files: a folder next to "Incorta" that also holds an
 * app. `root` is the path of the folder around both ("" when that was picked),
 * and `app` is that folder's name.
 */
function clonesIn(files, picked) {
  const appName = (root) => {
    const name = root.split("/").at(-2) ?? picked;
    return name === "Incorta-App" ? "" : name; // older layout: one app, without a folder of its own
  };
  const apps = files.map(([p]) => p.match(/^(.*?)([^/]+)\/package\.json$/)).filter(Boolean);
  const roots = new Set(apps.filter((m) => m[2] === "Incorta").map((m) => m[1]));
  return apps
    .filter((m) => m[2] !== "Incorta" && roots.has(m[1]))
    .map((m) => ({ root: m[1], clone: m[2], app: appName(m[1]) }))
    .sort((x, y) => x.app.localeCompare(y.app) || x.clone.localeCompare(y.clone) || x.root.localeCompare(y.root));
}

/** Sorts files into the folders. Returns true if anything differs from before. */
async function take(files, root, clone) {
  const next = { incorta: new Map(), dev: new Map(), samples: new Map(), notes: "" };
  for (const [p, file] of files) {
    if (!p.startsWith(root) || /(^|\/)(node_modules|\.git)\//.test(p)) continue;
    const [, folder, rest] = p.slice(root.length).match(/^([^/]+)\/(.+)$/) ?? [];
    if (folder === "Sample data") {
      if (/\.csv$/i.test(rest)) next.samples.set(rest, (await readEntry(p, file)).text);
    } else if (folder === clone && rest === "CHANGE-NOTES.md") next.notes = (await readEntry(p, file)).text;
    else if ((folder === "Incorta" || folder === clone) && !SKIP.test(rest))
      next[folder === "Incorta" ? "incorta" : "dev"].set(rest, await readEntry(p, file));
  }
  const same = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
  const appChanged = !same(state.dev, next.dev) || !same(state.samples, next.samples);
  Object.assign(state, next);
  return appChanged;
}

// ---------- folders opened before ----------
// Browsers don't let a page open a folder by its path, so the page keeps what it
// was allowed to open instead: every Incorta-App folder picked here, and the apps
// in it. All copies of Run Clone.html in this browser share the list.
const opened = (() => {
  let db;
  const ask = (r) => new Promise((ok, no) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => no(r.error))));
  const store = async (mode) => {
    db ??= await new Promise((ok, no) => {
      const r = indexedDB.open("incorta-clone", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("folders", { keyPath: "id" });
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    return db.transaction("folders", mode).objectStore("folders");
  };
  return {
    all: async () => {
      try {
        return await ask((await store("readonly")).getAll());
      } catch {
        return []; // storage switched off: the page works as before
      }
    },
    put: async (f) => ask((await store("readwrite")).put(f)).catch(() => {}),
    drop: async (id) => ask((await store("readwrite")).delete(id)).catch(() => {}),
  };
})();
let saved = []; // what `opened` holds

/** Where this page is, as the computer shows it, when it was opened from a file. */
const pageFile = location.protocol === "file:" ? decodeURIComponent(location.pathname) : "";
const pageFolder = (() => {
  const p = pageFile.replace(/\/[^/]*$/, "");
  return /^\/[A-Za-z]:/.test(p) ? p.slice(1).replace(/\//g, "\\") : p;
})();

/** True if the picked folder holds this very page, so its path is known. */
async function holdsThisPage(dir) {
  if (!pageFile) return false;
  try {
    const file = await (await dir.getFileHandle(pageFile.split("/").at(-1))).getFile();
    return Math.abs(file.lastModified - Date.parse(document.lastModified)) < 2000;
  } catch {
    return false;
  }
}
const appKey = (c) => `${c.root}|${c.clone}`;

/** Remembers a picked folder and the apps in it. Returns its record. */
async function remember(dir, clones) {
  const apps = clones.map(({ root, app, clone }) => ({ root, app, clone }));
  let f;
  for (const o of saved) if (await o.handle.isSameEntry(dir).catch(() => false)) f = o;
  f ??= { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, where: "", hidden: [] };
  Object.assign(f, { handle: dir, apps, where: (await holdsThisPage(dir)) ? pageFolder : f.where });
  f.name = dir.name;
  if (!saved.includes(f)) saved.push(f);
  await opened.put(f);
  showSaved();
  return f;
}

/** Takes an app off the list. It comes back if it is chosen from its folder again. */
async function forget(f, c) {
  f.hidden = [...(f.hidden ?? []), appKey(c)];
  if (f.apps.some((a) => !f.hidden.includes(appKey(a)))) await opened.put(f);
  else {
    saved = saved.filter((o) => o !== f);
    await opened.drop(f.id);
  }
  showSaved();
  paint();
}

/** Every remembered app, in one list. */
const savedApps = () =>
  saved
    .flatMap((f) => f.apps.filter((c) => !f.hidden?.includes(appKey(c))).map((c) => ({ f, c })))
    .sort((x, y) => x.c.app.localeCompare(y.c.app) || x.c.clone.localeCompare(y.c.clone) || (x.f.where || x.f.name).localeCompare(y.f.where || y.f.name));

const placeOf = (f) => f.where || `In a folder called ${f.name}`;

function appButton({ f, c }, onclick) {
  return el(
    "button",
    { type: "button", onclick },
    ...(c.app ? [el("strong", { textContent: c.app }), el("span", { textContent: c.clone })] : [el("strong", { textContent: c.clone })]),
    el("small", { textContent: placeOf(f) }),
  );
}

function showSaved() {
  const list = $("saved");
  if (!list) return; // an app is open
  const all = savedApps();
  $("saved-box").hidden = !all.length;
  list.replaceChildren(
    ...all.map((s) =>
      el(
        "div",
        { className: "app" },
        appButton(s, () => openSaved(s.f, s.c)),
        el("button", { type: "button", className: "forget", textContent: "Forget", title: `Take ${s.c.app || s.c.clone} off this list. Its files stay.`, onclick: () => forget(s.f, s.c) }),
      ),
    ),
  );
  $("begin").textContent = all.length ? "Open another Incorta-App folder" : "Open Incorta-App folder";
  $("begin").classList.toggle("main", !all.length);
}

/** Opens a remembered app. The browser asks once per visit unless allowed on every visit. */
async function openSaved(f, c) {
  say("");
  $("choose").close();
  try {
    if ((await f.handle.queryPermission({ mode: "read" })) !== "granted" && (await f.handle.requestPermission({ mode: "read" })) !== "granted")
      return say(`The browser wasn't allowed to read ${f.name}. Choose the app again and allow it.`);
  } catch {
    return say(`${f.name} can't be opened from here any more. Choose Open Incorta-App folder and pick it again.`);
  }
  await follow(f.handle, false, c);
}

/** Folders in the list that the browser may still read get their app list brought up to date. */
async function refreshSaved() {
  for (const f of saved) {
    try {
      if ((await f.handle.queryPermission({ mode: "read" })) !== "granted") continue;
      const files = [];
      for await (const p of packages(f.handle)) files.push([p]);
      const apps = clonesIn(files, f.name).map(({ root, app, clone }) => ({ root, app, clone }));
      if (JSON.stringify(apps) === JSON.stringify(f.apps)) continue;
      f.apps = apps;
      await opened.put(f);
    } catch {
      // moved or deleted: it stays listed until opened or forgotten
    }
  }
  showSaved();
  paint();
}

/** The package.json files a folder's apps would have, without reading the rest. */
async function* packages(dir, prefix = "", depth = 0) {
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind === "file" && name === "package.json") yield prefix + name;
    else if (handle.kind === "directory" && depth < 2 && !/^(node_modules|\.git|dist|Backups|src)$/.test(name)) yield* packages(handle, `${prefix}${name}/`, depth + 1);
  }
}

// ---------- local database ----------
let dbKey;
let dbReady;
function database() {
  const key = [...state.samples].flat();
  if (dbKey && key.length === dbKey.length && key.every((k, i) => k === dbKey[i])) return dbReady;
  dbKey = key;
  const asText = (v) => v; // Incorta returns bigint and numeric as text
  dbReady = (async () => {
    const [wasm, initdb, data] = await Promise.all(["pg-wasm", "pg-initdb", "pg-data"].map((id) => unzip(bytesOf(id)).arrayBuffer()));
    const db = await PGlite.create({
      pgliteWasmModule: await WebAssembly.compile(wasm),
      initdbWasmModule: await WebAssembly.compile(initdb),
      fsBundle: new Blob([data]),
      parsers: { [types.INT8]: asText, [types.NUMERIC]: asText },
    });
    await loadSampleData(db, state.samples);
    return db;
  })();
  return dbReady;
}
window.__dcSql = async (sql) => {
  try {
    return { rows: (await (await database()).query(sql)).rows };
  } catch (e) {
    const text = String(e.message);
    const table = text.match(/relation "([^"]+)" does not exist/)?.[1];
    if (table) return { error: `No sample data for the Incorta table ${table}. Add "Sample data/${table}.csv", or ask Kiro to make up sample data for it.` };
    if (/column .* does not exist/.test(text)) return { error: `${text}. Check the column names in that table's file in "Sample data".` };
    return { error: text };
  }
};

// ---------- running the app ----------
const frameCode = $("frame-code").textContent;
const safe = (code) => code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
let vendorNames;
let vendorCss;
let runId = 0;

async function run() {
  const id = ++runId;
  state.errors = [];
  const { modules, errors } = compileScripts(state.dev, vendorNames);
  let css = "";
  try {
    css = await compileStyles(state.dev, vendorCss);
  } catch (e) {
    errors.push({ file: "styles", message: e.message });
  }
  if (id !== runId) return;
  state.errors = errors;
  paint();
  // Keep showing the last working version while there are errors to fix.
  if (errors.length) return;
  const scripts = [...modules].map(
    ([name, m]) =>
      `<script>__def(${safe(JSON.stringify(name))},${safe(JSON.stringify(m.map))},function(require,module,exports){${safe(m.code)}\n});\n//# sourceURL=${name.replace(/\?/g, "-")}</script>`,
  );
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, "<\\/style")}</style></head><body><script>window.__start=${safe(JSON.stringify({ url: state.url }))}</script><script>${frameCode}</script>${scripts.join("")}<script>__run()</script></body></html>`;
  const frame = document.createElement("iframe");
  frame.title = state.name;
  frame.srcdoc = html;
  $("stage").replaceChildren(frame);
}
window.__dcAt = (href) => (state.url = href);
window.__dcStarted = () => (document.documentElement.dataset.ready = String(runId));
window.__dcError = (text) => {
  const spot = text.match(/(src\/[^\s:()]+):(\d+)/);
  const message = text.split("\n")[0];
  if (state.errors.some((e) => e.message === message)) return;
  state.errors.push({ file: spot ? `${spot[1]}, line ${spot[2]}` : "while running", message });
  paint();
};

// ---------- the bar, problems and change write-up ----------
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};

function paint() {
  const diff = compare(state.incorta, state.dev);
  const n = diff.all.length;
  const name = state.app && !state.name.startsWith(state.app) ? `${state.app}: ${state.name}` : state.name;
  document.title = name || "Incorta clone";
  $("name").textContent = name || "Incorta clone";
  $("source").textContent = !state.connected
    ? ""
    : state.folder
      ? "Following the clone's folder. Saved edits appear here."
      : "Showing the folder as it was when you picked it.";
  $("connect").textContent = state.connected ? (state.folder ? "Open another folder" : "Reload folder") : "Open Incorta-App folder";
  $("connect").classList.toggle("main", !state.connected);
  $("changes").textContent = n ? `Changes for Incorta (${n})` : "Changes for Incorta";
  $("changes").classList.toggle("main", state.connected && n > 0);
  $("changes").hidden = !state.connected;
  $("switch").hidden = !(state.connected && state.several);
  $("for-app").textContent = state.app ? `Only for ${state.app}. Paste the prompt into that app's AI builder in Incorta.` : "";
  const madeUp = [...tablesIn(state.samples).values()].filter((t) => t.madeUp).map((t) => t.table);
  $("made-up").hidden = !madeUp.length;
  $("made-up").textContent = `Made-up data: ${madeUp.join(", ")}.`;

  $("problems").hidden = !state.errors.length;
  $("problems").replaceChildren(
    el("strong", { textContent: state.errors.length === 1 ? "1 problem to fix" : `${state.errors.length} problems to fix` }),
    ...state.errors.slice(0, 6).map((e) => el("p", {}, el("code", { textContent: e.file }), ` ${e.message}`)),
  );

  const label = { added: "New", modified: "Changed", removed: "Deleted" };
  $("files").replaceChildren(
    ...Object.keys(label).flatMap((k) => diff[k].map((f) => el("li", {}, el("span", { textContent: label[k] }), el("code", { textContent: f })))),
  );
  $("none").hidden = n > 0;
  $("some").hidden = n === 0;
  const blocked = state.errors.length > 0;
  $("blocked").hidden = !blocked;
  $("write").disabled = blocked;
  $("no-notes").hidden = Boolean(notesText());
}

const notesText = () => state.notes.replace(/<!--[\s\S]*?-->/g, "").trim();

function writeDocument() {
  const now = new Date();
  const two = (n) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const title = $("title").value.trim() || "Changes";
  const text = writeUp({ incorta: state.incorta, dev: state.dev, app: state.app, title, notes: notesText(), date });
  $("doc").value = text;
  $("result").hidden = false;
  $("download").onclick = () => {
    const a = el("a", {
      href: URL.createObjectURL(new Blob([text], { type: "text/markdown" })),
      download: `${date} ${`${state.app} ${title}`.replace(/[^\p{L}\p{N}]+/gu, " ").trim()}.md`,
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $("copy").onclick = async () => {
    $("doc").select();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      document.execCommand("copy");
    }
    $("copy").textContent = "Copied";
    setTimeout(() => ($("copy").textContent = "Copy all"), 1500);
  };
}

const say = (message) => {
  $("notice").textContent = message;
  $("notice").hidden = !message;
};

async function refresh(files, root, force) {
  const changed = await take(files, root, state.name);
  state.connected = true;
  $("start")?.remove();
  if (changed || force) await run();
  else paint();
}

/**
 * Opens `want`, or the one clone in the folder, or asks which. The list also
 * holds the apps remembered from other folders, when `here` is one of them.
 */
function choose(files, picked, { ask, want, here, switching }, open) {
  const clones = clonesIn(files, picked);
  if (!clones.length)
    throw new Error('No clone found there. Pick the "Incorta-App" folder, which holds a folder for each app.');
  const elsewhere = here ? savedApps().filter((s) => s.f !== here) : [];
  const isOpen = (c) => c.clone === state.name && c.root === state.root && c.app === state.app;
  const go = async (c) => {
    $("choose").close();
    say("");
    if (here?.hidden?.includes(appKey(c))) {
      here.hidden = here.hidden.filter((k) => k !== appKey(c));
      opened.put(here);
    }
    if (!isOpen(c)) {
      state.url = "/";
      // Nothing written for one app may carry over to another.
      $("title").value = $("doc").value = "";
      $("result").hidden = true;
    }
    Object.assign(state, { name: c.clone, app: c.app, root: c.root, several: clones.length + elsewhere.length > 1 });
    try {
      await open(c.root);
    } catch (e) {
      state.folder = null;
      say(e.message);
      paint();
    }
  };
  // Reloading keeps the app that is already open. "Switch app" asks again.
  const wanted = want && clones.find((c) => c.clone === want.clone && c.root === want.root);
  if (want && !wanted) say(`${want.app || want.clone} is no longer in ${picked}. Choose another app.`);
  const again = !ask && state.connected && clones.find(isOpen);
  if (wanted || again || (clones.length === 1 && !switching)) return go(wanted || again || clones[0]);
  const f = here ?? { name: picked, where: "" };
  $("apps").replaceChildren(
    ...clones.map((c) => appButton({ f, c }, () => go(c))),
    ...elsewhere.map((s) => appButton(s, () => openSaved(s.f, s.c))),
  );
  $("choose").showModal();
}

/** Reads the picked folder and follows the chosen app in it. */
async function follow(dir, ask, want, switching) {
  try {
    const files = [];
    for await (const f of walk(dir)) files.push(f);
    const clones = clonesIn(files, dir.name);
    const here = clones.length ? await remember(dir, clones) : undefined;
    await choose(files, dir.name, { ask, want, here, switching }, async (root) => {
      let home = dir;
      for (const part of root.split("/").filter(Boolean)) home = await home.getDirectoryHandle(part);
      state.folder = null; // stop following the app that was open while this one loads
      seen.clear();
      await refresh(files.filter(([p]) => p.startsWith(root)).map(([p, f]) => [p.slice(root.length), f]), "", true);
      Object.assign(state, { folder: home, dir });
      paint();
    });
  } catch (e) {
    say(e.name === "NotFoundError" ? `${dir.name} was moved or deleted. Choose Open Incorta-App folder and pick it where it is now.` : e.message);
  }
}

let askWhich = false;
async function connect(ask) {
  say("");
  askWhich = ask;
  if (!window.showDirectoryPicker) return $("picker").click();
  let dir;
  try {
    dir = await window.showDirectoryPicker({ id: "incorta-clone", mode: "read" });
  } catch (e) {
    if (e.name === "AbortError") return;
    return $("picker").click(); // blocked by browser policy: use the plain picker
  }
  await follow(dir, true);
}

$("picker").onchange = async (e) => {
  const picked = [...e.target.files];
  e.target.value = "";
  if (!picked.length) return;
  const files = picked.map((f) => [f.webkitRelativePath.split("/").slice(1).join("/"), f]);
  try {
    await choose(files, picked[0].webkitRelativePath.split("/")[0], { ask: askWhich }, async (root) => {
      Object.assign(state, { folder: null, dir: null });
      seen.clear();
      await refresh(files, root, true);
    });
  } catch (err) {
    say(err.message);
  }
};

let busy = false;
setInterval(async () => {
  if (!state.folder || busy || document.hidden) return;
  busy = true;
  const { folder } = state;
  try {
    const files = [];
    for await (const f of walk(folder)) files.push(f);
    if (state.folder === folder) await refresh(files, ""); // unless another app was opened meanwhile
  } catch {
    // A file was mid-save; the next pass picks it up.
  }
  busy = false;
}, 1200);

$("connect").onclick = () => connect(false);
$("begin").onclick = () => connect(false);
$("switch").onclick = () => (state.dir ? follow(state.dir, true, undefined, true) : connect(true));
$("choose-close").onclick = () => $("choose").close();
$("changes").onclick = () => $("panel").showModal();
$("close").onclick = () => $("panel").close();
$("write").onclick = writeDocument;

const [names, css] = await Promise.all(["names", "css"].map((id) => unzip(bytesOf(id)).json()));
vendorNames = new Set([...names, "@tanstack/react-router", "@tanstack/react-start", "@tanstack/react-start/server", "@incorta/auth", "@incorta/sdk", "pg", "pg-connection-string", "node:process", "process"]);
vendorCss = css;
$("begin").disabled = false;
if (pageFolder) $("here").textContent = `This page is in ${pageFolder}.`;
saved = await opened.all();
showSaved();
paint();
refreshSaved();
document.documentElement.dataset.loaded = "";
