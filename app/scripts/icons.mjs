// Draws the app icon and makes every size each system needs: node scripts/icons.mjs
// Run it after changing the drawing here, then commit src-tauri/icons and site/icon.png.
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.chdir(join(import.meta.dirname, ".."));

const night = `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2d4874"/><stop offset="1" stop-color="#16223c"/></linearGradient>`;
// Four lines of writing, with the cursor after the last.
const line = (x, y, w, h, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(w, h) / 2}" fill="${c}"/>`;
const writing = (size, [strong, soft, cursor]) => `<g transform="translate(512 512) scale(${size}) translate(-512 -530)">${
  line(250, 282, 524, 60, strong) + line(250, 412, 430, 60, soft) + line(250, 542, 486, 60, soft) + line(250, 672, 210, 60, strong) + line(506, 626, 48, 152, cursor)}</g>`;
const colours = ["#fcfaf5", "#aebad3", "#e8955b"];
const back = (edge, round) => `<rect x="${edge}" y="${edge}" width="${1024 - 2 * edge}" height="${1024 - 2 * edge}" rx="${round}" fill="url(#g)"/>`;

const tmp = mkdtempSync(join(tmpdir(), "linewright-icons-"));
const draw = (name, body) => writeFileSync(join(tmp, name + ".svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs>${night}</defs>${body}</svg>`);
draw("mac", back(100, 185) + writing(1, colours)); // Apple's grid leaves a margin for the shadow.
draw("tile", back(24, 200) + writing(1.18, colours)); // Windows and Linux show it as drawn, so it fills the space.
draw("phone", back(0, 0) + writing(1.12, colours)); // iPhones round the corners themselves.
draw("front", writing(0.76, colours)); // Android cuts its own shape and only promises to show the middle.
draw("back", back(0, 0));
draw("plain", writing(0.76, ["#fff", "#ffffff99", "#fff"])); // Android's themed icons use only the shape.
writeFileSync(join(tmp, "tile.json"), JSON.stringify({ default: "tile.svg", android_fg: "front.svg", android_bg: "back.svg", android_monochrome: "plain.svg", android_fg_scale: 100 }));

const make = (from) => { const to = join(tmp, from.split(".")[0]); execFileSync("npx", ["tauri", "icon", join(tmp, from), "-o", to], { stdio: "inherit", shell: process.platform === "win32" }); return to; };
const [tile, mac, phone] = ["tile.json", "mac.svg", "phone.svg"].map(make), icons = "src-tauri/icons";
rmSync(icons, { recursive: true, force: true });
cpSync(tile, icons, { recursive: true });
cpSync(join(mac, "icon.icns"), join(icons, "icon.icns"));
rmSync(join(icons, "ios"), { recursive: true }); cpSync(join(phone, "ios"), join(icons, "ios"), { recursive: true });
// Android 7 has no shapes of its own, and the tool crops those too tightly when it's given a front and back.
cpSync(join(phone, "android"), join(icons, "android"), { recursive: true, filter: (f) => !/\.\w+$/.test(f) || /ic_launcher(_round)?\.png$/.test(f) });
cpSync(join(icons, "128x128.png"), "../site/icon.png");
rmSync(tmp, { recursive: true });
