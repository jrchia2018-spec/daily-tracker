// The owner's half-marathon plan: sub-1:50 on Sun 21 Mar 2027.
//
// This file IS the plan — the single source of truth since 11 Oct 2026. It
// began as an outside 8 Oct document, now retired at the owner's request, with
// the changes agreed on 11 Oct 2026 folded in:
//   - a quad move (split squats) added to Wednesday's lower-body block
//   - 2 Nov's 5×800m swapped for threshold work — the plan's own diagnosis is
//     that endurance, not speed, is the limiter
//   - a fallback if January has no running at all (the post-break ramp is the
//     plan's steepest stretch): a shorter checkpoint, and drop 26 Feb's run
//   - an upgrade rule after the 2 Mar race-pace run, and a heat rule on race day
//   - a hard session after a sub-5h night runs easy instead
// 5 Nov 2026, the owner's request: a 5k time trial (Tue 10 Nov) and a 10k
// (Tue 29 Dec, that Saturday's long run cut to 12 km to make room) to reset
// the paces from, and the Alphafly instead of the Vaporfly. No half-marathon
// trial: an all-out 21 km costs about two weeks in the build, and the 20 Feb
// checkpoint already answers the same question.
// 8 Nov 2026: the owner fell sick (from 7 Nov, back by Wed 11 Nov). That
// weekend's push and long run are dropped, not made up; the week of 9 Nov is a
// light comeback (push moved to Friday, 5 km and 10 km easy); the 5k trial
// moves to Tue 17 Nov, replacing that week's 1.6 km reps. The planner slots
// moved by the sickNov2026 migration in store.js.
// 14 Nov 2026: the owner expects NO off weeks before 4 Jan (23–27 Nov and
// 14–20 Dec were off). So 16 Nov–3 Jan is one seven-week block: the two off
// weeks and the two re-entry weeks after them became training weeks, with a
// lighter week (7 Dec) in the middle as the breather the off weeks used to
// be. Long run 12→13→14→11→16→14→12, the last two eased around the 29 Dec
// 10k trial. Planner slots added by the noOffWeeks2026 migration in store.js.
// 23 Nov 2026: the 5k trial wasn't run in the week of 16 Nov (moved to that
// Saturday, then missed). It takes Tue 24 Nov's hard slot instead, replacing
// the 3×1.6 km reps: same 8 km, same kind of session, so the planner slots
// stay as they are and no migration is needed.
// 30 Nov 2026: not run on 24 Nov either (own interval sessions instead, "just
// mixing it up"), and no long run since 14 Nov. The trial takes Tue 1 Dec's
// slot in place of the 25 min tempo, whose pace is one the trial will reset
// anyway; that Saturday's long run is 12 km, not 14. Text only, as before.
// 6 Dec 2026, the owner's call: the lighter week of 7 Dec becomes a build
// week. The weeks it was meant to recover from came in well under plan (5,
// 12 and 24 km against 27–28), so there's little to recover from, and 24 →
// 29 → 32 km is a smoother climb into 14 Dec than 24 → 23 → 32. It gets the
// tempo the 5k trial displaced, and the long run steps 13 → 14. Text only.
// 11 Dec 2026: that tempo (outdoors, after two ~4 h nights) felt close to
// all-out at 4:55–5:01 with heart rate 196, the second run in a fortnight
// where the plan's pace outdoors meant a maximal effort. At the owner's yes,
// 15 Dec's threshold session now says to run it by effort and heart rate,
// with the hot-day pace spelled out. Paces themselves wait for the 29 Dec
// 10k trial.
// 16 Dec 2026, the owner's call: the week of 14 Dec becomes the lighter week,
// as a week of heavy load-bearing training lands on top of the running. 32 →
// ~24 km: the threshold keeps two of its three 10-min blocks (it's the last
// read on threshold effort before the 10k trial), the easy run is 5 km and the
// long run 12 km, not 16. Monday's pull + lower block had already happened,
// so it stays as it was. Text only: the same kinds of session.
// 20 Dec 2026: the owner was sick Sat 19–Sun 20 Dec, the days their planner
// had moved that week's threshold and long run to. Both are dropped, not made
// up, and marked with drop() so they show as dropped instead of waiting to be
// placed. At the owner's yes, the week of 21 Dec becomes a comeback week like 9
// Nov's: Tuesday's 6×800 becomes 5 km easy (once symptom-free), lower block 2
// sets, 6 km easy with strides only if they feel normal (so the app doesn't
// assume them), 12 km long, not 14 — 23 km. The 29 Dec 10k trial stays if
// those runs feel normal, else it swaps with that Thursday's easy run. The
// sickDec2026 migration in store.js clears the two missed slots and turns
// Tue 22's planned hard run into an easy one.
// 27 Dec 2026: sick right through to Sun 27 Dec, so the week of 21 Dec is
// dropped whole. The owner expects to run again on Mon 28 Dec and asked for
// the week to be planned around that: 5 km easy Monday, 6 km easy Thursday,
// 10 km easy Saturday (21 km, the same shape as 9 Nov's comeback). The 10k
// trial is dropped, not moved: a flat-out 10 km days after nine days sick
// would be slow for the wrong reason, so the paces reset from it would be
// wrong too. The 20 Feb checkpoint judges the goal instead. Push sits on
// Friday, the owner's rule until February. The backDec2026 migration in
// store.js moves the planner's runs to match.
// 1 Jan 2027: 4–24 Jan is no longer off. The owner can run 2–3 easy runs in
// each of those weeks, so each asks for two (11, 12 and 13 km, the second run
// stepping 6 → 7 → 8 towards 25 Jan's 10 km long run) and the note allows a
// third. They aren't put in the planner: the free days aren't known ahead, so
// they wait under "Not in your planner yet". Text only, no migration.
//
// The owner's, plus any friend who switches on a copy. A friend can instead
// load a plan of their own from a file: that lives only on their phone (see
// loadPlanFile in store.js), in the same shape as HM_PLAN at the end of this
// file, and every function here takes the plan's weeks for that reason.
// Static data, deliberately free of imports — store.js reads it at load time.

