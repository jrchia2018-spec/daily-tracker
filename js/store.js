// Central app state, persisted to localStorage.

import { HM_PLAN, hmSessions } from './hm-plan.js';
import { RETIRED_FOR_100G } from './foods-my.js';

const KEY = 'tracker.v1';

function defaults() {
  return {
    profile: null,        // {sex, age, heightCm, weightKg, goalWeightKg, activity, goalRate}
    targets: null,        // {calories, protein, carbs, fat, mode: 'auto'|'manual', updatedAt}
    targetHistory: [],    // [ {from: 'YYYY-MM-DD', targets: {...}} ] — superseded target sets, oldest first
    meals: {},            // { 'YYYY-MM-DD': [ {id, name, brand, grams, per100, kcal, protein, carbs, fat, fibre, sodium} ] }
    runs: [],             // [ {id, date, km, min, notes, where?, kcal?, hr?, splits?, icu?} ] — splits: sets {km?, pace?: s/km, secs?: the watch's lap time, hr?} and rests {rest: true, secs, km?, hr?}, strides {strides: true, reps, secs: each, hr?, km?, parts?: the laps it came from, assumed?: from the plan}; set rows before 30 Nov 2026 may carry reps > 1
    icuSeen: [],          // intervals.icu activity ids already reviewed (taken or skipped), newest 300. See garmin.js.
    activities: [],       // [ {id, date, name, kcal, steps?} ] — anything logged by active calories alone (a hike, a swim). See activitiesOn().
    gym: [],              // [ {id, date, minutes, type: 'push'|'pull'|'legs'|'upper'} ] (pre-PPL entries have exercises: [{name, sets: [{w, r}]}] instead)
    weights: [],          // [ {date, kg} ] sorted by date
    waists: [],           // [ {date, cm} ] sorted by date — separates recomp from a stall when weight is flat
    wellness: {},         // { 'YYYY-MM-DD': {sleep, sleepMins, steps, activeKcal} } — sleep score + duration = that morning's; steps = that day's total. activeKcal is LEGACY (the watch's active-calorie figure, collected until 8 Aug); kept so old days still read, no longer used in any calculation.
    water: {},            // { 'YYYY-MM-DD': ml }
    lastAutoRecalc: null, // date string of last automatic target adjustment
    lastAutoNote: null,   // human-readable note about the last adjustment
    catchupDismissed: {}, // { 'YYYY-MM-DD': true } — catch-up reminders the user waved off
    weighinDismissed: {}, // { 'YYYY-MM-DD': true } — weekend weigh-in prompts waved off
    lastBackup: null,     // date string of the last export — drives the backup nudge
    skincareStart: null,  // 'YYYY-MM-DD' — day 0 of the 8-week hold (owner's ran 25 Jul–19 Sep 2026). History only; nothing reads it since 17 Oct.
    skincare: {},         // { 'YYYY-MM-DD': { whiteheads: n, newLesion: bool } } — LEGACY per-day counts, still read for days before the ledger starts
    lesions: [],          // [ {id, area, appeared, resolved|null, carried} ] — one record per whitehead, from 15 Aug 2026. See the ledger section below.
    forgotten: {},        // { 'food name, lowercased': ms } — saved foods no longer suggested. See forgetFood().
    foodEdits: {},        // { 'food name, lowercased': {per100} | {one} } — figures changed from search, for good. See withFoodEdit().
    supplements: {},      // { 'YYYY-MM-DD': ['whey', 'creatine', ...] } — ticked that day
    suppList: [],         // [ {id, label, note} ] — a guest's own supplement checklist; the owner's stack is fixed in app.js
    owner: false,         // true only on the phone of the person this app was built for. See migrate() (ownerMark).
    hmOptIn: false,       // a guest who switched on the copy of the owner's half-marathon plan. See startHmPlan().
    customPlan: null,     // a guest's own race plan, loaded from a file — on this phone only. See loadPlanFile().
    lastRunWhere: null,   // 'outdoor' | 'treadmill' — the run form starts on the last one used
    plan: {},             // { 'YYYY-MM-DD': { am: kind, pm: kind, night: kind } } — the training plan, sparse. See the planner section below.
    blocked: {},          // { 'YYYY-MM-DD': true } — days that can't hold any training. See blockDay().
    migrations: {},       // { name: true } — one-time data corrections already applied. See migrate().
  };
}

// A stretch of a run slower than 12:00/km is a rest — standing, walking or a
// shuffle between reps — not running (30 Nov 2026). Rests are kept as time,
// because a pace for standing still means nothing: 70 m in 3 minutes read as
// 42:52/km, and the run form couldn't save it. Up here because migrate() runs
// at load, before anything declared further down exists.
export const REST_PACE = 720;

export const state = load();
if (migrate(state)) { try { save(); } catch { /* storage blocked — re-migrates next load */ } }

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults();
    return Object.assign(defaults(), JSON.parse(raw));
  } catch {
    return defaults();
  }
}

