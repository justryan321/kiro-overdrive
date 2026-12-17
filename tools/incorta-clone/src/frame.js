// Runs inside the preview frame, before the app's own code. Provides the few
// things Incorta's platform supplies: server functions, login and the SQL driver.
import * as RouterReal from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { createElement } from "react";

const host = window.parent;
const start = window.__start;
const esm = (o) => Object.defineProperty({ ...o }, "__esModule", { value: true });

window.process = {
  env: {
    NODE_ENV: "development",
    INCORTA_URL: "http://localhost/incorta",
    INCORTA_TENANT: "local",
    INCORTA_CLIENT_ID: "local",
    INCORTA_AUTH_SECRET: "local-preview-placeholder-not-a-secret",
    INCORTA_PG_URL: "postgres://localhost:5432",
  },
};
window.__metaEnv = { DEV: true, PROD: false, SSR: false, MODE: "development", BASE_URL: "/" };

// ---------- signed-in user ----------
const user = { sub: "local.dev", name: "Local Developer", email: "local.dev@example.com", roles: [], tenant: "local" };
const session = () => {
  const expiresAt = Date.now() + 8 * 3600000;
  return { user, expiresAt, accessTokenExpiresAt: expiresAt, accessToken: "local" };
};
const json = (o) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (url.startsWith("/auth/session")) return json({ user, session: { expiresAt: session().expiresAt } });
  if (url.startsWith("/auth/")) return json({ accessToken: "local" });
  return realFetch(input, init);
};

// ---------- server functions run right here ----------
async function validate(validator, data) {
  if (!validator) return data;
  if (typeof validator.parseAsync === "function") return validator.parseAsync(data);
  if (typeof validator === "function") return validator(data);
  if (typeof validator.parse === "function") return validator.parse(data);
  return data;
}
function createServerFn(options = {}) {
  let validator;
  const api = {
    validator: (v) => ((validator = v), api),
    inputValidator: (v) => ((validator = v), api),
    middleware: () => api,
    handler: (fn) => async (opts = {}) => {
      await new Promise((r) => setTimeout(r)); // let loading states show
      const data = await validate(validator, structuredClone(opts.data));
      return structuredClone(await fn({ data, context: {}, method: options.method ?? "GET" }));
    },
  };
  return api;
}
const passThrough = () => {
  const m = { server: () => m, client: () => m, middleware: () => m, validator: () => m };
  return m;
};

// ---------- SQL driver: queries run on the page's local database ----------
class Client {
  async connect() {}
  async query(sql, params) {
    if (params?.length) throw new Error("parameterized data queries via extended protocol are not yet supported");
    const { rows, error } = await host.__dcSql(String(sql));
    if (error) throw new Error(error);
    return { rows: structuredClone(rows) };
  }
  async end() {}
}
const escapeLiteral = (s) => {
  const text = String(s).replace(/'/g, "''").replace(/\\/g, "\\\\");
  return (text.includes("\\") ? " E'" : "'") + text + "'";
};

const unavailable = (what) =>
  new Proxy({}, { get: () => { throw new Error(`${what} is only available inside Incorta, not in this clone.`); } });

Object.assign(window.__vendor, {
  "@tanstack/react-router": esm({
    ...RouterReal,
    createRouter: (options) =>
      (window.__router = RouterReal.createRouter({
        ...options,
        history: RouterReal.createMemoryHistory({ initialEntries: [start.url || "/"] }),
      })),
  }),
  "@tanstack/react-start": esm({
    createServerFn,
    createMiddleware: passThrough,
    createCsrfMiddleware: passThrough,
    createStart: (f) => ({ getOptions: f }),
    createServerOnlyFn: (f) => f,
    createClientOnlyFn: (f) => f,
    createIsomorphicFn: () => { let c = () => {}; const a = Object.assign(() => c(), { server: () => a, client: (f) => ((c = f), a) }); return a; },
    useServerFn: (f) => f,
  }),
  "@tanstack/react-start/server": esm({
    getRequest: () => new Request("http://localhost/"),
    getRequestHeaders: () => new Headers(),
    getRequestHeader: () => undefined,
  }),
  "@incorta/auth": esm({
    createIncortaAuth: () => ({ getSession: async () => session(), handler: async () => json({}), gate: async () => null }),
  }),
  "@incorta/sdk": esm({ createIncortaClient: () => unavailable("The Incorta API client") }),
  pg: esm({ default: { Client, escapeLiteral }, Client, escapeLiteral }),
  "pg-connection-string": esm({ parseIntoClientConfig: () => ({ ssl: false }) }),
  "node:process": esm({ default: window.process, env: window.process.env }),
});
window.__vendor.process = window.__vendor["node:process"];

// ---------- module loader ----------
const defs = new Map();
const cache = new Map();
window.__def = (name, map, fn) => defs.set(name, { map, fn });
const load = (name) => {
  if (cache.has(name)) return cache.get(name).exports;
  const module = { exports: {} };
  cache.set(name, module);
  const { map, fn } = defs.get(name);
  fn((id) => (map[id] ? load(map[id]) : window.__vendor[id]), module, module.exports);
  return module.exports;
};

// ---------- errors go to the page around the frame ----------
const report = (e) => host.__dcError(String(e?.stack || e?.message || e));
// The app's own error page logs the cause; show that too.
const log = console.error.bind(console);
console.error = (...args) => {
  log(...args);
  const cause = args.find((a) => a instanceof Error);
  if (cause) report(cause);
};
window.addEventListener("error", (e) => report(e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => report(e.reason));

window.__run = () => {
  try {
    const router = load("src/router.tsx").getRouter();
    router.subscribe("onResolved", () => host.__dcAt(router.state.location.href));
    // Plain links such as <a href="/"> must not navigate the frame itself.
    document.addEventListener("click", (e) => {
      const a = e.target.closest?.("a[href]");
      const href = a?.getAttribute("href");
      if (e.defaultPrevented || !href?.startsWith("/")) return;
      e.preventDefault();
      router.history.push(href);
    });
    createRoot(document, { onUncaughtError: report }).render(createElement(RouterReal.RouterProvider, { router }));
    host.__dcStarted();
  } catch (e) {
    report(e);
  }
};
