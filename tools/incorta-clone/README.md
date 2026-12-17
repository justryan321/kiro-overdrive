# Incorta clone page

Source of `app/public/incorta/run-clone.html`, which `/setup-incorta-app-clone` saves into each project as `Incorta-App/Run Clone.html`. One page runs every app in that folder. It runs an app's source files in the browser, so nobody needs Bun or npm.

You only need this folder to change the page or to keep up with Incorta. Everything else in the repo still has no dependencies.

```
npm install
npm run build
```

That writes `run-clone.html` and `THIRD-PARTY-NOTICES.txt` to `app/public/incorta/`. Then run `npm run build` from `app/` as usual.

| File | What it does |
| --- | --- |
| `src/page.html`, `src/page.js` | The bar, folder reading, local database and prompt dialog |
| `src/frame.js` | Stands in for Incorta's login, server functions and database connection |
| `src/compile.js` | Turns the app's TypeScript and Tailwind styles into something a browser runs |
| `src/handoff.js` | Compares the clone with `Incorta/` and writes the prompt |
| `src/sample-data.js` | Loads the CSVs in `Sample data/` |

When Incorta's app template moves to newer packages, set the same versions in `package.json` here and rebuild. The page holds no app code or data.