// One-time data corrections, each gated by a flag in state.migrations so it
// runs exactly once. The flag travels inside exports: an old backup (no flag)
// is corrected when imported, a new one (flag set) is left alone.
function migrate(s) {
  if (!s.migrations) s.migrations = {};
  let changed = false;

  // Run durations were typed as minutes.seconds ("27.46" = 27m46s) but stored
  // as decimal minutes (27.46 min = 27m28s), understating every such run by
  // up to ~24s and skewing pace. Two digits after the dot, under 60, can only
  // have meant seconds — nobody types "39.01" for 39.01 minutes. The typed
  // value is kept as minTyped so this is reversible. Must NOT re-run once new
  // runs are stored in true decimal minutes (30.25 = 30m15s), hence the flag.
  if (!s.migrations.runMmss) {
    for (const r of s.runs || []) {
      const m = /^(\d+)\.(\d{2})$/.exec(String(r.min));
      if (m && Number(m[2]) < 60) {
        r.minTyped = r.min;
        r.min = Math.round((Number(m[1]) + Number(m[2]) / 60) * 10000) / 10000;
      }
    }
    s.migrations.runMmss = true;
    changed = true;
  }

  // Follow-up: the old duration box was type="number", which silently drops
  // a trailing zero — "60.40" (60m40s) was stored as 60.4, one decimal, which
  // the rule above deliberately skips. The user types seconds as two digits
  // (every earlier run shows it), so on OLD-CODE runs one decimal means a
  // dropped zero. Old-code is decided by creation time, read from the run's
  // id (uid() starts with Date.now() in base 36): anything created after the
  // fixed parser shipped stores true decimal minutes, where 27.5 really is
  // 27m30s and must not be touched.
  if (!s.migrations.runMmss2) {
    const fixedParserShipped = Date.parse('2026-09-11T00:00:00+08:00');
    for (const r of s.runs || []) {
      if (r.minTyped != null) continue; // already corrected above
      const created = parseInt(String(r.id || '').slice(0, 8), 36);
      if (!Number.isFinite(created) || created >= fixedParserShipped) continue;
      const m = /^(\d+)\.(\d)$/.exec(String(r.min));
      if (m) {
        r.minTyped = r.min;
        r.min = Math.round((Number(m[1]) + (Number(m[2]) * 10) / 60) * 10000) / 10000;
      }
    }
    s.migrations.runMmss2 = true;
    changed = true;
  }

  // Chia was being counted twice on some days: logged by hand AND ticked on
  // the checklist, which since v25 also logs it. Entries the checklist added
  // before this fix carry supp:'chia' but no suppAuto marker — mark them
  // auto so reconciliation knows they're the checklist's, then keep one chia
  // entry per day.
  if (!s.migrations.chiaLink) {
    for (const key of Object.keys(s.meals || {})) {
      for (const m of s.meals[key]) if (m.supp === 'chia' && !m.suppAuto) m.suppAuto = true;
      reconcileChiaIn(s, key);
    }
    s.migrations.chiaLink = true;
    changed = true;
  }

  // Shared with friends from 6 Oct 2026. What's personal — the food list, the
  // fixed supplement stack, the flat 1600 resting burn — belongs to the owner
  // only. There are no accounts, so ownership is decided once, from the data:
  // an install already holding logged data when this shipped is the owner's
  // phone; a fresh install is a guest's. The flag travels in exports, so the
  // owner restoring a backup on a new phone stays the owner, and an older
  // backup (no flag, full of data) is recognised the same way on import.
  if (!s.migrations.ownerMark) {
    s.owner = !!(s.profile || Object.keys(s.meals || {}).length);
    s.migrations.ownerMark = true;
    changed = true;
  }

  // The owner's half-marathon plan (11 Oct 2026), written into their planner
  // once so every planner feature — logged ✓, missed !, moving a slot — works
  // on it unchanged. Owner only (needs ownerMark above to have run first).
  // Never backfills a past day, which would show sessions they never planned
  // as missed, and never touches a day they've already planned themselves.
  if (!s.migrations.hmPlan2027) {
    if (s.owner) fillHmPlanIn(s, HM_PLAN);
    s.migrations.hmPlan2027 = true;
    changed = true;
  }

  // Treadmill vs outdoor (24 Oct 2026). Before the toggle existed the owner
  // said so in the notes ("treadmill", or a belt "speed 9"); mark those. The
  // rest stay unmarked rather than guessed — editing a run can set them.
  if (!s.migrations.runWhere) {
    for (const r of s.runs || []) {
      if (!r.where && /treadmill|\bspeed\s*\d/i.test(r.notes || '')) r.where = 'treadmill';
    }
    s.migrations.runWhere = true;
    changed = true;
  }

  // Weighed foods moved to per-100 g entries (24 Oct 2026). The old portion
  // names live on in logged history, where search would keep offering them as
  // Saved beside their new 100 g entry — so the owner's phone forgets them,
  // exactly as the forget button would. Logged days are untouched, and
  // logging one again brings it back. Owner only: guests never had MY_FOODS.
  if (!s.migrations.gram100) {
    if (s.owner) {
      if (!s.forgotten) s.forgotten = {};
      const now = Date.now();
      for (const n of RETIRED_FOR_100G) s.forgotten[n.toLowerCase()] = now;
    }
    s.migrations.gram100 = true;
    changed = true;
  }

  // The owner fell sick on 7 Nov 2026, back by Wed 11 Nov (see hm-plan.js).
  // Their planner follows: that Sat's push and Sun's long run are dropped
  // (missed sessions are never made up), Mon 9's push moves to Fri 13, and
  // Tue 10's hard run goes (the 5k trial is now Tue 17, already a hard slot).
  // Only a slot still holding exactly that session, with nothing logged that
  // day, is touched; anything they've moved themselves stays theirs.
  if (!s.migrations.sickNov2026) {
    if (s.owner && s.plan) {
      const logged = (key, kind) => (kind === 'push'
        ? (s.gym || []).some(g => g.date === key && g.type === 'push')
        : (s.runs || []).some(r => r.date === key));
      const take = (key, slot, kind) => {
        if (s.plan[key]?.[slot] !== kind || logged(key, kind)) return false;
        delete s.plan[key][slot];
        if (!Object.keys(s.plan[key]).length) delete s.plan[key];
        return true;
      };
      take('2026-11-07', 'am', 'push');
      take('2026-11-08', 'am', 'run-long');
      if (take('2026-11-09', 'night', 'push') && !s.plan['2026-11-13']) s.plan['2026-11-13'] = { night: 'push' };
      take('2026-11-10', 'am', 'run-hard');
    }
    s.migrations.sickNov2026 = true;
    changed = true;
  }

  // Sick again Sat 19–Sun 20 Dec 2026 (see hm-plan.js), on the days their
  // planner held the week's hard run (Sat night) and long run (Sun morning).
  // Both are dropped, and Tue 22's hard run becomes the comeback week's first
  // easy run. Same care as above: only a slot still holding exactly that
  // session, with nothing logged that day. A friend on the copy of the plan
  // gets the same comeback-week text, so their Tue 22 follows too; the
  // dropped weekend was the owner's alone.
  if (!s.migrations.sickDec2026) {
    const ranOn = key => (s.runs || []).some(r => r.date === key);
    if (s.owner && s.plan) {
      const take = (key, slot, kind) => {
        if (s.plan[key]?.[slot] !== kind || ranOn(key)) return;
        delete s.plan[key][slot];
        if (!Object.keys(s.plan[key]).length) delete s.plan[key];
      };
      take('2026-12-19', 'night', 'run-hard');
      take('2026-12-20', 'am', 'run-long');
    }
    if ((s.owner || (s.hmOptIn && !s.customPlan)) && s.plan?.['2026-12-22']?.am === 'run-hard' && !ranOn('2026-12-22')) {
      s.plan['2026-12-22'].am = 'run-easy';
    }
    s.migrations.sickDec2026 = true;
    changed = true;
  }

  // Running again from Mon 28 Dec 2026 (see hm-plan.js): the 10k trial's Tue
  // 29 slot goes, and Monday gets the first easy run back. Left alone: a hard
  // run they've moved, a Monday they've blocked or already put a run on, and
  // the gym slots, which the owner moves themselves. Opened after Monday with
  // no run logged, Monday stays empty rather than showing as missed.
  if (!s.migrations.backDec2026) {
    if ((s.owner || (s.hmOptIn && !s.customPlan)) && s.plan) {
      const ranOn = key => (s.runs || []).some(r => r.date === key);
      if (s.plan['2026-12-29']?.am === 'run-hard' && !ranOn('2026-12-29')) {
        delete s.plan['2026-12-29'].am;
        if (!Object.keys(s.plan['2026-12-29']).length) delete s.plan['2026-12-29'];
      }
      const mon = s.plan['2026-12-28'] || {};
      const hasRun = Object.values(mon).some(k => String(k).startsWith('run'));
      if (!hasRun && !mon.am && !s.blocked?.['2026-12-28'] && (dateKey() <= '2026-12-28' || ranOn('2026-12-28'))) {
        s.plan['2026-12-28'] = { ...mon, am: 'run-easy' };
      }
    }
    s.migrations.backDec2026 = true;
    changed = true;
  }

  // No off weeks before January after all (14 Nov 2026, see hm-plan.js). The
  // weeks of 23 Nov and 14 Dec were off, so the planner holds nothing there:
  // their sessions go in, on days still empty. The weeks after them were
  // easy re-entry weeks and are now normal ones, so each one's Tuesday easy
  // run becomes the hard session — only if it's still exactly as the plan put
  // it. For anyone running this plan: the owner, or a friend on the copy.
  if (!s.migrations.noOffWeeks2026) {
    if ((s.owner || (s.hmOptIn && !s.customPlan)) && s.plan) {
      const today = dateKey();
      const filled = new Set(['2026-11-23', '2026-12-14']);
      for (const x of hmSessions(HM_PLAN.weeks)) {
        if (!filled.has(HM_PLAN.weeks[x.week].mon) || x.date < today || s.plan[x.date]) continue;
        s.plan[x.date] = { [x.slot]: x.kind };
      }
      for (const key of ['2026-12-01', '2026-12-22']) {
        if (key >= today && s.plan[key]?.am === 'run-easy' && Object.keys(s.plan[key]).length === 1) s.plan[key].am = 'run-hard';
      }
    }
    s.migrations.noOffWeeks2026 = true;
    changed = true;
  }

  // Sets and rests (30 Nov 2026, the owner's request). Splits imported from
  // Garmin before this held the rests between reps as very slow "splits"
  // (42:52/km), which the run form refused, so the run couldn't be edited.
  // Each such row becomes a rest of the same length. Its distance is kept, so
  // the old pace can still be worked out.
  if (!s.migrations.splitRests) {
    for (const r of s.runs || []) {
      for (const [i, x] of (r.splits || []).entries()) {
        if (x.rest || (x.reps || 1) !== 1 || !(x.km > 0) || !(x.pace > REST_PACE)) continue;
        const rest = { rest: true, secs: Math.round(x.km * x.pace), km: x.km };
        if (x.hr) rest.hr = x.hr;
        r.splits[i] = rest;
      }
    }
    s.migrations.splitRests = true;
    changed = true;
  }

  // Treadmill runs from Garmin arrived split wherever the watch's guessed
  // pace wandered (6 Dec 2026: a steady 13 km came in as nine time-only
  // sets). Sets nobody typed a pace for, side by side on a treadmill run,
  // become one; heart rate averaged by time. Rests and typed sets stay as
  // they are, and a run left with a single set needs no rows at all.
  if (!s.migrations.beltMerge) {
    for (const r of s.runs || []) {
      if (r.where !== 'treadmill' || !r.splits?.length) continue;
      const out = [];
      for (const x of r.splits) {
        const last = out[out.length - 1];
        const timeOnly = y => !y.rest && !y.strides && !y.km && y.secs > 0;
        if (last && timeOnly(last) && timeOnly(x)) {
          const secs = last.secs + x.secs;
          if (last.hr && x.hr) last.hr = Math.round((last.hr * last.secs + x.hr * x.secs) / secs);
          else if (x.hr) last.hr = x.hr;
          last.secs = secs;
        } else {
          out.push({ ...x });
        }
      }
      if (out.length === 1 && !out[0].rest) delete r.splits;
      else r.splits = out;
    }
    s.migrations.beltMerge = true;
    changed = true;
  }
  return changed;
}

