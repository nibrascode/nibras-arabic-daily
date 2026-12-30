#!/usr/bin/env node
// Nibras Arabic — gündəlik 1 söz + 1 cümlə generatoru (Google AI Studio / Gemini).
// Hər sorğuda yalnız 1 söz və 1 cümlə hazırlanır, yoxlayıcıdan keçənlər data/ fayllarına yazılır.
// Günlük pulsuz kvota bitənə və ya MAX_RUNTIME_MINUTES həddinə qədər işləyir.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  ROOT, normalizeArabic, restoreArticleSukun, validateItem, loadKnownWords, loadGenerated,
} from "./validate.mjs";

const API_KEY = (process.env.GEMINI_API_KEY || "").trim();
const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
// Yalnız güclü modellər: flash-lite modelləri səhv yazılış və səhv məna verirdi.
const MODELS = (process.env.MODELS || [
  "gemini-3-flash-preview",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
].join(",")).split(",").map((s) => s.trim()).filter(Boolean);

const MAX_ITEMS = Number(process.env.MAX_ITEMS || 0); // 0 = limitsiz (kvota bitənədək)
const MAX_RUNTIME_MINUTES = Number(process.env.MAX_RUNTIME_MINUTES || 320);
const PACE_SECONDS = Number(process.env.PACE_SECONDS || 6.5);
const COMMIT_EVERY = Number(process.env.COMMIT_EVERY || 20);
const AUTO_COMMIT = process.env.AUTO_COMMIT === "1";
const MAX_CONSECUTIVE_REJECTS = Number(process.env.MAX_CONSECUTIVE_REJECTS || 60);

const DATA_JSON = path.join(ROOT, "data", "words-sentences.json");
const DATA_JSONL = path.join(ROOT, "data", "words-sentences.jsonl");
const README = path.join(ROOT, "README.md");

const TOPICS = [
  "elm", "ailə", "təbiət", "gündəlik həyat", "əxlaq", "səfər", "ticarət", "sağlamlıq",
  "məktəb", "iş", "yemək", "ev", "idman", "tarix", "coğrafiya", "heyvanlar", "bitkilər",
  "hava və fəsillər", "vaxt", "peşələr", "dostluq", "qonşuluq", "kitab və oxu",
  "ibadət", "səbir", "səxavət", "təmizlik", "kənd təsərrüfatı", "sənətkarlıq", "nəqliyyat",
];
const LEVELS = ["A1", "A2", "B1", "B2"];
const POS_HINTS = ["isim", "feil", "isim", "sifət", "feil", "isim", "zərf"];

const started = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => fs.writeSync(1, [new Date().toISOString(), ...a].join(" ") + "\n");

function elapsedMinutes() { return (Date.now() - started) / 60000; }

// ---------- saxlama ----------
function atomicWrite(file, text) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function saveAll(items) {
  fs.mkdirSync(path.dirname(DATA_JSON), { recursive: true });
  atomicWrite(DATA_JSON, JSON.stringify(items, null, 2) + "\n");
  atomicWrite(DATA_JSONL, items.map((x) => JSON.stringify(x)).join("\n") + (items.length ? "\n" : ""));
  updateReadme(items);
}

