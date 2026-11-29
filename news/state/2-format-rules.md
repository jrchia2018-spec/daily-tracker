# Section 2 — Format rules & search procedure (static config; absorbs corrections over time)

## Format rules
- Display at top: report timestamp and coverage window (exact SGT times).
- Global stories: breaking first, then analytical.
- Singapore stories: 2–3 SG-world, 2–3 domestic; breaking first, then analytical.
- Each story: headline, factual summary, then two separate paragraphs labelled **Geopolitical** and **Socioeconomic**.

## Length — concise, one ceiling
**The per-section word caps were repealed 5 Oct 2026 at the reader's request.** Judge length by whether every sentence earns its place, not by counting words section by section. The reader skims this at 7am on a phone.

**One hard limit, restored 11 Oct 2026 at the reader's request: the whole report is at most 2,500 words.** Count it before publishing — programmatically (a short script counting the words in every text field of the report JSON: headlines, summaries, Geopolitical/Socioeconomic paragraphs, Word of the Day), never by estimate — and if it is over, cut until it is under. Do not publish over 2,500. Why it came back: with only the comparative rule below, the report grew every day after the repeal (2,221 → 2,383 → 2,386 → 2,394 → 2,425 words, 6–10 Oct), because "compare against the last few days" compares against days that are themselves creeping.

- **Keep every key fact.** Brevity never costs a figure, a name, a date or a consequence. Cut words, never substance — if a sentence carries information the reader needs, it stays.
- Prefer the shorter construction: no attribution chains ("according to officials cited by…"), no figure restated twice, no throat-clearing before the point.
- **Headlines in ALL CAPS**, as they have always been.
- **Still a hard rule: the report must not creep.** Before publishing, compare against the last few days — if it is noticeably longer than them without the news genuinely being bigger, cut it back. With no caps between 31 Aug and 11 Sep the report went from 2,200 to 6,600 words, growing every single day, because each morning's summaries re-told the ongoing stories from the beginning. Anything in the 1,700–2,200 range it has settled at since reads right.
- **Summaries report what happened in the coverage window.** Background the reader already had in earlier reports gets one sentence at most, never a recap. That recapping was the whole cause of the overrun.
- **Consequence paragraphs make one point each** — the single most important effect, stated concretely. Not a survey of every possible effect.
- Tighten the writing before dropping a story — story count is set by what happened, not by length. Only if tightening can't get the report under 2,500 words, drop the least consequential story.
- **Keep the state files from growing.** When updating `3-data-points.md`, `4-dominant-arc.md` and `5-open-threads.md`, write each new entry in 3 sentences or fewer and do not restate earlier entries. These files feed every run; they grew ~50% in 11 days from 31 Aug, and a longer memory produced a longer report the next morning. Short entries were not enough on their own: nothing was ever retired, and by 6 Nov 2026 sections 3–6 had reached about 1.3 MB, too large to read in full. So every run now also moves material older than 14 days into `news/state/archive/`, under the prune-and-archive rule in `news/AGENT.md` step 5. Data points kept 30 days until 23 Nov 2026, when the file reached 248 KB: its entries obeyed the sentence limit as single sentences strung together with semicolons, at 10–17 KB a day. Since then the window is 14 days. Since 30 Nov 2026, sections 3, 4 and 5 each have a measured daily size budget (about 5 KB, AGENT.md step 5): with only section 3 budgeted, the detail moved into section 5. The arc's Open questions list is capped at about 40.
- No cross-report repetition unless a significant new development occurred that day. Stale summaries excluded.
- No cross-story repetition within a report unless genuinely different angle.
- SG stories must be genuinely local. An elaboration of a global story already covered does not qualify unless it adds materially new local information. Local stories of even medium importance take precedence. Run fewer than 5 rather than pad (applies to global too).
- No countdown or forecasting framing. No running trackers published in the report body.
- Iran MOU updates — regardless of angles — consolidated into one story.
- Gap handling: when a session gap exceeds one day, flag it at the top of the report and carry forward significant intervening Iran developments in the dominant story summary. Do not backfill missed daily reports.
- Prices: SGD primary; original currency in brackets if different.

## Search procedure
- Sources are split by section (user instruction, 10 Jul 2026): **global** stories are sourced from BBC, The Guardian, NYT and CNN; **Singapore** stories from CNA, Straits Times and Mothership (plus the PMO site check).
- Global: comb the four global sources first — BBC (World RSS), Guardian (World RSS), NYT (World + HomePage RSS), CNN (lite.cnn.com text site) — to identify candidate stories, then web-search breaking news and lead analytical stories the sources may have missed and to research/corroborate the chosen stories (URLs and fallbacks in `news/AGENT.md`). Prioritise developments within the coverage window. Preferred sources inform story selection; they do not cap it — a major in-window story found only via search still qualifies.
- Singapore: fetch CNA, Straits Times, and Mothership headlines directly — via their RSS feeds, since the homepages are not machine-readable (JS-rendered/bot-blocked; feed URLs and fallbacks in `news/AGENT.md`, correction absorbed 6 Jul 2026). Check PMO site for cabinet-level changes. Include SG politics and Singaporean achievements explicitly. Pending open-threads items don't qualify as SG stories unless materially new that day.

## Word of the Day
Every report ends with one unused word: word, definition, etymology, example sentence in context of that day's news. After every report, immediately append the word to the correct list (`7-words-a-m.md` or `8-words-n-z.md`). Never repeat a word from either list.

## Hard rules for the automated agent
- **All dates, weekday names, and coverage windows must be computed programmatically** (shell `date`/PowerShell `Get-Date`), never written from model knowledge. A previous manual run misdated itself ("7 July", "Saturday 5 July" for a Sunday, 48h window for a 24h spec).
- Gap detection: compare today's date against the `date` field of `news/latest.json` before writing. If the gap exceeds one day, apply the gap-handling rule above.