// Pace zones, min/km — fast end first. Also drive the treadmill chart.
const HM_PACES = [
  { zone: 'Easy', fast: '6:15', slow: '7:30' },
  { zone: 'Long', fast: '6:15', slow: '6:45' },
  { zone: 'Race pace', fast: '5:05', slow: '5:12' },
  { zone: 'Tempo', fast: '4:50', slow: '4:55' },
  { zone: 'Intervals', fast: '4:25', slow: '4:30', note: '400m in 1:46–1:48' },
  { zone: 'Fast 200s', fast: '3:45', slow: '4:00', note: '45–48 s each' },
];

// "5:10" → treadmill km/h (60 ÷ minutes per km), to the 0.1 a treadmill sets.
export function paceToKmh(pace) {
  const [m, s] = pace.split(':').map(Number);
  return Math.round(600 / (m + s / 60)) / 10;
}

// Every exact pace a session asks for ("3×2 km @ 5:00", "start at 5:20",
// "sub-1:55 (5:27/km)"), read from the plan text itself so the treadmill
// chart can't drift from the plan. Slowest first.
export function hmSessionPaces(weeks) {
  const found = new Set();
  for (const w of weeks) for (const s of w.sessions) {
    for (const m of s.text.matchAll(/\b([3-7]):([0-5]\d)\b/g)) found.add(m[0]);
  }
  return [...found].sort((a, b) => paceToKmh(a) - paceToKmh(b));
}

// A session's whole distance, read from its text for the same reason. Sessions
// with reps end "— 7 km"; the rest lead with it ("6 km easy"). A time-only
// session ("15 min shakeout") has none.
export function hmSessionKm(text) {
  if (text.startsWith('🏁')) return 21.1;
  const m = /—\s*(\d+(?:\.\d+)?) km\b/.exec(text) || /^(?:CHECKPOINT: )?(\d+(?:\.\d+)?) km\b/.exec(text);
  return m ? Number(m[1]) : null;
}

const HM_RULES = [
  'Hot, humid day: add 10–15 s/km to easy and tempo paces. Run race-pace sessions early so the numbers mean something.',
  'Slept under ~5 h? Run Tuesday\'s session easy instead.',
  'Tired: cut Friday first, then shorten Thursday. Tuesday and Saturday are the sessions that build the race.',
  'Swapping a session is fine — like for like. Keep the fast running to about the planned distance and no faster than the plan\'s paces. Feeling good? Add an easy km, not more reps. (Swaps on hard days almost always drift harder, and from February that is how shins and Achilles go.)',
  'Missed sessions are never made up. A missed week (ill, injured, exams, or an off week that turns up after all) counts as an off week plus re-entry, and skips one build week.',
  'Sick? Only above the neck (blocked nose, sore throat): easy runs only, shorter, no quality. Fever, chest or stomach: no running until 48 h after it clears. The first run back is always easy.',
  'An off week moving one week earlier: skip the last training week before it. One week later: repeat the week before it.',
  'Sharp or worsening shin, Achilles or knee pain ends the run — two easy days, no quality until it\'s gone.',
  'Fuel on runs over 75 min: practise the race gels from December.',
];