// The race plan this phone runs: the owner's, or a friend's own from a file.
export function activePlan() {
  return state.customPlan || HM_PLAN;
}

// Write a race plan into a planner: from today on, and only on days with
// nothing planned before it started. Shared by the owner's one-time migration
// and a friend switching a plan on. A day can hold two sessions (a run in the
// morning, gym at night), so "already planned" is judged before filling.
function fillHmPlanIn(s, plan) {
  if (!s.plan) s.plan = {};
  const today = dateKey();
  const taken = new Set([...Object.keys(s.plan), ...Object.keys(s.blocked || {})]);
  for (const x of hmSessions(plan.weeks)) {
    if (x.date < today || taken.has(x.date)) continue;
    s.plan[x.date] = { ...s.plan[x.date], [x.slot]: x.kind };
  }
}

// A friend opting in to (or out of) a plan. Switching off removes only what
// the plan put there and is still untouched: future slots holding exactly the
// plan's session, not yet logged. Anything they moved or added stays theirs.
export function startHmPlan() {
  state.hmOptIn = true;
  fillHmPlanIn(state, activePlan());
  save();
}

export function stopHmPlan() {
  const today = dateKey();
  for (const x of hmSessions(activePlan().weeks)) {
    if (x.date < today || planFor(x.date)[x.slot] !== x.kind) continue;
    if (planSlotStatus(x.date, x.slot) === 'done') continue;
    const day = { ...planFor(x.date) };
    delete day[x.slot];
    if (Object.keys(day).length) state.plan[x.date] = day; else delete state.plan[x.date];
  }
  state.hmOptIn = false;
  state.customPlan = null;
  save();
}