function fmtBaku(d) {
  return new Intl.DateTimeFormat("az-AZ", {
    timeZone: "Asia/Baku", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(d).replace(",", "") + " (Bakı vaxtı)";
}

function updateReadme(items) {
  if (!fs.existsSync(README)) return;
  let md = fs.readFileSync(README, "utf8");
  const last = items.length ? items[items.length - 1] : null;
  const block = [
    "<!-- STATS:START -->",
    `- Hazır söz + cümlə sayı: **${items.length}**`,
    `- Son yenilənmə: **${fmtBaku(new Date())}**`,
    last ? `- Son əlavə: **${last.word_ar}** — ${last.word_az}` : "- Son əlavə: —",
    "<!-- STATS:END -->",
  ].join("\n");
  if (md.includes("<!-- STATS:START -->")) {
    md = md.replace(/<!-- STATS:START -->[\s\S]*?<!-- STATS:END -->/, block);
  } else {
    md += "\n" + block + "\n";
  }
  atomicWrite(README, md);
}

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function commitAndPush(reason) {
  if (!AUTO_COMMIT) return;
  try {
    git("config", "user.name", "Nibras Code");
    git("config", "user.email", "nibrascode@gmail.com");
    git("add", "data", "README.md");
    const status = git("status", "--porcelain", "--", "data", "README.md").trim();
    if (!status) { log("commit: dəyişiklik yoxdur"); return; }
    git("commit", "-m", `Gündəlik söz və cümlələr: ${reason}`);
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        git("pull", "--rebase", "--autostash", "origin", "main");
        git("push", "origin", "HEAD:main");
        log("push edildi:", reason);
        return;
      } catch (e) {
        log("push cəhdi uğursuz", attempt, String(e.stderr || e.message).slice(0, 300));
        try { git("rebase", "--abort"); } catch {}
      }
    }
  } catch (e) {
    log("commit xətası:", String(e.stderr || e.message).slice(0, 300));
  }
}

// ---------- prompt ----------
const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    word_ar: { type: "STRING", description: "Tək ərəb sözü, tam hərəkəli" },
    word_plain: { type: "STRING", description: "Eyni söz, hərəkəsiz" },
    pos: { type: "STRING", enum: ["isim", "feil", "sifət", "zərf"] },
    root: { type: "STRING", description: "Kök, məsələn ك-ت-ب" },
    word_az: { type: "STRING", description: "Sözün dəqiq Azərbaycan tərcüməsi" },
    sentence_ar: { type: "STRING", description: "5–14 sözlük tam hərəkəli fəsahətli cümlə" },
    sentence_az: { type: "STRING", description: "Cümlənin dəqiq Azərbaycan tərcüməsi" },
    topic: { type: "STRING" },
  },
  required: ["word_ar", "word_plain", "pos", "root", "word_az", "sentence_ar", "sentence_az", "topic"],
  propertyOrdering: ["word_ar", "word_plain", "pos", "root", "word_az", "sentence_ar", "sentence_az", "topic"],
};

const SYSTEM_RULES = `Sən ərəb dili (fəsih ərəbcə, MSA) və Azərbaycan dili üzrə çox dəqiq lüğət mütəxəssisisən.
Hər cavabda YALNIZ 1 (bir) ərəb sözü və həmin sözlə 1 (bir) cümlə hazırla. JSON obyekt qaytar.

Dəqiqlik 100% olmalıdır:
- word_ar: tək söz (isim, feil, sifət və ya zərf), BÜTÜN hərəkələri (təşkil) düzgün və tam yazılmış, sonda düzgün irab hərəkəsi (məsələn كِتَابٌ, كَتَبَ, جَمِيلٌ). Feil keçmiş zaman 3-cü şəxs tək kişi formasında (məsdər deyil).
- word_plain: eyni söz hərəkəsiz.
- pos: "isim", "feil", "sifət" və ya "zərf".
- root: sözün kökü, hərflər tire ilə: məsələn "ك-ت-ب".
- word_az: sözün dəqiq, təbii Azərbaycan tərcüməsi (latın əlifbası ilə).
- sentence_ar: 5–14 sözlük, maraqlı, təbii, qrammatik cəhətdən 100% düzgün fəsahətli ərəb cümləsi, BÜTÜN hərəkələri ilə; söz cümlədə təbii şəkildə işlənməlidir.
- sentence_az: cümlənin dəqiq, təbii Azərbaycan tərcüməsi.
- topic: qısa mövzu adı Azərbaycan dilində.

Əxlaq qaydaları (məcburi, sələf əxlaqına uyğun):
- Naməhrəm romantika, sevgi münasibəti, görüş (dating), kişinin yad qadınla görüşməsi və ya təsviri olmasın. Ailə məhrəmləri (ata-qız, ana-oğul, bacı-qardaş, ər-arvad) və ya eyni cinsli / neytral təhsil, təbiət, gündəlik həyat səhnələri olar.
- Musiqi, mahnı, spirtli içki, qumar, şirk, bütpərəstlik, nalayiq və ya ədəbsiz mövzu olmasın.
- Ad işlədilirsə yalnız təbii ərəb/İslam adları: İbrahim, İsmayıl, Yusif, Xalid, Ömər, Zeyd, Səid, Məryəm, Aişə, Fatimə, Xədicə və s. Əcnəbi adlar (Dmitri, Maykl, David, Meri və s.) olmasın.
- Azərbaycan mətnində (word_az, sentence_az, topic) "yar" + "atmaq", "yar" + "adıcı", "yar" + "adıldı" kimi "yar" + "at"/"yar" + "ad" köklü sözləri HEÇ VAXT işlətmə; əvəzinə "düzəltmək", "əmələ gətirmək", "meydana gətirmək" kimi ifadələr işlət.
- Söz faydalı, öyrənməyə dəyər, real işlənən söz olsun; xüsusi ad olmasın.
- Yalnız fəsahətli ərəb dilində (lüğətlərdə təsdiqlənmiş) sözlər işlət; ləhcə sözləri, uydurma və ya süni formalar olmasın. Sözün forması lüğətdəki baş söz forması olsun.`;

