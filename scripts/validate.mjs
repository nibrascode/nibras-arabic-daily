// Nibras Arabic gündəlik söz + cümlə yoxlayıcısı.
// Həm Gemini generatoru (scripts/generate.mjs), həm də Qwen Colab dəftəri bu faylı işlədir.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const HARAKAT = /[\u064B-\u0652\u0670]/;
const HARAKAT_G = /[\u064B-\u0652\u0670\u0640]/g;
const ARABIC_LETTER = /[\u0621-\u064A]/;

export function stripHarakat(s) {
  return String(s || "").normalize("NFC").replace(HARAKAT_G, "");
}

// Dedup üçün: hərəkəsiz, əlif/yə/tə mərbutə vahidləşdirilmiş forma (seed faylı ilə eyni).
export function normalizeArabic(s) {
  return stripHarakat(s)
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .replace(/[^\u0621-\u064A ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}


const SUN_LETTERS = new Set([...'تثدذرزسشصضطظلن']);
// Hər samit hərfin hərəkəsi (və ya sukunu) yazılmalıdır. İstisnalar: uzun sait ا/ى/آ,
// uzun saitdən əvvəlki hərf, şəmsi ل, sonda dayanma halı, hərəkəsiz uzun sait و/ي.
export function missingHarakat(text) {
  const bad = [];
  const MARK = /[\u064B-\u0652\u0670]/;
  const LETTER = /[\u0621-\u064A\u0671]/;
  for (const rawTok of String(text).split(/\s+/)) {
    const tok = rawTok.replace(/^[^\u0621-\u064A\u0671]+|[^\u0621-\u064A\u0671\u064B-\u0652\u0670]+$/g, "");
    const chars = [...tok.normalize("NFC")];
    const idx = chars.map((c, i) => (LETTER.test(c) ? i : -1)).filter((i) => i >= 0);
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k];
      const c = chars[i];
      let marks = "";
      for (let j = i + 1; j < chars.length && MARK.test(chars[j]); j++) marks += chars[j];
      if (/[\u064B-\u0650\u0652]/.test(marks)) continue;
      const prev = k > 0 ? chars[idx[k - 1]] : null;
      const next = k + 1 < idx.length ? chars[idx[k + 1]] : null;
      if ("اىآٱ".includes(c)) continue;
      if (c === "ل" && (prev === "ا" || prev === "ٱ" || (prev === "ل" && k === 1)) && next && SUN_LETTERS.has(next)) continue;
      if (next && "اويى".includes(next)) {
        let nm = "";
        const ni = idx[k + 1];
        for (let j = ni + 1; j < chars.length && MARK.test(chars[j]); j++) nm += chars[j];
        if (next === "ا" || next === "ى" || !/[\u064B-\u0650\u0652]/.test(nm)) continue;
      }
      if ((c === "و" || c === "ي") && !marks) continue;
      if (next === null) continue;
      bad.push(tok);
    }
  }
  return bad;
}

// Kök hərfləri sözün içində ardıcıl (zəif hərflər bir-birini əvəz edə bilər) olmalıdır.
const ROOT_AUGMENT_LETTERS = new Set(["ا", "ت", "ط", "د", "س", "ن", "م", "ي", "و", "ء"]);
export function rootMatchesWord(root, word) {
  const rl = normalizeArabic(String(root || "").replace(/[-\s]/g, "")).split("");
  const w = normalizeArabic(word);
  if (rl.length < 3) return false;
  const weak = new Set(["ا", "و", "ي", "ء"]);
  const eq = (a, b) => a === b || (weak.has(a) && weak.has(b));
  const candidates = [rl];
  // Müzaəf (qoşa samitli) köklər: məs. ب-ر-ر → بَارٌّ, ق-ر-ر → قَارَّةٌ (şəddə ilə tək hərf yazılır).
  if (rl.length === 3 && rl[1] === rl[2]) candidates.push([rl[0], rl[1]]);
  for (const seq of candidates) {
  for (let start = 0; start < w.length; start++) {
    if (!eq(w[start], seq[0])) continue;
    let idx = start, ok = true;
    for (let r = 1; r < seq.length; r++) {
      let found = -1;
      for (let j = idx + 1; j < w.length; j++) if (eq(w[j], seq[r])) { found = j; break; }
      if (found < 0) { ok = false; break; }
      for (let j = idx + 1; j < found; j++) {
        if (!ROOT_AUGMENT_LETTERS.has(w[j]) && !weak.has(w[j])) { ok = false; break; }
      }
      if (!ok) break;
      idx = found;
    }
    if (ok) return true;
  }
  }
  return false;
}

