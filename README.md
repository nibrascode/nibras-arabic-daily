# Nibras Arabic — gündəlik söz və cümlə bazası

Bu repo Google AI Studio (Gemini) API ilə hər gün **1 sorğuda 1 ərəb sözü + 1 cümlə** hazırlayır və nəticələri burada toplayır. Hər söz və cümlə tam hərəkəlidir, Azərbaycan tərcüməsi ilə birlikdə saxlanılır. Günlük pulsuz kvota bitənə qədər sistem dayanmadan işləyir.

<!-- STATS:START -->
- Hazır söz + cümlə sayı: **34**
- Son yenilənmə: **27.12.2026 01:37 (Bakı vaxtı)**
- Son əlavə: **كَرَمًا** — səxavət olaraq
<!-- STATS:END -->

## Fayllar

| Fayl | Məzmun |
| --- | --- |
| `data/words-sentences.json` | Hazırlanmış bütün söz + cümlələr (JSON massiv) |
| `data/words-sentences.jsonl` | Eyni məlumat, hər sətirdə bir JSON obyekt |
| `data/existing-seed-words.json` | Nibras Arabic tətbiqində artıq olan sözlər (təkrarın qarşısını almaq üçün) |
| `scripts/generate.mjs` | Gemini generatoru |
| `scripts/validate.mjs` | Proqram yoxlayıcısı (generator və Colab dəftəri üçün ortaq) |
| `scripts/build-seed.mjs` | Seed siyahısını yeniləmək üçün |
| `.github/workflows/daily-arabic.yml` | Günlük avtomatik iş |
| `Nibras_Arabic_Qwen25_Colab.ipynb` | Colab Pro-da Qwen 2.5 ilə eyni işi görən dəftər |

## Hər elementin sahələri

`word_ar`, `word_plain`, `pos` (isim / feil / sifət / zərf), `root`, `word_az`, `sentence_ar`, `sentence_az`, `topic`, `created_at`, `model`.

## Yoxlama qaydaları

- Bütün sahələr dolu olmalıdır.
- `word_ar` və `sentence_ar` ərəb hərfləri ilə və tam hərəkəli olmalıdır.
- Söz cümlədə təbii şəkildə işlənməlidir.
- Cümlə 5–14 söz olmalıdır.
- Azərbaycan mətnində qadağan olunmuş kök (yar\* / yar\*d) olmamalıdır.
- Əcnəbi adlar və əxlaqa zidd mövzular (naməhrəm romantika, musiqi, spirtli içki, qumar, şirk, ədəbsiz məzmun) qəbul edilmir.
- Nibras Arabic tətbiqində və bu repoda artıq olan söz təkrar əlavə edilmir.

## Avtomatik iş

GitHub Actions hər gün **08:15 UTC** (12:15 Bakı vaxtı) işə düşür — Google AI Studio günlük kvotası Sakit okean gecə yarısında yeniləndikdən sonra. Ehtiyat üçün **20:15 UTC** (00:15 Bakı vaxtı) ikinci iş də var. Əl ilə başlatmaq: Actions → "Daily Arabic" → Run workflow (`max_items` = 0 olduqda kvota bitənədək işləyir).

API açarı yalnız GitHub Actions Secrets içində `GEMINI_API_KEY` adı ilə saxlanılır.

Model sırası: `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-3-flash-preview` → `gemini-3.8-flash` → `gemini-3.6-flash`. Bir modelin günlük kvotası bitəndə növbəti modelə keçir.

## Colab Pro — Qwen 2.5

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/nibrascode/nibras-arabic-daily/blob/main/Nibras_Arabic_Qwen25_Colab.ipynb)

Birbaşa keçid: https://colab.research.google.com/github/nibrascode/nibras-arabic-daily/blob/main/Nibras_Arabic_Qwen25_Colab.ipynb

Dəftər L4 / A100 GPU-da `Qwen/Qwen2.5-14B-Instruct`, kiçik T4 GPU-da `Qwen/Qwen2.5-7B-Instruct` modelini 4-bit yükləyir, eyni qaydalar və yoxlayıcı ilə işləyir və hər 20 elementdən bir `git pull --rebase` edib `main` budağına push edir. Push üçün Colab Secrets-ə `GITHUB_TOKEN` əlavə edin (və ya işə düşəndə daxil edin).

## Yerli sınaq

```bash
GEMINI_API_KEY=... MAX_ITEMS=3 node scripts/generate.mjs
```