function buildPrompt({ topic, level, posHint, recent, avoid }) {
  const lines = [
    `Mövzu: "${topic}". Səviyyə: ${level}. Tövsiyə olunan nitq hissəsi: ${posHint}.`,
    "Bu mövzuya uyğun, əvvəlkilərdən fərqli, faydalı YENİ bir söz və onunla bir maraqlı cümlə hazırla.",
  ];
  lines.push("Diqqət: ən sadə, başlanğıc səviyyəli sözlər (məsələn كِتَاب، شَجَرَة، بَيْت، قِطَار، دَوَاء، عَمَل) artıq bazada var. Ona görə daha az rast gəlinən, lakin faydalı və real işlənən " + level + "–B2 səviyyəli söz seç (məsələn məsdərlər, düzəltmə isimlər, dəqiq mənalı feillər və sifətlər).");
  if (recent.length) lines.push("Bu sözləri təkrar etmə: " + recent.join("، "));
  if (avoid.length) lines.push("Bu cəhdlər qəbul edilmədi, başqa söz seç: " + avoid.join("، "));
  return lines.join("\n");
}

// ---------- API ----------
class DailyQuotaError extends Error {}
class ModelUnavailableError extends Error {}

function classify429(body) {
  const text = JSON.stringify(body || {});
  if (/PerDay|per day|per_day|RequestsPerDay|daily/i.test(text)) return "daily";
  return "rate";
}

function retryDelayMs(body, fallback) {
  try {
    for (const d of body?.error?.details || []) {
      if (d.retryDelay) {
        const m = String(d.retryDelay).match(/([\d.]+)s/);
        if (m) return Math.min(120000, Math.ceil(Number(m[1]) * 1000) + 500);
      }
    }
  } catch {}
  return fallback;
}