// A friend's own plan, from a file passed to them privately (1 Nov 2026). The
// repo is public and every phone runs the same code, so a plan meant for one
// person can't ship with the app: the file IS the delivery, and the plan then
// lives only in that phone's storage (and its backups). It replaces any plan
// already running, the same way stopping that one would.
export function loadPlanFile(text) {
  const p = JSON.parse(text);
  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d);
  const isPace = v => /^\d:\d\d$/.test(v);
  const fine = p?.trackerPlan === 1 && isDate(p.race) && typeof p.title === 'string' && typeof p.goal === 'string'
    && Array.isArray(p.paces) && p.paces.every(z => typeof z.zone === 'string' && isPace(z.fast) && isPace(z.slow))
    && Array.isArray(p.rules) && p.rules.every(r => typeof r === 'string')
    && Array.isArray(p.weeks) && p.weeks.length > 0 && p.weeks.every(w => isDate(w.mon) && typeof w.phase === 'string'
      && Array.isArray(w.sessions) && w.sessions.every(s => Number.isInteger(s.day) && s.day >= 0 && s.day <= 6
        && PLAN_SLOTS.some(x => x.id === s.slot) && kindOf(s.kind) && typeof s.text === 'string'));
  if (!fine) throw new Error('Not a plan file');
  if (state.hmOptIn) stopHmPlan();
  state.customPlan = { title: p.title, goal: p.goal, race: p.race, paces: p.paces, rules: p.rules, weeks: p.weeks };
  startHmPlan();
}

// One chia entry per day, linked to the checklist tick. If the user logged
// chia themselves, THEIR entry wins — it carries their own pack's label
// figures — any checklist-added copy that day is removed, and theirs is
// linked to the tick (so unticking removes it). Only entries whose name
// STARTS with "chia" are adopted: a "protein shake with chia" stays a shake,
// and "macchiato" never matches.
// A function declaration, not a const arrow: migrate() runs at module load,
// above this line, and a const here would still be in its dead zone.
function ownChia(m) {
  return !m.suppAuto && (m.supp === 'chia' || /^\s*chia\b/i.test(m.name || ''));
}

function reconcileChiaIn(s, key) {
  const list = s.meals[key];
  if (!list || !list.length) return false;
  const own = list.filter(ownChia);
  if (!own.length) return false;
  let changed = false;
  const kept = list.filter(m => !(m.suppAuto && m.supp === 'chia'));
  if (kept.length !== list.length) { s.meals[key] = kept; changed = true; }
  if (!own.some(m => m.supp === 'chia')) { own[0].supp = 'chia'; changed = true; }
  const ticked = s.supplements[key] || [];
  if (!ticked.includes('chia')) { s.supplements[key] = [...ticked, 'chia']; changed = true; }
  return changed;
}

// Owner only: chia is a fixed item on the owner's checklist. A guest's list is
// their own, so their chia is just food.
export function reconcileChia(key) {
  if (!state.owner) return false;
  const changed = reconcileChiaIn(state, key);
  if (changed) save();
  return changed;
}

export function hasOwnChia(key) {
  return (state.meals[key] || []).some(ownChia);
}

export function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export function exportData() {
  return JSON.stringify(state, null, 2);
}

export function importData(json) {
  const parsed = JSON.parse(json); // throws if invalid
  // Only accept files that look like a tracker backup, so importing a
  // random JSON file can't silently wipe real data.
  if (!parsed || typeof parsed !== 'object' || typeof parsed.meals !== 'object'
    || !Array.isArray(parsed.runs) || !Array.isArray(parsed.gym) || !Array.isArray(parsed.weights)) {
    throw new Error('not a tracker backup');
  }
  Object.assign(state, defaults(), parsed);
  migrate(state); // an old backup carries uncorrected data and no flag
  save();
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---- date helpers (all local time, keys are YYYY-MM-DD) ----

export function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key, n) {
  const d = parseKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

export function daysBetween(a, b) {
  return Math.round((parseKey(b) - parseKey(a)) / 86400000);
}

// Monday-start week containing d, as 7 date keys.
export function weekKeys(d = new Date()) {
  const mon = new Date(d);
  mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const x = new Date(mon);
    x.setDate(mon.getDate() + i);
    return dateKey(x);
  });
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(key, { weekday = true } = {}) {
  const d = parseKey(key);
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return weekday ? `${DAY_NAMES[d.getDay()]} ${base}` : base;
}

