/**
 * Builds the demo page into site/: the planner page plus the MCP console, with the Worker bundled
 * for the browser and SQLite compiled to WebAssembly in place of D1. Every path is relative, so the
 * page works from any folder, such as https://<user>.github.io/task-planner/.
 */
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const MAX_BYTES = 2 * 1024 * 1024;

const root = fileURLToPath(new URL("..", import.meta.url));
const from = (path) => join(root, path);
const site = from("site");

rmSync(site, { recursive: true, force: true });
mkdirSync(join(site, "vendor"), { recursive: true });

const { metafile } = await build({
  entryPoints: [from("demo/main.js")],
  outfile: join(site, "demo.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2023",
  minify: true,
  loader: { ".sql": "text" },
  legalComments: "none", // the licences go to LICENSES.txt in full instead
  metafile: true,
  logLevel: "warning",
});

const copies = {
  "public/style.css": "style.css",
  "public/icon.svg": "icon.svg",
  "demo/demo.css": "demo.css",
  "node_modules/sql.js/dist/sql-wasm.js": "vendor/sql-wasm.js",
  "node_modules/sql.js/dist/sql-wasm.wasm": "vendor/sql-wasm.wasm",
};
for (const [source, target] of Object.entries(copies))
  copyFileSync(from(source), join(site, target));

writeFileSync(join(site, "index.html"), demoPage());
writeFileSync(join(site, "LICENSES.txt"), licences(metafile));

const sizes = readdirSync(site, { recursive: true })
  .map((path) => ({ path, stat: statSync(join(site, path)) }))
  .filter(({ stat }) => stat.isFile())
  .map(({ path, stat }) => ({ path, bytes: stat.size }));
const total = sizes.reduce((sum, { bytes }) => sum + bytes, 0);
for (const { path, bytes } of sizes)
  console.log(`${(bytes / 1024).toFixed(0).padStart(6)} KiB  ${path}`);
console.log(`${(total / 1024).toFixed(0).padStart(6)} KiB  total`);
if (total > MAX_BYTES) {
  console.error(`The demo is over ${MAX_BYTES / 1024 / 1024} MiB.`);
  process.exit(1);
}

/** The real page, with the console added and the demo's scripts in place of the network ones. */
function demoPage() {
  let html = readFileSync(from("public/index.html"), "utf8");
  const replace = (search, replacement) => {
    if (!html.includes(search)) throw new Error(`public/index.html no longer contains ${search}`);
    html = html.replace(search, replacement);
  };
  replace("<title>Task Planner</title>", "<title>Task Planner demo</title>");
  replace(
    '<script type="module" src="main.js"></script>',
    [
      // Nothing may leave the tab: scripts, styles and the WebAssembly file come from this folder.
      `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; base-uri 'none'; form-action 'none'" />`,
      '<link rel="stylesheet" href="demo.css" />',
      '<script src="vendor/sql-wasm.js"></script>',
      '<script type="module" src="demo.js"></script>',
    ].join("\n    "),
  );
  replace("<body>", `<body class="demo">\n${readFileSync(from("demo/console.html"), "utf8")}`);
  return html;
}

/** The full licence of every package bundled into demo.js, and of sql.js in vendor/. */
function licences({ inputs }) {
  const packages = new Set(["node_modules/sql.js"]);
  for (const path of Object.keys(inputs)) {
    const match = path.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//);
    if (match) packages.add(`node_modules/${match[1]}`);
  }
  return [...packages]
    .toSorted()
    .map((directory) => {
      const { name, version, license } = JSON.parse(
        readFileSync(from(`${directory}/package.json`), "utf8"),
      );
      const file = readdirSync(from(directory)).find((entry) => /^licen[cs]e/i.test(entry));
      if (!file) throw new Error(`${name} has no licence file`);
      const text = readFileSync(from(`${directory}/${file}`), "utf8").trim();
      return `${name} ${version} (${license})\n\n${text}\n`;
    })
    .join(`\n${"-".repeat(72)}\n\n`);
}