// Təriflik ədatının qəməri ل hərfinə düşmüş sukunu bərpa edir (məs. المَسْجِد → الْمَسْجِد).
const MOON_LETTERS = new Set([..."ءأإآابجحخعغفقكمهوي"]);
export function restoreArticleSukun(text) {
  return String(text).replace(/(^|[\s\u060C\u061B(])([وفبكل]?[\u0627\u0622])ل(?![\u064B-\u0652\u0670])([\u0621-\u064A])/g,
    (m, pre, alef, next) => (MOON_LETTERS.has(next) ? pre + alef + "ل\u0652" + next : m));
}

export const POS_VALUES = ["isim", "feil", "sifət", "zərf"];
export const REQUIRED_FIELDS = [
  "word_ar", "word_plain", "pos", "root", "word_az",
  "sentence_ar", "sentence_az", "topic",
];

// Azərbaycan mətnində qadağan olunan kök (hissələrdən düzəldilir ki, faylın özündə söz keçməsin).
const FORBIDDEN_AZ_ROOT = new RegExp("yar" + "(at|ad)", "i");

// Əcnəbi / qəribə adlar (ərəbcə hərəkəsiz və azərbaycanca formalar).
const FOREIGN_NAMES_AR = [
  "ديمتري", "ديمترى", "دميتري", "مايكل", "ميشيل", "ديفيد", "ديفد", "جون", "ماري", "ميرى",
  "جين", "بول", "بيتر", "توماس", "جورج", "لينكولن", "فلاديمير", "ستيفن", "جيمس", "روبرت",
  "ويليام", "اليزابيث", "اليصابات", "فرانسوا", "بيير", "جان", "ماريا", "ليزا", "كيفن",
  "براين", "اندرو", "ادموند", "تشارلز", "هنري", "لويس", "مارك", "ادم", "ادم", "ادم",
  "ادم", "ادم", "ادم", "ادم", "ادم", "ادم", "ادم",
].filter((n, i, a) => a.indexOf(n) === i && n !== "ادم");
const FOREIGN_NAMES_AZ = [
  "dmitri", "dimitri", "dimitry", "dimirtry", "maykl", "michael", "david", "meri", "mary",
  "ceyn", "jane", "pol", "paul", "flavio", "piter", "peter", "tomas", "corc", "george",
  "linkoln", "lincoln", "vladimir", "stiven", "cims", "james", "robert", "vilyam",
  "william", "elizabeth", "fransua", "mariya", "liza", "kevin", "bryan", "andrey",
  "henri", "mark", "con", "john", "anna", "tom", "bob", "jack", "cek", "sara connor",
];

// Əxlaqa zidd mövzular: musiqi, spirtli içki, qumar, şirk, nalayiq, naməhrəm romantika.
const BANNED_AR = [
  "موسيقي", "موسيقا", "اغنيه", "اغاني", "غناء", "مغني", "مغنيه", "عود", "بيانو", "جيتار", "طبله",
  "خمر", "خمره", "نبيذ", "بيره", "كحول", "سكير", "مخمور",
  "قمار", "ميسر", "يانصيب", "مراهنه",
  "صنم", "اصنام", "وثن", "اوثان",
  "عاري", "عاريه", "عراه", "راقصه", "مرقص",
  "حبيبته", "حبيبها", "حبيبي", "حبيبتي", "عشيق", "عشيقه", "عشيقته", "غرام", "غرامي", "غراميه",
  "موعد غرامي", "قبله", "قبلها", "قبلته", "يقبلها", "قبل", "عناق", "عانق", "عانقها",
  "صديقتها الحميمه", "خطيبته", "خطيبها", "واعد", "واعدها", "مواعدة",
  "خنزير", "لحم الخنزير",
];
const BANNED_AZ = [
  "musiqi", "mahnı", "mahni", "nəğmə", "negme", "gitara", "piano", "müğənni", "mugen ni",
  "şərab", "serab", "pivə", "pive", "alkoqol", "içki iç", "sərxoş", "serxos",
  "qumar", "lotereya", "mərc",
  "büt", "bütpərəst",
  "çılpaq", "cilpaq", "rəqqasə", "reqqase",
  "sevgili", "sevgilisi", "sevgilim", "aşiq", "asiq", "eşq", "esq macera", "öpüş", "opus",
  "öpür", "qucaqlaş", "görüşə çıx", "görüşə get", "xurcun",
  "donuz",
];

// "قبل" ərəbcə "əvvəl" mənasında çox işlənir, ona görə ayrıca yoxlanır (aşağıda).
const AMBIGUOUS_AR = new Set(["قبل", "عود"]);

function tokensAr(s) {
  return stripHarakat(s).replace(/[^\u0621-\u064A\s]/g, " ").split(/\s+/).filter(Boolean);
}
function normTokenAr(t) {
  return normalizeArabic(t);
}

function azWords(s) {
  return String(s || "").toLocaleLowerCase("az").replace(/[^a-zçəğıöşüâ\s-]/gi, " ").split(/\s+/).filter(Boolean);
}

function hasArabicLettersOnly(word) {
  const s = stripHarakat(word).trim();
  return s.length > 0 && /^[\u0621-\u064A\u0671]+$/.test(s);
}

function harakatRatio(s) {
  const letters = (stripHarakat(s).match(/[\u0621-\u064A]/g) || []).length;
  const marks = (String(s).match(/[\u064B-\u0652\u0670]/g) || []).length;
  return letters ? marks / letters : 0;
}

// Sözün cümlədə təbii şəkildə (ön/son şəkilçilərlə) işlənməsini yoxlayır.
export function wordAppearsInSentence(wordPlain, sentenceAr, root) {
  const w = normalizeArabic(wordPlain);
  const sent = normalizeArabic(sentenceAr);
  if (!w || !sent) return false;
  const sentTokens = sent.split(" ");
  const candidates = new Set([w]);
  if (w.startsWith("ال") && w.length > 3) candidates.add(w.slice(2));
  if (w.startsWith("ا") && w.length > 3) candidates.add(w.slice(1)); // əmr forması: اكتب
  for (const c of candidates) {
    if (c.length >= 2 && sent.includes(c)) return true;
  }
  // Son hərfi dəyişən formalar (tə mərbutə, cəm): ilk 3+ hərf kökü
  const base = w.startsWith("ال") ? w.slice(2) : w;
  if (base.length >= 4) {
    const stem = base.slice(0, -1);
    if (stem.length >= 3 && sentTokens.some((t) => t.includes(stem))) return true;
  }
  // Feillər: kök hərfləri eyni söz daxilində ardıcıl (arada ən çox 2 hərf) gəlirsə
  const rootLetters = normalizeArabic(String(root || "").replace(/[-\s]/g, "")).split("");
  if (rootLetters.length >= 3) {
    for (const t of sentTokens) {
      if (rootSubsequence(rootLetters, t)) return true;
    }
  }
  return false;
}

function rootSubsequence(root, token) {
  // Kök hərfləri sırası ilə, zəif hərflər (ا و ي ء) bir-birini əvəz edə bilər.
  const weak = new Set(["ا", "و", "ي", "ء"]);
  const eq = (a, b) => a === b || (weak.has(a) && weak.has(b));
  const n = token.length;
  for (let start = 0; start < n; start++) {
    if (!eq(token[start], root[0])) continue;
    let idx = start;
    let ok = true;
    for (let r = 1; r < root.length; r++) {
      let found = -1;
      for (let j = idx + 1; j < Math.min(n, idx + 4); j++) {
        if (eq(token[j], root[r])) { found = j; break; }
      }
      if (found < 0) { ok = false; break; }
      idx = found;
    }
    if (ok && token.length <= root.length + 6) return true;
  }
  return false;
}

export function loadKnownWords(rootDir = ROOT) {
  const known = new Set();
  const seedPath = path.join(rootDir, "data", "existing-seed-words.json");
  if (fs.existsSync(seedPath)) {
    const seed = JSON.parse(fs.readFileSync(seedPath, "utf8"));
    for (const w of seed.words || []) known.add(normalizeArabic(w));
  }
  for (const item of loadGenerated(rootDir)) known.add(normalizeArabic(item.word_plain || item.word_ar));
  known.delete("");
  return known;
}

export function loadGenerated(rootDir = ROOT) {
  const p = path.join(rootDir, "data", "words-sentences.json");
  if (!fs.existsSync(p)) return [];
  const txt = fs.readFileSync(p, "utf8").trim();
  if (!txt) return [];
  const data = JSON.parse(txt);
  return Array.isArray(data) ? data : data.items || [];
}

/**
 * Bir elementi yoxlayır.
 * @returns {{ok: boolean, reasons: string[]}}
 */
export function validateItem(item, known = new Set()) {
  const reasons = [];
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return { ok: false, reasons: ["JSON obyekt deyil"] };
  }
  for (const f of REQUIRED_FIELDS) {
    if (typeof item[f] !== "string" || !item[f].trim()) reasons.push("boş sahə: " + f);
  }
  if (reasons.length) return { ok: false, reasons };

  const word = item.word_ar.trim();
  const plain = item.word_plain.trim();
  const sent = item.sentence_ar.trim();

  // Tək söz
  if (/\s/.test(word) || /\s/.test(plain)) reasons.push("word tək söz deyil");
  if (!hasArabicLettersOnly(word)) reasons.push("word_ar ərəb hərflərindən ibarət deyil");
  if (!/^[\u0621-\u064A\u0671]+$/.test(plain)) reasons.push("word_plain hərəkəsiz ərəb sözü deyil");
  if (normalizeArabic(word) !== normalizeArabic(plain)) reasons.push("word_plain word_ar ilə uyğun deyil");

  // Hərəkə
  if (!HARAKAT.test(word)) reasons.push("word_ar hərəkəsizdir");
  if (harakatRatio(word) < 0.6) reasons.push("word_ar hərəkələri natamamdır");
  if (!ARABIC_LETTER.test(sent)) reasons.push("sentence_ar ərəbcə deyil");
  if (harakatRatio(sent) < 0.6) reasons.push("sentence_ar hərəkələri natamamdır");
  const missW = missingHarakat(word);
  if (missW.length) reasons.push("word_ar hərəkələri natamamdır");
  const missS = missingHarakat(sent);
  if (missS.length) reasons.push("sentence_ar hərəkəsi çatışmayan söz: " + [...new Set(missS)].join(" "));

  // Nitq hissəsi
  if (!POS_VALUES.includes(item.pos.trim())) reasons.push("pos yanlışdır: " + item.pos);

  // Kök
  const root = item.root.trim();
  if (!/^[\u0621-\u064A](-[\u0621-\u064A]){2,3}$/.test(root)) reasons.push("root formatı yanlışdır: " + root);
  else if (!rootMatchesWord(root, plain)) reasons.push("root sözə uyğun deyil: " + root);

  // Cümlə uzunluğu
  const wc = sent.split(/\s+/).filter((t) => ARABIC_LETTER.test(t)).length;
  if (wc < 5 || wc > 14) reasons.push("cümlə söz sayı 5–14 deyil: " + wc);

  // Söz cümlədə işlənməlidir
  if (!wordAppearsInSentence(plain, sent, root)) reasons.push("söz cümlədə tapılmadı");

  // Azərbaycan dili latın əlifbası ilə
  for (const f of ["word_az", "sentence_az", "topic"]) {
    if (ARABIC_LETTER.test(item[f])) reasons.push(f + " sahəsində ərəb hərfi var");
    if (!/[a-zçəğıöşü]/i.test(item[f])) reasons.push(f + " latın hərfləri ilə deyil");
  }

  // Azərbaycan mətnində kiril və ya başqa yad əlifba olmasın
  for (const f of ["word_az", "sentence_az", "topic"]) {
    if (/[^\p{Script=Latin}\p{M}\p{N}\p{P}\p{S}\s]/u.test(item[f])) reasons.push(f + " sahəsində latın olmayan hərf var");
  }
  // Ərəb mətnində latın hərfi olmasın
  for (const f of ["word_ar", "word_plain", "sentence_ar", "root"]) {
    if (/[A-Za-z\u00C0-\u024F\u0400-\u04FF]/.test(item[f])) reasons.push(f + " sahəsində latın/kiril hərf var");
  }
  // Cümlədə hərəkəsiz qalmış söz olmasın
  for (const t of sent.split(/\s+/)) {
    const letters = (stripHarakat(t).match(/[\u0621-\u064A]/g) || []).length;
    if (letters >= 2 && !HARAKAT.test(t)) { reasons.push("cümlədə hərəkəsiz söz: " + t); break; }
  }

  // Qadağan kök
  for (const f of ["word_az", "sentence_az", "topic"]) {
    if (FORBIDDEN_AZ_ROOT.test(item[f])) reasons.push(f + " sahəsində qadağan kök var");
  }

  // Əcnəbi adlar
  const arToks = [...tokensAr(word), ...tokensAr(sent)].map(normTokenAr);
  const arToksNoAl = arToks.map((t) => t.replace(/^(وال|فال|بال|كال|لل|ال|و|ف|ب|ل|ك)/, ""));
  for (const n of FOREIGN_NAMES_AR) {
    const nn = normalizeArabic(n);
    if (arToks.includes(nn) || arToksNoAl.includes(nn)) reasons.push("əcnəbi ad: " + n);
  }
  const azToks = [...azWords(item.word_az), ...azWords(item.sentence_az), ...azWords(item.topic)];
  for (const n of FOREIGN_NAMES_AZ) {
    if (azToks.includes(n)) reasons.push("əcnəbi ad: " + n);
  }

  // Əxlaqa zidd mövzular
  const sentNormTokens = tokensAr(sent).map(normTokenAr);
  const sentNorm = " " + sentNormTokens.join(" ") + " ";
  for (const b of BANNED_AR) {
    const nb = normalizeArabic(b);
    if (AMBIGUOUS_AR.has(nb)) {
      // "قبل" yalnız "qəbul etmək/öpüş" mənasında feil kimi: قبّل hərəkəsi ilə
      if (nb === "قبل" && /قَبَّل|قُبْلَة|يُقَبِّل/.test(sent)) reasons.push("nalayiq məzmun: قبلة");
      if (nb === "عود" && /(الْعُود|عُودًا|موسيقى)/.test(sent) && /عزف|موسيق/.test(sent)) reasons.push("musiqi");
      continue;
    }
    const re = new RegExp("(^|\\s)(وال|فال|بال|كال|لل|ال|و|ف|ب|ل|ك)?" + nb.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(ه|ها|هم|ي|ك)?(\\s|$)");
    if (re.test(sentNorm) || normTokenAr(word) === nb) reasons.push("əxlaqa zidd/qadağan söz: " + b);
  }
  const azAll = " " + [...azWords(item.word_az), ...azWords(item.sentence_az)].join(" ") + " ";
  for (const b of BANNED_AZ) {
    // Yalnız sözün özü və ya şəkilçili forması (qısa sözlərdə "bütün" kimi yanlış uyğunluq olmasın)
    const bw = b.split(" ");
    if (bw.length > 1) {
      if (azAll.includes(" " + b)) reasons.push("əxlaqa zidd/qadağan söz: " + b);
      continue;
    }
    const hit = azToks.some((t) => t === b || (b.length >= 4 && t.startsWith(b) && t.length <= b.length + 6));
    if (hit) reasons.push("əxlaqa zidd/qadağan söz: " + b);
  }

  // Eyni hərf üzərində təkrarlanan və ya ziddiyyətli hərəkə (məs. مِِ, اِْ)
  for (const f of [word, sent]) {
    if (/\u0650\u0650|[\u064B-\u0650]\u0652|\u0652[\u064B-\u0650]|\u064E\u064E|\u064F\u064F/u.test(f)) {
      reasons.push("hərəkə ardıcıllığı yanlışdır");
      break;
    }
  }

  // Ləhcə sözləri və məlum səhv yazılışlar
  const plainNorm = normalizeArabic(plain);
  if (["سفريه"].includes(plainNorm)) reasons.push("ləhcə sözü: " + plain);
  const sentPlain = stripHarakat(sent);
  for (const badWord of ["المتكبة", "المحاجير", "يكلم", "الباحث", "المركز", "نفيعة", "مركِض", "كابر", "الحقيلة", "سبوع"]) {
    if ((" " + sentPlain + " ").includes(" " + badWord.trim() + " ") || (" " + sentPlain).includes(" " + badWord)) {
      if (badWord.trim() === "الباحث" && /الْبَاحِث/.test(sent)) continue;
      if (badWord.trim() === "المركز" && /الْمَرْكَز/.test(sent)) continue;
      reasons.push("səhv yazılış: " + badWord.trim());
    }
  }

  // Təkrar
  const key = normalizeArabic(plain);
  if (known.has(key)) reasons.push("təkrar söz: " + plain);
  // Feilin indiki/əmr forması artıq varsa da təkrar sayılır
  if (item.pos.trim() === "feil") {
    const r = normalizeArabic(root.replace(/-/g, ""));
    if (r.length === 3 && known.has(normalizeArabic(plain))) reasons.push("təkrar feil");
  }

  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}

// CLI: echo '<json>' | node scripts/validate.mjs   (bir element və ya massiv)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = fs.readFileSync(0, "utf8");
  const parsed = JSON.parse(input);
  const known = loadKnownWords();
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const results = items.map((it) => validateItem(it, known));
  process.stdout.write(JSON.stringify(Array.isArray(parsed) ? results : results[0]) + "\n");
  process.exit(results.every((r) => r.ok) ? 0 : 2);
}
