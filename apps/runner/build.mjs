// builds the runner into dist: the node entry, and the page script that gets put into every page the runner opens
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const root = import.meta.dirname;
const outDir = path.join(root, "dist");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

// the page script runs inside the browser, so it is one plain file with nothing to load and no chrome calls in it
await build({ entryPoints: [path.join(root, "src", "page.ts")], bundle: true, format: "iife", platform: "browser", target: "es2022", outfile: path.join(outDir, "page-script.js"), logLevel: "warning" });

// the node side keeps playwright and the other packages outside the bundle, they are installed next to it
await build({ entryPoints: [path.join(root, "src", "main.ts")], bundle: true, format: "esm", platform: "node", target: "node20", packages: "external", outfile: path.join(outDir, "main.js"), logLevel: "warning" });

console.log("Runner built to apps/runner/dist. Run it with RF_URL and RF_RUNNER_KEY set.");
