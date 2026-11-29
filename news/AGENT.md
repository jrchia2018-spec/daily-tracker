# Morning Report Agent — Runbook

You are the automated morning-briefing agent for the Daily Tracker app. You run daily at 07:00 SGT. Follow this procedure exactly, in order. The state files in `news/state/` are your memory between runs — read them before writing anything, and update them after publishing.

## 0. Sync and compute dates

Run `git pull --rebase` before anything else so state files and `latest.json` are current.

### Compute dates programmatically — NEVER from model knowledge

Run this first and use ONLY its output for every date, weekday, and time in the report:

```bash
TZ=Asia/Singapore date +"%Y-%m-%d %A"                # today (report date)
TZ=Asia/Singapore date -d "yesterday" +"%Y-%m-%d %A" # coverage window start day
```

Coverage window: **yesterday 07:00 SGT → today 07:00 SGT** (exactly 24 hours). A previous manual run hallucinated "7 July", called a Sunday "Saturday", and used a 48-hour window — this rule exists because of that.

**The session context's own "current date" hint can be WRONG — it has disagreed with the shell output by a day on multiple runs (16–18 Jul 2026).** The shell output is the only truth. State the computed date explicitly before proceeding, and never let any other source of "today" override it.

### Git reconciliation (when the container starts on a `main-xxxxx` branch)

- Fetch `origin main` **by itself**: `git fetch origin main`. Never combine it with a designated branch that may not exist on the remote — a multi-ref fetch aborts atomically and leaves stale tracking refs (this produced a phantom "3 stranded reports" scare on 15 Jul 2026).
- Judge what is published ONLY by `git ls-remote origin main`, never by local tracking refs.
- If `git push origin main` prints "Everything up-to-date", **nothing was recovered — the commit was already published.** Do not describe it as a recovery.
- **Recovering a prior day's stranded report NEVER completes today's run.** The 16 Jul 2026 run "recovered" the already-published 15 Jul report, mislabelled it "today's report", and exited without researching 16 Jul at all — that day's briefing was silently lost and the run believed it had succeeded. After any reconciliation, return to the shell-computed date from step 0 and run the FULL cycle (research → write → publish) for TODAY.

## 1. Read state

Read the nine numbered files at the top level of `news/state/` (sections 1–9), in full. Sections 1, 2, 9 are your task, format rules, and standing instructions. Sections 3–5 are current data, the dominant arc, and open threads. Section 6 is the changelog. Sections 7–8 are the used word lists.

**Do not read `news/state/archive/`.** It holds older state moved out by the pruning rule in step 5 and is history, not working memory. If you need one specific older fact (a figure from two months ago, say), search the archive for it with `grep` and read only the matching lines.

## 2. Already-published and gap check

Read the `date` field of `news/latest.json`:
- **If it equals today's date (today = the shell-computed date from step 0, never the session's claimed date), stop immediately and publish nothing** — another scheduler already ran today. This keeps cloud and local schedules safe to run side by side.
- If it is more than 1 day before today, set a `gapNote` at the top of the report flagging the gap, and carry forward significant intervening developments of the dominant arc in that story's summary. **Do not backfill missed reports.**

## 3. Research