export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// ---- domain helpers ----

export function mealsFor(key) {
  return state.meals[key] || [];
}

export function mealTotals(key) {
  return mealsFor(key).reduce(
    (t, m) => ({
      kcal: t.kcal + (m.kcal || 0),
      protein: t.protein + (m.protein || 0),
      carbs: t.carbs + (m.carbs || 0),
      fat: t.fat + (m.fat || 0),
      fibre: t.fibre + (m.fibre || 0),
      sodium: t.sodium + (m.sodium || 0),
      water: t.water + (m.water || 0),
    }),
    { kcal: 0, protein: 0, carbs: 0, fat: 0, fibre: 0, sodium: 0, water: 0 }
  );
}

// Every distinct food ever logged, keeping the most recent version of each
// (by name, case-insensitive) with the date it was last logged. This is the
// "saved forever" list — anything logged once stays searchable and one-tap
// re-loggable with no time window. "Quick add" kcal-only stubs are excluded.
// A logged entry's top-level macros are TOTALS (per-serving x servings), so
// handing one straight back to search made a half portion become that food's
// new base — and re-logging it halved it again. Exactly the compounding the
// servings redesign was built to end. Search must always offer ONE serving.
const MACRO_FIELDS = ['kcal', 'protein', 'carbs', 'fat', 'fibre', 'sodium', 'water'];
export function oneServingOf(m) {
  const n = m.servings || 1;
  const out = { ...m, servings: 1 };
  for (const f of MACRO_FIELDS) {
    // base = the food's own figures, kept on an entry whose figures were
    // changed for that entry alone, so the change doesn't become the food's.
    // Otherwise per1 is authoritative where present; failing that, divide the
    // totals back out. Entries predating the servings feature have neither
    // per1 nor servings and are already per-serving, so n === 1 leaves them.
    if (m.base) out[f] = m.base[f];
    else if (m.per1 && m.per1[f] != null) out[f] = m.per1[f];
    else if (typeof m[f] === 'number' && n !== 1) out[f] = Math.round((m[f] / n) * 10) / 10;
  }
  if (typeof m.grams === 'number' && n !== 1) out.grams = Math.round((m.grams / n) * 10) / 10;
  return out;
}

export function loggedFoods() {
  const byName = new Map();
  const newest = new Map(); // name → when its most recent entry was created
  for (const date of Object.keys(state.meals).sort()) { // ascending: later wins
    for (const m of state.meals[date]) {
      if (!m.name || m.name === 'Quick add') continue;
      const k = m.name.toLowerCase();
      byName.set(k, { ...oneServingOf(m), lastDate: date });
      newest.set(k, Math.max(newest.get(k) || 0, createdAt(m)));
    }
  }
  return [...byName.entries()].filter(([k]) => !isForgotten(k, newest.get(k))).map(([, f]) => f);
}

// ---- forgetting a saved food (11 Oct 2026) ----
//
// Every food ever logged stays a suggestion forever, so one-off names (the
// owner's "8 chicken nuggets"-style multipacks) cluttered search and no repo
// edit could reach them — they live in the phone's history. Forgetting hides
// a name from Saved and Frequent without touching a single logged day.
// Logging it again brings it back: they're evidently eating it again.

// When an entry was created, from its id (uid() starts with Date.now() in
// base 36). Editing an entry keeps its id, so only a NEW log counts.
export function createdAt(m) {
  const t = parseInt(String(m.id || '').slice(0, 8), 36);
  return Number.isFinite(t) ? t : 0;
}

export function isForgotten(name, newestCreated) {
  const at = state.forgotten?.[name.toLowerCase()];
  return at != null && !(newestCreated > at);
}

export function forgetFood(name) {
  if (!state.forgotten) state.forgotten = {};
  state.forgotten[name.toLowerCase()] = Date.now();
  save();
}

// ---- changing a food for good (1 Nov 2026) ----
//
// The owner's rule: figures changed in the day's log are a one-off, figures
// changed from the search box are permanent. A permanent change can't go in
// the food lists (they're code) and can't rely on the log (search prefers the
// database by name), so it's kept here by name and laid over whatever search
// finds: {per100} for weighed foods, {one} = one serving for portion foods.
// Logged days are never touched.

export function withFoodEdit(food) {
  const e = state.foodEdits?.[food.name.toLowerCase()];
  if (!e) return food;
  const out = { ...food, edited: true, per100: e.per100 || null, ...e.one };
  if (e.per100 && food.grams) {
    for (const f of MACRO_FIELDS) {
      if (e.per100[f] != null) out[f] = Math.round(e.per100[f] * food.grams) / 100;
    }
  }
  return out;
}

export function setFoodEdit(name, edit) {
  if (!state.foodEdits) state.foodEdits = {};
  state.foodEdits[name.toLowerCase()] = edit;
  save();
}

export function clearFoodEdit(name) {
  delete state.foodEdits?.[name.toLowerCase()];
  save();
}

export function runsOn(key) {
  return state.runs.filter(r => r.date === key);
}

export function gymOn(key) {
  return state.gym.filter(g => g.date === key);
}

// Exercise with no distance to track (5 Nov 2026, owner's request — "eg
// hiking"): just what it was and the watch's active calories.
export function activitiesOn(key) {
  return (state.activities || []).filter(a => a.date === key);
}

