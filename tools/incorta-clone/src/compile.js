// Turns the app's source files into scripts and CSS, in the browser.
import { transform } from "sucrase";
import { compile as tailwind } from "tailwindcss";

const EXT = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".json", "/index.ts", "/index.tsx", "/index.js"];
const normal = (p) => {
  const out = [];
  for (const s of p.split("/")) s === ".." ? out.pop() : s && s !== "." && out.push(s);
  return out.join("/");
};
const dirname = (p) => p.slice(0, p.lastIndexOf("/"));

/** Same rules as TanStack's generator for index, $param, _layout, (group), dots. */
export function routeTreeModule(files) {
  const routes = [...files.keys()]
    .filter((f) => /^src\/routes\/.+\.(tsx|jsx)$/.test(f) && !f.endsWith("/__root.tsx"))
    .filter((f) => !f.split("/").some((s) => s.startsWith("-")))
    .map((f) => {
      const segs = f.slice(11).replace(/\.(tsx|jsx)$/, "").split(/[/.]/).filter((s) => s !== "route");
      const index = segs.at(-1) === "index";
      return { f, index, segs: index ? segs.slice(0, -1) : segs };
    })
    .sort((a, b) => a.segs.length - b.segs.length || a.f.localeCompare(b.f));
  const layouts = routes.filter((r) => !r.index);
  const lines = ['const root = require("./routes/__root");', "const kids = { root: [] };", "const R = {};"];
  routes.forEach((r, i) => {
    r.n = i;
    const parent = layouts
      .filter((p) => p !== r && p.segs.length <= r.segs.length - (r.index ? 0 : 1) && p.segs.length && p.segs.every((s, k) => r.segs[k] === s))
      .at(-1);
    const rest = r.segs.slice(parent ? parent.segs.length : 0).filter((s) => !s.startsWith("_") && !/^\(.*\)$/.test(s));
    const up = parent ? `R[${parent.n}]` : "root.Route";
    const path = r.index ? `/${rest.map((s) => `${s}/`).join("")}` : rest.length ? `/${rest.join("/")}` : "";
    const id = r.index ? path : `/${r.segs.slice(parent ? parent.segs.length : 0).join("/")}`;
    lines.push(
      `R[${i}] = require(${JSON.stringify(`./${r.f.slice(4).replace(/\.(tsx|jsx)$/, "")}`)}).Route.update({ id: ${JSON.stringify(id)}, ${path ? `path: ${JSON.stringify(path)}, ` : ""}getParentRoute: () => ${up} });`,
      `(kids[${parent ? parent.n : '"root"'}] ??= []).push(R[${i}]);`,
    );
  });
  lines.push(
    "for (const k of Object.keys(kids)) if (k !== 'root') R[k].addChildren(kids[k]);",
    "exports.routeTree = root.Route.addChildren(kids.root);",
  );
  return lines.join("\n");
}

const isClientFile = (f) => /^src\/(components|routes)\//.test(f);

export function compileScripts(files, vendorNames) {
  const errors = [];
  const out = new Map();
  const queue = ["src/router.tsx"];
  const resolve = (id, from) => {
    const base = id.startsWith("@/") ? `src/${id.slice(2)}` : normal(`${dirname(from)}/${id}`);
    const hit = EXT.map((e) => base + e).find((p) => files.has(p));
    if (hit) return hit;
    return /\.[jt]sx?$/.test(base) && EXT.map((e) => base.replace(/\.[jt]sx?$/, "") + e).find((p) => files.has(p));
  };
  const asText = (v) => `module.exports = { __esModule: true, default: ${JSON.stringify(v)} };`;

  while (queue.length) {
    const name = queue.pop();
    if (out.has(name)) continue;
    const [file, query] = name.split("?");
    const entry = files.get(file);
    let code;
    if (query === "raw") code = asText(entry.text);
    else if (file.endsWith(".css")) code = asText("data:text/css,"); // styles are injected separately
    else if (file.endsWith(".json")) code = `const v = ${entry.text}; module.exports = { ...v, __esModule: true, default: v };`;
    else if (entry.dataUrl) code = asText(entry.dataUrl);
    else if (file === "src/routeTree.gen.ts") code = routeTreeModule(files);
    else
      try {
        code = transform(entry.text, {
          transforms: ["typescript", "jsx", "imports"],
          jsxRuntime: "automatic",
          production: true,
          filePath: file,
        }).code.replace(/\bimport\.meta\.env\b/g, "window.__metaEnv");
      } catch (e) {
        errors.push({ file, message: String(e.message).replace(/^Error transforming [^:]+:\s*/, "") });
        out.set(name, null);
        continue;
      }
    const map = {};
    for (const [, id] of query === "raw" ? [] : code.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) {
      if (map[id] !== undefined || vendorNames.has(id)) continue;
      if (!/^(\.|@\/)/.test(id)) {
        errors.push({
          file,
          message: id.startsWith("node:")
            ? `"${id}" runs only on the Incorta server, so this clone can't load it.`
            : `The package "${id}" isn't part of this app. Adding a package has to be done in Incorta.`,
        });
        map[id] = "";
        continue;
      }
      const [path, q] = id.split("?");
      const target = resolve(path, file);
      if (!target) {
        errors.push({ file, message: `Can't find the file "${id}" that it imports.` });
        map[id] = "";
        continue;
      }
      if (isClientFile(file) && /^src\/server\//.test(target))
        errors.push({ file, message: `Imports ${target} directly. Incorta's build refuses that; call it through a function in src/lib/api/ instead.` });
      map[id] = q === "raw" ? `${target}?raw` : target;
      queue.push(map[id]);
    }
    out.set(name, { code, map });
  }
  return { modules: out, errors };
}

/** Anything that could be a class name; Tailwind ignores the rest. */
export function candidatesIn(text) {
  const found = new Set(text.match(/[^\s"'`<>{}]+/g) ?? []);
  for (const m of text.match(/[^\s"'`<>{}]*\[[^\s]*\][^\s"'`<>{}]*/g) ?? []) found.add(m.replace(/["'`]+$/, ""));
  for (const s of [...found]) found.add(s.replace(/^[(,;]+|[),;:]+$/g, ""));
  return found;
}

export async function compileStyles(files, vendorCss) {
  const entry = files.get("src/styles.css");
  if (!entry) throw new Error("src/styles.css is missing.");
  const loadStylesheet = async (id, base) => {
    if (base.startsWith("src") && id.startsWith(".")) {
      const path = normal(`${base}/${id}`);
      const hit = files.get(path);
      if (!hit) throw new Error(`Can't find ${path}, imported by the styles.`);
      return { path, base: dirname(path), content: hit.text };
    }
    const hit = vendorCss.sheets[`${base.startsWith("src") ? "src" : base}|${id}`];
    if (!hit) throw new Error(`The stylesheet "${id}" isn't part of this app.`);
    return hit;
  };
  const { build } = await tailwind(entry.text, { base: "src", loadStylesheet });
  const all = new Set(vendorCss.candidates);
  for (const [f, v] of files) if (/^src\/.*\.(tsx?|jsx?|html|md)$/.test(f)) for (const c of candidatesIn(v.text)) all.add(c);
  return build([...all]);
}