// Weekday gym at night and runs in the morning — how the owner already plans
// most days. Any slot can be moved in the planner.
const S = (day, slot, kind, text) => ({ day, slot, kind, text });
const push = text => S(0, 'night', 'push', text || 'Push');
const lower = sets => S(2, 'night', 'pull',
  `Pull + lower block: RDL ${sets}×6–8, hip thrust ${sets}×8–10, split squat ${sets}×8 each leg, calf raises ${sets}×12–15`);
const tue = (text, kind = 'run-hard') => S(1, 'am', kind, text);
const thu = text => S(3, 'am', 'run-easy', text);
const fri = text => S(4, 'am', 'run-easy', text);
const sat = (text, kind = 'run-long') => S(5, 'am', kind, text);
// A session dropped after the fact (sick, 20 Dec 2026): kept as the record of
// what was planned, but it no longer counts toward the week, takes a planner
// slot, or waits under "Not in your planner yet". Missed sessions are never
// made up, so it simply shows as dropped.
const drop = s => ({ ...s, dropped: true });

const PEAK_FOOD = 'Biggest training weeks: don\'t cut food. Extra carbs around Tuesday and Saturday.';
const TT_NOTE = 'Early, before the heat; a flat route or the treadmill at 1%. Put the time and average HR in the run notes: the paces get reset from them.';
const JAN = 'Two easy runs are the target, on whichever days you\'re free. A third (4–5 km easy) only if your legs are fresh. Go by heart rate, not pace: under about 150, a pace you could chat at, and slower than usual is right in the heat. Worn out or short of sleep from training? Shorten it or skip it, and don\'t make it up. No hard running until February.';