export function wellnessFor(key) {
  return state.wellness[key] || {};
}

export function waterFor(key) {
  return state.water[key] || 0;
}

export function addWater(key, ml) {
  state.water[key] = Math.max(0, waterFor(key) + ml);
  save();
}

// Fluid from logged drinks and soups (kopi, barley water, bak kut teh…).
export function foodWaterFor(key) {
  return Math.round(mealTotals(key).water);
}

// What actually counts toward the daily water target: what they logged by
// hand plus what they drank as food. The 4L target is a total-fluid figure,
// so counting drinks makes the number honest rather than easier — plain
// water alone was always an under-count.
export function waterTotalFor(key) {
  return waterFor(key) + foodWaterFor(key);
}

// ---- targets over time ----

const EPOCH = '1970-01-01';

// Targets change (weekly auto-recalc, or a manual edit like the 19 Jul plan
// change). A past day should be graded against the targets that were live
// then, so every change files the outgoing set here with the date it took
// effect; `targetsFor` replays that timeline.
export function recordTargetChange(prev) {
  if (!prev) return;
  const entry = { from: prev.updatedAt || EPOCH, targets: { ...prev } };
  const hist = state.targetHistory;
  const last = hist[hist.length - 1];
  // Two edits on the same day: only the later one was ever live for a whole
  // day, so replace rather than stacking an entry no day can ever match.
  if (last && last.from === entry.from) hist[hist.length - 1] = entry;
  else hist.push(entry);
}

export function targetsFor(key) {
  if (!state.targets) return null;
  const timeline = [
    ...state.targetHistory,
    { from: state.targets.updatedAt || EPOCH, targets: state.targets },
  ];
  // Days before anything was recorded fall back to the oldest set we know —
  // wrong targets are still better than no card at all.
  let pick = timeline[0];
  for (const e of timeline) if (e.from <= key) pick = e;
  return pick.targets;
}

export function latestWeight() {
  if (!state.weights.length) return state.profile ? state.profile.weightKg : null;
  return state.weights[state.weights.length - 1].kg;
}

export function latestWaist() {
  return state.waists.length ? state.waists[state.waists.length - 1].cm : null;
}

// Change over a window, estimated by a least-squares line through EVERY
// reading rather than first-vs-last. First and last are the two single
// noisiest points in any series, so differencing them hands the whole verdict
// to two tape placements. A fitted slope lets the middle readings pull the
// error out. With exactly 2 points it reduces to last-minus-first anyway.
function fittedChange(pts, valueOf, fromDate, spanDays) {
  if (pts.length < 2 || spanDays <= 0) return null;
  const xs = pts.map(p => daysBetween(fromDate, p.date));
  const ys = pts.map(valueOf);
  const n = pts.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  if (den === 0) return null;            // every reading on one date
  return r1cm((num / den) * spanDays);   // slope per day, over the whole span
}

// Change in weight and waist over the same window, so the two can be read
// together — that pairing is what distinguishes recomposition (waist down,
// weight flat) from a genuine stall (neither moving). Needs >= 2 waist
// points; weight is matched to the same date span so the comparison is fair.
export function bodyChange(days = 28) {
  const w = state.waists;
  if (w.length < 2) return null;
  const cutoff = addDays(dateKey(), -days);
  const pts = w.filter(x => x.date >= cutoff);
  if (pts.length < 2) return null;
  const first = pts[0], last = pts[pts.length - 1];
  const spanDays = daysBetween(first.date, last.date);
  const inSpan = state.weights.filter(x => x.date >= first.date && x.date <= last.date);
  return {
    from: first.date,
    to: last.date,
    spanDays,
    waistDelta: fittedChange(pts, p => p.cm, first.date, spanDays),
    waistNow: last.cm,
    weightDelta: inSpan.length >= 2 ? fittedChange(inSpan, p => p.kg, first.date, spanDays) : null,
    points: pts.length,
  };
}

// How far a reading has to move before it means anything. A self-taken tape
// measurement carries roughly +/-1cm of placement error, so anything under
// 1cm is indistinguishable from wobble and must not be given a verdict.
// The scale is far more precise, hence the tighter bar there.
export const WAIST_NOISE_CM = 1.0;
export const WEIGHT_NOISE_KG = 0.5;

// Single readings can't be averaged down, so the only way to beat the noise is
// to wait for more of them across a longer span. Under these floors the honest
// answer is "not yet", not a confident stall-or-recomp call.
export const BODY_MIN_POINTS = 3;
export const BODY_MIN_SPAN_DAYS = 21;   // enough to name a change
export const BODY_STALL_SPAN_DAYS = 42; // "nothing is moving" needs longer still

const r1cm = n => Math.round(n * 10) / 10;

// ---- training planner (30 Aug 2026) ----
//
// Three slots a day so a gym session and a run can share a date while still
// being hours apart — which is the whole reason the user asked for slots
// rather than a day-level plan.
export const PLAN_SLOTS = [
  { id: 'am', label: 'Morning' },
  { id: 'pm', label: 'Afternoon' },
  { id: 'night', label: 'Night' },
];

export const PLAN_KINDS = [
  { id: 'push', label: 'Push', group: 'gym', short: 'Push' },
  { id: 'pull', label: 'Pull', group: 'gym', short: 'Pull' },
  { id: 'legs', label: 'Legs', group: 'gym', short: 'Legs' },
  { id: 'upper', label: 'Upper', group: 'gym', short: 'Upper' },
  { id: 'run-easy', label: 'Easy run', group: 'run', short: 'Easy' },
  { id: 'run-hard', label: 'Hard run', group: 'run', short: 'Hard' },
  { id: 'run-long', label: 'Long run', group: 'run', short: 'Long' },
];