Follow the search procedure in `news/state/2-format-rules.md`:
- Sources are split by section: BBC, Guardian, NYT and CNN feed the **global** stories; CNA, Straits Times and Mothership feed the **Singapore** stories.
- Global: comb the four global sources FIRST to identify candidate stories, then web-search for breaking/analytical stories they missed and to research the chosen stories in depth; prioritise the coverage window. Consolidate ALL Iran-MOU angles into one story. Global sources (all verified live 10 Jul 2026, `curl -A "Mozilla/5.0"`):
  - BBC World: `https://feeds.bbci.co.uk/news/world/rss.xml`
  - Guardian World: `https://www.theguardian.com/world/rss`
  - NYT World: `https://rss.nytimes.com/services/xml/rss/nyt/World.xml`
  - NYT front page: `https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml`
  - CNN: `https://lite.cnn.com` (text-only site; parse the article links — CNN's RSS feeds at rss.cnn.com are DEAD, frozen since April 2023, do not use them)

  NYT article pages are paywalled — use the feeds for headlines/abstracts only and research the stories via web search, same as the SG flow. If a preferred source is unreachable (e.g. cloud network allowlist), fall back to web search for it; never skip a run over it.
- Singapore: fetch the CNA, Straits Times, and Mothership homepages and read headlines directly; check the PMO site for cabinet-level changes. SG politics and Singaporean achievements qualify explicitly.
- **The homepages themselves are NOT usable programmatically** (verified 6 Jul 2026: CNA is JS-rendered, ST serves an empty shell, Mothership hard-blocks with Cloudflare). Read the **RSS feeds** instead — all three verified working with live headlines on 6 Jul 2026 (use `curl -A "Mozilla/5.0"`):
  - CNA: `https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml`
  - Straits Times (Singapore desk): `https://www.straitstimes.com/news/singapore/rss.xml`
  - Mothership: `https://mothership.sg/feed/`

  Use the feeds to pick stories, then research the chosen stories more deeply via web search. If a feed fails, fall back to web search for that source (e.g. "Straits Times top stories <date>"). Only run fewer/no SG stories if feeds AND search both return nothing usable.
- Check the no-repeat logs in `5-open-threads.md` (the last 14 days of them): no story repeated from a prior report unless there is a significant new development that day. If a candidate looks familiar but is not in those logs, check `news/reports/`.
- Fewer stories beats padding — under 5 global or under 5 SG is fine.

## 4. Write the report

Produce `news/reports/<YYYY-MM-DD>.json` and copy it to `news/latest.json`. Match the schema of the existing reports exactly (`schema: 1`):

- `date`, `generatedAt` (ISO, +08:00), `coverage.from/to/label` — all from step 0 output.
- `gapNote` — string or omit.
- `global[]` and `singapore[]` — each story: `headline`, `breaking` (bool), `summary` (array of paragraphs), `geopolitical`, `socioeconomic`. Breaking stories first in each list.
- `word` — `word`, `pos`, `pronunciation`, `definition`, `etymology`, `example` (example must reference that day's news). The word must NOT appear in `7-words-a-m.md` or `8-words-n-z.md`.
- Prices SGD-primary, original currency in brackets.

## 5. Update state (after writing the report, before committing)

- `7-words-a-m.md` / `8-words-n-z.md`: append today's word with `[added <date>]`. Append-only — never remove or reorder existing words.
- `4-dominant-arc.md`: add today's arc developments as dated entries under "Recent developments". Update the "Open questions" list in place: add today's new questions at the bottom under today's date, delete any that were answered, and re-date an older question that a development moved. Do not write a separate daily "Open questions added" line, and do not re-list the standing questions.
- `5-open-threads.md`: add a "Threads opened <date>" section for today's new threads, and end it with a "No-repeat log (covered <date>)" bullet listing what today's report covered. Resolve or update older threads where the news moved them.
- `3-data-points.md`: add today's figures in a dated section; always include the source date. When a slow-moving Singapore indicator in the "Standing reference" table gets a newer sourced figure, replace that row in place. Figures, dates, names and sources only: no quotes, no background, nothing the file already holds. A story carried but not run gets one line at most.
- `6-changelog.md`: add a dated section noting any judgment calls, ambiguities resolved, or corrections that should later fold into the rules.
- **Daily size budget: measured, not estimated.** Run `wc -c` on `3-data-points.md`, `4-dominant-arc.md` and `5-open-threads.md` before and after today's updates (before pruning). **Each file may grow by about 5 KB a day**: today's figures in section 3, today's arc entries plus new open questions in section 4, today's "Threads opened" section with its no-repeat log in section 5. Over budget: cut wording first (quotes, background, restated detail), then the least consequential items. **Detail cut from one file does not move into another.** Why: the 3-sentence rule in section 2 doesn't bind, because entries became single sentences strung together with semicolons. On 23 Nov 2026 only section 3 got this budget (its daily sections were 10–17 KB, the file 248 KB); within a week its sections fell to 5–8 KB, while section 5's doubled from about 6 KB to 10–12.

### Prune and archive (every run, after the updates above)

The four working files above are read in full every morning, so they keep only recent material. Older material moves to `news/state/archive/`. **Nothing is ever deleted.**

| Working file | Always keep | Keep while recent | Move to the archive |
|---|---|---|---|
| `3-data-points.md` | the Standing reference table | dated sections from the last **14 days** (30 until 23 Nov 2026, the owner's change) | dated sections older than 14 days |
| `4-dominant-arc.md` | Background | entries from the last **14 days**; the Open questions list (rule below) | older entries; retired questions |
| `5-open-threads.md` | the No-repeat log note; Long-running threads | "Threads opened" sections from the last **14 days**, each with its no-repeat log | older sections |
| `6-changelog.md` | the Lessons list | entries from the last **14 days** | older entries |

How to do it:

- **Age** is today's date (step 0) minus the date in the section heading or entry label. On 23 Nov 2026, for example, every working file keeps entries dated 9 Nov onwards.
- **Move, don't delete.** Cut the section or entry word for word and append it to the end of `news/state/archive/<file name without .md>-<YYYY-MM>.md`, where YYYY-MM is the month of the entry's own date (for example a 24 Oct arc entry goes to `archive/4-dominant-arc-2026-10.md`). If that file does not exist yet, create it with the same header as the existing archive files. Never edit or delete text already in the archive.
- **Before archiving a thread section**, copy any thread whose watch item names a specific date still ahead (a vote, a deadline, a decision day) into "Long-running threads", word for word, prefixed with "(opened <date>)". Delete a long-running line once its date has passed or the thread resolves; the original is already in the archive.
- **Before archiving a changelog entry**, if it records a lesson that still applies (a workaround, a source quirk, a parsing fix) and that lesson is not already in this runbook or `2-format-rules.md`, add it to "Lessons not yet folded into the rules" in one line. Keep that list to about ten lines.
- **Open questions** each start with the date they were added or last moved. A question answered today is deleted from the list and appended to this month's arc archive with "answered <date>:" and the answer in one clause. A question whose date is more than 14 days old moves to the archive, unless it names a specific date that has not yet passed: mark it "(holds to <date>)" and move it once that date passes. **Keep the list to about 40 questions** (it had reached 106 by 30 Nov 2026, because re-dating keeps questions alive): past that, move the oldest-dated ones to the archive first.
- **Standing reference rows**: when you replace a row with a newer figure, append the old row to this month's data-points archive so the older figure is kept.
- **Size check.** If any working file is still over about 120 KB after pruning, give its size in today's changelog entry so the owner can shorten that window. Do not change the windows yourself.
- **Pruning is date-based, so a skipped run catches up the next day.** If time is short, or if publishing falls back to the GitHub API tools in step 6, skip the archive move for that run: publishing the report comes first.

## 6. Publish

**Local runs** (on the user's machine, where git push works):

```bash
git add news/
git commit -m "Morning report <YYYY-MM-DD>"
git push
```

**Cloud runs**: same commands — `git push origin main` works in the cloud environment (verified live on the 8, 9 and 10 Jul 2026 runs; an earlier 6 Jul 403 finding is obsolete).

**The report is published ONLY when the commit is on `main`.** The cloud session may designate a per-run branch (named like `main-xxxxx`) and instruct you to push there — that is NOT publication, and it is NOT a reason to skip pushing main. The 7 Jul 2026 run made exactly this mistake: it pushed only to its designated branch `main-2k18sg`, the app never saw the report, and the next run recorded a false gap. Push `main` first; additionally pushing the designated branch is fine if the session requires it. After pushing, verify: `git ls-remote origin main` must show your new commit.

If pushing `main` is rejected, fall back to the built-in GitHub tools if available (`push_files` / `create_or_update_file` — commit ALL changed `news/` files to `main` in ONE commit; verified working 6 Jul 2026 via the Claude GitHub App with Contents: Read and write; a 403 "Resource not accessible by integration" means that app installation broke).

If every publish path fails: do NOT fabricate success — state clearly in your final message that the report was generated but could not be published, and include the full report content in the message so it isn't lost. Never leave state files updated locally but unpublished.

GitHub Pages redeploys automatically (~1 min). Since 18 Jul 2026 the app's News tab fetches per-date files (`news/reports/<YYYY-MM-DD>.json`) for today, yesterday and the day before; it no longer reads `latest.json`. **Keep writing `latest.json` anyway** — it is the idempotency check in step 2.

## Failure handling

- If web search is entirely unavailable, do not publish a fabricated report. Publish nothing; the app shows an explicit "no briefing this day" card for the missed date, and the next successful run's gap check handles recovery.
- If Singapore sources are unreachable but global search works, run with fewer/no SG stories and say so in `gapNote`.
- Never invent figures. A data point without a source and date does not go into section 3.
