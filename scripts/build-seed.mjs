// Seed siyahısını nibrascode/arabic tətbiqinin məlumat fayllarından çıxarır.
// İstifadə: node scripts/build-seed.mjs /path/to/arabic/www
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const src = process.argv[2] || "/workspace/repos/arabic/www";

export function normalizeArabic(s) {
  return String(s || "")
    .normalize("NFC")
    .replace(/[\u064B-\u065F\u0670\u0640\u06D6-\u06ED]/g, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .replace(/[^\u0621-\u064A ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function load(file, names) {
  const ctx = { window: {} };
  vm.createContext(ctx);
  const tail = names.map((n) => "try{globalThis." + n + "=" + n + "}catch(e){}").join(";");
  vm.runInContext(fs.readFileSync(path.join(src, file), "utf8") + ";" + tail, ctx);
  return names.map((n) => ctx[n]);
}

const out = new Map(); // normalized -> original
function add(w, origin) {
  if (typeof w !== "string") return;
  const n = normalizeArabic(w);
  if (!n || n.includes(" ")) return; // yalnız tək sözlər
  if (!out.has(n)) out.set(n, { w: w.trim(), origin });
}

// Faylları eyni kontekstdə ardıcıl işə salır (expansion faylları əvvəlki massivlərə push edir)
// və bütün qlobal massiv/obyektləri gəzib tək ərəb sözlərini toplayır.
const ctx = { window: {}, document: undefined };
vm.createContext(ctx);
const SOURCE_FILES = ["words.js", "nouns.js", "verbs.js", "adjectives.js", "esyalar-data.js", "expansion.js", "expansion-122.js"]
  .filter((f) => fs.existsSync(path.join(src, f)));
for (const file of SOURCE_FILES) {
  const code = fs.readFileSync(path.join(src, file), "utf8");
  const names = [...code.matchAll(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const tail = names.map((n) => "try{globalThis." + n + "=" + n + "}catch(e){}").join(";");
  // expansion fayllarının push etdiyi, amma bu fayllarda təyin olunmayan massivlər üçün boş massiv
  const pushed = [...code.matchAll(/([A-Za-z_$][\w$]*)\.push\(/g)].map((m) => m[1]);
  const stubs = [...new Set(pushed)].map((n) => "try{" + n + "}catch(e){globalThis." + n + "=[]}").join(";");
  try {
    vm.runInContext(stubs + ";" + code + ";" + tail, ctx);
  } catch (e) {
    console.error(file + " oxunarkən xəta: " + e.message);
    process.exit(1);
  }
}
const ARABIC_WORD = /^[\u0621-\u0652\u0670\u0640\u0671]+$/;
function walk(v, origin, depth = 0) {
  if (depth > 8 || v == null) return;
  if (typeof v === "string") {
    const t = v.trim();
    if (ARABIC_WORD.test(t)) add(t, origin);
    return;
  }
  if (Array.isArray(v)) { for (const x of v) walk(x, origin, depth + 1); return; }
  if (typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (k === "examples" || k === "example") continue;
      walk(x, origin, depth + 1);
    }
  }
}
for (const [k, v] of Object.entries(ctx)) {
  if (k === "window") continue;
  walk(v, k);
}
if (ctx.window) walk(ctx.window, "window");

const list = [...out.keys()].sort();
fs.mkdirSync("data", { recursive: true });
fs.writeFileSync("data/existing-seed-words.json", JSON.stringify({
  source: "nibrascode/arabic www/" + SOURCE_FILES.join(", "),
  normalization: "hərəkəsiz, əlif/yə/tə mərbutə vahidləşdirilmiş, tək sözlər",
  count: list.length,
  words: list,
}, null, 0) + "\n");
console.log("seed words:", list.length);