// Upper is only ever offered on a phone whose own plan file uses it, so nobody
// else's planner or gym page gains a button. Sessions already logged as Upper
// keep their name after a plan is stopped.
export function planUsesUpper() {
  return !!state.customPlan?.weeks.some(w => w.sessions.some(s => s.kind === 'upper'));
}

// Runs that leave the legs wrecked. A long run isn't "high intensity" in the
// pace sense, but it costs the legs as much as a hard one, so it clashes with
// leg day for the same reason.
const HEAVY_RUNS = new Set(['run-hard', 'run-long']);

const kindOf = id => PLAN_KINDS.find(k => k.id === id) || null;

export function planFor(key) {
  return state.plan[key] || {};
}

// Set or clear one slot. Empty days are dropped so the map stays sparse.
export function setPlanSlot(key, slot, kind) {
  const day = { ...planFor(key) };
  if (kind) day[slot] = kind; else delete day[slot];
  if (Object.keys(day).length) state.plan[key] = day; else delete state.plan[key];
  save();
}

// Days with no training possible at all (6 Dec 2026, the owner's request).
// A blocked day can't hold a session, so blocking takes off whatever was
// planned there and says what it was; a race plan then lists those sessions
// under "Not in your planner yet" until they're placed on another day.
// Unblocking leaves the day empty. Filling in a race plan skips blocked days.
export function isBlocked(key) {
  return !!state.blocked?.[key];
}

export function blockDay(key) {
  if (!state.blocked) state.blocked = {};
  const removed = PLAN_SLOTS.map(s => planFor(key)[s.id]).filter(Boolean).map(id => kindOf(id)?.label || id);
  delete state.plan[key];
  state.blocked[key] = true;
  save();
  return removed;
}

export function unblockDay(key) {
  if (state.blocked) delete state.blocked[key];
  save();
}

// Did the planned session actually happen? Read from what was LOGGED rather
// than asking for a second tick — the user logs sessions anyway, so a
// separate "mark done" would be pure duplicate friction.
// A planned gym slot needs a logged gym session of that type; a planned run
// needs any logged run (runs carry no intensity, so easy/hard can't be told
// apart after the fact).
export function planSlotStatus(key, slot) {
  const kind = kindOf(planFor(key)[slot]);
  if (!kind) return null;
  const done = kind.group === 'gym'
    ? gymOn(key).some(g => g.type === kind.id)
    : runsOn(key).length > 0;
  if (done) return 'done';
  return key < dateKey() ? 'missed' : 'todo';
}

// Advisory warnings, never blocks. The user plans around a varying week, so
// the app's job is to point at a clash, not to refuse it.
export function planWarnings(keys) {
  const out = [];
  const kindsOn = k => Object.values(planFor(k)).map(kindOf).filter(Boolean);

  // Legs and a leg-heavy run on back-to-back days — both tax the same legs.
  // On for everyone, a friend's own plan included (the owner's call, 14 Nov
  // 2026), even where that plan puts them together on purpose.
  for (let i = 0; i < keys.length; i++) {
    const a = keys[i], b = keys[i + 1];
    if (!b) break;
    const aK = kindsOn(a), bK = kindsOn(b);
    const aLegs = aK.some(k => k.id === 'legs'), bLegs = bK.some(k => k.id === 'legs');
    const aRun = aK.find(k => HEAVY_RUNS.has(k.id)), bRun = bK.find(k => HEAVY_RUNS.has(k.id));
    const run = (aLegs && bRun) ? bRun : (bLegs && aRun) ? aRun : null;
    if (run) {
      out.push(`${fmtDate(a, { weekday: true })} → ${fmtDate(b, { weekday: true })}: legs and a ${run.label.toLowerCase()} back to back — put a day between them.`);
    }
  }

  // Gym and a run on the same day must be far apart: morning + night is fine,
  // adjacent slots are not.
  for (const k of keys) {
    const day = planFor(k);
    const pairs = [['am', 'pm'], ['pm', 'night']];
    for (const [x, y] of pairs) {
      const kx = kindOf(day[x]), ky = kindOf(day[y]);
      if (kx && ky && kx.group !== ky.group) {
        out.push(`${fmtDate(k, { weekday: true })}: ${kx.label} and ${ky.label} are in back-to-back slots — spread them to morning and night.`);
      }
    }
  }
  return out;
}

// How the week's plan compares to the 3 gym + 3 runs target.
export function planCounts(keys) {
  let gym = 0, run = 0;
  for (const k of keys) {
    for (const id of Object.values(planFor(k))) {
      const kind = kindOf(id);
      if (!kind) continue;
      if (kind.group === 'gym') gym++; else run++;
    }
  }
  return { gym, run };
}

export { kindOf as planKind };

// ---- supplements ----

export function supplementsFor(key) {
  return state.supplements[key] || [];
}

// Toggle one supplement for a day. Empty days are dropped so the map stays
// sparse and an untouched day is distinguishable from a deliberate "none".
export function toggleSupplement(key, id) {
  const cur = supplementsFor(key);
  const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
  if (next.length) state.supplements[key] = next;
  else delete state.supplements[key];
  save();
}

// A guest's own checklist. Ids are fresh uids and never reused, so removing an
// item leaves the days it was ticked pointing at nothing — the same way a
// retired owner id (psyllium) stops rendering without rewriting history.
export function addCustomSupplement(label, note) {
  (state.suppList || (state.suppList = [])).push({ id: uid(), label, note: note || '' });
  save();
}

export function removeCustomSupplement(id) {
  state.suppList = (state.suppList || []).filter(s => s.id !== id);
  save();
}

// ---- skincare ----

export function skincareFor(key) {
  return state.skincare[key] || {};
}