async function callModel(model, prompt, system = SYSTEM_RULES, schema = RESPONSE_SCHEMA) {
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.4,
      responseMimeType: "application/json",
      responseSchema: schema,
      maxOutputTokens: 8192,
    },
  };
  let res;
  try {
    res = await fetch(`${API_BASE}/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Number(process.env.REQUEST_TIMEOUT_SECONDS || 240) * 1000),
    });
  } catch (e) {
    return { kind: "transient", message: "şəbəkə: " + e.message };
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (res.status === 429) {
    const cls = classify429(json);
    return { kind: cls === "daily" ? "daily" : "rate", message: json?.error?.message?.slice(0, 300), wait: retryDelayMs(json, 30000) };
  }
  if (res.status === 404) return { kind: "unavailable", message: json?.error?.message?.slice(0, 300) };
  if (res.status === 400 && /API key|API_KEY_INVALID/i.test(text)) return { kind: "auth", message: json?.error?.message?.slice(0, 200) };
  if (res.status === 403) return { kind: "auth", message: json?.error?.message?.slice(0, 200) };
  if (res.status >= 500) return { kind: "transient", message: `HTTP ${res.status} ` + (json?.error?.message || "").slice(0, 200) };
  if (!res.ok) return { kind: "transient", message: `HTTP ${res.status} ` + text.slice(0, 200) };
  const cand = json?.candidates?.[0];
  const out = (cand?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
  if (!out.trim()) return { kind: "bad", message: "boş cavab " + (cand?.finishReason || json?.promptFeedback?.blockReason || "") };
  try {
    const cleaned = out.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const parsed = JSON.parse(cleaned);
    return { kind: "ok", item: Array.isArray(parsed) ? parsed[0] : parsed };
  } catch {
    return { kind: "bad", message: "JSON oxunmadı" };
  }
}


// ---------- 3-cü mərhələ: müstəqil yoxlama ----------
const VERIFY_SCHEMA = {
  type: "OBJECT",
  properties: {
    approved: { type: "BOOLEAN" },
    confidence: { type: "INTEGER" },
    issues: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["approved", "confidence", "issues"],
  propertyOrdering: ["approved", "confidence", "issues"],
};

const VERIFY_RULES = `Sən ərəb dili nəhv və sərf üzrə çox ciddi alim, Azərbaycan dili üzrə dəqiq tərcüməçi və İslami əxlaq üzrə yoxlayıcısan.
Sənə bir ərəb sözü və bir cümlə, onların Azərbaycan tərcümələri və kök verilir. Heç nəyi düzəltmə, yalnız yoxla.
Aşağıdakı 7 meyarı ayrı-ayrılıqda, hər hərfi və hər hərəkəni nəzərdən keçirərək yoxla:
1. Hər sözün ərəbcə yazılışı tam düzgündür, heç bir hərf səhvi yoxdur.
2. Mətn tam fəsahətli ərəbcədir (fusha), ləhcə sözü yoxdur.
3. Hərəkələr və irab 100% düzgündür (hal sonluqları, şəddə, sukun, şəmsi/qəməri hərflər, tənvin).
4. root sahəsi word_ar sözünün dəqiq köküdür.
5. word_az sözün 100% dəqiq və təbii Azərbaycan tərcüməsidir; pos nitq hissəsi düzgündür.
6. sentence_az cümlənin 100% dəqiq və təbii Azərbaycan tərcüməsidir; Azərbaycan mətnində "yar" + "at" / "yar" + "ad" köklü söz yoxdur.
7. Məzmun İslami/sələf əxlaqına 100% uyğundur: naməhrəm səhnə, musiqi, nalayiq məzmun yoxdur; ad varsa yalnız ərəb/İslam adıdır.

Cavabı yalnız JSON kimi qaytar: {"approved": boolean, "confidence": 0-100 tam ədəd, "issues": [səbəblər]}.
approved yalnız 7 meyarın HAMISI tam ödənildikdə true olsun. Ən kiçik şübhə varsa approved=false et və confidence 100-dən aşağı olsun.
confidence sənin qərarına olan əminliyindir; issues boş massiv yalnız heç bir problem olmadıqda olsun.`;

function verifyPrompt(item) {
  const fields = ["word_ar", "word_plain", "pos", "root", "word_az", "sentence_ar", "sentence_az", "topic"];
  const obj = {};
  for (const f of fields) obj[f] = item[f];
  return "Bu elementi 7 meyar üzrə yoxla:\n" + JSON.stringify(obj, null, 2);
}

function verificationPassed(v) {
  return !!v && v.approved === true && v.confidence === 100 && Array.isArray(v.issues) && v.issues.length === 0;
}

// ---------- əsas dövr ----------
async function main() {
  if (!API_KEY) { console.error("GEMINI_API_KEY təyin edilməyib"); process.exit(1); }
  let items = loadGenerated();
  const known = loadKnownWords();
  const recent = items.slice(-40).map((x) => x.word_plain);
  const rejectedRecent = [];

  const exhausted = new Set();
  const transientFails = new Map();
  const cooldowns = new Map();
  const cooldownCounts = new Map();
  const modelStopReasons = new Map();
  const cooldownMinutes = [5, 10, 15];
  const stopModel = (model, reason) => {
    exhausted.add(model);
    cooldowns.delete(model);
    modelStopReasons.set(model, reason);
  };
  let modelIdx = 0;
  let accepted = 0;
  let sinceCommit = 0;
  let requests = 0;
  let consecutiveRejects = 0;
  let step = items.length;
  let stopReason = "";

  const nextModel = () => {
    for (let i = 0; i < MODELS.length; i++) {
      const idx = (modelIdx + i) % MODELS.length;
      if (!exhausted.has(MODELS[idx]) && (cooldowns.get(MODELS[idx]) || 0) <= Date.now()) { modelIdx = idx; return MODELS[idx]; }
    }
    return null;
  };

  log(`başladı: mövcud ${items.length} element, modellər: ${MODELS.join(", ")}`);

  while (true) {
    if (MAX_ITEMS > 0 && accepted >= MAX_ITEMS) { stopReason = `MAX_ITEMS=${MAX_ITEMS} həddinə çatdı`; break; }
    if (elapsedMinutes() >= MAX_RUNTIME_MINUTES) { stopReason = `maksimum iş vaxtı (${MAX_RUNTIME_MINUTES} dəq) bitdi`; break; }
    if (consecutiveRejects >= MAX_CONSECUTIVE_REJECTS) { stopReason = "ardıcıl çox sayda rədd cavabı"; break; }
    const model = nextModel();
    if (!model) {
      const waiting = MODELS.filter((m) => !exhausted.has(m) && cooldowns.has(m));
      if (waiting.length) {
        if (sinceCommit > 0) { commitAndPush(`${items.length} element`); sinceCommit = 0; }
        const wait = Math.min(...waiting.map((m) => cooldowns.get(m))) - Date.now();
        const remaining = MAX_RUNTIME_MINUTES * 60000 - (Date.now() - started);
        await sleep(Math.max(1, Math.min(wait, remaining)));
        continue;
      }
      stopReason = MODELS.every((m) => modelStopReasons.get(m) === "daily")
        ? "bütün modellərin günlük kvotası bitdi"
        : "bütün modellər dayandı (" + MODELS.map((m) => `${m}: ${modelStopReasons.get(m) || "unknown"}`).join(", ") + ")";
      break;
    }

    const topic = TOPICS[step % TOPICS.length];
    const level = LEVELS[Math.floor(step / TOPICS.length) % LEVELS.length];
    const posHint = POS_HINTS[step % POS_HINTS.length];
    step++;
    const prompt = buildPrompt({ topic, level, posHint, recent: recent.slice(-40), avoid: rejectedRecent.slice(-15) });

    const t0 = Date.now();
    requests++;
    const r = await callModel(model, prompt);

    if (r.kind === "auth") { console.error("API açarı qəbul edilmədi:", r.message); stopReason = "API açarı xətası"; break; }
    if (r.kind === "daily") {
      log(`${model}: günlük kvota bitib`);
      stopModel(model, "daily");
      continue;
    }
    if (r.kind === "unavailable") {
      log(`${model}: əlçatan deyil — ${r.message}`);
      stopModel(model, "unavailable");
      continue;
    }
    if (r.kind === "rate" || r.kind === "transient") {
      const n = (transientFails.get(model) || 0) + 1;
      transientFails.set(model, n);
      log(`${model}: ${r.kind} (${n}) — ${r.message || ""}`);
      if (n >= 6) {
        // Müvəqqəti xətalardan sonra digər modellərə keç və bu modeli daha sonra yenidən sına.
        const count = cooldownCounts.get(model) || 0;
        if (count < cooldownMinutes.length) {
          const minutes = cooldownMinutes[count];
          cooldownCounts.set(model, count + 1);
          const delay = Math.max(minutes * 60000, r.kind === "rate" ? (r.wait || 0) : 0);
          cooldowns.set(model, Date.now() + delay);
          // Fasilədən sonra ilk cəhd uğursuz olsa, ən çox 3 cəhd edilir.
          transientFails.set(model, 3);
          modelIdx = (modelIdx + 1) % MODELS.length;
          log(`${model}: müvəqqəti fasilə, ${Math.ceil(delay / 60000)} dəqiqədən sonra yenidən sınanacaq (${count + 1}/${cooldownMinutes.length})`);
        } else {
          log(`${model}: təkrar cəhdlərdən sonra da cavab vermədi, bu iş üçün dayandırıldı`);
          stopModel(model, "temporary errors");
          transientFails.set(model, 0);
        }
        continue;
      }
      const wait = r.kind === "rate" ? Math.max(r.wait || 0, 15000 * n) : Math.min(60000, 10000 * 2 ** (n - 1));
      await sleep(Math.min(wait, 120000));
      continue;
    }
    transientFails.set(model, 0);

    if (r.kind === "bad") {
      consecutiveRejects++;
      log(`${model}: ${r.message}`);
    } else {
      const item = r.item || {};
      for (const k of Object.keys(item)) if (typeof item[k] === "string") item[k] = item[k].trim();
      if (typeof item.word_ar === "string") item.word_ar = restoreArticleSukun(item.word_ar);
      if (typeof item.sentence_ar === "string") item.sentence_ar = restoreArticleSukun(item.sentence_ar);
      const v = validateItem(item, known);
      let verified = false;
      if (v.ok) {
        // Müstəqil yoxlama sorğusu
        await sleep(PACE_SECONDS * 1000);
        let vr = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
          requests++;
          vr = await callModel(model, verifyPrompt(item), VERIFY_RULES, VERIFY_SCHEMA);
          if (vr.kind === "rate" || vr.kind === "transient") {
            log(`${model}: yoxlama sorğusu ${vr.kind} (${attempt}) — ${vr.message || ""}`);
            await sleep(Math.min(15000 * attempt, 60000));
            continue;
          }
          break;
        }
        if (!vr || vr.kind !== "ok") {
          if (vr && vr.kind === "daily") { log(`${model}: günlük kvota bitib (yoxlama)`); stopModel(model, "daily"); }
          else if (vr && vr.kind === "auth") { console.error("API açarı qəbul edilmədi"); stopReason = "API açarı xətası"; }
          consecutiveRejects++;
          log(`- yoxlanmadı: ${item.word_ar} — ${vr ? vr.kind + " " + (vr.message || "") : "cavab yoxdur"}`);
          if (stopReason) break;
          continue;
        }
        const verdict = vr.item || {};
        verified = verificationPassed(verdict);
        if (!verified) {
          consecutiveRejects++;
          if (item.word_plain) rejectedRecent.push(String(item.word_plain));
          log(`- yoxlayıcı rədd etdi: ${item.word_ar} — approved=${verdict.approved} confidence=${verdict.confidence} issues=${JSON.stringify(verdict.issues || [])}`);
          continue;
        }
      }
      if (v.ok && verified) {
        const saved = {
          word_ar: item.word_ar,
          word_plain: item.word_plain,
          pos: item.pos,
          root: item.root,
          word_az: item.word_az,
          sentence_ar: item.sentence_ar,
          sentence_az: item.sentence_az,
          topic: item.topic,
          created_at: new Date().toISOString(),
          model,
        };
        items.push(saved);
        known.add(normalizeArabic(saved.word_plain));
        recent.push(saved.word_plain);
        accepted++;
        sinceCommit++;
        consecutiveRejects = 0;
        saveAll(items);
        log(`+ [${accepted}] (yoxlandı 100) ${saved.word_ar} — ${saved.word_az} | ${saved.sentence_ar} | ${saved.sentence_az} (${model})`);
        if (sinceCommit >= COMMIT_EVERY) { commitAndPush(`${items.length} element`); sinceCommit = 0; }
      } else {
        consecutiveRejects++;
        if (item.word_plain) rejectedRecent.push(String(item.word_plain));
        log(`- rədd: ${item.word_ar || "?"} — ${v.reasons.join("; ")}`);
      }
    }

    const spent = (Date.now() - t0) / 1000;
    if (spent < PACE_SECONDS) await sleep((PACE_SECONDS - spent) * 1000);
  }

  saveAll(items);
  commitAndPush(`yekun, ${items.length} element`);
  log(`bitdi: ${stopReason}. Bu işdə əlavə edildi: ${accepted}, sorğu sayı: ${requests}, cəmi: ${items.length}`);
}

main().catch((e) => { console.error("gözlənilməz xəta:", e?.message || e); process.exit(1); });
