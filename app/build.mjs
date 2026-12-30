import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
rmSync("dist", { recursive: true, force: true }); mkdirSync("dist");
for (const f of ["index.html", "style.css"]) cpSync("ui/" + f, "dist/" + f);
await build({ entryPoints: ["ui/main.js"], bundle: true, minify: true, format: "esm", splitting: true, outdir: "dist", target: ["safari15.4", "chrome100"] });