// One entry per Monday. Distances on Tuesdays include a 2 km warm-up and
// 1–2 km cool-down.
const HM_WEEKS = [
  { mon: '2026-10-12', phase: 'Base', sessions: [push(), tue('10×200m fast (45–48 s), walk back — 5 km'), lower(3), thu('5 km easy'), sat('8 km easy')] },
  { mon: '2026-10-19', phase: 'Base', sessions: [push(), tue('6×400m @ 4:25, 90 s rest — 6 km'), lower(3), thu('6 km easy'), sat('9 km easy')] },
  { mon: '2026-10-26', phase: 'Base', sessions: [push(), tue('20 min tempo @ 4:55 — 7 km'), lower(3), thu('6 km easy'), sat('10 km easy')] },
  { mon: '2026-11-02', phase: 'Base', note: 'Sick from Sat 7 Nov: the weekend\'s push and long run are dropped, not made up.', sessions: [push(), tue('3×8 min @ 4:55, 2 min jog — 7 km'), lower(3), thu('7 km easy'), sat('11 km easy')] },
  { mon: '2026-11-09', phase: 'Comeback', note: 'Back from being sick: rest until Wednesday. Run only once you\'ve had a full day without symptoms (48 h after any fever). Everything this week is easy; the 5k trial moves to Tue 17 Nov.',
    sessions: [lower(2), thu('5 km easy — first run back, at a pace you could chat at'), S(4, 'night', 'push', 'Push — moved from Monday, keep it light'), sat('10 km easy')] },
  { mon: '2026-11-16', phase: 'Base', note: 'The 5k trial wasn\'t run this week: it moves to Tue 24 Nov.', sessions: [push(), tue(`5k TIME TRIAL (moved from 10 Nov): 2 km easy + 4 strides, then 5 km all-out at even pace (first km no faster than the rest), 1 km easy — 8 km. ${TT_NOTE}`), lower(3), thu('7 km easy + 6 strides (20 s relaxed-fast, 60–90 s walk)'), sat('12 km easy')] },
  { mon: '2026-11-23', phase: 'Base', note: 'The 5k trial moved here from last week, and wasn\'t run this week either: it moves to Tue 1 Dec.',
    sessions: [push(), tue(`5k TIME TRIAL (moved from 17 Nov): 2 km easy + 4 strides, then 5 km all-out at even pace (first km no faster than the rest), 1 km easy — 8 km. ${TT_NOTE}`), lower(3), thu('7 km easy'), sat('13 km easy')] },
  { mon: '2026-11-30', phase: 'Build', note: 'Mix up the other hard days as you like, but the trial and the Saturday long run can\'t be swapped: the paces come from one, and the race is built on the other. Long run 12 km, not 14: it\'s three weeks since the last one. Slept under ~5 h the night before the trial? Swap it with this week\'s easy run.',
    sessions: [push(), tue(`5k TIME TRIAL (moved from 24 Nov): 2 km easy + 4 strides, then 5 km all-out at even pace (first km no faster than the rest), 1 km easy — 8 km. ${TT_NOTE}`), lower(3), thu('7 km easy + 6 strides (20 s relaxed-fast, 60–90 s walk)'), sat('12 km easy')] },
  { mon: '2026-12-07', phase: 'Build', note: 'This was the lighter week. It\'s a build week now (your call, 6 Dec): the weeks before came in well under plan, so there\'s little to recover from, and it makes the step up to 32 km next week smaller. The easy run is part of the build, so run it rather than swapping it.',
    sessions: [push(), tue('25 min tempo @ 4:50–4:55 — 8 km'), lower(3), thu('7 km easy + 6 strides (20 s relaxed-fast, 60–90 s walk)'), sat('14 km easy')] },
  { mon: '2026-12-14', phase: 'Lighter week', note: 'Lighter on purpose (your call, 16 Dec): a week of heavy load-bearing training, so running drops from 32 km to about 24. Two 10-min blocks instead of three, and a 12 km long run instead of 16. Legs heavy from training on the hard-session day? Run it as 5 km easy instead. Don\'t add to this week. Sick Sat 19–Sun 20 Dec: the weekend\'s hard run and long run are dropped, not made up.',
    sessions: [push(), drop(tue('2×10 min @ 4:50, 2 min jog — 7 km. Run the 10 min by effort: comfortably hard, heart rate settling around 175–185; ease off if it climbs past ~185. Outdoors in the heat that is usually 5:00–5:10; on the treadmill at 1%, 4:50 is fine.')), lower(3), thu('5 km easy'), drop(sat('12 km easy — practise a gel'))] },
  { mon: '2026-12-21', phase: 'Comeback', note: 'Back from being sick (Sat 19–Sun 20 Dec): everything this week is easy, and the 800s are dropped. Run only once you\'ve had a full day without symptoms (48 h after any fever); if Tuesday is too soon, skip it rather than moving it. Strides on Thursday only if you feel completely normal (add them with + Strides). Gym the same: back once you feel normal. Still sick through Sun 27 Dec: the whole week is dropped, not made up.',
    sessions: [push(), tue('5 km easy — only after a full day without symptoms; otherwise rest', 'run-easy'), lower(2), thu('6 km easy'), sat('12 km easy — practise a gel')].map(drop) },
  { mon: '2026-12-28', phase: 'Comeback', note: 'First week back after nine days sick, so everything is easy and there\'s no 10k trial. Monday\'s run is a test: if anything has moved to your chest, you\'re feverish, or it feels much harder than it should, stop and rest. Every run after it depends on the one before feeling normal. Strides on Thursday only if you feel completely normal (add them with + Strides). Long run heavy? Cut it to 8 km.',
    sessions: [S(0, 'am', 'run-easy', '5 km easy — first run back, at a pace you could chat at'), drop(tue(`10k TIME TRIAL: 2 km easy + 4 strides, then 10 km at even effort, 1 km easy — 13 km. ${TT_NOTE}`)), S(2, 'night', 'pull', `${lower(2).text}. Light weights: first gym session back`), thu('6 km easy'), S(4, 'night', 'push', 'Push — keep it light'), sat('10 km easy')] },
  { mon: '2027-01-04', phase: 'Easy runs only', note: JAN, sessions: [tue('5 km easy (about 35 min)', 'run-easy'), fri('6 km easy (about 45 min)')] },
  { mon: '2027-01-11', phase: 'Easy runs only', note: JAN, sessions: [tue('5 km easy (about 35 min)', 'run-easy'), fri('7 km easy (about 50 min)')] },
  { mon: '2027-01-18', phase: 'Easy runs only', note: JAN, sessions: [tue('5 km easy (about 35 min)', 'run-easy'), fri('8 km easy (about 1 hour)')] },
  { mon: '2027-01-25', phase: 'Rebuild', sessions: [push(), tue('5 km easy', 'run-easy'), lower(3), thu('6 km easy + strides'), sat('10 km easy')] },
  { mon: '2027-02-01', phase: 'Rebuild', sessions: [push(), tue('6×400m @ 4:25, 90 s rest — 6 km'), lower(3), thu('6 km easy'), fri('3 km easy'), sat('12 km easy')] },
  { mon: '2027-02-08', phase: 'Specific', note: PEAK_FOOD, sessions: [push(), tue('3×2 km @ 5:00, 90 s jog — 9 km'), lower(3), thu('7 km easy'), fri('4 km easy'), sat('14 km — practise a gel')] },
  { mon: '2027-02-15', phase: 'Specific', note: PEAK_FOOD, sessions: [push(), tue('25 min tempo @ 4:50 — 9 km'), lower(3), thu('7 km easy'), fri('5 km easy'),
    sat('CHECKPOINT: 17 km, last 6 @ 5:10, in the Alphafly. No running in January? Make it 16 km, last 5 @ 5:10. Held 5:12 or faster with control → stay on sub-1:50. Slower than 5:20, or had to stop → retarget sub-1:55 (5:27/km) and run every later race-pace segment at 5:20–5:27.')] },
  { mon: '2027-02-22', phase: 'Peak', note: PEAK_FOOD, sessions: [push(), tue('2×4 km @ 5:05, 3 min jog — 11 km'), lower(2), thu('7 km easy'),
    fri('5 km easy — drop it if January had no running'), sat('19 km easy — protect this one above everything. Gels.')] },
  { mon: '2027-03-01', phase: 'Specific', note: PEAK_FOOD, sessions: [push(),
    tue('8 km continuous @ 5:10 — 12 km, in the Alphafly. Felt controlled? Aim faster than 1:48: start the race at 5:10, not 5:15.'),
    lower(2), thu('7 km easy'), fri('4 km easy'), sat('14 km easy')] },
  { mon: '2027-03-08', phase: 'Taper', note: 'Running drops this week — keep eating normally, don\'t diet into the race.', sessions: [push(), tue('5×1 km @ 4:55, 90 s jog — 8 km'), lower(2), thu('6 km easy'), sat('10 km easy')] },
  { mon: '2027-03-15', phase: 'Race week', note: 'No gym after Monday. Breakfast 2–3 h before the start on Sunday.', sessions: [
    push('Light push — the last gym session'), tue('6 km with 3 km @ 5:10'), thu('4 km easy + 4 strides'), sat('15 min shakeout', 'run-easy'),
    S(6, 'am', 'run-hard', '🏁 RACE. km 1–5 @ 5:15, km 6–15 @ 5:10, then 5:05 or faster (≈1:48:55). Pace off the course km markers, not your watch. Gels at 40 and 75 min; water at every station in the first half. Hot and humid? Start at 5:20 instead. Alphafly.')] },
];

export const HM_PLAN = {
  title: 'Half marathon', goal: 'sub-1:50 on Sun 21 Mar', race: '2027-03-21',
  paces: HM_PACES, rules: HM_RULES, weeks: HM_WEEKS,
};

// Local date arithmetic (no imports — see the header).
function addDaysKey(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

// Every session with its date, for filling the planner.
export function hmSessions(weeks) {
  return weeks.flatMap((w, i) => w.sessions.filter(s => !s.dropped).map(s => ({ ...s, date: addDaysKey(w.mon, s.day), week: i })));
}

// The plan week containing a date (any day Mon–Sun), with its 1-based number.
export function hmWeekOf(key, weeks) {
  for (let i = 0; i < weeks.length; i++) {
    const w = weeks[i];
    if (key >= w.mon && key <= addDaysKey(w.mon, 6)) return { ...w, n: i + 1, sun: addDaysKey(w.mon, 6) };
  }
  return null;
}

// What the week asks for — the planner's weekly target while the plan runs.
export function hmTargets(week) {
  let gym = 0, run = 0;
  for (const s of week.sessions) { if (s.dropped) continue; if (s.kind.startsWith('run')) run++; else gym++; }
  return { gym, run };
}