// `areas` is a { areaId: count } map so more than one new spot can be logged
// in the same place on the same day. Two older shapes still exist in real
// data and must keep working: an ARRAY of ids (each meaning one), and the
// original bare `newLesion: true` boolean with no areas at all.
export function areaCounts(entry) {
  const a = entry && entry.areas;
  if (Array.isArray(a)) return Object.fromEntries(a.map(id => [id, 1]));
  if (a && typeof a === 'object') return { ...a };
  return {};
}

// How many NEW spots appeared that day. A legacy boolean-only entry means
// "at least one" — count it as 1 rather than losing the day entirely.
export function newLesionCount(entry) {
  const total = Object.values(areaCounts(entry)).reduce((s, n) => s + n, 0);
  if (total) return total;
  return entry && entry.newLesion ? 1 : 0;
}

// (setSkincare — the writer for the old per-day skincare map — was removed
// 5 Oct 2026 as dead code: the whitehead ledger below replaced it on 15 Aug
// and nothing had called it since. areaCounts/newLesionCount above are still
// live: they READ the three legacy shapes for days that pre-date the ledger.
// skincareProgram/skincareWeek (the 8-week hold's week counter and weekly
// rollup) and hadNewLesion went on 17 Oct 2026, unused since the Skincare
// page became routine-only on 11 Oct — in git history if a hold returns.)

// ---- whitehead ledger (15 Aug 2026) ----
//
// A whitehead is now ONE RECORD that lives until it clears, instead of a count
// retyped every day. This fixes both of the user's complaints at once: the
// active count carries itself forward with no daily entry, and a spot can be
// marked gone on the day it goes — which is what makes "how long does one
// last" answerable at all. Duration is a far more sensitive read on whether
// the 8-week routine is working than a daily headcount.
//
// Nothing is migrated. Days before the ledger starts keep being read from the
// old per-day `skincare` map, which still holds all three legacy shapes.

export function lesionsAll() {
  if (!Array.isArray(state.lesions)) state.lesions = [];
  return state.lesions;
}

// First date the ledger covers. Before it, only the old per-day count exists.
export function ledgerStart() {
  const ls = lesionsAll();
  if (!ls.length) return null;
  return ls.reduce((m, l) => (l.appeared < m ? l.appeared : m), ls[0].appeared);
}

const onLedger = key => {
  const s = ledgerStart();
  return !!s && key >= s;
};

// Spots present on a given day, oldest first. A spot marked resolved on day X
// is treated as gone ON X — it's logged the morning they notice it cleared.
export function activeLesionsOn(key) {
  return lesionsAll()
    .filter(l => l.appeared <= key && (!l.resolved || l.resolved > key))
    .sort((a, b) => a.appeared.localeCompare(b.appeared));
}

// Active count for a day: the ledger once it starts, the old stored number
// before that. A logged 0 is real data, so this tests for a number.
export function activeCountOn(key) {
  if (onLedger(key)) return activeLesionsOn(key).length;
  const e = state.skincare[key];
  return e && typeof e.whiteheads === 'number' ? e.whiteheads : null;
}

// Spots that APPEARED on a day. Carried-over ones are excluded — they were
// already on the face when tracking began and aren't new incidence.
export function newOnDate(key) {
  if (onLedger(key)) {
    return lesionsAll().filter(l => l.appeared === key && !l.carried).length;
  }
  return newLesionCount(state.skincare[key]);
}

// New spots by area for a day, in the same { areaId: count } shape the old
// per-day map used, so the weekly rollup can treat both alike.
export function newAreasOn(key) {
  if (!onLedger(key)) return areaCounts(state.skincare[key]);
  const out = {};
  for (const l of lesionsAll()) {
    if (l.appeared === key && !l.carried) out[l.area] = (out[l.area] || 0) + 1;
  }
  return out;
}

export function addLesion(key, area, carried = false) {
  lesionsAll().push({ id: uid(), area, appeared: key, resolved: null, carried });
  save();
}

// Undo for the '−' button. Only ever removes a spot added on the SAME day in
// that area, so a mistap is reversible without destroying a real older record.
export function removeLesionAdded(key, area) {
  const ls = lesionsAll();
  for (let i = ls.length - 1; i >= 0; i--) {
    if (ls[i].appeared === key && ls[i].area === area && !ls[i].resolved) {
      ls.splice(i, 1);
      save();
      return true;
    }
  }
  return false;
}

// Mark a spot cleared, optionally on an earlier day than today — noticing it
// has gone is not the same as the day it went, and a forgotten tap otherwise
// inflates the duration for good. The date is clamped to [appeared, today]:
// clearing before it appeared would make a negative duration, and clearing in
// the future would leave it active while claiming to be gone.
export function resolveLesion(id, key) {
  const l = lesionsAll().find(x => x.id === id);
  if (!l) return null;
  const today = dateKey();
  let d = key || today;
  if (d < l.appeared) d = l.appeared;
  if (d > today) d = today;
  l.resolved = d;
  save();
  return d;
}

// Spots cleared in the last `days`, newest first — the window in which a
// wrong clear-date can still be corrected.
export function recentlyCleared(days = 14) {
  const cutoff = addDays(dateKey(), -days);
  return lesionsAll()
    .filter(l => l.resolved && l.resolved >= cutoff)
    .sort((a, b) => b.resolved.localeCompare(a.resolved));
}

export function unresolveLesion(id) {
  const l = lesionsAll().find(x => x.id === id);
  if (l) { l.resolved = null; save(); }
}

// How long a spot lasted, in days. Null while it's still there.
export function lesionDays(l, key = dateKey()) {
  return daysBetween(l.appeared, l.resolved || key);
}

// Add or remove one new spot in a given area for a day. Same two buttons the
// user already knows; a ledger record underneath instead of a bare count.
export function bumpSkincareArea(key, id, delta) {
  if (delta > 0) addLesion(key, id);
  else removeLesionAdded(key, id);
}
