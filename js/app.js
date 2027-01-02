import {
  state, save, uid, dateKey, addDays, parseKey, fmtDate, weekKeys, daysBetween,
  mealsFor, mealTotals, runsOn, gymOn, activitiesOn, latestWeight, wellnessFor, waterFor, addWater,
  exportData, importData, clamp, targetsFor, recordTargetChange,
  foodWaterFor, waterTotalFor, loggedFoods, createdAt, isForgotten, forgetFood,
  oneServingOf, withFoodEdit, setFoodEdit, clearFoodEdit,
  skincareFor, bumpSkincareArea,
  activeLesionsOn, activeCountOn, newOnDate, newAreasOn,
  addLesion, resolveLesion, unresolveLesion, lesionDays, ledgerStart, lesionsAll,
  recentlyCleared,
  supplementsFor, toggleSupplement, latestWaist, bodyChange, reconcileChia, hasOwnChia,
  addCustomSupplement, removeCustomSupplement, startHmPlan, stopHmPlan, activePlan, loadPlanFile,
  PLAN_SLOTS, PLAN_KINDS, planFor, setPlanSlot, planSlotStatus, planWarnings, planCounts, planKind, planUsesUpper,
  isBlocked, blockDay, unblockDay,
  WAIST_NOISE_CM, WEIGHT_NOISE_KG, BODY_MIN_POINTS, BODY_MIN_SPAN_DAYS, BODY_STALL_SPAN_DAYS,
} from './store.js';
import {
  ACTIVITY, GOAL_RATES, computeTargets, maybeAutoRecalc, PREFERENCE_TARGETS,
  weightTrend, runKcal,
  baseKcal, activityKcal, digestionKcal,
} from './targets.js';
import { searchFood, parseServingGrams } from './food.js';
import { searchCommonFoods } from './foods.js';
import { icuCreds, clearIcuCreds, lastPulled, connectIcu, pullFromGarmin, garminPending, importWorkouts, markGarminSeen } from './garmin.js';
import { hmWeekOf, hmTargets, paceToKmh, hmSessionPaces, hmSessionKm } from './hm-plan.js';

const view = document.getElementById('view');
const tabbar = document.getElementById('tabbar');
const modalRoot = document.getElementById('modal-root');
const modalCard = document.getElementById('modal-card');
const toastEl = document.getElementById('toast');

// What "+1 cup" pours. 300ml is the user's actual glass — raised from a
// generic 250 on 8 Aug. Only affects new taps; days already logged keep the
// millilitres they were logged with.
const CUP_ML = 300;

let tab = 'home';
let mealDate = dateKey();
let trainSub = 'runs';
let gymDraft = null;
let reviewWeek = 0; // 0 = current week, -1 = last week, …

// ---------- small helpers ----------

const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const r0 = n => Math.round(n || 0);
const r1 = n => Math.round((n || 0) * 10) / 10;

let toastTimer = null;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2600);
}

function openModal(html) {
  modalCard.innerHTML = html;
  modalRoot.classList.remove('hidden');
  return modalCard;
}
function closeModal() {
  modalRoot.classList.add('hidden');
  modalCard.innerHTML = '';
}
document.getElementById('modal-backdrop').addEventListener('click', closeModal);

tabbar.addEventListener('click', e => {
  const btn = e.target.closest('.tab');
  if (!btn) return;
  tab = btn.dataset.tab;
  render();
});

// Targets for a given day. Pass a date key to grade a past day against the
// targets that were actually live then; no argument means today's.
function targets(key) {
  const t = (key ? targetsFor(key) : state.targets)
    || { calories: 2000, protein: 120, carbs: 220, fat: 60 };
  // Targets saved before fibre/sodium tracking existed lack those fields —
  // fill them with the same defaults computeTargets would use.
  return {
    fibre: Math.max(25, Math.round(((t.calories || 2000) * 14) / 1000)),
    sodium: 2300,
    water: 4000,
    ...t,
  };
}

function fmtWater(ml) {
  return ml < 1000 ? `${ml}ml` : `${r1(ml / 1000)}L`;
}

function downloadBackup() {
  const blob = new Blob([exportData()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tracker-backup-${dateKey()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  state.lastBackup = dateKey();
  save();
}

// A file left in Downloads dies with the phone, so a backup goes to the
// phone's share menu instead — straight to Google Drive or a chat with
// yourself. Where sharing files isn't supported, it downloads.
// Only a completed backup is stamped; backing out of the menu changes nothing.
//
// It shares as .txt, always, in ONE attempt (same JSON inside; Import, the
// PC backup script and the checks all take both). Diagnosed 17 Oct 2026 from
// the owner's own backup: Android Chrome's canShare() accepts a .json file,
// then share() refuses it — "NotAllowedError: Permission denied" — because
// .json isn't on Chrome's share allowlist. Trying .txt after that refusal is
// no use either: the first share() call spends the tap's user activation.
// Every attempt still records how it went (state.backupVia), which travels
// inside the next backup file, so a new failure can be read from real data.
async function backUp() {
  const via = reason => { state.backupVia = { date: dateKey(), reason, ua: navigator.userAgent.slice(0, 160) }; };
  if (!navigator.canShare) via('no share support');
  else {
    via('sharing txt'); // recorded BEFORE exporting, so the shared file itself says how it was sent
    const name = `tracker-backup-${dateKey()}.txt`;
    const file = new File([exportData()], name, { type: 'text/plain' });
    if (!navigator.canShare({ files: [file] })) via('txt not shareable');
    else {
      try {
        // The title IS the file name: Google Drive's "Save to Drive" names the
        // saved file after the share title, not the file. With 'Tracker backup'
        // as the title (24 Oct 2026) it saved an undated, extensionless file
        // that the PC backup script — which looks for tracker-backup-* — missed.
        await navigator.share({ files: [file], title: name });
        state.lastBackup = dateKey();
        save();
        return 'shared';
      } catch (e) {
        if (e.name === 'AbortError') return 'cancelled';
        via(`txt share failed: ${e.name}: ${e.message}`);
      }
    }
  }
  downloadBackup();
  return 'downloaded';
}

async function backUpAndReport() {
  const how = await backUp();
  if (how === 'cancelled') return;
  render();
  toast(how === 'shared' ? 'Backed up 💾' : 'Saved to Downloads — copy it off this phone 💾');
}

// Nudge when the data (on this phone only, no cloud) hasn't been backed up in
// a week. 'never' once there's enough logged to be worth protecting.
function backupOverdue() {
  if (Object.keys(state.meals).length < 7) return null;
  if (!state.lastBackup) return 'never';
  const d = daysBetween(state.lastBackup, dateKey());
  return d > 7 ? d : null;
}

// ---------- theme ----------

function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('tracker.theme', t);
  document.querySelector('meta[name="theme-color"]')
    .setAttribute('content', t === 'light' ? '#f3f5fa' : '#0e1220');
}

function currentTheme() {
  return localStorage.getItem('tracker.theme') || 'dark';
}

applyTheme(currentTheme());

// ---------- render root ----------

function render() {
  // No tabs until set up — tapping one before then only led back here.
  tabbar.classList.toggle('hidden', !state.profile);
  if (!state.profile) {
    if (!runningInstalled() && !installSkipped) renderInstall();
    else renderOnboarding();
    return;
  }
  for (const b of tabbar.querySelectorAll('.tab')) {
    b.classList.toggle('active', b.dataset.tab === tab);
  }
  ({ home: renderHome, meals: renderMeals, train: renderTrain, progress: renderProgress, news: renderNews, skincare: renderSkincare }[tab])();
  window.scrollTo(0, 0);
}

// ---------- install ----------
//
// Shown before setup to anyone who opens the link in a browser tab. Mainly
// for friends the link is shared with (from 6 Oct 2026), but it matters most
// on iPhone: the home-screen app keeps its own data, separate from Safari's,
// so someone who set up in Safari and then installed would start over empty.
// Installing first is the only order that doesn't lose anything.

// Opened from the home-screen icon rather than a browser tab.
// navigator.standalone is iPhone Safari's own flag for it.
function runningInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

function phoneKind() {
  const ua = navigator.userAgent;
  // iPads report themselves as a Mac; touch support gives them away.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}

let installSkipped = false; // chose "use it in the browser" — this visit only
let installPrompt = null;   // Chrome's one-tap install, when it offers one
let installDone = false;

// Chrome on Android announces the app is installable once, early in the page's
// life, so listen from load. Re-render only the install screen: re-rendering
// setup would wipe whatever they'd typed into it.
window.addEventListener('beforeinstallprompt', e => {
  if (state.profile) return; // already set up — leave Chrome's own prompt alone
  e.preventDefault();
  installPrompt = e;
  if (view.querySelector('#install-screen')) renderInstall();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  installDone = true;
  if (view.querySelector('#install-screen')) renderInstall();
});

function renderInstall() {
  const kind = phoneKind();
  const inAppHint = `<p class="small muted" style="margin-top:12px">Opened this from WhatsApp, Telegram or similar? Open the link in ${kind === 'ios' ? 'Safari' : 'Chrome'} first — apps' built-in browsers can't install it.</p>`;
  const body = {
    android: installDone ? `
      <p>✅ Installed. Open <b>Tracker</b> from your home screen and set it up there.</p>` : `
      ${installPrompt ? `<button class="btn primary block" id="in-install">📲 Install the app</button>
      <p class="small muted center" style="margin:10px 0 0">or by hand:</p>` : ''}
      <ol class="install-steps">
        <li>Tap Chrome's menu <b>⋮</b> at the top right</li>
        <li>Tap <b>Add to Home screen</b> (or <b>Install app</b>), then <b>Install</b></li>
        <li>Open <b>Tracker</b> from your home screen and set it up there</li>
      </ol>
      <p class="small muted">Using another browser? Look for "Add to Home screen" or "Install" in its menu.</p>
      ${inAppHint}`,
    ios: `
      <ol class="install-steps">
        <li>Tap the <b>Share</b> button — the square with an arrow pointing up (bottom of Safari; top right in Chrome)</li>
        <li>Scroll down, tap <b>Add to Home Screen</b>, then <b>Add</b></li>
        <li>Open <b>Tracker</b> from your home screen and set it up <b>there</b></li>
      </ol>
      <div class="note">⚠️ Don't set it up in this browser tab. On iPhone the home-screen app keeps its own separate data, so nothing entered here carries over.</div>
      ${inAppHint}`,
    other: `
      <p>It's made for your phone. Open this same link on your phone and it'll show you how to install it there.</p>`,
  }[kind];

  view.innerHTML = `
  <div class="onboard" id="install-screen">
    <div class="logo">⚡</div>
    <h1 class="center">Daily Tracker</h1>
    <p class="center muted" style="margin:6px 0 22px">Install it first — it takes 20 seconds, then it opens like a normal app and works offline.</p>
    <div class="card">${body}</div>
    <button class="btn ghost block" id="in-skip" style="margin-top:6px">${installDone ? 'Set up here instead' : 'Use it in the browser instead'}</button>
    <p class="small muted center" style="margin-top:10px">Your data stays on your phone — no account, and nobody else can see it.</p>
  </div>`;

  view.querySelector('#in-install')?.addEventListener('click', async () => {
    const p = installPrompt;
    installPrompt = null;
    p.prompt();
    const { outcome } = await p.userChoice;
    if (outcome === 'accepted') installDone = true;
    renderInstall();
  });
  view.querySelector('#in-skip').addEventListener('click', () => {
    installSkipped = true;
    render();
  });
}

// ---------- onboarding ----------

function renderOnboarding() {
  view.innerHTML = `
  <div class="onboard">
    <div class="logo">⚡</div>
    <h1 class="center">Daily Tracker</h1>
    <p class="center muted" style="margin:6px 0 22px">Meals, workouts and progress in one place.<br>Let's set your targets first.</p>
    <div class="card">
      <label class="field"><span>Sex</span>
        <select id="ob-sex"><option value="male">Male</option><option value="female">Female</option></select>
      </label>
      <div class="grid2">
        <label class="field"><span>Age</span><input id="ob-age" type="number" inputmode="numeric" placeholder="25"></label>
        <label class="field"><span>Height (cm)</span><input id="ob-height" type="number" inputmode="decimal" placeholder="175"></label>
        <label class="field"><span>Weight (kg)</span><input id="ob-weight" type="number" inputmode="decimal" step="0.1" placeholder="70"></label>
        <label class="field"><span>Goal weight (kg)</span><input id="ob-goal" type="number" inputmode="decimal" step="0.1" placeholder="65"></label>
      </div>
      <label class="field"><span>Activity level</span>
        <select id="ob-activity">${Object.entries(ACTIVITY).map(([k, v]) =>
          `<option value="${k}" ${k === 'moderate' ? 'selected' : ''}>${v.label}</option>`).join('')}</select>
      </label>
      <label class="field"><span>Goal pace</span>
        <select id="ob-rate">${GOAL_RATES.map(g =>
          `<option value="${g.value}" ${g.value === -0.25 ? 'selected' : ''}>${g.label}</option>`).join('')}</select>
      </label>
      <button class="btn primary block" id="ob-save">Calculate my targets</button>
      <p class="small muted" style="margin-top:10px">Targets use the Mifflin-St Jeor formula and auto-adjust weekly from your logged weight and meals. You can edit them manually anytime.</p>
    </div>
  </div>`;

  view.querySelector('#ob-save').addEventListener('click', () => {
    const g = id => view.querySelector('#' + id).value;
    const profile = {
      sex: g('ob-sex'),
      age: Number(g('ob-age')),
      heightCm: Number(g('ob-height')),
      weightKg: Number(g('ob-weight')),
      goalWeightKg: Number(g('ob-goal')),
      activity: g('ob-activity'),
      goalRate: Number(g('ob-rate')),
    };
    if (!profile.age || !profile.heightCm || !profile.weightKg || !profile.goalWeightKg) {
      toast('Please fill in all fields');
      return;
    }
    state.profile = profile;
    state.weights = [{ date: dateKey(), kg: profile.weightKg }];
    state.targets = { ...computeTargets(profile, profile.weightKg), mode: 'auto', updatedAt: dateKey() };
    state.lastAutoRecalc = dateKey();
    save();
    tab = 'home';
    render();
    toast('Targets set — welcome!');
  });
}

// ---------- home ----------

function renderHome() {
  const today = dateKey();
  const t = targets();
  const tot = mealTotals(today);
  const burned = activityKcal(today);
  // Burned kcal are shown for information only — the budget is the target
  // alone (activity is already baked into TDEE via the activity factor).
  const remaining = t.calories - r0(tot.kcal);
  const pct = clamp((tot.kcal / t.calories) * 100, 0, 100);
  const over = tot.kcal > t.calories;
  const week = weekKeys();
  const weekKm = state.runs.filter(r => week.includes(r.date)).reduce((s, r) => s + r.km, 0);
  const weekSessions = state.gym.filter(g => week.includes(g.date)).length;
  const w = latestWeight();

  const showNote = state.lastAutoNote && state.targets?.updatedAt &&
    Math.abs(new Date(today) - new Date(state.targets.updatedAt)) < 3 * 86400000;

  view.innerHTML = `
  <div class="row between" style="margin-bottom:14px">
    <div><h1>Today</h1><div class="muted small">${fmtDate(today)}</div></div>
    <div class="row" style="gap:8px">
      <span class="badge ${state.targets?.mode === 'auto' ? 'green' : 'orange'}">${state.targets?.mode === 'auto' ? 'Auto targets' : 'Manual targets'}</span>
      <button class="btn small" id="theme-btn" title="Toggle light/dark">${currentTheme() === 'dark' ? '☀️' : '🌙'}</button>
    </div>
  </div>

  ${showNote ? `<div class="note">📈 ${esc(state.lastAutoNote)} <button class="btn ghost small" id="dismiss-note">Dismiss</button></div>` : ''}

  ${garminBanner()}

  ${backupOverdue() ? `<div class="note" style="background:rgba(255,176,84,.1);border-color:rgba(255,176,84,.3)">💾 ${backupOverdue() === 'never' ? 'No backup yet' : `Last backup ${backupOverdue()} days ago`} — your data lives only on this phone. <button class="btn ghost small" id="backup-now">Back up now</button></div>` : ''}

  <div class="card">
    <div class="ring-wrap">
      <div class="ring" style="--pct:${pct}; --ring-color:${over ? 'var(--red)' : 'var(--accent)'}">
        <div class="hole">
          <div class="big">${r0(Math.abs(remaining))}</div>
          <div class="small muted">${remaining >= 0 ? 'kcal left' : 'kcal over'}</div>
        </div>
      </div>
      <div class="macro-bars">
        ${macroBar('Protein', tot.protein, t.protein, 'var(--green)')}
        ${macroBar('Carbs', tot.carbs, t.carbs, 'var(--orange)')}
        ${macroBar('Fat', tot.fat, t.fat, 'var(--teal)')}
        ${macroBar('Fibre', tot.fibre, t.fibre, 'var(--accent2)')}
        ${macroBar('Sodium', tot.sodium, t.sodium, tot.sodium > t.sodium ? 'var(--red)' : 'var(--accent)', 'mg')}
        ${macroBar('Water', waterTotalFor(today), t.water, 'var(--teal)', 'ml')}
        ${foodWaterFor(today) ? `<p class="small muted" style="margin:-4px 0 0">${fmtWater(waterFor(today))} logged + ${fmtWater(foodWaterFor(today))} from drinks and soup</p>` : ''}
      </div>
    </div>
    <div class="row between" style="margin-top:14px" >
      <span class="small muted">Eaten <b style="color:var(--text)">${r0(tot.kcal)}</b></span>
      <span class="small muted">Burned <b style="color:var(--text)">${burned}</b></span>
      <span class="small muted">Target <b style="color:var(--text)">${t.calories}</b></span>
    </div>
  ${(() => {
    const { sleep, sleepMins } = wellnessFor(today);
    const yesterday = addDays(today, -1);
    const yW = wellnessFor(yesterday);
    const yTot = mealTotals(yesterday);
    const checkedIn = (sleep != null || sleepMins != null) && yW.steps != null;
    const yNet = yTot.kcal ? r0(yTot.kcal - t.calories) : null;
    return `
    <div style="border-top:1px solid var(--line);margin-top:12px;padding-top:12px">
      <div class="row between">
        <div class="row" style="gap:14px;flex-wrap:wrap">
          <span class="small muted">😴 <b style="color:${sleep == null ? 'var(--muted)' : sleep >= SLEEP.goodScore ? 'var(--green)' : sleep < SLEEP.roughScore ? 'var(--orange)' : 'var(--text)'}">${sleep ?? '—'}</b></span>
          <span class="small muted">🛏 <b style="color:${sleepMins == null ? 'var(--muted)' : sleepMins >= SLEEP.goodMins ? 'var(--green)' : sleepMins < SLEEP.roughMins ? 'var(--orange)' : 'var(--text)'}">${sleepMins != null ? fmtSleep(sleepMins) : '—'}</b></span>
          <span class="small muted">👟 Yday <b style="color:var(--text)">${yW.steps != null ? r0(yW.steps).toLocaleString() : '—'}</b></span>
          ${yNet != null ? `<span class="small muted">Yday vs target <b style="color:${yNet <= 0 ? 'var(--green)' : 'var(--orange)'}">${yNet > 0 ? '+' : ''}${yNet}</b></span>` : ''}
        </div>
        <button class="btn small ${checkedIn ? '' : 'primary'}" id="q-checkin">${checkedIn ? 'Edit' : '🌅 Check in'}</button>
      </div>
      ${daySuggestions(today).map(s => `<p class="small" style="margin:8px 0 0">${s}</p>`).join('')}
    </div>`;
  })()}
  </div>

  ${todayPlanCard(today)}

  ${weighinPrompt(today)}

  ${(() => {
    const cu = catchupDays();
    if (!cu.length) return '';
    return `
  <div class="card" style="border-color:rgba(255,176,84,.45)">
    <h2 style="margin-bottom:2px">✍️ Catch-up</h2>
    <p class="small muted" style="margin-bottom:2px">These days look under-logged — tap one to backfill, or ✕ if that's how the day really went.</p>
    ${cu.map(c => `
    <div class="item" data-cu="${c.date}" style="cursor:pointer">
      <div>
        <div class="title">${fmtDate(c.date)}</div>
        <div class="sub">${c.parts.join(' · ')}</div>
      </div>
      <button class="btn danger" data-cudel="${c.date}" title="Dismiss">✕</button>
    </div>`).join('')}
  </div>`;
  })()}

  <div class="card">
    <h2>This week</h2>
    <div class="week-strip">${week.map(k => dayCell(k, today)).join('')}</div>
    <div class="row between" style="margin-top:14px">
      <span class="small muted">🏃 <b style="color:var(--text)">${r1(weekKm)} km</b> this week</span>
      <span class="small muted">🏋️ <b style="color:var(--text)">${weekSessions}</b> gym session${weekSessions === 1 ? '' : 's'}</span>
      <span class="small muted">⚖️ <b style="color:var(--text)">${w ? r1(w) + ' kg' : '—'}</b></span>
    </div>
  </div>

  <div class="quick">
    <button class="btn" id="q-meal"><span class="ico">🍽️</span>Meal</button>
    <button class="btn" id="q-run"><span class="ico">🏃</span>Run</button>
    <button class="btn" id="q-gym"><span class="ico">🏋️</span>Gym</button>
    <button class="btn" id="q-weight"><span class="ico">⚖️</span>Weight</button>
  </div>

  <div class="card" style="margin-top:14px;cursor:pointer" id="home-news">
    <div class="row between">
      <h2 style="margin:0">📰 Daily news</h2>
      <span class="badge" id="home-news-badge">…</span>
    </div>
    <p class="small muted" id="home-news-line" style="margin-top:6px">Loading briefing…</p>
  </div>`;

  view.querySelector('#gw-review')?.addEventListener('click', openGarminReview);
  view.querySelector('#theme-btn').addEventListener('click', () => {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    render();
  });
  view.querySelector('#home-news').addEventListener('click', () => { tab = 'news'; render(); });
  paintHomeNews();
  view.querySelector('#q-meal').addEventListener('click', () => { tab = 'meals'; mealDate = today; render(); });
  view.querySelector('#q-run').addEventListener('click', () => openRunModal()); // not the bare function: it'd receive the click event as a run to edit
  view.querySelector('#q-gym').addEventListener('click', () => { tab = 'train'; trainSub = 'gym'; render(); });
  view.querySelector('#q-weight').addEventListener('click', openWeightModal);
  view.querySelector('#q-checkin').addEventListener('click', () => { tab = 'meals'; mealDate = today; render(); });
  for (const it of view.querySelectorAll('[data-cu]')) {
    it.addEventListener('click', () => { tab = 'meals'; mealDate = it.dataset.cu; render(); });
  }
  for (const b of view.querySelectorAll('[data-cudel]')) {
    b.addEventListener('click', e => {
      e.stopPropagation();
      (state.catchupDismissed || (state.catchupDismissed = {}))[b.dataset.cudel] = true;
      // Prune dismissals older than the 3-day window so the map stays tiny.
      const cutoff = addDays(dateKey(), -7);
      for (const k of Object.keys(state.catchupDismissed)) if (k < cutoff) delete state.catchupDismissed[k];
      save();
      render();
    });
  }
  view.querySelector('#tp-open')?.addEventListener('click', () => { tab = 'train'; trainSub = 'plan'; render(); });
  view.querySelector('#wi-log')?.addEventListener('click', openWeightModal);
  view.querySelector('#wi-waist')?.addEventListener('click', openWaistModal);
  view.querySelector('#wi-skip')?.addEventListener('click', () => {
    (state.weighinDismissed || (state.weighinDismissed = {}))[today] = true;
    const cutoff = addDays(dateKey(), -14);
    for (const k of Object.keys(state.weighinDismissed)) if (k < cutoff) delete state.weighinDismissed[k];
    save();
    render();
  });
  view.querySelector('#dismiss-note')?.addEventListener('click', () => {
    state.lastAutoNote = null; save(); render();
  });
  view.querySelector('#backup-now')?.addEventListener('click', backUpAndReport);
}

// Sleep time entry: "7:41", "7h 41m", "7h41", "6.54", or decimal "7.5".
//
// The dot is genuinely ambiguous and used to be read as decimal hours only,
// so "6.54" typed meaning 6h54m was stored as 6h32m (user, 30 Aug). The rule
// now splits on how many digits follow the dot, which matches how people
// actually type each form:
//   TWO digits, 00-59  -> minutes.  "6.54" = 6h54m, "6.05" = 6h05m
//   one digit          -> decimal.  "7.5"  = 7h30m
//   two digits >= 60   -> decimal.  "7.75" = 7h45m
// Whatever it decides is echoed back on screen before saving, because no
// rule survives every way of writing this and seeing the result does.
function parseSleepTime(str) {
  const s = String(str).trim().toLowerCase();
  if (!s) return null;
  const m = /^(\d{1,2})[:h]\s*(\d{1,2})?m?$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2] || 0);
  const dot = /^(\d{1,2})\.(\d{1,2})$/.exec(s);
  if (dot && dot[2].length === 2 && Number(dot[2]) < 60) {
    return Number(dot[1]) * 60 + Number(dot[2]);
  }
  const dec = parseFloat(s);
  return Number.isFinite(dec) && dec > 0 && dec <= 24 ? Math.round(dec * 60) : null;
}

function fmtSleep(mins) {
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
}

// Nap length, stored as minutes (optional, added 17 Oct 2026 — the owner's
// watch gives a nap's length but no score). Naps are short, so a bare number
// is read by size: under 5 means hours ("1.5" = 1h 30m), 5 and up means
// minutes ("45" = 45m). "1:20", "1h20" and "45m" also work. Echoed back
// before saving, like sleep time.
function parseNapTime(str) {
  const s = String(str).trim().toLowerCase();
  if (!s) return null;
  const hm = /^(\d{1,2})\s*[:h]\s*(\d{1,2})?\s*m?$/.exec(s);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2] || 0) || null;
  const m = /^(\d{1,3})\s*m(in)?$/.exec(s);
  if (m) return Number(m[1]) || null;
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = parseFloat(s);
  if (!(n > 0)) return null;
  if (n < 5) return Math.round(n * 60);
  return n <= 240 ? Math.round(n) : null;
}

function fmtNap(mins) {
  return mins < 60 ? `${mins}m` : fmtSleep(mins);
}

// Sleep bands, calibrated to actual logged nights rather than generic advice.
// Weekday sleep is capped by circumstance here, so a 7.5h "good" bar never
// fired and the card said nothing most days; these bands split the real
// distribution instead. They rank nights against each other, not against
// what's ideal — 6h40 is "good" only relative to a typical week.
const SLEEP = { roughScore: 70, goodScore: 80, roughMins: 345, goodMins: 400 };

// Rule-based daily suggestions — deterministic, no AI. Priority: sleep
// first, then over-limits, then gaps. At most three.
function daySuggestions(today) {
  const t = targets(today);
  const tot = mealTotals(today);
  const { sleep, sleepMins } = wellnessFor(today);
  const out = [];

  // Sleep: either metric can flag a rough night; a "push" day needs every
  // present metric to look good (score ≥80, ≥7.5h).
  const sleepBits = [
    sleep != null ? `score ${sleep}` : null,
    sleepMins != null ? fmtSleep(sleepMins) : null,
  ].filter(Boolean).join(', ');
  if ((sleep != null && sleep < SLEEP.roughScore) || (sleepMins != null && sleepMins < SLEEP.roughMins)) {
    out.push(`😴 Rough night (${sleepBits}) — treat today as recovery: easy pace or lighter volume, earlier night tonight.`);
  } else if (sleepBits && (sleep == null || sleep >= SLEEP.goodScore) && (sleepMins == null || sleepMins >= SLEEP.goodMins)) {
    out.push(`⚡ Slept well (${sleepBits}) — good day to push a harder session.`);
  }
  if (tot.sodium > t.sodium) {
    out.push(`🧂 Sodium already over ${t.sodium}mg — keep the rest of today low-salt (broths and gravies are the big hitters).`);
  } else if (tot.sodium > 0.75 * t.sodium && tot.kcal < 0.75 * t.calories) {
    out.push(`🧂 Sodium at ${r0(tot.sodium)}mg with meals still to come — pick a lighter-salt option next.`);
  }
  if (tot.kcal > t.calories) {
    out.push(`⚖️ Over today's calorie target — balance across the week rather than restricting hard tonight.`);
  }
  if (tot.kcal > 0.6 * t.calories && tot.protein < 0.6 * t.protein) {
    out.push(`🍗 Protein lagging (${r0(tot.protein)}g of ${t.protein}g) — make it the anchor of your next meal.`);
  }
  if (tot.kcal > 0.7 * t.calories && tot.fibre < 0.5 * t.fibre) {
    out.push(`🥬 Fibre at ${r0(tot.fibre)}g of ${t.fibre}g — veg or fruit with the next meal closes the gap.`);
  }
  const water = waterTotalFor(today);
  if (tot.kcal > 0.5 * t.calories && water < 0.4 * t.water) {
    out.push(`💧 Water at ${fmtWater(water)} of ${fmtWater(t.water)} — the day's ahead of your drinking.`);
  }
  if (!out.length && tot.kcal > 0) out.push('✅ All on track — nothing to fix today.');
  return out.slice(0, 3);
}

// Today's plan on Home — the finalised version of what the Train tab plans,
// so the morning glance says what's on without opening anything. Silent when
// nothing is planned, so a rest day adds no clutter.
// The race plan's description for one planned slot. The owner rearranges the
// week around NS (week 1: the hard run moved to Monday, the long run to Sunday
// night), so sessions are matched by KIND within their plan week, not by
// date: the n-th planned hard run of the week gets the plan's n-th hard run.
// A session left on its original day matches exactly as before; one planned
// beyond what the week holds (a fourth run in a three-run week) gets none.
// The race plan is the owner's, plus any friend who switched on the copy of
// it (24 Oct 2026) — everywhere the plan shows, this is the gate.
function hmActive() {
  return state.owner || !!state.hmOptIn;
}

function hmTextFor(key, slotId) {
  const week = hmWeekOf(key, activePlan().weeks);
  const kind = planFor(key)[slotId];
  if (!week || !kind) return null;
  const planned = [];
  for (const k of weekKeys(parseKey(key))) {
    for (const s of PLAN_SLOTS) if (planFor(k)[s.id] === kind) planned.push(`${k}|${s.id}`);
  }
  const written = week.sessions.filter(s => s.kind === kind && !s.dropped).sort((a, b) => a.day - b.day);
  return written[planned.indexOf(`${key}|${slotId}`)]?.text || null;
}

// Strides (12 Dec 2026, the owner's request). A planned easy run that asks
// for strides — "7 km easy + 6 strides (20 s relaxed-fast, 60–90 s walk)" —
// or for 20 s bursts gives how many and how long, or null.
function stridesInText(text) {
  const t = String(text || '');
  const at = t.search(/\bstrides\b|\b20\s*s\b/i);
  if (at < 0) return null;
  const n = /(\d+)\s*strides\b/i.exec(t);
  const s = /(\d+)\s*s\b/.exec(t.slice(at));
  return { reps: n ? Number(n[1]) : null, secs: s ? Number(s[1]) : 20 };
}

// The strides planned for a day: only on a planned EASY run (the owner's
// rule: an easy run planned with strides is assumed to have had them).
function plannedStrides(key) {
  if (!hmActive()) return null;
  for (const s of PLAN_SLOTS) {
    if (planFor(key)[s.id] !== 'run-easy') continue;
    const st = stridesInText(hmTextFor(key, s.id));
    if (st) return st;
  }
  return null;
}

// A Garmin run on a day with planned strides: the watch's short fast laps
// (40 s or less, clearly quicker than the run as a whole) with the walks or
// jogs between them become one strides row, keeping the laps so the row can
// be split back. When the laps don't show them — a watch lapping every 1 km
// hides 20 s bursts inside a lap — the planned strides are assumed done.
function withPlannedStrides(w) {
  if (w.kind !== 'run' || w.stridesChecked) return w;
  w.stridesChecked = true;
  const plan = plannedStrides(w.date);
  if (!plan) return w;
  const avg = w.km > 0 && w.min ? (w.min * 60) / w.km : null;
  const stride = r => !r.rest && !r.strides && r.secs > 0 && r.secs <= 40 && (!r.pace || !avg || r.pace < avg - 30);
  const between = r => r && !stride(r) && (r.rest || (!r.strides && r.secs > 0 && r.secs <= 120));
  const rows = w.splits || [], out = [];
  let found = false;
  for (let i = 0; i < rows.length;) {
    if (!stride(rows[i])) { out.push(rows[i]); i++; continue; }
    let j = i;
    while (between(rows[j + 1]) && rows[j + 2] && stride(rows[j + 2])) j += 2;
    const block = rows.slice(i, j + 1), bursts = block.filter(stride);
    if (bursts.length < 2) { out.push(rows[i]); i++; continue; }
    const secs = bursts.reduce((t, r) => t + r.secs, 0);
    const withHr = bursts.filter(r => r.hr), hrSecs = withHr.reduce((t, r) => t + r.secs, 0);
    const km = bursts.reduce((t, r) => t + (r.km || 0), 0);
    const row = { strides: true, reps: bursts.length, secs: Math.round(secs / bursts.length), parts: block };
    if (hrSecs) row.hr = Math.round(withHr.reduce((t, r) => t + r.hr * r.secs, 0) / hrSecs);
    if (km) row.km = Math.round(km * 100) / 100;
    out.push(row);
    found = true;
    i = j + 1;
  }
  if (!found) out.push({ strides: true, reps: plan.reps || 6, secs: plan.secs, assumed: true });
  w.splits = out;
  return w;
}

function todayPlanCard(today) {
  const day = planFor(today);
  // The owner's race plan writes out what each session actually is.
  const rows = PLAN_SLOTS
    .map(s => ({
      slot: s, kind: planKind(day[s.id]), status: planSlotStatus(today, s.id),
      text: hmActive() ? hmTextFor(today, s.id) : null,
    }))
    .filter(r => r.kind);
  if (!rows.length) return '';
  const allDone = rows.every(r => r.status === 'done');
  return `
  <div class="card">
    <div class="row between" style="margin-bottom:8px">
      <h2 style="margin:0">📅 Today's training</h2>
      ${allDone ? '<span class="badge green">All done</span>' : `<button class="btn small" id="tp-open">Plan</button>`}
    </div>
    ${rows.map(r => `
      <div class="row between skin-area-row">
        <span class="${r.status === 'done' ? 'muted' : ''}">
          ${r.kind.group === 'gym' ? '🏋️' : '🏃'} <b>${r.kind.label}</b>
          <span class="small muted">— ${r.slot.label.toLowerCase()}</span>
        </span>
        <span class="small" style="color:${r.status === 'done' ? 'var(--green)' : r.status === 'missed' ? 'var(--orange)' : 'var(--muted)'}">
          ${r.status === 'done' ? 'logged ✓' : r.status === 'missed' ? 'not logged' : 'to do'}
        </span>
      </div>
      ${r.text ? `<p class="small" style="margin:2px 0 8px">${esc(r.text)}</p>` : ''}
      ${r.text && r.kind.id === 'run-hard' && r.status !== 'done' && !r.text.startsWith('🏁') ? '<p class="small muted" style="margin:0 0 8px">Under ~5 h sleep last night? Run it easy instead.</p>' : ''}`).join('')}
  </div>`;
}

// Saturday and Sunday weigh-in reminder. Two consecutive mornings under the
// same conditions (waking, before breakfast, before drinking) average out the
// day-to-day water swing that makes single weigh-ins so noisy. In-app only —
// with no backend there are no push notifications, so this relies on the
// user's habit of opening the app first thing.
// The waist reading is due weekly, and it shares the weigh-in's conditions
// (waking, fasted, before drinking) — so it belongs in the same prompt rather
// than buried behind a button on Progress. Sunday, because that's already the
// morning the user is holding still for the scale.
function weighinPrompt(today) {
  const dow = parseKey(today).getDay(); // 0 Sun, 6 Sat
  if (dow !== 0 && dow !== 6) return '';
  if (state.weighinDismissed?.[today]) return '';

  const weightDue = !state.weights.some(w => w.date === today);
  const waistDue = dow === 0 && !state.waists.some(x => x.date >= addDays(today, -6));
  if (!weightDue && !waistDue) return '';

  const day = dow === 6 ? 'Saturday' : 'Sunday';
  const second = dow === 0 && state.weights.some(w => w.date === addDays(today, -1));
  const first = waistDue && !state.waists.length;

  const heading = weightDue && waistDue ? `⚖️ ${day} weigh-in + waist`
    : waistDue ? '📏 Weekly waist' : `⚖️ ${day} weigh-in`;

  // The tape is the fussier of the two: same spot every week is the whole
  // point, so the protocol gets restated where it will actually be read.
  const blurb = waistDue
    ? (first
      ? 'Both now, fasted, before drinking. For the waist: around the navel, tape snug but not compressing, after breathing out — note where you put it, because every future reading has to match this one.'
      : 'Both now, fasted, before drinking. Waist at the same spot as last week — around the navel, after breathing out.')
    : (second
      ? 'Second of the two — same conditions as yesterday: after waking, before breakfast, before drinking.'
      : 'After waking, before breakfast, before drinking. Same as every time, so the numbers stay comparable.');

  return `
  <div class="card" style="border-color:rgba(94,208,192,.5)">
    <div class="row between">
      <h2 style="margin-bottom:2px">${heading}</h2>
      <button class="btn danger small" id="wi-skip" title="Not today">✕</button>
    </div>
    <p class="small muted" style="margin-bottom:10px">${blurb}</p>
    ${weightDue ? '<button class="btn primary block" id="wi-log">Log this morning\'s weight</button>' : ''}
    ${waistDue ? `<button class="btn ${weightDue ? '' : 'primary '}block" id="wi-waist" style="margin-top:${weightDue ? '8px' : '0'}">${first ? 'Log your first waist measurement' : 'Log this week\'s waist'}</button>` : ''}
  </div>`;
}

// Catch-up reminders: the last 3 days (excluding today, which the live
// suggestions cover) where logging looks forgotten — nothing recorded, or
// suspiciously little (kcal/water well under target). Days before the very
// first log are ignored, and a dismissed day stays dismissed.
function catchupDays() {
  const today = dateKey();
  const dismissed = state.catchupDismissed || {};
  const logged = [...Object.keys(state.meals), ...Object.keys(state.water), ...Object.keys(state.wellness)];
  if (!logged.length) return [];
  const earliest = logged.sort()[0];
  const out = [];
  for (let i = 1; i <= 3; i++) {
    const d = addDays(today, -i);
    if (d < earliest || dismissed[d]) continue;
    const t = targets(d);
    const kcal = mealTotals(d).kcal;
    const water = waterTotalFor(d);
    const w = wellnessFor(d);
    const parts = [];
    if (!mealsFor(d).length) parts.push('no food logged');
    else if (kcal < 0.6 * t.calories) parts.push(`food looks partial (${r0(kcal)} of ${t.calories} kcal)`);
    if (!water) parts.push('no water');
    else if (water < 0.6 * t.water) parts.push(`water only ${fmtWater(water)}`);
    if (w.sleep == null && w.sleepMins == null && w.steps == null) parts.push('no check-in');
    if (parts.length) out.push({ date: d, parts });
  }
  return out;
}

function openWaterModal(day) {
  const m = openModal(`
    <h2>Log water</h2>
    <p class="small muted" style="margin-bottom:10px">${day === dateKey() ? 'Today' : fmtDate(day)} so far: <b>${fmtWater(waterTotalFor(day))}</b> of ${fmtWater(targets(day).water)}${foodWaterFor(day) ? ` (including ${fmtWater(foodWaterFor(day))} from drinks and soup)` : ''}. This adds to what you've logged by hand; negative amounts subtract (mis-taps happen).</p>
    <label class="field"><span>Amount (ml)</span>
      <input id="wa-ml" type="number" inputmode="numeric" placeholder="e.g. 750"></label>
    <button class="btn primary block" id="wa-save">Add</button>
  `);
  m.querySelector('#wa-save').addEventListener('click', () => {
    const ml = Number(m.querySelector('#wa-ml').value);
    if (!ml) { toast('Enter an amount'); return; }
    addWater(day, Math.round(ml));
    closeModal();
    render();
    toast(`💧 ${fmtWater(waterTotalFor(day))} today`);
  });
}

function macroBar(label, val, max, color, unit = 'g') {
  const pct = clamp((val / max) * 100, 0, 100);
  return `
  <div class="macro-bar">
    <div class="row"><span class="muted">${label}</span><span><b>${r0(val)}</b><span class="muted"> / ${max}${unit}</span></span></div>
    <div class="track"><div class="fill" style="width:${pct}%;background:${color}"></div></div>
  </div>`;
}

function dayCell(key, today) {
  const ran = runsOn(key).length > 0;
  const lifted = gymOn(key).length > 0;
  const icons = (ran ? '🏃' : '') + (lifted ? '🏋️' : '');
  const d = fmtDate(key).slice(0, 3);
  return `
  <div class="day-cell ${key === today ? 'today' : ''} ${icons ? 'done' : ''}">
    <div class="dot">${icons || '<span class="muted" style="font-size:11px">·</span>'}</div>
    <div class="dname">${d}</div>
  </div>`;
}

// ---------- meals ----------

// All-time most-logged foods (no time window — a food you logged months ago
// still surfaces here, so nothing you've eaten is ever forgotten). The most
// recent entry for each name is kept as the template.
function frequentFoods(limit = 8) {
  const byName = new Map();
  for (const [date, list] of Object.entries(state.meals)) {
    for (const m of list) {
      if (!m.name || m.name === 'Quick add') continue;
      const k = m.name.toLowerCase();
      const e = byName.get(k) || { count: 0, last: null, lastDate: '', newest: 0 };
      e.count++;
      if (date >= e.lastDate) { e.lastDate = date; e.last = m; }
      e.newest = Math.max(e.newest, createdAt(m));
      byName.set(k, e);
    }
  }
  return [...byName.entries()]
    .filter(([k, e]) => !isForgotten(k, e.newest))
    .map(([, e]) => e)
    .sort((a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate))
    .slice(0, limit)
    // Always ONE serving of the last entry: its figures are totals, and that
    // entry alone may have been changed. A weighed food still keeps the weight
    // it was last logged at, per serving: until 11 Dec 2026 it came back
    // whole, so after "2 servings" of a 31 g scoop the next one opened at
    // 62 g (the owner's banana whey).
    .map(e => withFoodEdit({ ...oneServingOf(e.last), count: e.count }));
}

// The daily supplement stack (settled 1 Aug 2026). Edit this list to change
// what the checklist shows; ids are what get stored, so don't reuse an id for
// a different supplement or old logs will mean the wrong thing — when
// something is swapped out, retire its id and add a new one (psyllium was
// dropped for chia this way; any stray 'psyllium' ticks just stop rendering).
// Supplements that are really food. Ticking one logs its macros as a normal
// meal entry, tagged `supp` so unticking removes exactly that entry and
// nothing the user logged by hand. It stays a normal entry otherwise — they
// can open it and change servings (e.g. 0.5 for 1 tbsp).
// Chia is the case that matters: its whole reason for being in the stack is
// ~8g of fibre, which counted for nothing while it was only a tick.
// Chia uses the user's OWN pack, not USDA: their hand-logged entry (2 tbsp =
// 22.4g, 116.8 kcal, P4.88 C7.76 F7.36, fibre 7.2, Na 9.6) has label-precision
// decimals, so it came off the packet. per100 is back-derived from it so
// 22.4g reproduces those figures exactly.
const SUPP_FOODS = {
  chia: { name: 'Chia seeds, 2 tbsp', grams: 22.4,
    per100: { kcal: 521.43, protein: 21.79, carbs: 34.64, fat: 32.86, fibre: 32.14, sodium: 42.86, water: null } },
};

function addSuppFood(key, id) {
  const f = SUPP_FOODS[id];
  const per1 = {};
  for (const k of ['kcal', 'protein', 'carbs', 'fat', 'fibre', 'sodium', 'water']) {
    per1[k] = f.per100[k] == null ? 0 : r1((f.per100[k] * f.grams) / 100);
  }
  const list = state.meals[key] || (state.meals[key] = []);
  // suppAuto marks it as the checklist's own entry, so reconciliation can tell
  // it apart from one the user logged by hand and drop it in favour of theirs.
  list.push({ id: uid(), name: f.name, grams: f.grams, per100: f.per100, per1, servings: 1, ...per1, supp: id, suppAuto: true });
  save();
}

function removeSuppFood(key, id) {
  const list = state.meals[key];
  if (!list) return;
  state.meals[key] = list.filter(m => m.supp !== id);
  if (!state.meals[key].length) delete state.meals[key];
  save();
}

const SUPPLEMENTS = [
  { id: 'whey', label: 'Whey isolate', note: 'closes the protein gap' },
  { id: 'creatine', label: 'Creatine', note: '3-5g' },
  { id: 'chia', label: 'Chia seeds', note: '2 tbsp · logs 117 kcal, 7g fibre' },
  { id: 'magnesium', label: 'Magnesium glycinate' },
  { id: 'multi', label: 'Multivitamin' },
  { id: 'omega', label: 'Omega-3' },
];

// The stack above is the owner's. A guest builds their own list instead.
function supplementList() {
  return state.owner ? SUPPLEMENTS : (state.suppList || []);
}

function openSuppListModal() {
  const list = state.suppList || [];
  const m = openModal(`
    <h2>Your supplements</h2>
    <p class="small muted" style="margin-bottom:6px">What you take regularly — ticked off each day on the Meals page. Removing one keeps the days you already ticked.</p>
    ${list.length ? list.map(s => `
      <div class="item">
        <div><div class="title">${esc(s.label)}</div>${s.note ? `<div class="sub">${esc(s.note)}</div>` : ''}</div>
        <button class="btn ghost small" data-supp-del="${s.id}">Remove</button>
      </div>`).join('') : '<p class="small muted">Nothing on your list yet.</p>'}
    <label class="field" style="margin-top:12px"><span>Name</span><input id="sl-label" maxlength="40" placeholder="e.g. Vitamin D"></label>
    <label class="field"><span>Note (optional)</span><input id="sl-note" maxlength="40" placeholder="e.g. 1000 IU, with breakfast"></label>
    <button class="btn primary block" id="sl-add">Add</button>
    <button class="btn block" id="sl-done" style="margin-top:8px">Done</button>
  `);
  // Re-render the page underneath on every change, so closing the sheet any
  // way (Done or tapping outside) leaves Meals already up to date.
  m.querySelector('#sl-add').addEventListener('click', () => {
    const label = m.querySelector('#sl-label').value.trim();
    if (!label) { toast('Enter a name'); return; }
    addCustomSupplement(label, m.querySelector('#sl-note').value.trim());
    render();
    openSuppListModal();
  });
  for (const b of m.querySelectorAll('[data-supp-del]')) {
    b.addEventListener('click', () => {
      removeCustomSupplement(b.dataset.suppDel);
      render();
      openSuppListModal();
    });
  }
  m.querySelector('#sl-done').addEventListener('click', closeModal);
}

function renderMeals() {
  const t = targets(mealDate);
  const tot = mealTotals(mealDate);
  const entries = mealsFor(mealDate);

  view.innerHTML = `
  <h1 style="margin-bottom:14px">Meals</h1>
  <div class="date-nav">
    <button class="btn" id="d-prev">‹</button>
    <b>${mealDate === dateKey() ? 'Today' : fmtDate(mealDate)}</b>
    <button class="btn" id="d-next">›</button>
  </div>

  <div class="card">
    <div class="totals-strip">
      ${totCell(r0(tot.kcal), t.calories, 'kcal')}
      ${totCell(r0(tot.protein), t.protein, 'protein')}
      ${totCell(r0(tot.carbs), t.carbs, 'carbs')}
      ${totCell(r0(tot.fat), t.fat, 'fat')}
      ${totCell(r0(tot.fibre), t.fibre, 'fibre', 'floor')}
      ${totCell(r0(tot.sodium), t.sodium, 'sodium')}
    </div>
  </div>

  ${(() => {
    const w = wellnessFor(mealDate);
    const water = waterTotalFor(mealDate);
    const fromFood = foodWaterFor(mealDate);
    const empty = w.sleep == null && w.sleepMins == null && w.steps == null;
    return `
  <div class="card">
    <div class="row between">
      <span class="small muted">💧 <b style="color:${water >= t.water ? 'var(--green)' : 'var(--text)'}">${fmtWater(water)}</b><span class="muted"> / ${fmtWater(t.water)}</span></span>
      <div class="row" style="gap:6px">
        <button class="btn small" id="mw-cup">+1 cup (${CUP_ML}ml)</button>
        <button class="btn small" id="mw-500">+500ml</button>
        <button class="btn small" id="mw-custom">+…</button>
      </div>
    </div>
    <div class="macro-bar" style="margin-top:6px">
      <div class="track"><div class="fill" style="width:${clamp((water / t.water) * 100, 0, 100)}%;background:var(--teal)"></div></div>
    </div>
    ${fromFood ? `<p class="small muted" style="margin:6px 0 0">${fmtWater(waterFor(mealDate))} logged + ${fmtWater(fromFood)} from drinks and soup</p>` : ''}
    <details ${empty && mealDate === dateKey() ? 'open' : ''}>
      <summary class="small" style="cursor:pointer;margin-top:10px;color:var(--accent);font-weight:600">🌅 Check-in — sleep &amp; steps${empty ? '' : ' <span class="muted">(saved ✓)</span>'}</summary>
      ${icuCreds() ? '<button class="btn small" id="mw-garmin" style="margin-top:10px">⌚ Fill from Garmin</button>' : ''}
      <p class="small" style="margin:10px 0 6px">😴 Sleep from the night of <b>${fmtDate(addDays(mealDate, -1))}</b> to the morning of <b>${fmtDate(mealDate)}</b>${mealDate === dateKey() ? ' — last night' : ''}:</p>
      <div class="grid2">
        <label class="field"><span>Sleep score</span><input id="mw-sleep" type="number" inputmode="numeric" min="0" max="100" value="${w.sleep ?? ''}" placeholder="78"></label>
        <label class="field"><span>Sleep time</span><input id="mw-time" value="${w.sleepMins != null ? fmtSleep(w.sleepMins) : ''}" placeholder="7:41 or 6.54"></label>
      </div>
      <p class="small" id="mw-time-echo" style="margin:-6px 0 8px;min-height:16px"></p>
      <p class="small" style="margin:0 0 6px">👟 Steps taken during the day of <b>${fmtDate(mealDate)}</b>:</p>
      <label class="field"><span>Steps</span><input id="mw-active" type="number" inputmode="numeric" value="${w.steps ?? ''}" placeholder="8500"></label>
      ${mealDate === dateKey() ? `<p class="small muted" style="margin:-2px 0 8px">${fmtDate(mealDate)} isn't over yet — the total your watch shows this morning is <b>${fmtDate(addDays(mealDate, -1))}</b>'s, so tap ‹ and enter it there.</p>` : ''}
      <p class="small" style="margin:0 0 6px">💤 Nap during the day of <b>${fmtDate(mealDate)}</b> <span class="muted">— optional</span>:</p>
      <label class="field"><span>Nap</span><input id="mw-nap" value="${w.napMins != null ? fmtNap(w.napMins) : ''}" placeholder="45 or 1:20"></label>
      <p class="small" id="mw-nap-echo" style="margin:-6px 0 8px;min-height:16px"></p>
      <button class="btn small block" id="mw-save">Save check-in</button>
    </details>
  </div>`;
  })()}

  ${(() => {
    const list = supplementList();
    // A guest with nothing set up gets one quiet line, not an empty card —
    // plenty of people take no supplements at all.
    if (!list.length) return `
  <div class="card">
    <div class="row between">
      <span class="small muted">💊 Supplements — tick off what you take each day</span>
      <button class="btn small" id="supp-edit">Set up</button>
    </div>
  </div>`;
    const taken = supplementsFor(mealDate);
    // Count only ids still on the list — a retired one (e.g. psyllium, dropped
    // for chia) stays in old logs but must not inflate today's tally.
    const n = taken.filter(id => list.some(s => s.id === id)).length;
    return `
  <div class="card">
    <div class="row between" style="margin-bottom:10px">
      <h2 style="margin:0">💊 Supplements</h2>
      <div class="row" style="gap:8px">
        <span class="small ${n === list.length ? '' : 'muted'}">${n}/${list.length}</span>
        ${state.owner ? '' : '<button class="btn ghost small" id="supp-edit">Edit</button>'}
      </div>
    </div>
    <div class="supp-grid">
      ${list.map(s => `
        <button class="btn small ${taken.includes(s.id) ? 'primary' : ''}" data-supp="${s.id}">
          ${taken.includes(s.id) ? '✓ ' : ''}${esc(s.label)}${s.note ? `<span class="supp-note">${esc(s.note)}</span>` : ''}
        </button>`).join('')}
    </div>
  </div>`;
  })()}

  <div class="card">
    <h2>Add food</h2>
    <button class="btn primary block" id="food-paste" style="margin-bottom:12px;padding:15px 16px;font-size:15px">📋 Paste from Claude</button>
    <div class="search-box">
      <input id="food-q" type="search" placeholder="Start typing… e.g. salmon, rice, yogurt" autocomplete="off">
    </div>
    <div id="food-results" class="search-results"></div>
    <div class="row" style="margin-top:10px">
      <input id="qa-name" placeholder="Quick add, e.g. lunch out" style="flex:2">
      <input id="qa-kcal" type="number" inputmode="numeric" placeholder="kcal" style="flex:1;min-width:70px;max-width:90px">
      <button class="btn small" id="qa-add">Add</button>
    </div>
    <div class="row" style="margin-top:8px">
      <button class="btn ghost small" id="food-manual">+ Enter manually</button>
    </div>
  </div>

  <div class="card">
    <h2>Logged (${entries.length})</h2>
    ${entries.length ? entries.map(m => `
      <div class="item" data-id="${m.id}" style="cursor:pointer">
        <div>
          <div class="title">${esc(m.name)}${m.servings && m.servings !== 1 ? ` <span class="badge">×${m.servings}</span>` : ''}</div>
          <div class="sub">${m.grams ? m.grams + 'g · ' : ''}P ${r0(m.protein)} · C ${r0(m.carbs)} · F ${r0(m.fat)}${m.fibre ? ` · Fb ${r0(m.fibre)}` : ''}${m.sodium ? ` · Na ${r0(m.sodium)}` : ''}</div>
        </div>
        <div class="val">${r0(m.kcal)} kcal</div>
      </div>`).join('')
    : '<p class="muted small">Nothing logged yet. Search above to add your first item.</p>'}
  </div>`;

  view.querySelector('#d-prev').addEventListener('click', () => { mealDate = addDays(mealDate, -1); render(); });
  view.querySelector('#d-next').addEventListener('click', () => { mealDate = addDays(mealDate, 1); render(); });
  view.querySelector('#food-manual').addEventListener('click', () => openFoodModal(null));
  view.querySelector('#food-paste').addEventListener('click', openPasteModal);

  // A cup is 300ml, the user's actual glass (raised from 250 on 8 Aug).
  view.querySelector('#mw-cup').addEventListener('click', () => { addWater(mealDate, CUP_ML); render(); toast(`💧 ${fmtWater(waterTotalFor(mealDate))}`); });
  view.querySelector('#mw-500').addEventListener('click', () => { addWater(mealDate, 500); render(); toast(`💧 ${fmtWater(waterTotalFor(mealDate))}`); });
  view.querySelector('#mw-custom').addEventListener('click', () => openWaterModal(mealDate));

  view.querySelector('#supp-edit')?.addEventListener('click', openSuppListModal);
  for (const b of view.querySelectorAll('[data-supp]')) {
    b.addEventListener('click', () => {
      const id = b.dataset.supp;
      const wasOn = supplementsFor(mealDate).includes(id);
      toggleSupplement(mealDate, id);
      if (SUPP_FOODS[id]) {
        if (wasOn) removeSuppFood(mealDate, id);
        // Already logged it by hand? Link that entry instead of adding a second.
        else if (id === 'chia' && hasOwnChia(mealDate)) reconcileChia(mealDate);
        else addSuppFood(mealDate, id);
      }
      render();
    });
  }
  // Echo what the typed sleep time was understood as. "6.54" reading back as
  // "6h 54m" is what stops the decimal-vs-minutes ambiguity costing three
  // weeks of wrong data again.
  const timeInput = view.querySelector('#mw-time');
  const timeEcho = view.querySelector('#mw-time-echo');
  const paintTimeEcho = () => {
    const v = timeInput.value.trim();
    if (!v) { timeEcho.textContent = ''; return; }
    const mins = parseSleepTime(v);
    timeEcho.innerHTML = mins == null
      ? '<span style="color:var(--orange)">Not understood — try 7:41, 7h41m, 6.54 or 7.5</span>'
      : `Reading this as <b>${fmtSleep(mins)}</b>`;
  };
  timeInput.addEventListener('input', paintTimeEcho);
  paintTimeEcho();

  const napInput = view.querySelector('#mw-nap');
  const napEcho = view.querySelector('#mw-nap-echo');
  const paintNapEcho = () => {
    const v = napInput.value.trim();
    if (!v) { napEcho.textContent = ''; return; }
    const mins = parseNapTime(v);
    napEcho.innerHTML = mins == null
      ? '<span style="color:var(--orange)">Not understood — try 45, 1:20 or 1h20</span>'
      : `Reading this as <b>${fmtNap(mins)}</b>`;
  };
  napInput.addEventListener('input', paintNapEcho);
  paintNapEcho();

  view.querySelector('#mw-garmin')?.addEventListener('click', () => garminPull(true));

  view.querySelector('#mw-save').addEventListener('click', () => {
    const sleep = view.querySelector('#mw-sleep').value;
    const time = view.querySelector('#mw-time').value.trim();
    const active = view.querySelector('#mw-active').value;
    const napRaw = napInput.value.trim();
    const mins = time === '' ? null : parseSleepTime(time);
    if (time !== '' && mins == null) { toast('Sleep time looks off — try 7:41 or 7.5'); return; }
    const napMins = napRaw === '' ? null : parseNapTime(napRaw);
    if (napRaw !== '' && napMins == null) { toast('Nap looks off — try 45 or 1:20'); return; }
    // Cleared fields delete the stored value, so bad entries can be removed.
    const w = { ...wellnessFor(mealDate) };
    if (sleep !== '') w.sleep = clamp(Number(sleep), 0, 100); else delete w.sleep;
    if (mins != null) w.sleepMins = mins; else delete w.sleepMins;
    if (active !== '') w.steps = Math.max(0, Number(active)); else delete w.steps;
    if (napMins != null) w.napMins = napMins; else delete w.napMins;
    state.wellness[mealDate] = w;
    save();
    render();
    toast('Check-in saved ☀️');
  });

  view.querySelector('#qa-add').addEventListener('click', () => {
    const kcal = Number(view.querySelector('#qa-kcal').value);
    if (!kcal || kcal <= 0) { toast('Enter calories'); return; }
    const name = view.querySelector('#qa-name').value.trim() || 'Quick add';
    (state.meals[mealDate] || (state.meals[mealDate] = [])).push({
      id: uid(), name, grams: null, per100: null, kcal, protein: 0, carbs: 0, fat: 0, fibre: 0, sodium: 0,
    });
    save();
    render();
    toast(`Added ${name} (${r0(kcal)} kcal)`);
  });

  for (const it of view.querySelectorAll('.item[data-id]')) {
    it.addEventListener('click', () => {
      const entry = mealsFor(mealDate).find(m => m.id === it.dataset.id);
      if (entry) openFoodModal(null, entry);
    });
  }

  // Live search: built-in basics match instantly on every keystroke;
  // online results (Open Food Facts) are debounced and appended below.
  const q = view.querySelector('#food-q');
  const box = view.querySelector('#food-results');
  let shown = [];
  let timer = null;
  let seq = 0;

  function paint(loading) {
    box.innerHTML = shown.map((f, i) => {
      const badge = f.saved ? '<span class="badge green">Saved</span>'
        : f.brand === 'Basic' ? '<span class="badge green">Basic</span>'
        : f.brand === 'My log' ? '<span class="badge">My log</span>'
        : esc(f.brand || 'Generic');
      // "My log" items carry whole-portion macros and no per-100g data.
      const macros = f.per100
        ? `per 100g: P ${f.per100.protein ?? '?'} C ${f.per100.carbs ?? '?'} F ${f.per100.fat ?? '?'}`
        : `per portion: P ${r0(f.protein)} C ${r0(f.carbs)} F ${r0(f.fat)}`;
      return `
      <div class="item" data-i="${i}">
        <div>
          <div class="title">${esc(f.name)}</div>
          <div class="sub">${badge} · ${macros}</div>
        </div>
        <div class="val">${r0(f.per100 ? f.per100.kcal : f.kcal)} kcal</div>
      </div>`;
    }).join('')
      + (loading ? '<div class="spinner"></div>' : '')
      + (!shown.length && !loading && q.value.trim()
        ? '<p class="muted small" style="padding:8px 0">No matches. Try a simpler name, or enter it manually.</p>' : '');
    for (const it of box.querySelectorAll('.item[data-i]')) {
      it.addEventListener('click', () => openFoodModal(shown[Number(it.dataset.i)]));
    }
  }

  // With an empty search box, offer one-tap re-logging of the most frequently
  // logged foods. ("Copy yesterday's meals" was removed 5 Oct 2026 at the
  // user's request — don't reinstate it.)
  function paintIdle() {
    const favs = frequentFoods();
    box.innerHTML =
      (favs.length
        ? '<p class="small muted" style="margin:10px 0 0">Frequent</p>' + favs.map((f, i) => `
          <div class="item" data-fav="${i}">
            <div>
              <div class="title">${esc(f.name)}</div>
              <div class="sub"><span class="badge">${f.count}×</span>${f.grams ? ` ${f.grams}g` : ''}</div>
            </div>
            <div class="val">${r0(f.kcal)} kcal</div>
          </div>`).join('') : '');
    for (const it of box.querySelectorAll('[data-fav]')) {
      it.addEventListener('click', () => {
        const f = favs[Number(it.dataset.fav)];
        openFoodModal({
          name: f.name, per100: f.per100, grams: f.grams,
          kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat,
          fibre: f.fibre, sodium: f.sodium, water: f.water,
          serving: f.grams ? `${f.grams} g` : '',
          saved: true, edited: f.edited,
        });
      });
    }
  }
  paintIdle();

  q.addEventListener('input', () => {
    const query = q.value.trim();
    clearTimeout(timer);
    const my = ++seq;
    if (!query) { shown = []; paintIdle(); return; }
    shown = localFoodMatches(query);
    const goOnline = query.length >= 3;
    paint(goOnline);
    if (goOnline) {
      timer = setTimeout(async () => {
        try {
          const remote = await searchFood(query);
          if (my !== seq) return; // a newer keystroke superseded this request
          shown = [...localFoodMatches(query), ...remote.slice(0, 10).map(withFoodEdit)];
          paint(false);
        } catch {
          if (my === seq) paint(false);
        }
      }, 450);
    }
  });
}

// Foods from the user's own logged history that match the query — their
// personal saved foods, surfaced above the built-in databases so anything
// they've eaten before is one tap away. Newest-logged first.
function searchLoggedFoods(query, limit = 6) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  return loggedFoods()
    .filter(f => { const n = f.name.toLowerCase(); return tokens.every(t => n.includes(t)); })
    .sort((a, b) => b.lastDate.localeCompare(a.lastDate))
    .slice(0, limit)
    .map(f => ({ ...f, saved: true }));
}

// Local (offline) matches. The user's own logged foods lead (recency-ranked)
// so nothing they've eaten is ever lost — but for any food that also lives in
// a built-in database, the DATABASE entry is substituted in that same slot.
// The databases are the source of truth for current data (e.g. the water
// values added 24 Jul); a logged snapshot predating that would otherwise
// re-log the food with stale/zero water. Built-ins not already shown follow.
function localFoodMatches(query) {
  const builtin = searchCommonFoods(query);
  const dbByName = new Map(builtin.map(f => [f.name.toLowerCase(), f]));
  const out = [];
  const used = new Set();
  for (const s of searchLoggedFoods(query)) {
    const k = s.name.toLowerCase();
    out.push(dbByName.get(k) || s); // prefer the DB entry, keep the saved slot
    used.add(k);
  }
  for (const b of builtin) if (!used.has(b.name.toLowerCase())) out.push(b);
  return out.map(withFoodEdit); // figures changed from search outrank both
}

// dir 'cap': exceeding the target is bad (red). dir 'floor': reaching it is
// the goal (green when met) — fibre is a floor, everything else a cap.
function totCell(val, max, label, dir = 'cap') {
  const color = dir === 'floor'
    ? (val >= max ? 'var(--green)' : 'var(--text)')
    : (val > max ? 'var(--red)' : 'var(--text)');
  return `<div><div class="tval" style="color:${color}">${val}</div><div class="tlabel">/ ${max} ${label}</div></div>`;
}

// Parse pasted "name | kcal | protein | carbs | fat | fibre | sodium | water"
// lines (one item per line). Tolerates markdown tables: leading/trailing
// pipes, separator rows, and a header row are skipped. Water is an optional
// trailing column, so older 7-column pastes still work unchanged.
function parsePasteLines(text) {
  const items = [], bad = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    if (/^[|\s:—-]+$/.test(line)) continue; // markdown table separator row
    line = line.replace(/^\|/, '').replace(/\|+$/, '');
    const cells = line.split('|').map(c => c.trim());
    const name = cells[0];
    const nums = cells.slice(1, 8).map(c => parseFloat(String(c).replace(/[^\d.-]/g, '')));
    if (!name || cells.length < 2 || !Number.isFinite(nums[0])) {
      if (/kcal|calorie/i.test(line)) continue; // header row
      bad.push(raw.trim());
      continue;
    }
    const v = i => (Number.isFinite(nums[i]) ? nums[i] : 0);
    items.push({ name, kcal: v(0), protein: v(1), carbs: v(2), fat: v(3), fibre: v(4), sodium: v(5), water: v(6) });
  }
  return { items, bad };
}

function openPasteModal() {
  const m = openModal(`
    <h2>Paste from Claude</h2>
    <p class="small muted" style="margin-bottom:10px">One item per line:<br><code>name | kcal | protein | carbs | fat | fibre | sodium | water</code><br>Markdown tables paste fine too. Fibre/sodium/water optional — water in ml, for drinks and soup.</p>
    <textarea id="paste-in" rows="14" style="min-height:38vh" placeholder="Chicken katsu curry | 850 | 32 | 105 | 33 | 5 | 1600 | 0"></textarea>
    <div id="paste-preview" class="small muted" style="margin:10px 0;min-height:18px"></div>
    <button class="btn primary block" id="paste-add" disabled>Add to log</button>
  `);
  const input = m.querySelector('#paste-in');
  const preview = m.querySelector('#paste-preview');
  const addBtn = m.querySelector('#paste-add');
  let parsed = { items: [], bad: [] };

  input.addEventListener('input', () => {
    parsed = parsePasteLines(input.value);
    const kcal = parsed.items.reduce((s, x) => s + x.kcal, 0);
    preview.innerHTML =
      (parsed.items.length
        ? `<b>${parsed.items.length}</b> item${parsed.items.length === 1 ? '' : 's'} · ${r0(kcal)} kcal — ` +
          parsed.items.map(x => esc(x.name)).join(', ')
        : 'Nothing parsed yet.')
      + (parsed.bad.length ? `<br><span style="color:var(--orange)">Skipped ${parsed.bad.length} unreadable line${parsed.bad.length === 1 ? '' : 's'}</span>` : '');
    addBtn.disabled = !parsed.items.length;
  });

  addBtn.addEventListener('click', () => {
    const list = state.meals[mealDate] || (state.meals[mealDate] = []);
    for (const x of parsed.items) {
      list.push({ id: uid(), grams: null, per100: null, ...x });
    }
    reconcileChia(mealDate);
    save();
    closeModal();
    render();
    toast(`Added ${parsed.items.length} item${parsed.items.length === 1 ? '' : 's'}`);
  });
}

// A food whose name states its own weight — "Chicken kebab, grilled, 180g",
// "Milo peng, large (~450ml)", "70g boiled minced pork" — is a weighed food
// too (14 Nov 2026, the owner's clarification of "adjust the weights to
// 100g"): that weight goes in the Amount box and the macros follow it. Only
// when the name holds exactly one weight and it's the whole food's: "20g jam"
// or "80g salmon" in a longer name is one ingredient, so scaling the whole
// food by it would be wrong. "15g protein" is a nutrient, and "(15g each)"
// is per piece of several.
const WEIGHT_RE = /(\d+(?:\.\d+)?)\s*(g|ml)\b(?!\s*(?:protein|carbs?|fat|fibre|fiber|sugar|sodium))/gi;
const WHOLE_FOOD_AFTER = /^\s*(?:$|[),./]|(?:bottle|can|cup|cube|serving|portion|pack|packet|tub|box|bowl|bar|piece|slice|scoop|glass)\b)/i;
function weightInName(name) {
  const t = String(name || '');
  if (/\beach\b(?!-)/i.test(t)) return null;
  const hits = [...t.matchAll(WEIGHT_RE)];
  if (hits.length !== 1) return null;
  const h = hits[0];
  const atStart = /^\s*~?$/.test(t.slice(0, h.index));
  if (!atStart && !WHOLE_FOOD_AFTER.test(t.slice(h.index + h[0].length))) return null;
  const n = Number(h[1]);
  return n >= 5 && n <= 2000 ? n : null;
}

// Add (from search result or manual) or edit an existing entry.
function openFoodModal(result, existing = null) {
  let per100 = existing?.per100 || result?.per100 || null;
  // A weight in the name stands in for per-100 g data: worked out here from
  // one serving's figures, kept on the entry when it's saved.
  const named = per100 ? null : weightInName(existing?.name ?? result?.name);
  if (named) {
    const n = existing?.servings || 1;
    const oneOf = f => (existing ? (existing.per1?.[f] ?? (existing[f] != null ? existing[f] / n : null)) : result?.[f]);
    per100 = {};
    for (const f of ['kcal', 'protein', 'carbs', 'fat', 'fibre', 'sodium', 'water']) {
      const v = oneOf(f);
      per100[f] = v == null || v === '' ? null : Math.round((Number(v) * 10000) / named) / 100;
    }
  }
  // Without per-100g data (My log / manual favourites) grams are unknown —
  // leave Amount blank rather than implying the portion weighs 100g.
  // An existing entry stores TOTAL grams; the field shows one serving's worth.
  const grams = existing?.grams != null
    ? r1(existing.grams / (existing.servings || 1))
    : named || (result ? (per100 ? (result.grams ?? parseServingGrams(result.serving) ?? 100) : result.grams ?? '') : '');
  const scaled = f => per100 && per100[f] != null && grams ? r1((per100[f] * grams) / 100) : '';
  // Favourite templates without per100 (manual entries) carry macros directly.
  const direct = f => (per100 ? scaled(f) : result?.[f] ?? '');
  // The macro fields always hold ONE serving. Servings is a separate
  // multiplier applied only when saving, so picking 2× never overwrites the
  // food's own per-serving figures (they stay editable and correct).
  // Older entries have no per1/servings — treat their totals as one serving.
  const per1 = existing?.per1 || null;
  const servings0 = existing?.servings ?? 1;
  const one = f => (per1 ? per1[f] : existing?.[f]) ?? direct(f);
  const init = {
    name: existing?.name ?? result?.name ?? '',
    kcal: one('kcal'),
    protein: one('protein'),
    carbs: one('carbs'),
    fat: one('fat'),
    fibre: one('fibre'),
    sodium: one('sodium'),
    water: one('water'),
  };

  const m = openModal(`
    <h2>${existing ? 'Edit food' : 'Add food'}</h2>
    <label class="field"><span>Name</span><input id="f-name" value="${esc(init.name)}"></label>
    <label class="field"><span>Amount per serving (g or ml) ${per100 ? '— macros update automatically' : ''}</span>
      <input id="f-grams" type="number" inputmode="decimal" value="${grams}"></label>
    <div class="row" style="gap:6px;margin:0 0 6px;align-items:center;flex-wrap:wrap">
      <span class="small muted">Servings</span>
      <button type="button" class="btn small" data-serv="0.5">½</button>
      <button type="button" class="btn small" data-serv="1">1</button>
      <button type="button" class="btn small" data-serv="2">2</button>
      <button type="button" class="btn small" data-serv="3">3</button>
      <input id="f-serv" type="number" inputmode="decimal" step="0.5" min="0" value="${servings0}" style="width:70px">
    </div>
    <p class="small muted" id="f-total" style="margin:0 0 10px"></p>
    <div class="grid2">
      <label class="field"><span>Calories (kcal)</span><input id="f-kcal" type="number" inputmode="decimal" value="${init.kcal}"></label>
      <label class="field"><span>Protein (g)</span><input id="f-protein" type="number" inputmode="decimal" value="${init.protein}"></label>
      <label class="field"><span>Carbs (g)</span><input id="f-carbs" type="number" inputmode="decimal" value="${init.carbs}"></label>
      <label class="field"><span>Fat (g)</span><input id="f-fat" type="number" inputmode="decimal" value="${init.fat}"></label>
      <label class="field"><span>Fibre (g)</span><input id="f-fibre" type="number" inputmode="decimal" value="${init.fibre}"></label>
      <label class="field"><span>Sodium (mg)</span><input id="f-sodium" type="number" inputmode="decimal" value="${init.sodium}"></label>
      <label class="field"><span>Water (ml)</span><input id="f-water" type="number" inputmode="decimal" value="${init.water}"></label>
    </div>
    <p class="small muted" style="margin:-4px 0 10px">Figures above are for <b>one serving</b> — changing servings won't alter them. Water counts drinks and soup broth toward your water target; leave blank for solid food.</p>
    ${existing ? '<p class="small muted" style="margin:-6px 0 10px">Changes here are for <b>this entry only</b>. To change the food for good, do it from the search box.</p>'
      : result ? '<p class="small muted" style="margin:-6px 0 10px">Changes here <b>stick</b>: this food keeps your figures from now on. Just this once? Add it, then tap it in the day\'s log.</p>' : ''}
    <div class="row" style="margin-top:6px">
      <button class="btn primary block" id="f-save">${existing ? 'Save changes' : 'Add to log'}</button>
    </div>
    ${existing ? '<button class="btn danger block" id="f-del" style="margin-top:8px">Delete entry</button>' : ''}
    ${!existing && result?.saved ? `<button class="btn ghost block" id="f-forget" style="margin-top:8px">Forget this saved food</button>
    <p class="small muted center" style="margin:4px 0 0">Stops suggesting it in Saved and Frequent. Days you've logged keep it, and logging it again brings it back.</p>` : ''}
    ${!existing && result?.edited ? '<button class="btn ghost block" id="f-unedit" style="margin-top:8px">Restore original figures</button>' : ''}
  `);

  const $f = id => m.querySelector('#' + id);
  $f('f-unedit')?.addEventListener('click', () => {
    clearFoodEdit(result.name);
    closeModal();
    render();
    toast(`Original figures back for "${result.name}"`);
  });
  $f('f-forget')?.addEventListener('click', () => {
    forgetFood(result.name);
    closeModal();
    render();
    toast(`Forgot "${result.name}"`);
  });
  if (per100) {
    $f('f-grams').addEventListener('input', () => {
      const g = Number($f('f-grams').value) || 0;
      for (const f of ['kcal', 'protein', 'carbs', 'fat', 'fibre', 'sodium', 'water']) {
        if (per100[f] != null) $f('f-' + f).value = r1((per100[f] * g) / 100);
      }
    });
  }

  // Servings SETS a count (it never multiplies the fields above). The total
  // that gets logged is per-serving × servings, previewed live so the two
  // numbers can't be confused.
  const MACROS = ['kcal', 'protein', 'carbs', 'fat', 'fibre', 'sodium', 'water'];
  const servingsNow = () => {
    const n = Number($f('f-serv').value);
    return Number.isFinite(n) && n > 0 ? n : 1;
  };
  const paintTotal = () => {
    const n = servingsNow();
    if (n === 1) { $f('f-total').textContent = ''; return; }
    const t = f => r1((Number($f('f-' + f).value) || 0) * n);
    $f('f-total').innerHTML =
      `Logging <b>${n} servings</b> — total <b>${r0(t('kcal'))} kcal</b> · P ${t('protein')} · C ${t('carbs')} · F ${t('fat')}`;
  };
  for (const b of m.querySelectorAll('[data-serv]')) {
    b.addEventListener('click', () => { $f('f-serv').value = b.dataset.serv; paintTotal(); });
  }
  $f('f-serv').addEventListener('input', paintTotal);
  for (const f of MACROS) $f('f-' + f).addEventListener('input', paintTotal);
  paintTotal();

  $f('f-save').addEventListener('click', () => {
    const name = $f('f-name').value.trim();
    if (!name) { toast('Name is required'); return; }
    // Store the per-serving figures (per1) plus the count, and the totals the
    // rest of the app sums. Keeping per1 means re-opening this entry shows the
    // original serving again rather than the multiplied-up numbers.
    const n = servingsNow();
    const gramsOne = Number($f('f-grams').value) || null;
    const per1Out = {};
    for (const f of MACROS) per1Out[f] = Number($f('f-' + f).value) || 0;
    // Figures typed over by hand, not read from the food or rescaled by the
    // Amount box. In the day's log they're for this entry alone; from search
    // they're the food's from now on (a new name is just a new food). Either
    // way the entry keeps the food's own figures as `base`, for search.
    const gramsMoved = per100 && (gramsOne || 0) !== (Number(grams) || 0);
    const was = f => (gramsMoved && per100[f] != null ? r1((per100[f] * (gramsOne || 0)) / 100) : Number(init[f]) || 0);
    const typed = MACROS.filter(f => per1Out[f] !== was(f));
    const fromSearch = !existing && result && name.toLowerCase() === result.name.toLowerCase();
    const permanent = fromSearch && typed.length > 0 && (!per100 || gramsOne != null);
    let per100Out = per100;
    if (permanent && per100) {
      per100Out = { ...per100 };
      for (const f of typed) per100Out[f] = Math.round((per1Out[f] * 10000) / gramsOne) / 100;
      setFoodEdit(name, { per100: per100Out });
    } else if (permanent) {
      setFoodEdit(name, { one: per1Out });
    }
    const entry = {
      id: existing?.id || uid(),
      name,
      grams: gramsOne == null ? null : r1(gramsOne * n),
      per100: per100Out,
      per1: per1Out,
      servings: n,
    };
    for (const f of MACROS) entry[f] = r1(per1Out[f] * n);
    if (existing?.base) entry.base = existing.base;
    else if (typed.length && (existing || fromSearch)) {
      entry.base = Object.fromEntries(MACROS.map(f => [f, Number(init[f]) || 0]));
    }
    const list = state.meals[mealDate] || (state.meals[mealDate] = []);
    if (existing) {
      const i = list.findIndex(x => x.id === existing.id);
      if (i >= 0) list[i] = entry;
    } else {
      list.push(entry);
    }
    // Logged chia by hand? It replaces any checklist copy and ticks the box —
    // so logging it either way counts it once. Also re-links an edited entry,
    // since rebuilding it above drops the link.
    reconcileChia(mealDate);
    save();
    closeModal();
    render();
    toast(existing ? 'Updated' : permanent ? `Added — "${name}" keeps these figures` : `Added ${name}`);
  });

  $f('f-del')?.addEventListener('click', () => {
    state.meals[mealDate] = mealsFor(mealDate).filter(x => x.id !== existing.id);
    save();
    closeModal();
    render();
    toast('Deleted');
  });
}

// ---------- train ----------

function renderTrain() {
  view.innerHTML = `
  <h1 style="margin-bottom:14px">Train</h1>
  ${garminBanner()}
  <div class="subtabs">
    <button id="st-plan" class="${trainSub === 'plan' ? 'active' : ''}">📅 Plan</button>
    <button id="st-runs" class="${trainSub === 'runs' ? 'active' : ''}">🏃 Runs</button>
    <button id="st-gym" class="${trainSub === 'gym' ? 'active' : ''}">🏋️ Gym</button>
    <button id="st-other" class="${trainSub === 'other' ? 'active' : ''}">🥾 Other</button>
  </div>
  <div id="train-body"></div>`;

  view.querySelector('#st-plan').addEventListener('click', () => { trainSub = 'plan'; render(); });
  view.querySelector('#st-runs').addEventListener('click', () => { trainSub = 'runs'; render(); });
  view.querySelector('#st-gym').addEventListener('click', () => { trainSub = 'gym'; render(); });
  view.querySelector('#st-other').addEventListener('click', () => { trainSub = 'other'; render(); });
  view.querySelector('#gw-review')?.addEventListener('click', openGarminReview);

  if (trainSub === 'plan') renderPlan();
  else if (trainSub === 'runs') renderRuns();
  else if (trainSub === 'other') renderOther();
  else renderGym();
}

// Anything else that burned energy — a hike, a swim, a game — logged by its
// active calories alone, with no distance to track. Counts in the day's burn
// like a run or a gym session. Walks and hikes are already in the day's step
// count, so their own steps (optional) are taken back out of it.
const STEPS_HINT = 'Walk or hike? Add its steps from your watch, or they count twice: once in your daily steps and again here.';

// The same fields serve the page and the edit sheet, which are on screen
// together — so each gets its own id prefix (p).
function activityFields(p, a = {}) {
  const names = [...new Set((state.activities || []).map(x => x.name))];
  return `
    <label class="field"><span>Date</span><input id="${p}-date" type="date" value="${a.date || dateKey()}"></label>
    <label class="field"><span>What was it?</span>
      <input id="${p}-name" list="${p}-names" placeholder="Hike" value="${esc(a.name || '')}"></label>
    <datalist id="${p}-names">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <label class="field"><span>Active calories</span>
      <input id="${p}-kcal" type="number" inputmode="numeric" placeholder="off your watch" value="${a.kcal ?? ''}"></label>
    <p class="small muted" style="margin:-6px 0 10px">${ACTIVE_KCAL_HINT}</p>
    <label class="field"><span>Steps during it (optional)</span>
      <input id="${p}-steps" type="number" inputmode="numeric" placeholder="walks and hikes only" value="${a.steps ?? ''}"></label>
    <p class="small muted" style="margin:-6px 0 10px">${STEPS_HINT}</p>`;
}

// Reads the form; null (after saying why) when it can't be saved.
function readActivity(root, p, id) {
  const kcalRaw = root.querySelector(`#${p}-kcal`).value;
  if (kcalRaw === '' || !(Number(kcalRaw) >= 0)) { toast('Enter the active calories'); return null; }
  const a = {
    id,
    date: root.querySelector(`#${p}-date`).value || dateKey(),
    name: root.querySelector(`#${p}-name`).value.trim() || 'Activity',
    kcal: Math.round(Number(kcalRaw)),
  };
  const steps = root.querySelector(`#${p}-steps`).value;
  if (steps !== '' && Number(steps) > 0) a.steps = Math.round(Number(steps));
  return a;
}

function renderOther() {
  const body = view.querySelector('#train-body');
  const list = [...(state.activities || [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
  body.innerHTML = `
  <div class="card">
    <h2>Log an activity</h2>
    <p class="small muted" style="margin:-4px 0 10px">For exercise with no distance to track: a hike, a swim, a game. It counts in the day's burn like a run.</p>
    ${activityFields('a')}
    <button class="btn primary block" id="a-save">Log it</button>
  </div>
  <div class="card">
    <h2>History</h2>
    ${list.length ? list.map(a => `
      <div class="item" data-act="${a.id}" style="cursor:pointer">
        <div style="flex:1">
          <div class="title">${esc(a.name)} <span class="muted small">· ${r0(a.kcal)} active kcal</span></div>
          <div class="sub">${fmtDate(a.date)}${a.steps ? ` · ${a.steps.toLocaleString()} steps` : ''}</div>
        </div>
        <button class="btn danger" data-del="${a.id}">✕</button>
      </div>`).join('') + '<p class="small muted" style="margin:8px 0 0">Tap one to edit it.</p>'
    : '<p class="muted small">Nothing logged yet.</p>'}
  </div>`;

  body.querySelector('#a-save').addEventListener('click', () => {
    const a = readActivity(body, 'a', uid());
    if (!a) return;
    if (!state.activities) state.activities = [];
    state.activities.push(a);
    save();
    render();
    toast(`${a.name} logged 💪`);
  });
  for (const it of body.querySelectorAll('[data-act]')) {
    it.addEventListener('click', () => openActivityModal(state.activities.find(a => a.id === it.dataset.act)));
  }
  for (const b of body.querySelectorAll('[data-del]')) {
    b.addEventListener('click', e => {
      e.stopPropagation(); // the row behind it opens the editor
      state.activities = state.activities.filter(a => a.id !== b.dataset.del);
      save(); render();
    });
  }
}

function openActivityModal(a) {
  if (!a) return;
  const m = openModal(`
    <h2>Edit activity</h2>
    ${activityFields('ae', a)}
    <button class="btn primary block" id="ae-save">Save changes</button>
    <button class="btn danger block" id="ae-del" style="margin-top:8px">Delete activity</button>`);
  m.querySelector('#ae-save').addEventListener('click', () => {
    const entry = readActivity(m, 'ae', a.id);
    if (!entry) return;
    const i = state.activities.findIndex(x => x.id === a.id);
    if (i >= 0) state.activities[i] = entry;
    save();
    closeModal();
    render();
    toast('Activity updated');
  });
  m.querySelector('#ae-del').addEventListener('click', () => {
    state.activities = state.activities.filter(x => x.id !== a.id);
    save();
    closeModal();
    render();
    toast('Activity deleted');
  });
}

// Weekly training plan: 7 days x 3 slots. Deliberately a grid of taps rather
// than a form — the week varies, so re-planning has to be as cheap as
// planning. Status comes from what was logged, so nothing needs ticking off.
let planWeekOffset = 0;

function renderPlan() {
  const body = view.querySelector('#train-body');
  const base = parseKey(dateKey());
  base.setDate(base.getDate() + planWeekOffset * 7);
  const week = weekKeys(base);
  const today = dateKey();
  const counts = planCounts(week);
  const warnings = planWarnings(week);
  // While the race plan runs, the week's target is what that week of the plan
  // asks for (2 gym, 3–4 runs, nothing in an off week) rather than the
  // standing 3 + 3.
  const hm = hmActive() ? hmWeekOf(week[0], activePlan().weeks) : null;
  const target = hm ? hmTargets(hm) : { gym: 3, run: 3 };

  const label = planWeekOffset === 0 ? 'This week'
    : planWeekOffset === 1 ? 'Next week'
      : planWeekOffset === -1 ? 'Last week'
        : `${fmtDate(week[0], { weekday: false })} – ${fmtDate(week[6], { weekday: false })}`;

  const cell = (k, slot) => {
    const kind = planKind(planFor(k)[slot]);
    const st = planSlotStatus(k, slot);
    const bg = !kind ? 'transparent'
      : st === 'done' ? 'rgba(61,220,151,.16)'
        : st === 'missed' ? 'rgba(255,176,84,.16)'
          : kind.group === 'gym' ? 'rgba(122,162,255,.16)' : 'rgba(94,208,192,.16)';
    const col = !kind ? 'var(--muted)'
      : st === 'done' ? 'var(--green)' : st === 'missed' ? 'var(--orange)' : 'var(--text)';
    return `<button class="plan-cell" data-plan="${k}|${slot}"
      style="background:${bg};color:${col}" aria-label="${fmtDate(k)} ${slot}">
      ${kind ? kind.short : '·'}${st === 'done' ? ' ✓' : st === 'missed' ? ' !' : ''}</button>`;
  };

  body.innerHTML = `
  <div class="card">
    <div class="row between">
      <button class="btn small" id="pw-prev">‹</button>
      <div style="text-align:center"><b>${label}</b><div class="small muted">${fmtDate(week[0], { weekday: false })} – ${fmtDate(week[6], { weekday: false })}</div></div>
      <button class="btn small" id="pw-next">›</button>
    </div>

    <div style="margin:14px 0 4px;display:grid;grid-template-columns:46px 1fr 1fr 1fr;gap:5px;align-items:center">
      <span></span>
      ${PLAN_SLOTS.map(s => `<span class="small muted" style="text-align:center">${s.label}</span>`).join('')}
      ${week.map(k => `
        <span class="small ${k === today ? '' : 'muted'}" style="${k === today ? 'font-weight:700;color:var(--accent)' : ''}">${fmtDate(k).slice(0, 3)}</span>
        ${isBlocked(k)
    ? `<button class="plan-cell" data-blocked="${k}" style="grid-column:span 3;color:var(--muted);background:repeating-linear-gradient(-45deg,transparent 0 6px,rgba(140,150,170,.14) 6px 12px)" aria-label="${fmtDate(k)}: can't train">⛔ Can't train</button>`
    : PLAN_SLOTS.map(s => cell(k, s.id)).join('')}
      `).join('')}
    </div>

    ${hm && !target.gym && !target.run ? `<p class="small muted" style="margin:12px 0 0">Off week in the race plan — nothing to hit.</p>` : `
    <div class="row between" style="margin-top:12px">
      <span class="small ${counts.gym === target.gym ? '' : 'muted'} ${target.gym || counts.gym ? '' : 'hidden'}">🏋️ <b style="color:${counts.gym === target.gym ? 'var(--green)' : 'var(--text)'}">${counts.gym}</b>/${target.gym} gym</span>
      <span class="small ${counts.run === target.run ? '' : 'muted'}">🏃 <b style="color:${counts.run === target.run ? 'var(--green)' : 'var(--text)'}">${counts.run}</b>/${target.run} runs</span>
    </div>${hm ? hmKmLine(hm, week, today) : ''}`}
    ${warnings.length ? `<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line)">
      ${warnings.map(w => `<p class="small" style="color:var(--orange);margin:0 0 6px">⚠️ ${w}</p>`).join('')}
    </div>` : counts.gym || counts.run ? '<p class="small" style="color:var(--green);margin:10px 0 0">✓ Nothing clashes.</p>' : ''}
    <p class="small muted" style="margin:10px 0 0">Tap any slot to set or change it. ✓ means it was logged, <b>!</b> means the day passed without it — tap to move it. A day you can't train at all: tap any of its slots, then <b>Block this day</b>.</p>
  </div>
  ${today > activePlan().race ? '' : hmActive() ? hmPlanCard(hm, week, today) : hmOfferCard()}
  ${treadmillCard()}`;

  body.querySelector('#hm-start')?.addEventListener('click', () => {
    startHmPlan();
    render();
    toast('Plan added to your planner from today 🏁');
  });
  const planFile = body.querySelector('#hm-file');
  body.querySelector('#hm-load')?.addEventListener('click', () => planFile.click());
  planFile?.addEventListener('change', async () => {
    const f = planFile.files[0];
    if (!f) return;
    try {
      loadPlanFile(await f.text());
      render();
      toast('Plan added to your planner from today 🏁');
    } catch {
      toast("That isn't a plan file");
    }
    planFile.value = '';
  });
  body.querySelector('#hm-stop')?.addEventListener('click', () => {
    const m = openModal(`
      <h2>Stop using the plan?</h2>
      <p class="small muted" style="margin-bottom:14px">This removes the plan's upcoming sessions from your planner — only ones still exactly where the plan put them. Anything you moved, added or already logged stays.</p>
      <button class="btn danger block" id="hs-yes">Stop using it</button>
      <button class="btn block" id="hs-no" style="margin-top:8px">Keep it</button>`);
    m.querySelector('#hs-yes').addEventListener('click', () => { stopHmPlan(); closeModal(); render(); toast('Plan removed'); });
    m.querySelector('#hs-no').addEventListener('click', closeModal);
  });
  wireTreadmill(body);
  body.querySelector('#pw-prev').addEventListener('click', () => { planWeekOffset--; render(); });
  body.querySelector('#pw-next').addEventListener('click', () => { planWeekOffset++; render(); });
  for (const b of body.querySelectorAll('[data-plan]')) {
    b.addEventListener('click', () => {
      const [k, slot] = b.dataset.plan.split('|');
      openPlanModal(k, slot);
    });
  }
  for (const b of body.querySelectorAll('[data-blocked]')) {
    b.addEventListener('click', () => {
      const k = b.dataset.blocked;
      const m = openModal(`
        <h2>${fmtDate(k)}</h2>
        <p class="small muted" style="margin-bottom:14px">Blocked: no training possible this day.</p>
        <button class="btn primary block" id="ub-yes">Unblock this day</button>
        <button class="btn block" id="ub-no" style="margin-top:8px">Keep it blocked</button>`);
      m.querySelector('#ub-yes').addEventListener('click', () => { unblockDay(k); closeModal(); render(); toast(`${fmtDate(k)} is open again`); });
      m.querySelector('#ub-no').addEventListener('click', closeModal);
    });
  }
}

// How far behind the plan the week's running is right now. Only sessions whose
// day has passed count as owed, plus today's once today's run is in, so a
// morning look doesn't call a run still to come a shortfall. Sessions count
// where they're planned; every logged run counts, planned or not.
function hmKmLine(hm, week, today) {
  let planned = 0, logged = 0;
  for (const k of week) {
    if (k > today) break;
    logged += runsOn(k).reduce((t, r) => t + (r.km || 0), 0);
    for (const s of PLAN_SLOTS) {
      if (k < today || planSlotStatus(k, s.id) === 'done') planned += hmSessionKm(hmTextFor(k, s.id) || '') || 0;
    }
  }
  if (!planned && !logged) return '';
  const short = r1(planned - logged);
  const whole = hm.sessions.reduce((t, s) => t + (s.dropped ? 0 : hmSessionKm(s.text) || 0), 0);
  const word = short > 0 ? `${short} km short` : short < 0 ? `${-short} km ahead` : 'On track';
  return `
    <p class="small" style="margin:8px 0 0">📏 <b style="color:${short > 0 ? 'var(--orange)' : 'var(--green)'}">${word}</b>
      <span class="muted">— ${r1(logged)} logged, ${r1(planned)} planned${week[6] < today ? '' : ' so far'} · ${r1(whole)} for the week</span></p>`;
}

// A guest's offer of the plan: a copy of the owner's, switched on by choice
// (24 Oct 2026, the owner's call) — a friend who doesn't run never has 95
// sessions dropped into their planner. Says plainly whose fitness and
// schedule it was built around.
function hmOfferCard() {
  return `
  <div class="card">
    <h2 style="margin:0 0 6px">🏁 Half marathon plan available</h2>
    <p class="small" style="margin:0 0 8px">A 23-week plan for a half marathon on <b>Sun 21 Mar 2027</b>, aiming for sub-1:50. Switching it on fills your planner from today, writes out each session, and adds the race paces and a treadmill chart.</p>
    <p class="small muted" style="margin:0 0 12px">It's a copy of the app owner's plan: the paces come from their fitness, and the three light weeks (4–24 Jan) from their schedule — adjust if those don't fit you.</p>
    <button class="btn primary block" id="hm-start">Use this plan</button>
    ${planFileButton}
  </div>`;
}

// For a friend sent a plan of their own (see loadPlanFile in store.js). Never
// on the owner's phone, whose plan is the one built into the app.
const planFileButton = `
  <button class="btn ghost small block" id="hm-load" style="margin-top:8px">Sent a plan file? Load it</button>
  <input id="hm-file" type="file" accept=".txt,.json,text/plain,application/json" class="hidden">`;

// The race plan written out for the week on screen, the way it's actually
// PLANNED: each session sits on the day and slot the user put it (matched by
// kind, as on Home — 24 Oct 2026, they rearrange around NS and the panel
// still showed the plan's original days). Sessions of the week not placed
// anywhere are listed separately, so nothing silently drops off.
function hmPlanCard(hm, week, today) {
  const plan = activePlan();
  const toGo = daysBetween(today, plan.race);
  const header = `
    <div class="row between" style="margin-bottom:2px">
      <h2 style="margin:0">🏁 ${esc(plan.title)}</h2>
      <span class="small muted">${toGo === 0 ? 'Race day!' : `${toGo} day${toGo === 1 ? '' : 's'} to go`}</span>
    </div>
    <p class="small muted" style="margin:0 0 8px">${esc(plan.goal)}</p>`;
  const reference = `
    <details style="margin-top:10px">
      <summary class="small" style="cursor:pointer;color:var(--accent);font-weight:600">Paces &amp; rules</summary>
      <div style="margin-top:8px">
        ${plan.paces.map(p => `<div class="row between small" style="padding:3px 0"><span class="muted">${esc(p.zone)}</span><b>${p.fast === p.slow ? p.fast : `${p.fast}–${p.slow}`}${p.note ? ` <span class="muted" style="font-weight:400">(${esc(p.note)})</span>` : ''}</b></div>`).join('')}
        ${plan.rules.map(r => `<p class="small" style="margin:8px 0 0">• ${esc(r)}</p>`).join('')}
      </div>
    </details>`;
  const stopLink = state.owner ? '' : `<button class="btn ghost small block" id="hm-stop" style="margin-top:8px">Stop using this plan</button>${planFileButton}`;
  if (!hm) {
    return `<div class="card">${header}<p class="small muted">${week[0] < plan.weeks[0].mon ? `The plan starts ${fmtDate(plan.weeks[0].mon)}.` : 'Outside the plan.'}</p>${reference}${stopLink}</div>`;
  }
  const dayName = d => fmtDate(d).slice(0, 3);
  const icon = kind => (kind.startsWith('run') ? '🏃' : '🏋️');
  // What's in the planner this week, in day-and-slot order.
  const planned = [];
  for (const k of week) {
    for (const s of PLAN_SLOTS) {
      const kind = planFor(k)[s.id];
      if (kind) planned.push({ k, kind, text: hmTextFor(k, s.id), status: planSlotStatus(k, s.id) });
    }
  }
  // Plan sessions with no planned slot of their kind left to land on. Ones
  // dropped after the fact (sick) are listed apart: nothing to place.
  const live = hm.sessions.filter(s => !s.dropped);
  const dropped = hm.sessions.filter(s => s.dropped).sort((a, b) => a.day - b.day);
  const unplanned = [];
  for (const kind of new Set(live.map(s => s.kind))) {
    const written = live.filter(s => s.kind === kind).sort((a, b) => a.day - b.day);
    unplanned.push(...written.slice(planned.filter(p => p.kind === kind).length));
  }
  const mark = st => (st === 'done' ? ' <span style="color:var(--green)">✓</span>' : st === 'missed' ? ' <span style="color:var(--orange)">!</span>' : '');
  return `
  <div class="card">
    ${header}
    <p class="small" style="margin:0 0 8px"><b>Week ${hm.n} of ${plan.weeks.length} · ${esc(hm.phase)}</b></p>
    ${hm.note ? `<p class="small" style="margin:0 0 8px">${esc(hm.note)}</p>` : ''}
    ${planned.map(p => `
      <div class="item" style="align-items:flex-start;padding:8px 0">
        <span class="small" style="min-width:34px;${p.k === today ? 'font-weight:700;color:var(--accent)' : 'color:var(--muted)'}">${dayName(p.k)}</span>
        <span class="small" style="flex:1">${icon(p.kind)} ${p.text ? esc(p.text) : `${planKind(p.kind)?.label || p.kind} <span class="muted">— extra, not in this week's plan</span>`}${mark(p.status)}</span>
      </div>`).join('')}
    ${unplanned.length ? `
      <p class="small muted" style="margin:10px 0 2px">Not in your planner yet:</p>
      ${unplanned.map(s => `
      <div class="item" style="align-items:flex-start;padding:6px 0">
        <span class="small muted" style="min-width:34px">—</span>
        <span class="small muted" style="flex:1">${icon(s.kind)} ${esc(s.text)}</span>
      </div>`).join('')}` : ''}
    ${dropped.length ? `
      <p class="small muted" style="margin:10px 0 2px">Dropped, not made up:</p>
      ${dropped.map(s => `
      <div class="item" style="align-items:flex-start;padding:6px 0">
        <span class="small muted" style="min-width:34px">—</span>
        <span class="small muted" style="flex:1;text-decoration:line-through">${icon(s.kind)} ${esc(s.text)}</span>
      </div>`).join('')}` : ''}
    ${!planned.length && !unplanned.length && !dropped.length ? '<p class="small muted" style="margin:0">Nothing planned this week.</p>' : ''}
    ${reference}
    ${stopLink}
  </div>`;
}

// The race plan's paces as treadmill speeds (18 Oct 2026, owner's request) —
// a treadmill takes km/h, the plan speaks min/km. A slider since 7 Nov (their
// request): slide to any pace and read the speed, with the plan's zones and
// exact session paces as one-tap jumps. 1% incline: on a belt there's no air
// resistance, and ~1% grade restores the outdoor cost at roughly 10.5 km/h
// and faster (Jones & Doust, 1996); slower than that it barely matters.
// Everyone gets the slider (14 Nov 2026, owner's call); the zone label and the
// jump buttons only come with a race plan, which is where they're read from.
const TM_SLOW = 480, TM_FAST = 210, TM_STEP = 5; // 8:00 to 3:30 /km, 5 s apart
const paceSecs = p => { const [m, s] = p.split(':').map(Number); return m * 60 + s; };
const secsPace = t => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;

function treadmillCard() {
  const plan = hmActive() ? activePlan() : null;
  let start = paceSecs(plan?.paces.find(p => /race/i.test(p.zone))?.fast || '6:00');
  try { start = Number(localStorage.getItem('tracker.tmPace')) || start; } catch { /* default */ }
  start = clamp(Math.round(start / TM_STEP) * TM_STEP, TM_FAST, TM_SLOW);
  const chip = (secs, label) => `<button type="button" class="btn small" data-tm="${secs}">${label}</button>`;
  const exact = plan ? hmSessionPaces(plan.weeks) : [];
  return `
  <div class="card">
    <h2 style="margin:0 0 4px">🏃 Treadmill speed</h2>
    <p class="small muted" style="margin:0 0 10px">Slide to a pace for the speed to set. For tempo, race pace and faster, set <b>1% incline</b> — it stands in for the wind resistance a treadmill doesn't have; easy runs are fine at 0–1%. Indoors in air-con, skip the hot-day slowdown.</p>
    <div style="text-align:center">
      <div><b id="tm-pace" style="font-size:26px">${secsPace(start)}</b> <span class="muted">/km</span>
        <span class="muted" style="margin:0 6px">→</span>
        <b id="tm-kmh" style="font-size:26px">${paceToKmh(secsPace(start)).toFixed(1)}</b> <span class="muted">km/h</span></div>
      <div class="small muted"><span id="tm-mph"></span> mph${plan ? ' · <span id="tm-zone"></span>' : ''}</div>
    </div>
    <input id="tm-slider" type="range" min="0" max="${(TM_SLOW - TM_FAST) / TM_STEP}" step="1" value="${(TM_SLOW - start) / TM_STEP}"
      style="width:100%;margin:12px 0 2px;accent-color:var(--accent)" aria-label="Pace">
    <div class="row between small muted"${plan ? ' style="margin-bottom:10px"' : ''}><span>slower</span><span>faster</span></div>
    ${plan ? `<p class="small muted" style="margin:0 0 6px">Jump to a zone:</p>
    <div class="row" style="gap:6px;flex-wrap:wrap">${plan.paces.map(p => chip(Math.round((paceSecs(p.fast) + paceSecs(p.slow)) / 2 / TM_STEP) * TM_STEP, esc(p.zone))).join('')}</div>` : ''}
    ${exact.length ? `<p class="small muted" style="margin:10px 0 6px">Paces your sessions name:</p>
    <div class="row" style="gap:6px;flex-wrap:wrap">${exact.map(p => chip(paceSecs(p), p)).join('')}</div>` : ''}
  </div>`;
}

function wireTreadmill(root) {
  const slider = root.querySelector('#tm-slider');
  if (!slider) return;
  const zones = hmActive() ? activePlan().paces : [];
  const zoneEl = root.querySelector('#tm-zone');
  const paint = () => {
    const secs = TM_SLOW - Number(slider.value) * TM_STEP;
    const kmh = paceToKmh(secsPace(secs));
    root.querySelector('#tm-pace').textContent = secsPace(secs);
    root.querySelector('#tm-kmh').textContent = kmh.toFixed(1);
    root.querySelector('#tm-mph').textContent = (kmh / 1.609).toFixed(1);
    const z = zones.find(p => secs >= paceSecs(p.fast) && secs <= paceSecs(p.slow));
    if (zoneEl) zoneEl.textContent = z ? `${z.zone} zone` : 'between your zones';
    try { localStorage.setItem('tracker.tmPace', String(secs)); } catch { /* fine */ }
  };
  slider.addEventListener('input', paint);
  for (const b of root.querySelectorAll('[data-tm]')) {
    b.addEventListener('click', () => {
      const secs = clamp(Number(b.dataset.tm), TM_FAST, TM_SLOW);
      slider.value = String(Math.round((TM_SLOW - secs) / TM_STEP));
      paint();
    });
  }
  paint();
}

function openPlanModal(key, slot) {
  const slotLabel = PLAN_SLOTS.find(s => s.id === slot).label.toLowerCase();
  const current = planFor(key)[slot] || '';
  const st = planSlotStatus(key, slot);
  // A whole day can be shut (6 Dec 2026): today or later, and not once
  // something that day is already logged.
  const onDay = PLAN_SLOTS.filter(s => planFor(key)[s.id])
    .map(s => `${planKind(planFor(key)[s.id])?.label.toLowerCase() || planFor(key)[s.id]} (${s.label.toLowerCase()})`);
  const canBlock = key >= dateKey() && !PLAN_SLOTS.some(s => planSlotStatus(key, s.id) === 'done');
  const m = openModal(`
    <h2>${fmtDate(key)} — ${slotLabel}</h2>
    ${st === 'missed' ? '<p class="small" style="color:var(--orange);margin-bottom:10px">This one was planned but never logged. Clear it, or move it by setting a different slot.</p>' : ''}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0">
      ${PLAN_KINDS.filter(k => k.id !== 'upper' || planUsesUpper() || current === 'upper').map(k => `
        <button class="btn ${current === k.id ? 'primary' : ''}" data-kind="${k.id}">
          ${k.group === 'gym' ? '🏋️' : '🏃'} ${k.label}</button>`).join('')}
    </div>
    <button class="btn danger block" data-kind="">Clear this slot</button>
    ${canBlock ? `
    <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">
      <button class="btn block" id="pm-block">⛔ Block this day: can't train</button>
      ${onDay.length ? `<p class="small muted" style="margin:6px 0 0">Takes ${esc(onDay.join(' and '))} off this day.${hmActive() ? ` The race plan lists ${onDay.length > 1 ? 'them' : 'it'} under "Not in your planner yet" until you put ${onDay.length > 1 ? 'them' : 'it'} on another day.` : ''}</p>` : ''}
    </div>` : ''}
  `);
  for (const b of m.querySelectorAll('[data-kind]')) {
    b.addEventListener('click', () => {
      setPlanSlot(key, slot, b.dataset.kind || null);
      closeModal();
      render();
    });
  }
  m.querySelector('#pm-block')?.addEventListener('click', () => {
    const moved = blockDay(key);
    closeModal();
    render();
    toast(moved.length ? `${fmtDate(key)} blocked · ${moved.join(' and ')} taken off it` : `${fmtDate(key)} blocked`);
  });
}

function renderRuns() {
  const body = view.querySelector('#train-body');
  const week = weekKeys();
  const weekKm = state.runs.filter(r => week.includes(r.date)).reduce((s, r) => s + r.km, 0);
  const recent = [...state.runs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);

  body.innerHTML = `
  <div class="card">
    <div class="row between">
      <div><h2 style="margin:0">Weekly mileage</h2><div class="muted small">Mon–Sun</div></div>
      <div style="text-align:right"><div style="font-size:26px;font-weight:750">${r1(weekKm)} <span class="small muted">km</span></div></div>
    </div>
    <div style="margin-top:12px">${mileageChart()}</div>
  </div>
  <button class="btn primary block" id="add-run" style="margin-bottom:14px">+ Log a run</button>
  <div class="card">
    <h2>Recent runs</h2>
    ${recent.length ? recent.map(r => `
      <div class="item" data-run="${r.id}" style="cursor:pointer">
        <div>
          <div class="title">${fmtDate(r.date)}${r.where ? ` <span class="badge">${r.where === 'treadmill' ? '🏠 Treadmill' : '☀️ Outdoor'}</span>` : ''}</div>
          <div class="sub">${r.min ? fmtRunTime(r.min) + ' · ' + pace(r) + ' /km' : ''}${r.hr ? ` · ♥ ${r.hr}` : ''}${r.kcal != null ? ` · ${r0(r.kcal)} active kcal` : ''}${r.icu ? ' · ⌚' : ''}${r.notes ? ' · ' + esc(r.notes) : ''}</div>
          ${r.splits?.length ? `<div class="sub">${esc(splitsText(r.splits))}</div>` : ''}
        </div>
        <div class="row" style="gap:4px">
          <div class="val">${r1(r.km)} km</div>
          <button class="btn danger" data-del="${r.id}">✕</button>
        </div>
      </div>`).join('')
    : '<p class="muted small">No runs yet. Log one here, or connect Garmin under Progress.</p>'}
    ${recent.length ? '<p class="small muted" style="margin:8px 0 0">Tap a run to edit it.</p>' : ''}
  </div>`;

  body.querySelector('#add-run').addEventListener('click', () => openRunModal());
  for (const it of body.querySelectorAll('[data-run]')) {
    it.addEventListener('click', () => openRunModal(state.runs.find(r => r.id === it.dataset.run)));
  }
  for (const b of body.querySelectorAll('[data-del]')) {
    b.addEventListener('click', e => {
      e.stopPropagation(); // the row behind it opens the editor
      state.runs = state.runs.filter(r => r.id !== b.dataset.del);
      save(); render();
    });
  }
}

// Run duration entry, stored as decimal minutes. Same dot rule as sleep time,
// for the same reason: "27.46" was typed meaning 27m46s and got stored as
// 27.46 minutes (27m28s) — 11 of the first 15 runs. Accepts:
//   "27:46", "27.46", "27m46s", "27m"   -> minutes and seconds
//   "1:50:00", "1h50"                   -> hours for long runs
//   "28", "27.5"                        -> plain minutes (one decimal = decimal)
// Two digits after a dot mean seconds only when under 60; "27.75" is 27¾ min.
function parseRunTime(str) {
  const s = String(str).trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  const mins = (h, m, sec) => Math.round((h * 60 + m + sec / 60) * 10000) / 10000;
  let x;
  if ((x = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(s))) {
    return Number(x[2]) < 60 && Number(x[3]) < 60 ? mins(+x[1], +x[2], +x[3]) : null;
  }
  if ((x = /^(\d{1,2})h(\d{1,2})?m?$/.exec(s))) return mins(+x[1], +(x[2] || 0), 0);
  if ((x = /^(\d{1,3}):(\d{2})$/.exec(s))) return Number(x[2]) < 60 ? mins(0, +x[1], +x[2]) : null;
  if ((x = /^(\d{1,3})m(\d{1,2})?s?$/.exec(s))) return mins(0, +x[1], +(x[2] || 0));
  if ((x = /^(\d{1,3})\.(\d{2})$/.exec(s)) && Number(x[2]) < 60) return mins(0, +x[1], +x[2]);
  const dec = Number(s);
  return Number.isFinite(dec) && dec > 0 && dec <= 600 ? dec : null;
}

// Decimal minutes -> "27:46", or "1:50:00" past an hour.
function fmtRunTime(min) {
  const t = Math.round(min * 60);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// Split into whole seconds first — rounding the seconds on their own could
// produce "5:60".
function pace(r) {
  if (!r.min || !r.km) return '';
  const t = Math.round((r.min / r.km) * 60);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

// Faster than 2:50/km over a whole logged run is beyond any human (the 5k
// world record is ~2:31/km, the marathon ~2:52/km). It almost always means
// the pace went into the time box — on 7 Oct 2026, 7.06 km "in 7:49" (the
// pace) was saved instead of 55:16, and the live pace echo didn't stop it.
function impossiblePace(min, km) {
  return km > 0 && min > 0 && min / km < 2.8;
}

// A pace typed the way the owner writes them in notes: "4:59", "4.59" (two
// digits after the dot are seconds), or "4'59". Seconds per km, or null.
// A whole run slower than 15:00/km is a typo; a set (max) can be slower.
function parsePace(str, max = 900) {
  const x = /^(\d{1,2})[:.'](\d{2})$/.exec(String(str).trim());
  if (!x || Number(x[2]) >= 60) return null;
  const secs = Number(x[1]) * 60 + Number(x[2]);
  return secs >= 150 && secs <= max ? secs : null;
}

// One stride's length: "20", "20 s", "20s" or "0:20". Seconds, 5 to 120, or null.
function parseStrideSecs(str) {
  const s = String(str).trim().toLowerCase();
  let x, secs = null;
  if ((x = /^(\d{1,3})\s*(s|sec|secs)?$/.exec(s))) secs = Number(x[1]);
  else if ((x = /^(\d{1,2})[:.](\d{2})$/.exec(s))) secs = Number(x[1]) * 60 + Number(x[2]);
  return secs >= 5 && secs <= 120 ? secs : null;
}

// A rest's length as typed: "1:30", "1.30", "90s", "2m", "2m30", or a bare
// number — under 10 is minutes ("2", "1.5"), 10 and over is seconds ("90").
// Seconds, or null. The box shows how it was read once you leave it.
function parseRestTime(str) {
  const s = String(str).trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  let x, secs = null;
  if ((x = /^(\d{1,2})[:.'](\d{2})$/.exec(s))) secs = Number(x[2]) < 60 ? Number(x[1]) * 60 + Number(x[2]) : null;
  else if ((x = /^(\d{1,2})m(?:(\d{1,2})s?)?$/.exec(s))) secs = Number(x[1]) * 60 + Number(x[2] || 0);
  else if ((x = /^(\d{1,4})s$/.exec(s))) secs = Number(x[1]);
  else if (/^\d+(\.\d)?$/.test(s)) { const n = Number(s); secs = Math.round(n < 10 ? n * 60 : n); }
  return secs > 0 && secs <= 3600 ? secs : null;
}

// A split's distance: "800m" or "800" (no run has an 800 km split) is metres,
// "0.8" or "3" or "3km" is kilometres.
function parseSplitKm(str) {
  const x = /^(\d+(?:\.\d+)?)\s*(m|km)?$/i.exec(String(str).trim());
  if (!x) return null;
  const n = Number(x[1]);
  const km = x[2]?.toLowerCase() === 'm' || (!x[2] && n >= 50) ? n / 1000 : n;
  return km > 0 && km <= 50 ? Math.round(km * 1000) / 1000 : null;
}

const fmtSplitKm = km => (km < 1 ? `${Math.round(km * 1000)} m` : `${Math.round(km * 100) / 100} km`);

// A heart rate as typed: whole beats per minute in a human range, or null.
function parseHr(str) {
  const n = Math.round(Number(String(str).trim()));
  return String(str).trim() && n >= 30 && n <= 230 ? n : null;
}

// "2 km @ 7:00 · 400 m @ 4:25 ♥176 · rest 1:30 ♥150" — how a run's sets and
// rests read in history. A treadmill set nobody typed a pace for shows its time.
function splitsText(splits, max = 8) {
  const parts = (splits || []).map(s => (s.strides
    ? `${s.reps} × ${s.secs || 20} s strides${s.hr ? ` ♥${s.hr}` : ''}${s.assumed ? ' (as planned)' : ''}`
    : s.rest
    ? `rest ${secsPace(s.secs)}${s.hr ? ` ♥${s.hr}` : ''}`
    : `${s.reps > 1 ? `${s.reps}×` : ''}${s.km ? fmtSplitKm(s.km) : secsPace(s.secs || 0)}${s.km && s.pace ? ` @ ${secsPace(s.pace)}` : ''}${s.hr ? ` ♥${s.hr}` : ''}`));
  return parts.length > max ? `${parts.slice(0, max).join(' · ')} · +${parts.length - max} more` : parts.join(' · ');
}

// Logging a new run, or editing one (24 Oct 2026 — runs had no edit screen,
// so a typo meant delete and re-log). Where it was run is recorded too: a
// treadmill and the Singapore heat give very different paces for the same
// effort, and a bare pace can't tell them apart.
// draft = a Garmin treadmill run: its time, calories and heart rate come in
// (heart rate since 30 Nov 2026), and the belt's pace is typed (7 Nov 2026,
// owner's rule).
function openRunModal(existing = null, draft = null) {
  const ex = existing;
  const src = ex || draft || {};
  let where = ex ? (ex.where || '') : draft ? 'treadmill' : (state.lastRunWhere || 'outdoor');
  const m = openModal(`
    <h2>${ex ? 'Edit run' : draft ? '⌚ Treadmill run from Garmin' : 'Log a run'}</h2>
    ${draft ? `<p class="small muted" style="margin:0 0 10px">Garmin brought the time, calories and heart rate. Add the belt's pace (or distance)${draft.splits ? ', for the run and for each set below: a set\'s distance works itself out from its lap time' : ''}. On a treadmill the watch only guesses the distance.</p>` : ''}
    <label class="field"><span>Date</span><input id="r-date" type="date" value="${src.date || dateKey()}"></label>
    <div class="row" style="gap:6px;margin:0 0 10px">
      <button type="button" class="btn small" data-where="outdoor">☀️ Outdoor</button>
      <button type="button" class="btn small" data-where="treadmill">🏠 Treadmill</button>
    </div>
    <div class="grid3">
      <label class="field"><span>Distance (km)</span><input id="r-km" type="number" inputmode="decimal" step="0.01" placeholder="5.0" value="${ex ? ex.km : ''}"></label>
      <label class="field"><span>Total time</span><input id="r-min" type="text" inputmode="decimal" placeholder="55:16" value="${src.min ? fmtRunTime(src.min) : ''}"></label>
      <label class="field"><span>Avg pace</span><input id="r-pace" type="text" inputmode="decimal" placeholder="5:36" value="${ex && ex.min && ex.km ? pace(ex) : ''}"></label>
    </div>
    <p class="small muted" style="margin:-6px 0 4px">Fill in time <b>or</b> pace: the other works itself out.</p>
    <p class="small" id="r-echo" style="margin:0 0 8px;min-height:16px"></p>
    <div id="r-splits"></div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin:0 0 4px">
      <button type="button" class="btn small" id="r-add-set">+ Set</button>
      <button type="button" class="btn small" id="r-add-rest">+ Rest</button>
      <button type="button" class="btn small" id="r-add-strides">+ Strides</button>
      <button type="button" class="btn small" id="r-repeat">⧉ Repeat last</button>
    </div>
    <p class="small muted" id="r-split-hint" style="margin:0 0 10px">Intervals? Add each <b>set</b> (distance and pace) and each <b>rest</b> (time, like 1:30). <b>Repeat last</b> copies the last set and the rest after it. <b>Strides</b> is one row: how many, and seconds each. From Garmin the heart rates fill themselves; tap <b>Set</b> or <b>Rest</b> to switch a row.</p>
    <div class="grid2">
      <label class="field"><span>Active calories</span>
        <input id="r-kcal" type="number" inputmode="numeric" placeholder="optional" value="${src.kcal ?? ''}"></label>
      <label class="field"><span>Avg heart rate</span>
        <input id="r-hr" type="number" inputmode="numeric" placeholder="optional, bpm" value="${src.hr ?? ''}"></label>
    </div>
    <p class="small muted" style="margin:-6px 0 10px">${ACTIVE_KCAL_HINT} Blank calories are estimated.</p>
    <label class="field"><span>Notes (optional)</span><input id="r-notes" placeholder="easy run, intervals..." value="${esc(ex?.notes || '')}"></label>
    <p class="small muted" id="r-notes-hint" style="margin:-6px 0 10px;display:none">Ran something different? Replace it with what you actually did.</p>
    <button class="btn primary block" id="r-save">${ex ? 'Save changes' : 'Save run'}</button>
    ${ex ? '<button class="btn danger block" id="r-del" style="margin-top:8px">Delete run</button>' : ''}
  `);
  const paintWhere = () => {
    for (const b of m.querySelectorAll('[data-where]')) b.classList.toggle('primary', b.dataset.where === where);
  };
  for (const b of m.querySelectorAll('[data-where]')) {
    b.addEventListener('click', () => { where = b.dataset.where; paintWhere(); });
  }
  paintWhere();
  m.querySelector('#r-del')?.addEventListener('click', () => {
    state.runs = state.runs.filter(r => r.id !== ex.id);
    save();
    closeModal();
    render();
    toast('Run deleted');
  });
  // The owner's race plan pre-fills the notes with the day's planned run, so
  // a session done as planned is just "save", and a swap is recorded by
  // overwriting it — their notes field had never been used, so the real
  // sessions (and how often hard days drift harder) were invisible. Follows
  // the date field until they type in the box themselves.
  const notesIn = m.querySelector('#r-notes'), dateIn = m.querySelector('#r-date');
  let notesTouched = !!ex; // an edited run keeps its own notes
  notesIn.addEventListener('input', () => { notesTouched = true; });
  const prefillNotes = () => {
    if (notesTouched || !hmActive()) return;
    const key = dateIn.value || dateKey();
    const runSlots = PLAN_SLOTS.filter(s => planKind(planFor(key)[s.id])?.group === 'run');
    const slot = runSlots.find(s => planSlotStatus(key, s.id) !== 'done') || runSlots[0];
    const text = slot ? hmTextFor(key, slot.id) : null;
    notesIn.value = text ? `As planned: ${text}` : '';
    m.querySelector('#r-notes-hint').style.display = text ? '' : 'none';
  };
  dateIn.addEventListener('change', prefillNotes);
  prefillNotes();
  // Time and pace fill each other (7 Nov 2026, their request: logging paces
  // was the hard part). Whichever was typed last leads; changing the
  // distance recomputes the other one. Echo how the time was read, with the
  // pace it implies — a pace that looks wrong is the fastest way to spot a
  // mistyped time.
  // With no distance yet, a typed pace and a time give the distance. A Garmin
  // treadmill draft holds its time fixed: pace or distance fills the other.
  const durIn = m.querySelector('#r-min'), kmIn = m.querySelector('#r-km'), paceIn = m.querySelector('#r-pace');
  const echo = m.querySelector('#r-echo');
  const timeFixed = !!draft;
  let lead = 'time';
  const sync = () => {
    const km = Number(kmIn.value), min = parseRunTime(durIn.value), p = parsePace(paceIn.value);
    if (lead === 'pace' && p != null) {
      if (timeFixed || !(km > 0)) { if (min != null) kmIn.value = Math.round(((min * 60) / p) * 100) / 100; }
      else durIn.value = fmtRunTime((p * km) / 60);
    } else if (km > 0) {
      paceIn.value = min != null ? pace({ min, km }) : '';
    }
  };
  const paintEcho = () => {
    const v = durIn.value.trim();
    if (!v) {
      echo.innerHTML = paceIn.value.trim() && parsePace(paceIn.value) == null
        ? '<span style="color:var(--orange)">Pace not understood — try 5:36 or 5.36</span>' : '';
      return;
    }
    const min = parseRunTime(v);
    if (min == null) {
      echo.innerHTML = '<span style="color:var(--orange)">Not understood — try 27.46, 27:46 or 1:50:00</span>';
      return;
    }
    const km = Number(kmIn.value);
    echo.innerHTML = km > 0 && impossiblePace(min, km)
      ? `<span style="color:var(--orange)">That's <b>${pace({ min, km })}</b> /km — faster than a world record. Did you type your pace instead of the total time?</span>`
      : `Reading this as <b>${fmtRunTime(min)}</b>${km > 0 ? ` · pace <b>${pace({ min, km })}</b> /km` : ''}`;
  };
  durIn.addEventListener('input', () => { lead = 'time'; sync(); paintEcho(); });
  paceIn.addEventListener('input', () => { lead = 'pace'; sync(); paintEcho(); });
  kmIn.addEventListener('input', () => { if (timeFixed) lead = 'km'; sync(); paintEcho(); paintSplits(); });
  paintEcho();

  // Sets and rests (30 Nov 2026, the owner's design; replaced 7 Nov's
  // "reps × distance @ pace" splits). A set has a distance, a pace and a
  // heart rate; a rest has a time and a heart rate. From Garmin each watch lap
  // arrives as one or the other with its heart rate, and tapping the chip
  // switches a row. A set carrying a lap time (secs) holds that time fixed:
  // typing its pace works out its distance and the other way round, which is
  // how a treadmill set gets its distance from the belt's pace. If the run's
  // distance or time box is empty, the rows fill it on save; if both are
  // filled (off the watch), the rows are the detail.
  // Each row keeps what was typed (…T) beside what it was read as, so a
  // half-typed value survives the rows being redrawn.
  const splitsBox = m.querySelector('#r-splits');
  const r2 = x => Math.round(x * 100) / 100;
  const kmText = km => (km == null ? '' : km < 1 ? String(Math.round(km * 1000)) : String(km));
  const rows = [];
  // A strides row (12 Dec 2026): how many, seconds each, heart rate. From
  // Garmin it keeps the laps it was made from (parts), so its chip can split
  // it back into sets and rests.
  const stridesRow = s => ({ strides: true, reps: s.reps ?? null, secs: s.secs ?? null, hr: s.hr ?? null, km: s.km ?? null, parts: s.parts ?? null, assumed: !!s.assumed });
  const fromSplit = s => (s.rest
    ? { rest: true, secs: s.secs ?? null, km: s.km ?? null, hr: s.hr ?? null }
    : { rest: false, km: s.km ?? null, pace: s.pace ?? null, secs: s.secs ?? null, hr: s.hr ?? null });
  for (const s of (ex || draft)?.splits || []) {
    if (s.strides) { rows.push(stridesRow(s)); continue; }
    for (let n = 0; n < Math.max(1, s.reps || 1); n++) { // rows before 30 Nov could say "4 ×"
      rows.push(s.rest
        ? { rest: true, secs: s.secs ?? null, km: s.km ?? null, hr: s.hr ?? null }
        : { rest: false, km: s.km ?? null, pace: s.pace ?? null, secs: s.secs ?? null, hr: s.hr ?? null });
    }
  }
  const val = (t, v) => esc(t ?? v ?? '');
  const hrBox = r => `<input data-f="hr" type="text" inputmode="numeric" placeholder="♥" value="${val(r.hrT, r.hr)}" aria-label="Heart rate" style="padding-left:6px;padding-right:6px;text-align:center">`;
  const delBtn = '<button type="button" class="btn small" data-del aria-label="Remove row" style="padding:4px 0">✕</button>';
  const rowHtml = (r, i) => (r.strides ? `
    <div class="split-row" data-i="${i}" style="display:grid;grid-template-columns:50px 1fr 1fr 52px 30px;gap:5px;margin-bottom:6px;align-items:center">
      ${r.parts?.length
    ? '<button type="button" class="btn small" data-kind style="padding:3px 0;font-size:11px;line-height:1.15;flex-direction:column;gap:0" title="Split back into sets and rests">Strides<span style="font-size:9px;font-weight:400">split</span></button>'
    : '<span class="small" style="text-align:center;font-size:11px;font-weight:600">Strides</span>'}
      <input data-f="reps" type="text" inputmode="numeric" placeholder="how many" value="${val(r.repsT, r.reps)}" aria-label="How many strides" style="padding-left:8px;padding-right:8px">
      <input data-f="ssecs" type="text" inputmode="numeric" placeholder="secs each" value="${val(r.ssecsT, r.secs ? `${r.secs} s` : '')}" aria-label="Seconds per stride" style="padding-left:8px;padding-right:8px">
      ${hrBox(r)}${delBtn}
    </div>` : r.rest ? `
    <div class="split-row" data-i="${i}" style="display:grid;grid-template-columns:50px 1fr 52px 30px;gap:5px;margin-bottom:6px;align-items:center">
      <button type="button" class="btn small" data-kind style="padding:4px 0">Rest</button>
      <input data-f="time" type="text" inputmode="decimal" placeholder="time, like 1:30" value="${val(r.timeT, r.secs ? secsPace(r.secs) : '')}" aria-label="Rest time" style="padding-left:8px;padding-right:8px">
      ${hrBox(r)}${delBtn}
    </div>` : `
    <div class="split-row" data-i="${i}" style="display:grid;grid-template-columns:50px 1fr 1fr 52px 30px;gap:5px;margin-bottom:6px;align-items:center">
      <button type="button" class="btn small primary" data-kind style="padding:3px 0;line-height:1.15;flex-direction:column;gap:0">Set${r.secs ? `<span style="font-size:10px;font-weight:400">${secsPace(r.secs)}</span>` : ''}</button>
      <input data-f="km" type="text" inputmode="decimal" placeholder="km / 400m" value="${val(r.kmT, kmText(r.km))}" aria-label="Set distance" style="padding-left:8px;padding-right:8px">
      <input data-f="pace" type="text" inputmode="decimal" placeholder="pace 4:59" value="${val(r.paceT, r.pace ? secsPace(r.pace) : '')}" aria-label="Set pace" style="padding-left:8px;padding-right:8px">
      ${hrBox(r)}${delBtn}
    </div>`);
  const splitHint = m.querySelector('#r-split-hint');
  const hintHelp = splitHint.innerHTML;
  // The first row whose typing can't be read, as a sentence, or null.
  const rowProblem = () => {
    for (const [i, r] of rows.entries()) {
      const n = `Row ${i + 1}`;
      if (r.strides) {
        if (r.repsT?.trim() && r.reps == null) return `${n}: how many strides, like 6`;
        if (r.ssecsT?.trim() && r.secs == null) return `${n}: seconds per stride, like 20`;
        if (r.hrT?.trim() && r.hr == null) return `${n}: heart rate looks off — beats per minute, like 165`;
        continue;
      }
      if (r.rest && r.timeT?.trim() && r.secs == null) return `${n}: rest time not understood — try 1:30 or 90`;
      if (!r.rest && r.kmT?.trim() && r.km == null) return `${n}: distance not understood — try 3, 0.4 or 400m`;
      if (!r.rest && r.paceT?.trim() && r.pace == null) return `${n}: pace not understood — try 4:59 or 4.59`;
      if (r.hrT?.trim() && r.hr == null) return `${n}: heart rate looks off — beats per minute, like 165`;
      if (!r.rest && r.pace && !r.km && !r.secs) return `${n}: add the set's distance`;
    }
    return null;
  };
  const paintSplits = () => {
    if (!rows.length) { splitHint.innerHTML = hintHelp; return; }
    const bad = rowProblem();
    if (bad) { splitHint.innerHTML = `<span style="color:var(--orange)">${bad}</span>`; return; }
    const sets = rows.filter(r => !r.rest && !r.strides && r.km), rests = rows.filter(r => r.rest && r.secs);
    const untyped = rows.filter(r => !r.rest && !r.strides && !r.km && r.secs).length;
    const strides = rows.filter(r => r.strides && r.reps).reduce((t, r) => t + r.reps, 0);
    const setKm = sets.reduce((t, r) => t + r.km, 0);
    const timed = sets.filter(r => r.pace || r.secs);
    const timedKm = timed.reduce((t, r) => t + r.km, 0);
    const timedSecs = timed.reduce((t, r) => t + (r.secs || r.km * r.pace), 0);
    const parts = [];
    if (sets.length) parts.push(`${sets.length} set${sets.length === 1 ? '' : 's'}, <b>${r2(setKm)} km</b>${timedKm ? ` at <b>${secsPace(Math.round(timedSecs / timedKm))}</b> /km on average` : ''}`);
    if (rests.length) parts.push(`${rests.length} rest${rests.length === 1 ? '' : 's'}, <b>${secsPace(Math.round(rests.reduce((t, r) => t + r.secs, 0)))}</b> in all`);
    if (strides) parts.push(`<b>${strides} strides</b>${rows.some(r => r.strides && r.assumed) ? ' (as planned)' : ''}`);
    if (untyped) parts.push(`${untyped} set${untyped === 1 ? '' : 's'} still without a pace`);
    const gap = Number(kmIn.value) - setKm - rows.filter(r => r.rest || r.strides).reduce((t, r) => t + (r.km || 0), 0);
    splitHint.innerHTML = (parts.join(' · ') || 'Set: a distance like 3 or 400m and a pace like 4:59. Rest: a time like 1:30. Strides: how many, and seconds each.')
      + (Number(kmIn.value) > 0 && sets.length && !untyped && gap > 0.05 ? `. The other ${r2(gap)} km isn't in a row.` : '.');
  };
  const paintRows = () => { splitsBox.innerHTML = rows.map(rowHtml).join(''); paintSplits(); };
  const box = (i, f) => splitsBox.querySelector(`.split-row[data-i="${i}"] [data-f="${f}"]`);
  splitsBox.addEventListener('input', e => {
    const el = e.target, f = el.dataset.f, i = Number(el.closest('.split-row')?.dataset.i), r = rows[i];
    if (!r || !f) return;
    const v = el.value;
    r.auto = false; // touched: no longer the plan's guess
    r.assumed = false;
    if (f === 'hr') { r.hrT = v; r.hr = parseHr(v); }
    if (f === 'reps') { r.repsT = v; const n = Math.round(Number(v.trim())); r.reps = /^\d{1,2}\s*[x×]?$/i.test(v.trim()) && n >= 1 && n <= 40 ? n : null; }
    if (f === 'ssecs') { r.ssecsT = v; r.secs = parseStrideSecs(v); }
    if (f === 'time') { r.timeT = v; r.secs = parseRestTime(v); r.setPace = undefined; }
    if (f === 'km') {
      r.kmT = v; r.km = parseSplitKm(v);
      if (r.secs && r.km) { r.pace = Math.round(r.secs / r.km); r.paceT = undefined; box(i, 'pace').value = secsPace(r.pace); }
    }
    if (f === 'pace') {
      r.paceT = v; r.pace = parsePace(v, 3599);
      if (r.secs && r.pace) { r.km = r2(r.secs / r.pace); r.kmT = undefined; box(i, 'km').value = kmText(r.km); }
    }
    paintSplits();
  });
  // Leaving a box shows how it was read: "90" becomes 1:30, "4.59" 4:59.
  splitsBox.addEventListener('change', e => {
    const el = e.target, r = rows[Number(el.closest('.split-row')?.dataset.i)];
    if (r && el.dataset.f === 'pace' && r.pace) { r.paceT = undefined; el.value = secsPace(r.pace); }
    if (r && el.dataset.f === 'time' && r.secs) { r.timeT = undefined; el.value = secsPace(r.secs); }
    if (r && el.dataset.f === 'ssecs' && r.secs) { r.ssecsT = undefined; el.value = `${r.secs} s`; }
    if (r && el.dataset.f === 'reps' && r.reps) { r.repsT = undefined; el.value = String(r.reps); }
  });
  // Set ↔ rest keeps what it can: a set's time becomes the rest's, and a
  // rest the watch measured (it knows the distance) comes back as a set.
  // A set's own time and pace ride along unseen, so a mistap and back
  // restores it exactly rather than through rounded seconds.
  const flip = r => (r.rest
    ? { rest: false, km: r.km, pace: r.setPace ?? (r.km && r.secs ? Math.round(r.secs / r.km) : null), secs: r.setPace ? r.setSecs : r.secs, hr: r.hr, hrT: r.hrT }
    : { rest: true, secs: r.secs || (r.km && r.pace ? Math.round(r.km * r.pace) : null), km: r.km, hr: r.hr, hrT: r.hrT, setPace: r.pace, setSecs: r.secs });
  splitsBox.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const i = Number(b.closest('.split-row').dataset.i);
    if (b.hasAttribute('data-del')) rows.splice(i, 1);
    else if (b.hasAttribute('data-kind') && rows[i].strides) rows.splice(i, 1, ...(rows[i].parts || []).map(fromSplit));
    else if (b.hasAttribute('data-kind')) rows[i] = flip(rows[i]);
    else return;
    paintRows();
  });
  const addRow = r => {
    rows.push(r);
    paintRows();
    box(rows.length - 1, r.strides ? 'reps' : r.rest ? 'time' : 'km').focus();
  };
  m.querySelector('#r-add-set').addEventListener('click', () => addRow({ rest: false, km: null, pace: null, secs: null, hr: null }));
  m.querySelector('#r-add-rest').addEventListener('click', () => addRow({ rest: true, secs: null, hr: null }));
  m.querySelector('#r-add-strides').addEventListener('click', () => {
    const p = plannedStrides(dateIn.value || dateKey());
    addRow(stridesRow({ reps: p?.reps ?? null, secs: p?.secs ?? 20 }));
  });
  // The last set and any rest after it, once more. Heart rates and lap times
  // belong to the laps they came from, so the copy leaves them out.
  m.querySelector('#r-repeat').addEventListener('click', () => {
    const last = rows.map(r => !r.rest && !r.strides).lastIndexOf(true);
    if (last < 0) { toast('Add a set first'); return; }
    for (const r of rows.slice(last).filter(x => !x.strides)) {
      rows.push(r.rest ? { rest: true, secs: r.secs, hr: null } : { rest: false, km: r.km, pace: r.pace || (r.km && r.secs ? Math.round(r.secs / r.km) : null), secs: null, hr: null });
    }
    paintRows();
  });
  // A new run on a day whose planned easy run has strides starts with them
  // in (the owner's rule: assume they were done). It follows the date, like
  // the notes, until the row is touched; delete it if they were skipped.
  const prefillStrides = () => {
    if (ex || draft) return;
    const i = rows.findIndex(r => r.strides && r.auto);
    if (i >= 0) rows.splice(i, 1);
    const p = plannedStrides(dateIn.value || dateKey());
    if (p && !rows.some(r => r.strides)) rows.push({ ...stridesRow({ reps: p.reps || 6, secs: p.secs, assumed: true }), auto: true });
    paintRows();
  };
  dateIn.addEventListener('change', prefillStrides);
  prefillStrides();
  paintRows();

  m.querySelector('#r-save').addEventListener('click', () => {
    const hrRaw = m.querySelector('#r-hr').value;
    if (hrRaw.trim() && parseHr(hrRaw) == null) { toast('Heart rate looks off — beats per minute, like 152'); return; }
    const bad = rowProblem();
    if (bad) { toast(bad); return; }
    // Empty rows are dropped. A set needs a distance, or the watch's lap time
    // (a treadmill set nobody typed a pace for still keeps its heart rate).
    const splits = rows.flatMap(r => {
      if (r.strides) {
        if (!r.reps) return [];
        const s = { strides: true, reps: r.reps, secs: r.secs || 20 };
        if (r.hr) s.hr = r.hr;
        if (r.km) s.km = r.km;
        if (r.parts?.length) s.parts = r.parts;
        if (r.assumed) s.assumed = true;
        return [s];
      }
      const o = r.rest ? { rest: true } : {};
      if (r.rest) {
        if (!r.secs) return [];
        o.secs = r.secs;
        if (r.km) o.km = r.km;
      } else {
        if (!r.km && !r.secs) return [];
        if (r.km) o.km = r.km;
        if (r.km && (r.pace || r.secs)) o.pace = r.pace || Math.round(r.secs / r.km);
        if (r.secs) o.secs = r.secs;
      }
      if (r.hr) o.hr = r.hr;
      return [o];
    });
    const rowKm = r2(splits.reduce((t, s) => t + (s.km || 0), 0));
    if (!Number(kmIn.value) && rowKm) kmIn.value = rowKm;
    // Strides count their bursts only (the walks between aren't known).
    const rowSecs = s => (s.strides ? s.reps * s.secs : s.secs || s.km * s.pace);
    if (!durIn.value.trim() && splits.length && splits.every(s => s.strides || s.secs || (s.km && s.pace))) {
      durIn.value = fmtRunTime(splits.reduce((t, s) => t + rowSecs(s), 0) / 60);
    }
    const km = Number(m.querySelector('#r-km').value);
    if (!km) { toast('Distance is required'); return; }
    const durRaw = durIn.value.trim();
    const min = durRaw === '' ? null : parseRunTime(durRaw);
    if (durRaw !== '' && min == null) { toast('Time looks off — try 27.46 or 27:46'); return; }
    if (min != null && impossiblePace(min, km)) { toast('That pace is impossible — enter the total time, not the pace'); return; }
    const kcalRaw = m.querySelector('#r-kcal').value;
    // Editing keeps the run's id (so its creation time) and anything this form
    // doesn't show, e.g. minTyped from the 11 Sep time correction — unless the
    // time itself was changed, which makes the old typed value meaningless.
    const entry = {
      ...(ex || {}),
      id: ex ? ex.id : uid(),
      date: m.querySelector('#r-date').value || dateKey(),
      km,
      min,
      notes: m.querySelector('#r-notes').value.trim(),
    };
    if (kcalRaw !== '') entry.kcal = Math.max(0, Number(kcalRaw)); else delete entry.kcal;
    if (where) entry.where = where; else delete entry.where;
    if (splits.length) entry.splits = splits; else delete entry.splits;
    if (parseHr(hrRaw) != null) entry.hr = parseHr(hrRaw); else delete entry.hr;
    if (draft) entry.icu = draft.icu;
    if (ex && durRaw !== (ex.min ? fmtRunTime(ex.min) : '')) delete entry.minTyped;
    if (ex) {
      const i = state.runs.findIndex(r => r.id === ex.id);
      if (i >= 0) state.runs[i] = entry;
    } else {
      state.runs.push(entry);
    }
    if (where) state.lastRunWhere = where;
    if (draft) markGarminSeen(draft.icu);
    save();
    closeModal();
    render();
    const used = entry.kcal ?? runKcal(km, latestWeight());
    toast(ex ? 'Run updated' : `Run logged: ${km} km (${entry.kcal != null ? '' : '~'}${used} active kcal)`);
  });
}

function mileageChart() {
  // Weekly totals for the last 8 weeks (oldest first).
  const weeks = [];
  const thisMon = weekKeys()[0];
  for (let i = 7; i >= 0; i--) {
    const mon = addDays(thisMon, -7 * i);
    const days = new Set(Array.from({ length: 7 }, (_, j) => addDays(mon, j)));
    const km = state.runs.filter(r => days.has(r.date)).reduce((s, r) => s + r.km, 0);
    weeks.push({ mon, km, current: i === 0 });
  }
  const max = Math.max(5, ...weeks.map(w => w.km));
  const W = 460, H = 130, pad = 6, bw = W / weeks.length;
  const bars = weeks.map((w, i) => {
    const h = (w.km / max) * (H - 38);
    const x = i * bw + pad;
    const label = fmtDate(w.mon, { weekday: false });
    return `
      <rect class="bar ${w.current ? 'current' : ''}" x="${x}" y="${H - 22 - h}" width="${bw - pad * 2}" height="${Math.max(h, 1.5)}" rx="4"/>
      ${w.km > 0 ? `<text class="axis" x="${x + (bw - pad * 2) / 2}" y="${H - 27 - h}" text-anchor="middle">${r1(w.km)}</text>` : ''}
      <text class="axis" x="${x + (bw - pad * 2) / 2}" y="${H - 8}" text-anchor="middle">${label}</text>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${bars}</svg>`;
}

// ---------- gym ----------

const GYM_TYPES = [
  { type: 'push', label: 'Push', ico: '🫸', sub: 'chest · shoulders · triceps' },
  { type: 'pull', label: 'Pull', ico: '🫷', sub: 'back · biceps' },
  { type: 'legs', label: 'Legs', ico: '🦵', sub: 'quads · hams · glutes' },
  { type: 'upper', label: 'Upper', ico: '💪', sub: 'chest · back · arms' },
];

// The buttons to offer. Upper only where the phone's own plan uses it; the full
// list above stays in use for naming and counting sessions already logged.
function gymChoices(current) {
  return GYM_TYPES.filter(t => t.type !== 'upper' || planUsesUpper() || current === 'upper');
}

function gymTypeLabel(type) {
  return GYM_TYPES.find(t => t.type === type)?.label || 'Gym';
}

// The duration field was removed 17 Oct 2026 at the owner's request. A new
// session without active calories is estimated at 45 min (see gymKcal);
// sessions logged before keep the minutes they were logged with.
function blankGymDraft() {
  return { date: dateKey(), kcal: '' };
}

// The burn model already counts resting energy in its base, so a workout
// should add only what it cost ABOVE resting — the watch's active figure.
// Its total would pay for that hour's resting burn twice.
const ACTIVE_KCAL_HINT = "If your watch shows active and total, use active — your resting burn is already counted.";

// Sessions logged before the push/pull/legs switch have exercises instead
// of a type; summarise them so old history stays readable.
function setsSummary(sets) {
  return sets.map(s => `${s.w}×${s.r}`).join(', ');
}

function renderGym() {
  if (!gymDraft) gymDraft = blankGymDraft();
  const body = view.querySelector('#train-body');
  const sessions = [...state.gym].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);

  body.innerHTML = `
  <div class="card">
    <h2>New session</h2>
    <label class="field"><span>Date</span><input id="g-date" type="date" value="${gymDraft.date}"></label>
    <label class="field"><span>Active calories (optional)</span>
      <input id="g-kcal" type="number" inputmode="numeric" placeholder="off your watch — leave blank to estimate" value="${gymDraft.kcal}"></label>
    <p class="small muted" style="margin:-6px 0 0">${ACTIVE_KCAL_HINT}</p>
    <p class="small muted" style="margin:10px 0 8px">Tap to log the session:</p>
    <div class="grid3">
      ${gymChoices().map(t => `
      <button class="btn" data-type="${t.type}" style="flex-direction:column;padding:14px 6px">
        <span class="ico" style="font-size:22px">${t.ico}</span>
        <b>${t.label}</b>
        <span class="small muted">${t.sub}</span>
      </button>`).join('')}
    </div>
  </div>
  <div class="card">
    <h2>History</h2>
    ${sessions.length ? sessions.map(s => `
      <div class="item" data-gym="${s.id}" style="cursor:pointer">
        <div style="flex:1">
          <div class="title">${s.type ? `${gymTypeLabel(s.type)} day` : fmtDate(s.date)}${s.kcal != null ? ` <span class="muted small">· ${r0(s.kcal)} active kcal</span>` : ''}</div>
          ${s.type
            ? `<div class="sub">${fmtDate(s.date)}</div>`
            : (s.exercises || []).map(e => `<div class="sub">${esc(e.name)} — ${setsSummary(e.sets)}</div>`).join('')}
        </div>
        <button class="btn danger" data-del="${s.id}">✕</button>
      </div>`).join('')
    : '<p class="muted small">No sessions yet. Pick push, pull or legs above after you train.</p>'}
    ${sessions.length ? '<p class="small muted" style="margin:8px 0 0">Tap a session to edit it.</p>' : ''}
  </div>`;

  const $g = sel => body.querySelector(sel);

  $g('#g-date').addEventListener('change', e => { gymDraft.date = e.target.value; });
  $g('#g-kcal').addEventListener('input', e => { gymDraft.kcal = e.target.value; });

  for (const b of body.querySelectorAll('[data-type]')) {
    b.addEventListener('click', () => {
      const entry = {
        id: uid(),
        date: gymDraft.date || dateKey(),
        type: b.dataset.type,
      };
      if (gymDraft.kcal !== '') entry.kcal = Math.max(0, Number(gymDraft.kcal));
      state.gym.push(entry);
      save();
      gymDraft = null;
      render();
      toast(`${gymTypeLabel(b.dataset.type)} day logged 💪`);
    });
  }

  for (const it of body.querySelectorAll('[data-gym]')) {
    it.addEventListener('click', () => openGymModal(state.gym.find(s => s.id === it.dataset.gym)));
  }
  for (const b of body.querySelectorAll('[data-del]')) {
    b.addEventListener('click', e => {
      e.stopPropagation(); // the row behind it opens the editor
      state.gym = state.gym.filter(s => s.id !== b.dataset.del);
      save(); render();
    });
  }
}

// Edit a logged gym session (24 Oct 2026): date, push/pull/legs, active
// calories. Sessions from before push/pull/legs have exercises instead of a
// type; picking a type here simply gives them one.
function openGymModal(s) {
  if (!s) return;
  let type = s.type || '';
  const m = openModal(`
    <h2>Edit gym session</h2>
    <label class="field"><span>Date</span><input id="ge-date" type="date" value="${s.date}"></label>
    <div class="grid3" style="margin:0 0 10px">
      ${gymChoices(s.type).map(t => `<button type="button" class="btn small" data-gtype="${t.type}">${t.ico} ${t.label}</button>`).join('')}
    </div>
    <label class="field"><span>Active calories (optional)</span>
      <input id="ge-kcal" type="number" inputmode="numeric" placeholder="off your watch — leave blank to estimate" value="${s.kcal ?? ''}"></label>
    <p class="small muted" style="margin:-6px 0 10px">${ACTIVE_KCAL_HINT}</p>
    <button class="btn primary block" id="ge-save">Save changes</button>
    <button class="btn danger block" id="ge-del" style="margin-top:8px">Delete session</button>
  `);
  const paintType = () => { for (const b of m.querySelectorAll('[data-gtype]')) b.classList.toggle('primary', b.dataset.gtype === type); };
  for (const b of m.querySelectorAll('[data-gtype]')) b.addEventListener('click', () => { type = b.dataset.gtype; paintType(); });
  paintType();
  m.querySelector('#ge-save').addEventListener('click', () => {
    const kcalRaw = m.querySelector('#ge-kcal').value;
    const entry = { ...s, date: m.querySelector('#ge-date').value || s.date };
    if (type) entry.type = type;
    if (kcalRaw !== '') entry.kcal = Math.max(0, Number(kcalRaw)); else delete entry.kcal;
    const i = state.gym.findIndex(g => g.id === s.id);
    if (i >= 0) state.gym[i] = entry;
    save();
    closeModal();
    render();
    toast('Session updated');
  });
  m.querySelector('#ge-del').addEventListener('click', () => {
    state.gym = state.gym.filter(g => g.id !== s.id);
    save();
    closeModal();
    render();
    toast('Session deleted');
  });
}

// ---------- progress ----------

// Stats for one Mon–Sun week. Meal averages only count days with entries,
// so unlogged days don't drag the numbers down.
function weekReview(keys) {
  const today = dateKey();
  const logged = keys.filter(k => k <= today && mealsFor(k).length);
  let kcal = 0, protein = 0, sodium = 0, proteinHit = 0;
  for (const k of logged) {
    const x = mealTotals(k);
    kcal += x.kcal;
    protein += x.protein;
    sodium += x.sodium;
    // Hit/miss is judged per day against that day's target — a target change
    // partway through the week must not re-grade the days before it.
    if (x.protein >= targets(k).protein) proteinHit++;
  }
  const runs = state.runs.filter(r => keys.includes(r.date));
  const gym = state.gym.filter(g => keys.includes(g.date));
  const others = keys.flatMap(k => activitiesOn(k));
  const byType = {};
  for (const g of gym) if (g.type) byType[g.type] = (byType[g.type] || 0) + 1;
  const ws = state.weights.filter(x => keys.includes(x.date));
  const sleeps = keys.map(k => wellnessFor(k).sleep).filter(s => s != null);
  const times = keys.map(k => wellnessFor(k).sleepMins).filter(s => s != null);
  // Naps stay out of the sleep-time average and the bands (both describe the
  // night); they're reported alongside, with a night-plus-nap figure for the
  // nights that have a time logged.
  const naps = keys.map(k => wellnessFor(k).napMins).filter(n => n != null);
  const withNap = keys.filter(k => wellnessFor(k).sleepMins != null)
    .map(k => wellnessFor(k).sleepMins + (wellnessFor(k).napMins || 0));
  const actives = keys.map(k => wellnessFor(k).steps).filter(a => a != null);
  const waters = keys.map(k => waterTotalFor(k)).filter(w => w > 0);
  // A week average is only meaningful against the average target over the
  // same days — targets can change mid-week.
  const avgTarget = (days, field) => {
    const src = days.length ? days : keys;
    return Math.round(src.reduce((s, k) => s + targets(k)[field], 0) / src.length);
  };
  const waterKeys = keys.filter(k => waterTotalFor(k) > 0);
  return {
    waterDays: waters.length,
    waterHit: keys.filter(k => waterTotalFor(k) > 0 && waterTotalFor(k) >= targets(k).water).length,
    sleepAvg: sleeps.length ? Math.round(sleeps.reduce((a, b) => a + b) / sleeps.length) : null,
    sleepMin: sleeps.length ? Math.min(...sleeps) : null,
    sleepMax: sleeps.length ? Math.max(...sleeps) : null,
    sleepTimeAvg: times.length ? Math.round(times.reduce((a, b) => a + b) / times.length) : null,
    napCount: naps.length,
    napAvg: naps.length ? Math.round(naps.reduce((a, b) => a + b) / naps.length) : null,
    sleepWithNapsAvg: naps.length && withNap.length ? Math.round(withNap.reduce((a, b) => a + b) / withNap.length) : null,
    activeAvg: actives.length ? Math.round(actives.reduce((a, b) => a + b) / actives.length) : null,
    checkins: Math.max(sleeps.length, times.length, actives.length),
    loggedDays: logged.length,
    avgKcal: logged.length ? Math.round(kcal / logged.length) : 0,
    avgProtein: logged.length ? Math.round(protein / logged.length) : 0,
    avgSodium: logged.length ? Math.round(sodium / logged.length) : 0,
    proteinHit,
    tKcal: avgTarget(logged, 'calories'),
    tProtein: avgTarget(logged, 'protein'),
    tSodium: avgTarget(logged, 'sodium'),
    tWater: avgTarget(waterKeys, 'water'),
    targetsVaried: new Set(keys.map(k => targets(k).calories)).size > 1,
    ...energyBalance(keys),
    km: runs.reduce((s, r) => s + (r.km || 0), 0),
    runN: runs.length,
    gymN: gym.length,
    ppl: GYM_TYPES.map(g => (byType[g.type] ? `${byType[g.type]}× ${g.label.toLowerCase()}` : null)).filter(Boolean).join(' · '),
    others: others.map(a => a.name),
    othersKcal: others.reduce((s, a) => s + (a.kcal || 0), 0),
    weightDelta: ws.length >= 2 ? ws[ws.length - 1].kg - ws[0].kg : null,
  };
}

// Eaten vs burned across a week, per day and averaged.
//
// Burn is built from inputs the user controls: a resting baseKcal(), plus
// digestion (10% of what was eaten, added 11 Oct), plus walking priced from
// their step count, plus logged workouts. Steps a run already accounts for
// are deducted first, so a 5km run isn't paid twice.
// (Replaced the watch's active-calorie figure on 8 Aug at their request.)
//
// This is presentation only. Burned calories still do not extend the daily
// budget — that was a deliberate decision and this must not quietly undo it.
// A day with no step count has NO usable burn figure. Walking is the largest
// movable part of this model, so without steps the estimate collapses to the
// flat base and the day reads as a big surplus purely because nothing was
// recorded — the user walked, the app just doesn't know it. Scoring those days
// made the strip look relentlessly orange and manufactured a deficit that
// never existed. An unmeasured day is now blank, not bad.
function energyBalance(keys) {
  const today = dateKey();
  const rest = baseKcal();
  const days = keys.map(k => {
    if (k > today) return null;
    const logged = mealsFor(k).length > 0;
    const hasSteps = wellnessFor(k).steps != null;
    const active = Math.round(activityKcal(k));
    const digestion = digestionKcal(k);
    return {
      key: k,
      eaten: logged ? Math.round(mealTotals(k).kcal) : null,
      active,
      digestion,
      total: hasSteps ? rest + digestion + active : null,   // null = burn unknown
      hasSteps,
    };
  });
  const scored = days.filter(d => d && d.eaten != null && d.total != null);
  const unmeasured = days.filter(d => d && d.eaten != null && d.total == null).length;
  const avg = (arr, f) => (arr.length ? Math.round(arr.reduce((s, x) => s + f(x), 0) / arr.length) : null);
  return {
    ebRest: rest,
    ebDays: days,
    ebAvgEaten: avg(scored, d => d.eaten),
    ebAvgActive: avg(scored, d => d.active),
    ebAvgDigestion: avg(scored, d => d.digestion),
    ebAvgTotal: avg(scored, d => d.total),
    ebNet: scored.length ? Math.round(scored.reduce((s, d) => s + (d.eaten - d.total), 0) / scored.length) : null,
    ebSumNet: scored.length ? Math.round(scored.reduce((s, d) => s + (d.eaten - d.total), 0)) : null,
    ebDaysCounted: scored.length,
    ebDaysUnmeasured: unmeasured,
  };
}

// Seven-day intake chart for the weekly review: one bar per logged day
// against the target line; over-target days turn red. The target is read per
// day, so a week spanning a target change draws a step rather than pretending
// today's number applied all week.
function weekKcalChart(keys) {
  const today = dateKey();
  const vals = keys.map(k => (k <= today && mealsFor(k).length ? mealTotals(k).kcal : null));
  if (!vals.some(v => v != null)) return '';
  const goals = keys.map(k => targets(k).calories);
  const W = 460, H = 128, pad = 6, bw = W / 7, top = 18, base = H - 22;
  const max = Math.max(...goals.map(g => g * 1.2), ...vals.filter(v => v != null));
  const Y = v => base - (v / max) * (base - top);
  const bars = keys.map((k, i) => {
    const x = i * bw + pad, w = bw - pad * 2, v = vals[i];
    const day = `<text class="axis" x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${fmtDate(k).slice(0, 3)}</text>`;
    if (v == null) return day;
    return `
      <rect class="bar" x="${x}" y="${r1(Y(v))}" width="${w}" height="${Math.max(r1(base - Y(v)), 1.5)}" rx="4" style="fill:${v > goals[i] ? 'var(--red)' : 'var(--accent)'}"/>
      <text class="axis" x="${x + w / 2}" y="${r1(Y(v)) - 4}" text-anchor="middle">${r0(v)}</text>
      ${day}`;
  }).join('');
  const goalLine = goals.map((g, i) =>
    `<line class="goal" x1="${r1(i * bw)}" y1="${r1(Y(g))}" x2="${r1((i + 1) * bw)}" y2="${r1(Y(g))}"/>`).join('');
  const last = goals[goals.length - 1];
  const label = goals.every(g => g === last) ? `target ${last}` : `target ${Math.min(...goals)}–${Math.max(...goals)}`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    ${goalLine}
    <text class="axis" x="${W}" y="${r1(Y(last)) - 4}" text-anchor="end" fill="var(--green)">${label}</text>
    ${bars}
  </svg>`;
}

function weeklyReviewCard() {
  const keys = weekKeys(parseKey(addDays(dateKey(), reviewWeek * 7)));
  const wr = weekReview(keys);
  const today = dateKey();
  const range = `${fmtDate(keys[0], { weekday: false })} – ${fmtDate(keys[6], { weekday: false })}`;
  const label = reviewWeek === 0 ? 'This week' : reviewWeek === -1 ? 'Last week' : range;
  const dKg = wr.weightDelta;

  // Meter: the fill carries the state; the value stays in text ink. Width
  // caps at 100% so an overshoot reads by colour, not size.
  const meter = (name, val, max, color, disp) => `
    <div class="macro-bar">
      <div class="row"><span class="muted">${name}</span><span>${disp}</span></div>
      <div class="track"><div class="fill" style="width:${clamp((val / max) * 100, 0, 100)}%;background:${color}"></div></div>
    </div>`;

  // Tick row: ✓ when the day's value meets the target, otherwise the deficit
  // (how far short). Days with nothing tracked yet stay blank.
  const tickRow = (valueOn, targetOn, fmtMiss) => keys.map(k => {
    const val = k <= today ? valueOn(k) : null;
    const target = targetOn(k);
    const hit = val != null && val >= target;
    return `
    <div class="day-cell ${k === today ? 'today' : ''} ${hit ? 'hit' : ''}">
      <div class="dot">${hit ? '✓' : val != null ? `<span class="miss">-${fmtMiss(target - val)}</span>` : ''}</div>
      <div class="dname">${fmtDate(k).slice(0, 3)}</div>
    </div>`;
  }).join('');
  const proteinDots = tickRow(k => (mealsFor(k).length ? mealTotals(k).protein : null), k => targets(k).protein, d => r0(d));
  const waterDots = tickRow(k => waterTotalFor(k) || null, k => targets(k).water, d => r1(d / 1000));

  const tile = (val, lbl, color) => `
    <div><div class="tval"${color ? ` style="color:${color}"` : ''}>${val}</div><div class="tlabel">${lbl}</div></div>`;

  return `
  <div class="card">
    <div class="row between">
      <h2 style="margin:0">Weekly review</h2>
      <div class="row" style="gap:6px">
        <button class="btn small" id="wr-prev">‹</button>
        <b class="small" style="min-width:76px;text-align:center">${label}</b>
        <button class="btn small" id="wr-next" ${reviewWeek >= 0 ? 'disabled' : ''}>›</button>
      </div>
    </div>
    <p class="small muted" style="margin:4px 0 14px">${range}${wr.loggedDays ? ` · ${wr.loggedDays} day${wr.loggedDays === 1 ? '' : 's'} logged` : ''}</p>
    ${wr.loggedDays ? `
    ${weekKcalChart(keys)}
    <div class="macro-bars" style="margin:12px 0 14px">
      ${meter('Avg calories', wr.avgKcal, wr.tKcal, wr.avgKcal > wr.tKcal ? 'var(--red)' : 'var(--accent)', `<b>${wr.avgKcal}</b><span class="muted"> / ${wr.tKcal} kcal</span>`)}
      ${meter('Avg protein', wr.avgProtein, wr.tProtein, 'var(--green)', `<b>${wr.avgProtein}</b><span class="muted"> / ${wr.tProtein} g</span>`)}
      ${meter('Avg sodium', wr.avgSodium, wr.tSodium, wr.avgSodium > wr.tSodium ? 'var(--red)' : 'var(--accent)', `<b>${wr.avgSodium}</b><span class="muted"> / ${wr.tSodium} mg</span>`)}
    </div>
    ${wr.targetsVaried ? '<p class="small muted" style="margin:-6px 0 12px">Targets changed during this week — each day is graded against the target that was live then.</p>' : ''}
    <div class="row between" style="font-size:12.5px;margin-bottom:4px">
      <span class="muted">Protein ≥ ${wr.tProtein}g <span style="opacity:.7">(misses show g short)</span></span>
      <span><b>${wr.proteinHit}</b><span class="muted"> / ${wr.loggedDays} logged</span></span>
    </div>
    <div class="wr-days">${proteinDots}</div>`
    : '<p class="small muted" style="margin-bottom:14px">No meals logged this week.</p>'}
    <div class="row between" style="font-size:12.5px;margin-bottom:4px">
      <span class="muted">Water ≥ ${fmtWater(wr.tWater)} <span style="opacity:.7">(misses show L short)</span></span>
      <span><b>${wr.waterHit}</b><span class="muted"> / ${wr.waterDays} tracked</span></span>
    </div>
    <div class="wr-days">${waterDots}</div>

    ${wr.ebDaysCounted ? `
    <div class="row between" style="font-size:12.5px;margin:14px 0 4px">
      <span class="muted">Eaten vs burned <span style="opacity:.7">(per day, − is a deficit)</span></span>
      <span class="${wr.ebNet <= 0 ? '' : 'muted'}"><b style="color:${wr.ebNet <= 0 ? 'var(--green)' : 'var(--orange)'}">${wr.ebNet > 0 ? '+' : ''}${wr.ebNet}</b><span class="muted"> avg${wr.ebDaysUnmeasured ? ` of ${wr.ebDaysCounted} day${wr.ebDaysCounted > 1 ? 's' : ''}` : ''}</span></span>
    </div>
    <div class="wr-days">
      ${wr.ebDays.map(d => {
        if (!d) return '<div class="day-cell"><div class="dot"></div><div class="dname"></div></div>';
        // No steps logged = no burn figure = no score. A dash, not a verdict.
        const net = d.eaten == null || d.total == null ? null : d.eaten - d.total;
        const noSteps = d.eaten != null && d.total == null;
        return `
        <div class="day-cell ${d.key === today ? 'today' : ''}">
          <div class="dot" style="${net == null ? '' : `background:${net <= 0 ? 'rgba(61,220,151,.16)' : 'rgba(255,176,84,.16)'};border-color:${net <= 0 ? 'var(--green)' : 'var(--orange)'}`}">
            <span style="font-size:9.5px;font-weight:700;letter-spacing:-.5px;color:var(--muted)${net == null ? '' : `;color:${net <= 0 ? 'var(--green)' : 'var(--orange)'}`}">${net == null ? (noSteps ? '–' : '') : (net > 0 ? '+' : '') + r0(net)}</span>
          </div>
          <div class="dname">${fmtDate(d.key).slice(0, 3)}</div>
        </div>`;
      }).join('')}
    </div>
    <p class="small muted" style="margin:-8px 0 0">Avg eaten <b>${wr.ebAvgEaten}</b> vs burned <b>${wr.ebAvgTotal}</b> — base ${wr.ebRest} + digestion ${wr.ebAvgDigestion} + steps &amp; workouts ${wr.ebAvgActive}. Burned is an estimate and doesn't add to your budget.${wr.ebDaysUnmeasured ? ` <b>${wr.ebDaysUnmeasured} day${wr.ebDaysUnmeasured > 1 ? 's' : ''}</b> had no step count, so ${wr.ebDaysUnmeasured > 1 ? 'they are' : 'it is'} left out — without steps there's no way to tell a big day from a lazy one.` : ''}</p>
    ` : ''}

    ${wr.sleepAvg != null || wr.sleepTimeAvg != null ? `
    <div class="macro-bars" style="margin:14px 0">
      ${wr.sleepAvg != null ? meter('Avg sleep score', wr.sleepAvg, 100, wr.sleepAvg >= SLEEP.goodScore ? 'var(--green)' : wr.sleepAvg < SLEEP.roughScore ? 'var(--orange)' : 'var(--accent)', `<b>${wr.sleepAvg}</b><span class="muted"> / 100 · range ${wr.sleepMin}–${wr.sleepMax}</span>`) : ''}
      ${wr.sleepTimeAvg != null ? meter('Avg sleep time', wr.sleepTimeAvg, 480, wr.sleepTimeAvg >= SLEEP.goodMins ? 'var(--green)' : wr.sleepTimeAvg < SLEEP.roughMins ? 'var(--orange)' : 'var(--accent)', `<b>${fmtSleep(wr.sleepTimeAvg)}</b><span class="muted"> / 8h</span>`) : ''}
      ${wr.napCount ? `<p class="small muted" style="margin:2px 0 0">💤 ${wr.napCount} nap${wr.napCount === 1 ? '' : 's'}, avg <b style="color:var(--text)">${fmtNap(wr.napAvg)}</b>${wr.sleepWithNapsAvg != null ? ` — night + naps averages <b style="color:var(--text)">${fmtSleep(wr.sleepWithNapsAvg)}</b>` : ''}</p>` : ''}
    </div>` : ''}
    <div class="grid3" style="text-align:center;border-top:1px solid var(--line);padding-top:12px">
      ${tile(r1(wr.km), wr.runN ? `km · ${wr.runN} run${wr.runN === 1 ? '' : 's'}` : 'run km')}
      ${tile(wr.gymN, wr.ppl || 'gym sessions')}
      ${dKg == null
        ? tile('—', 'kg change', 'var(--muted)')
        : tile((dKg > 0 ? '+' : '') + r1(dKg), 'kg this week', dKg <= 0 ? 'var(--green)' : 'var(--orange)')}
    </div>
    ${wr.others.length ? `<p class="small muted" style="margin:10px 0 0;text-align:center">🥾 ${esc(wr.others.join(', '))} · ${r0(wr.othersKcal)} active kcal</p>` : ''}
    <div class="totals-strip" style="margin-top:12px">
      ${wr.activeAvg == null
        ? tile('—', 'avg steps', 'var(--muted)')
        : tile(r0(wr.activeAvg).toLocaleString(), 'avg steps')}
      ${tile(`${wr.checkins}/7`, 'check-ins')}
    </div>
  </div>`;
}

// A change tile that stays grey while the number is inside its measurement
// error. Colouring a -0.4cm wobble green would sell noise as progress, which
// is the exact mistake the waist card exists to avoid.
function deltaTile(delta, noise, label) {
  const colour = delta == null ? 'var(--muted)'
    : Math.abs(delta) < noise ? 'var(--muted)'
      : delta < 0 ? 'var(--green)' : 'var(--orange)';
  const text = delta == null ? '—' : (delta > 0 ? '+' : '') + delta;
  return `<div><div style="font-size:20px;font-weight:750;color:${colour}">${text}</div><div class="small muted">${label}</div></div>`;
}

// Reads the waist/weight pair, and refuses to read it when the numbers are
// too small or too few to mean anything. A single tape reading carries about
// +/-1cm of error, and three weeks of real recomposition may only move the
// waist half that — so naming "recomp" or "stall" off a 0.5cm difference is
// announcing a coin flip. Better to say "not yet" and keep measuring.
function waistVerdict(bc) {
  if (!bc || bc.waistDelta == null) return null;

  const weeksShort = Math.max(
    BODY_MIN_POINTS - bc.points,
    Math.ceil((BODY_MIN_SPAN_DAYS - bc.spanDays) / 7),
  );
  if (weeksShort > 0) {
    return [`Too early to read. ${weeksShort} more weekly measurement${weeksShort > 1 ? 's' : ''} and this will start meaning something.`, 'var(--muted)'];
  }

  const down = bc.waistDelta <= -WAIST_NOISE_CM, up = bc.waistDelta >= WAIST_NOISE_CM;
  const kg = bc.weightDelta;
  const kgFlat = kg != null && Math.abs(kg) < WEIGHT_NOISE_KG;
  const kgDown = kg != null && kg <= -WEIGHT_NOISE_KG;

  if (down && kgFlat) return ['Waist down, weight steady — fat down and muscle holding. Keep going, change nothing.', 'var(--green)'];
  if (down && kgDown) return ['Waist and weight both down — losing fat.', 'var(--green)'];
  if (down) return ['Waist down — fat is coming off.', 'var(--green)'];
  if (up) return ['Waist up — worth a look at intake.', 'var(--orange)'];

  // Waist sits inside the tape's own error. That is NOT the same as "nothing
  // is happening", and calling a stall here is what would wrongly trigger a
  // calorie cut. Only a long flat run earns that word.
  if (bc.spanDays >= BODY_STALL_SPAN_DAYS && kgFlat) {
    return [`Neither has moved over ${Math.round(bc.spanDays / 7)} weeks — that's a genuine stall now, not measurement error.`, 'var(--orange)'];
  }
  return [`Waist has moved less than the tape's own error (±${WAIST_NOISE_CM}cm), so this can't tell recomposition from a stall yet. Keep measuring.`, 'var(--muted)'];
}

// 🏆 Every night with a perfect sleep score of 100 (12 Dec 2026, the owner's
// request), newest first, with how long it lasted. A new one in the last
// week is marked. Until the first, the best night so far stands in, so the
// card says what there is to beat.
function sleepHallOfFame() {
  const nights = Object.entries(state.wellness || {})
    .filter(([, w]) => typeof w?.sleep === 'number')
    .map(([d, w]) => ({ d, score: w.sleep, mins: w.sleepMins }));
  if (!nights.length) return '';
  const perfect = nights.filter(n => n.score >= 100).sort((a, b) => b.d.localeCompare(a.d));
  const today = dateKey();
  const yearOf = d => (d.slice(0, 4) !== today.slice(0, 4) ? ` ${d.slice(0, 4)}` : '');
  if (!perfect.length) {
    const best = nights.reduce((a, b) => (b.score > a.score || (b.score === a.score && b.d > a.d) ? b : a));
    return `
  <div class="card">
    <h2 style="margin:0">🏆 Sleep hall of fame</h2>
    <p class="small muted" style="margin:8px 0 0">For every night that scores a perfect 100. None yet: the best so far is <b>${best.score}</b> on ${fmtDate(best.d)}${yearOf(best.d)}.</p>
  </div>`;
  }
  return `
  <div class="card">
    <div class="row between">
      <h2 style="margin:0">🏆 Sleep hall of fame</h2>
      <span class="badge green">${perfect.length} perfect night${perfect.length === 1 ? '' : 's'}</span>
    </div>
    ${perfect.map(n => `
      <div class="item" style="padding:8px 0">
        <span>${daysBetween(n.d, today) <= 7 ? '🆕' : '💯'} <b>${fmtDate(n.d)}${yearOf(n.d)}</b></span>
        <span class="small muted">${n.mins ? fmtSleep(n.mins) : ''}</span>
      </div>`).join('')}
  </div>`;
}

function renderProgress() {
  const p = state.profile;
  const t = targets();
  const w = latestWeight();
  const trend = weightTrend(28);
  const trendWk = trend ? trend.kgPerDay * 7 : null;

  view.innerHTML = `
  <h1 style="margin-bottom:14px">Progress</h1>

  <div class="card">
    <div class="row between">
      <h2 style="margin:0">Weight</h2>
      <button class="btn primary small" id="w-add">+ Log weight</button>
    </div>
    <div class="grid3" style="margin:12px 0;text-align:center">
      <div><div style="font-size:20px;font-weight:750">${w ? r1(w) : '—'}</div><div class="small muted">current kg</div></div>
      <div><div style="font-size:20px;font-weight:750;color:${trendWk == null ? 'var(--muted)' : trendWk <= 0 ? 'var(--green)' : 'var(--orange)'}">${trendWk == null ? '—' : (trendWk > 0 ? '+' : '') + r1(trendWk)}</div><div class="small muted">kg / week</div></div>
      <div><div style="font-size:20px;font-weight:750">${p.goalWeightKg}</div><div class="small muted">goal kg</div></div>
    </div>
    ${weightChart()}
  </div>

  ${(() => {
    const bc = bodyChange(28);
    const cm = latestWaist();
    // Weight alone can't tell recomposition from a stall. Waist read against
    // the SAME window can, so the two are shown together with a plain reading.
    const verdict = waistVerdict(bc);
    return `
  <div class="card">
    <div class="row between">
      <h2 style="margin:0">Waist</h2>
      <button class="btn primary small" id="wa-add">+ Log waist</button>
    </div>
    ${cm == null
      ? '<p class="small muted" style="margin-top:10px">No measurements yet. Weight alone can\'t tell fat loss from muscle gain — a weekly waist reading can. Same spot, fasted, on waking.</p>'
      : `
    <div class="grid3" style="margin:12px 0;text-align:center">
      <div><div style="font-size:20px;font-weight:750">${r1(cm)}</div><div class="small muted">current cm</div></div>
      ${deltaTile(bc?.waistDelta, WAIST_NOISE_CM, 'cm / 4 wks')}
      ${deltaTile(bc?.weightDelta, WEIGHT_NOISE_KG, 'kg, same span')}
    </div>
    ${verdict ? `<p class="small" style="color:${verdict[1]};margin-top:4px">${verdict[0]}</p>` : '<p class="small muted" style="margin-top:4px">Log a second measurement a week apart to read a trend.</p>'}`}
  </div>`;
  })()}

  <div class="card">
    <div class="row between">
      <h2 style="margin:0">Targets</h2>
      <span class="badge ${t.mode === 'auto' ? 'green' : 'orange'}">${t.mode === 'auto' ? 'Auto' : 'Manual'}</span>
    </div>
    <div class="totals-strip" style="margin:12px 0">
      <div><div class="tval">${t.calories}</div><div class="tlabel">kcal</div></div>
      <div><div class="tval">${t.protein}g</div><div class="tlabel">protein</div></div>
      <div><div class="tval">${t.carbs}g</div><div class="tlabel">carbs</div></div>
      <div><div class="tval">${t.fat}g</div><div class="tlabel">fat</div></div>
      <div><div class="tval">${t.fibre}g</div><div class="tlabel">fibre ≥</div></div>
      <div><div class="tval">${t.sodium}</div><div class="tlabel">sodium mg ≤</div></div>
      <div><div class="tval">${fmtWater(t.water)}</div><div class="tlabel">water ≥</div></div>
    </div>
    <p class="small muted" style="margin-bottom:10px">Auto mode recalculates weekly from your latest weight, and refines your calorie burn estimate once you have ~2 weeks of logged meals and weigh-ins. Fibre, sodium or water you've set yourself stay as you set them.</p>
    <div class="row">
      <button class="btn small" id="t-edit">Edit targets</button>
      <button class="btn small" id="t-recalc">Recalculate now</button>
    </div>
  </div>

  ${weeklyReviewCard()}

  ${sleepHallOfFame()}

  <div class="card">
    <h2>Profile</h2>
    <p class="small muted">${p.sex === 'male' ? 'Male' : 'Female'}, ${p.age} · ${p.heightCm} cm · ${ACTIVITY[p.activity].label.split(' (')[0]} · ${GOAL_RATES.find(g => g.value === p.goalRate)?.label || ''}</p>
    <button class="btn small" id="p-edit" style="margin-top:10px">Edit profile</button>
  </div>

  ${garminCard()}

  <div class="card">
    <h2>Data</h2>
    <div class="row">
      <button class="btn small primary" id="d-export">Back up…</button>
      <button class="btn small" id="d-download">Download</button>
      <button class="btn small" id="d-import">Import</button>
      <input id="d-file" type="file" accept=".json,.txt,application/json,text/plain" class="hidden">
    </div>
    <p class="small muted" style="margin-top:8px">Your data lives only on this phone. Back up weekly — send it to Google Drive or a chat with yourself, so it survives losing the phone. Import restores it on any phone.${state.lastBackup ? ` Last backup: <b>${fmtDate(state.lastBackup)}</b>.` : ' <b>No backup yet.</b>'}</p>
  </div>`;

  view.querySelector('#w-add').addEventListener('click', openWeightModal);
  view.querySelector('#wa-add').addEventListener('click', openWaistModal);
  view.querySelector('#wr-prev').addEventListener('click', () => { reviewWeek--; render(); });
  view.querySelector('#wr-next').addEventListener('click', () => { if (reviewWeek < 0) { reviewWeek++; render(); } });
  view.querySelector('#t-edit').addEventListener('click', openTargetsModal);
  view.querySelector('#t-recalc').addEventListener('click', () => {
    if (state.targets) state.targets.mode = 'auto';
    const note = maybeAutoRecalc({ force: true });
    render();
    toast(note || 'Targets are already up to date');
  });
  view.querySelector('#p-edit').addEventListener('click', openProfileModal);
  view.querySelector('#d-export').addEventListener('click', backUpAndReport);
  view.querySelector('#d-download').addEventListener('click', () => {
    downloadBackup();
    render();
    toast('Backup downloaded 💾');
  });
  view.querySelector('#g-connect')?.addEventListener('click', async () => {
    const athlete = view.querySelector('#g-athlete').value, key = view.querySelector('#g-key').value;
    if (!athlete.trim() || !key.trim()) { toast('Enter both the athlete ID and the API key'); return; }
    try {
      await connectIcu(athlete, key);
      render();
      toast('Connected to Garmin ⌚');
      garminPull(true);
    } catch (e) {
      toast(e.message === 'refused' ? 'intervals.icu refused that ID and key — check both' : "Couldn't reach intervals.icu — try again");
    }
  });
  view.querySelector('#g-pull')?.addEventListener('click', () => garminPull(true));
  view.querySelector('#g-off')?.addEventListener('click', () => {
    clearIcuCreds();
    render();
    toast('Garmin disconnected — the key is gone from this phone');
  });
  const fileInput = view.querySelector('#d-file');
  view.querySelector('#d-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    if (!f) return;
    try {
      importData(await f.text());
      render();
      toast('Backup imported');
    } catch {
      toast('Import failed — not a valid backup file');
    }
  });
}

// Garmin, through intervals.icu (see garmin.js). Connected, it fills sleep
// and steps by itself whenever the app opens or comes back to the front.
function garminCard() {
  if (icuCreds()) {
    const at = lastPulled();
    return `
  <div class="card">
    <h2>⌚ Garmin</h2>
    <p class="small muted">Connected through intervals.icu. Sleep, sleep score and steps fill themselves in when you open the app — only into empty boxes, so anything you type stays yours.${at ? ` Last checked ${fmtDate(dateKey(new Date(at)))}, ${new Date(at).toTimeString().slice(0, 5)}.` : ''}</p>
    <div class="row" style="gap:8px;margin-top:10px">
      <button class="btn small" id="g-pull">Check now</button>
      <button class="btn small" id="g-off">Disconnect</button>
    </div>
  </div>`;
  }
  return `
  <div class="card">
    <h2>⌚ Garmin</h2>
    <p class="small muted" style="margin-bottom:10px">Fill in sleep and steps from your watch, through a free intervals.icu account connected to Garmin. Both of these are on intervals.icu under Settings → Developer Settings.</p>
    <label class="field"><span>Athlete ID</span><input id="g-athlete" placeholder="i123456" autocomplete="off" autocapitalize="off"></label>
    <label class="field"><span>API key</span><input id="g-key" type="password" autocomplete="off"></label>
    <button class="btn small primary" id="g-connect">Connect</button>
    <p class="small muted" style="margin-top:8px">The key stays on this phone only: never in a backup file, never sent anywhere but intervals.icu. Treat it like a password.</p>
  </div>`;
}

// force = a tap, which says what happened either way; the automatic checks
// stay quiet unless they filled something. A fill never redraws the screen
// under someone mid-typing or with a sheet open — it shows on the next draw.
async function garminPull(force = false) {
  try {
    const before = garminPending().length;
    const got = await pullFromGarmin({ force });
    if (got == null) return;
    const { filled, workouts } = got;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || !modalRoot.classList.contains('hidden');
    if ((filled.length || workouts !== before) && !typing) render();
    const said = [];
    if (filled.length) said.push(`filled in ${filled.map(d => fmtDate(d).slice(0, 3)).join(', ')}`);
    if (workouts > before) said.push(`${workouts} workout${workouts === 1 ? '' : 's'} to review`);
    if (said.length) toast(`⌚ Garmin: ${said.join(' · ')}`);
    else if (force) toast('Nothing new from Garmin yet');
  } catch (e) {
    if (force) toast(e.message === 'refused' ? 'intervals.icu refused the key — reconnect under Progress' : "Couldn't reach intervals.icu");
  }
}

// New workouts from Garmin wait here until reviewed — nothing is added
// without a tap. Shown on Home and Train.
function garminBanner() {
  const n = garminPending().length;
  return n ? `<div class="note">⌚ <b>${n} new workout${n === 1 ? '' : 's'} from Garmin</b> <button class="btn ghost small" id="gw-review">Review</button></div>` : '';
}

// The gym type for a Garmin strength session: Garmin can't tell push from
// pull, so it starts on whatever that day's planner says, and must be picked
// if nothing is planned.
function plannedGymType(key) {
  for (const s of PLAN_SLOTS) {
    const k = planKind(planFor(key)[s.id]);
    if (k?.group === 'gym') return k.id;
  }
  return '';
}

// Something already logged by hand that looks like the same workout — so the
// first weeks don't double up. Unticked by default; ticking adds it anyway.
function loggedTwin(w) {
  // A treadmill run typed by hand carries the belt's distance, not the
  // watch's guess, so any hand-logged treadmill run that day is its twin.
  if (w.typeIn) return state.runs.find(r => r.date === w.date && !r.icu && (r.where === 'treadmill' || Math.abs(r.km - w.km) <= Math.max(0.3, 0.1 * w.km)));
  if (w.kind === 'run') return state.runs.find(r => r.date === w.date && Math.abs(r.km - w.km) <= Math.max(0.3, 0.1 * w.km));
  if (w.kind === 'gym') return state.gym.find(g => g.date === w.date);
  return (state.activities || []).find(a => a.date === w.date && a.name.toLowerCase() === w.name.toLowerCase());
}

function openGarminReview() {
  const list = garminPending().map(w => ({ w: withPlannedStrides(w), twin: loggedTwin(w), gymType: w.kind === 'gym' ? plannedGymType(w.date) : '' }));
  if (!list.length) return;
  const icon = { run: '🏃', gym: '🏋️', other: '🥾' };
  const kcalText = w => (w.kcal != null ? `${r0(w.kcal)} active kcal <span class="muted">(Garmin's total ${r0(w.totalKcal)}, minus resting)</span>` : 'no calories from Garmin');
  const m = openModal(`
    <h2>⌚ New from Garmin</h2>
    <p class="small muted" style="margin-bottom:10px">Tick what to add. Anything left unticked won't be offered again.</p>
    ${list.map(({ w, twin, gymType }, i) => w.typeIn ? `
      <div class="item" style="align-items:flex-start;gap:10px">
        <span style="width:20px;margin-top:2px">🏠</span>
        <div style="flex:1">
          <div class="title">Treadmill run <span class="muted small">· ${fmtDate(w.date)}</span></div>
          <div class="sub">${w.min ? `${fmtRunTime(w.min)} · ` : ''}${w.hr ? `♥ ${w.hr} · ` : ''}${kcalText(w)}${w.splits?.some(s => !s.rest && !s.strides) ? ` · ${w.splits.filter(s => !s.rest && !s.strides).length} sets` : ''}${w.splits?.some(s => s.strides) ? ' · strides' : ''}</div>
          ${twin
    ? `<div class="sub" style="color:var(--orange)">You've logged a treadmill run by hand that day (${r1(twin.km)} km), so this one is skipped.</div>`
    : `<div class="row" style="gap:6px;margin-top:6px"><button type="button" class="btn small primary" data-typein="${i}">Add the belt's pace</button><button type="button" class="btn small" data-skip="${i}">Skip</button></div>`}
        </div>
      </div>` : `
      <div class="item" style="align-items:flex-start;gap:10px">
        <input type="checkbox" data-take="${i}" ${twin ? '' : 'checked'} style="margin-top:4px;width:20px;height:20px">
        <div style="flex:1">
          <div class="title">${icon[w.kind]} ${w.kind === 'run' ? `Run · ${r1(w.km)} km` : esc(w.kind === 'gym' ? 'Gym session' : w.name)} <span class="muted small">· ${fmtDate(w.date)}</span></div>
          <div class="sub">${w.kind === 'run' && w.min ? `${fmtRunTime(w.min)} · ${pace(w)} /km · ` : ''}${w.hr ? `♥ ${w.hr} · ` : ''}${kcalText(w)}${w.steps ? ` · ~${w.steps.toLocaleString()} steps taken out of the day's count` : ''}</div>
          ${w.splits ? `<div class="sub">${esc(splitsText(w.splits))}</div>` : ''}
          ${twin ? `<div class="sub" style="color:var(--orange)">Looks already logged by hand${w.kind === 'run' ? ` (${r1(twin.km)} km)` : ''} — tick to add it anyway.</div>` : ''}
          ${w.kind === 'gym' ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">${gymChoices(gymType).map(t => `<button type="button" class="btn small ${t.type === gymType ? 'primary' : ''}" data-gt="${i}" data-type="${t.type}">${t.ico} ${t.label}</button>`).join('')}</div>` : ''}
        </div>
      </div>`).join('')}
    <button class="btn primary block" id="gw-add" style="margin-top:10px">Add ticked</button>
    <button class="btn block" id="gw-later" style="margin-top:8px">Later</button>`);
  for (const b of m.querySelectorAll('[data-gt]')) {
    b.addEventListener('click', () => {
      const i = Number(b.dataset.gt);
      list[i].gymType = b.dataset.type;
      for (const o of m.querySelectorAll(`[data-gt="${i}"]`)) o.classList.toggle('primary', o === b);
    });
  }
  // Treadmill runs open the run form, so they're never part of "Add ticked";
  // one already typed by hand that day is simply covered.
  for (const b of m.querySelectorAll('[data-typein]')) {
    b.addEventListener('click', () => { closeModal(); openRunModal(null, list[Number(b.dataset.typein)].w); });
  }
  for (const b of m.querySelectorAll('[data-skip]')) {
    b.addEventListener('click', () => {
      markGarminSeen(list[Number(b.dataset.skip)].w.icu);
      b.closest('.item').remove();
      toast('Skipped — it won\'t be offered again');
      if (!garminPending().length) { closeModal(); render(); }
    });
  }
  m.querySelector('#gw-later').addEventListener('click', () => { closeModal(); render(); });
  m.querySelector('#gw-add').addEventListener('click', () => {
    const items = list.filter(x => !x.w.typeIn)
      .map(x => ({ ...x, take: m.querySelector(`[data-take="${list.indexOf(x)}"]`).checked }));
    if (items.some(x => x.take && x.w.kind === 'gym' && !x.gymType)) { toast('Pick push, pull or legs for the gym session'); return; }
    for (const x of list) if (x.w.typeIn && x.twin && garminPending().includes(x.w)) markGarminSeen(x.w.icu);
    const added = importWorkouts(items);
    closeModal();
    render();
    const left = garminPending().length;
    toast(added ? `Added ${added} from Garmin ⌚${left ? ` · ${left} treadmill run${left === 1 ? '' : 's'} still to fill in` : ''}`
      : left ? `${left} treadmill run${left === 1 ? '' : 's'} still to fill in` : 'Skipped — they won\'t be offered again');
  });
}

function openWeightModal() {
  const m = openModal(`
    <h2>Log weight</h2>
    <label class="field"><span>Date</span><input id="w-date" type="date" value="${dateKey()}"></label>
    <label class="field"><span>Weight (kg)</span><input id="w-kg" type="number" inputmode="decimal" step="0.1" placeholder="${latestWeight() || 70}"></label>
    <button class="btn primary block" id="w-save">Save</button>
  `);
  m.querySelector('#w-save').addEventListener('click', () => {
    const kg = Number(m.querySelector('#w-kg').value);
    const date = m.querySelector('#w-date').value || dateKey();
    if (!kg) { toast('Enter a weight'); return; }
    state.weights = state.weights.filter(x => x.date !== date);
    state.weights.push({ date, kg });
    state.weights.sort((a, b) => a.date.localeCompare(b.date));
    save();
    const note = maybeAutoRecalc();
    closeModal();
    render();
    toast(note || 'Weight logged');
  });
}

function openWaistModal() {
  const m = openModal(`
    <h2>Log waist</h2>
    <p class="small muted" style="margin-bottom:12px">Same spot each time — around the navel, tape snug but not compressing, after breathing out. Measure fasted on waking, like your weigh-in, or it isn't comparable.</p>
    <label class="field"><span>Date</span><input id="wa-date" type="date" value="${dateKey()}"></label>
    <label class="field"><span>Waist (cm)</span><input id="wa-cm" type="number" inputmode="decimal" step="0.1" placeholder="${latestWaist() || 78}"></label>
    <button class="btn primary block" id="wa-save2">Save</button>
  `);
  m.querySelector('#wa-save2').addEventListener('click', () => {
    const cm = Number(m.querySelector('#wa-cm').value);
    const date = m.querySelector('#wa-date').value || dateKey();
    if (!cm) { toast('Enter a measurement'); return; }
    state.waists = state.waists.filter(x => x.date !== date);
    state.waists.push({ date, cm });
    state.waists.sort((a, b) => a.date.localeCompare(b.date));
    save();
    closeModal();
    render();
    toast('Waist logged');
  });
}

function openTargetsModal() {
  const t = targets();
  const m = openModal(`
    <h2>Edit targets</h2>
    <div class="grid2">
      <label class="field"><span>Calories</span><input id="t-kcal" type="number" value="${t.calories}"></label>
      <label class="field"><span>Protein (g)</span><input id="t-p" type="number" value="${t.protein}"></label>
      <label class="field"><span>Carbs (g)</span><input id="t-c" type="number" value="${t.carbs}"></label>
      <label class="field"><span>Fat (g)</span><input id="t-f" type="number" value="${t.fat}"></label>
      <label class="field"><span>Fibre (g, minimum)</span><input id="t-fib" type="number" value="${t.fibre}"></label>
      <label class="field"><span>Sodium (mg, limit)</span><input id="t-na" type="number" value="${t.sodium}"></label>
      <label class="field"><span>Water (ml, minimum)</span><input id="t-water" type="number" value="${t.water}"></label>
    </div>
    <p class="small muted" style="margin-bottom:12px">Changing calories, protein, carbs or fat switches targets to <b>Manual</b> — they'll stay fixed until you tap "Recalculate now". Fibre, sodium and water are yours to set: changing only those keeps auto-adjust on, and it won't overwrite them.</p>
    <button class="btn primary block" id="t-save">Save targets</button>
  `);
  m.querySelector('#t-save').addEventListener('click', () => {
    const val = (id, cur) => Number(m.querySelector(id).value) || cur;
    const next = {
      calories: val('#t-kcal', t.calories),
      protein: val('#t-p', t.protein),
      carbs: val('#t-c', t.carbs),
      fat: val('#t-f', t.fat),
      fibre: val('#t-fib', t.fibre),
      sodium: val('#t-na', t.sodium),
      water: val('#t-water', t.water),
    };
    // Only calories and macros are what auto-adjust computes, so only
    // overriding those means taking them off auto. Before this, changing the
    // water target alone silently ended weekly adjustment.
    const macrosEdited = ['calories', 'protein', 'carbs', 'fat'].some(k => next[k] !== t[k]);
    const handSet = { ...(state.targets?.handSet || {}) };
    for (const k of PREFERENCE_TARGETS) if (next[k] !== t[k]) handSet[k] = true;
    const mode = macrosEdited ? 'manual' : (state.targets?.mode || 'manual');
    recordTargetChange(state.targets);
    state.targets = { ...next, handSet, mode, updatedAt: dateKey() };
    save();
    closeModal();
    render();
    toast(mode === 'manual' ? 'Targets saved (manual mode)' : 'Targets saved — auto-adjust still on');
  });
}

function openProfileModal() {
  const p = state.profile;
  const m = openModal(`
    <h2>Edit profile</h2>
    <label class="field"><span>Sex</span>
      <select id="p-sex"><option value="male" ${p.sex === 'male' ? 'selected' : ''}>Male</option><option value="female" ${p.sex === 'female' ? 'selected' : ''}>Female</option></select></label>
    <div class="grid2">
      <label class="field"><span>Age</span><input id="p-age" type="number" value="${p.age}"></label>
      <label class="field"><span>Height (cm)</span><input id="p-height" type="number" value="${p.heightCm}"></label>
      <label class="field"><span>Goal weight (kg)</span><input id="p-goal" type="number" step="0.1" value="${p.goalWeightKg}"></label>
      <label class="field"><span>Goal pace</span>
        <select id="p-rate">${GOAL_RATES.map(g => `<option value="${g.value}" ${g.value === p.goalRate ? 'selected' : ''}>${g.label}</option>`).join('')}</select></label>
    </div>
    <label class="field"><span>Activity level</span>
      <select id="p-activity">${Object.entries(ACTIVITY).map(([k, v]) => `<option value="${k}" ${k === p.activity ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
    <button class="btn primary block" id="p-save">Save profile</button>
  `);
  m.querySelector('#p-save').addEventListener('click', () => {
    p.sex = m.querySelector('#p-sex').value;
    p.age = Number(m.querySelector('#p-age').value) || p.age;
    p.heightCm = Number(m.querySelector('#p-height').value) || p.heightCm;
    p.goalWeightKg = Number(m.querySelector('#p-goal').value) || p.goalWeightKg;
    p.goalRate = Number(m.querySelector('#p-rate').value);
    p.activity = m.querySelector('#p-activity').value;
    save();
    const note = maybeAutoRecalc({ force: true });
    closeModal();
    render();
    toast(note || 'Profile saved');
  });
}

function weightChart() {
  const cutoff = addDays(dateKey(), -90);
  const pts = state.weights.filter(x => x.date >= cutoff);
  if (pts.length < 2) {
    return '<p class="muted small">Log a few weigh-ins to see your trend here.</p>';
  }
  const goal = state.profile.goalWeightKg;
  const W = 460, H = 190, padL = 34, padR = 10, padT = 14, padB = 22;
  const t0 = new Date(pts[0].date).getTime();
  const t1 = new Date(pts[pts.length - 1].date).getTime();
  const span = Math.max(t1 - t0, 86400000);
  const ys = pts.map(x => x.kg);
  const lo = Math.min(...ys, goal) - 0.5;
  const hi = Math.max(...ys, goal) + 0.5;
  const X = t => padL + ((t - t0) / span) * (W - padL - padR);
  const Y = kg => padT + (1 - (kg - lo) / (hi - lo)) * (H - padT - padB);

  const line = pts.map(x => `${r1(X(new Date(x.date).getTime()))},${r1(Y(x.kg))}`).join(' ');
  const dots = pts.slice(-3).map(x =>
    `<circle class="dot" cx="${r1(X(new Date(x.date).getTime()))}" cy="${r1(Y(x.kg))}" r="3.5"/>`).join('');
  const gy = r1(Y(goal));

  return `<svg class="chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <line class="grid-line" x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}"/>
    <line class="grid-line" x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}"/>
    <text class="axis" x="4" y="${padT + 4}">${r1(hi)}</text>
    <text class="axis" x="4" y="${H - padB + 4}">${r1(lo)}</text>
    <line class="goal" x1="${padL}" y1="${gy}" x2="${W - padR}" y2="${gy}"/>
    <text class="axis" x="${W - padR}" y="${gy - 4}" text-anchor="end" fill="var(--green)">goal ${goal}</text>
    <polyline class="series" points="${line}"/>
    ${dots}
    <text class="axis" x="${padL}" y="${H - 6}">${fmtDate(pts[0].date, { weekday: false })}</text>
    <text class="axis" x="${W - padR}" y="${H - 6}" text-anchor="end">${fmtDate(pts[pts.length - 1].date, { weekday: false })}</text>
  </svg>`;
}

// ---------- news ----------

// Per-date report cache. A published report never changes, so a hit lives
// for the whole session. Reports are fetched by their own dated file — never
// a shared "latest" pointer — so a briefing can't render under the wrong day.
//
// No report comes back as one of two reasons, never mixed up (2 Jan 2027: a
// weak signal used to read "Not published yet"): 'missing' is the site saying
// there's no such file, remembered for a minute; 'failed' is any other
// trouble reaching it, which says nothing about the report and is never
// remembered.
const newsReports = new Map();
let newsSel = null; // date selected in the News tab
let newsToday = null; // the day newsSel was last checked against
let newsTimer = 0;

async function loadReport(date, force = false) {
  const hit = newsReports.get(date);
  if (hit?.rep || (hit && !force && Date.now() - hit.at < 60 * 1000)) return hit;
  let got = { rep: null, why: 'failed' };
  try {
    const res = await fetch(`news/reports/${date}.json`, { cache: 'no-store' });
    if (res.ok) got = { rep: await res.json() };
    else if (res.status === 404) got = { rep: null, why: 'missing', at: Date.now() };
  } catch { /* offline, or cut off halfway: 'failed' */ }
  if (got.why === 'failed') newsReports.delete(date);
  else newsReports.set(date, got);
  return got;
}

function newsDays() {
  const today = dateKey();
  return [
    { date: today, label: 'Today' },
    { date: addDays(today, -1), label: 'Yesterday' },
    { date: addDays(today, -2), label: fmtDate(addDays(today, -2)) },
  ];
}

// Newest of the last three daily reports, on the home-screen card.
async function paintHomeNews() {
  let rep = null, failed = false;
  for (const d of newsDays()) {
    const got = await loadReport(d.date);
    failed ||= got.why === 'failed';
    if (got.rep) { rep = got.rep; break; }
  }
  const badge = view.querySelector('#home-news-badge');
  const line = view.querySelector('#home-news-line');
  if (!badge || !line) return;
  if (!rep) {
    badge.textContent = '—';
    line.textContent = failed ? "Couldn't load the news just now. Tap to try again." : 'No briefing in the last 3 days.';
    return;
  }
  badge.textContent = rep.date === dateKey() ? 'Today' : fmtDate(rep.date, { weekday: false });
  line.textContent = rep.global?.[0]?.headline || rep.singapore?.[0]?.headline || 'Open the briefing →';
}

// Back in the app, or back online: a news page still waiting for a report
// looks again by itself, and one left open overnight moves to the new day.
function newsWake() {
  if (!state.profile) return;
  if (tab === 'home') paintHomeNews();
  else if (tab === 'news' && (newsToday !== dateKey() || !newsReports.get(newsSel)?.rep)) renderNews();
}

// ---------- skincare ----------

// Evening variant by weekday (0 Sun … 6 Sat): BHA Mon/Wed/Fri (spaced out),
// sleeping pack Tue/Sat, nothing Thu/Sun — the routine's "3 BHA, 1–2 pack".
const SKIN_NIGHT = { 1: 'bha', 3: 'bha', 5: 'bha', 2: 'pack', 6: 'pack', 0: 'none', 4: 'none' };

// Where a new whitehead showed up. The bridge strip is tracked separately
// from the rest of the nose because it's a contact/occlusion site (glasses),
// so it can respond differently from the skin around it.
const SKIN_AREAS = [
  { id: 'bridge', label: 'Bridge strip' },
  { id: 'nose', label: 'Rest of nose' },
  { id: 'lip', label: 'Upper lip' },
  { id: 'chin', label: 'Chin' },
];
const SKIN_NIGHT_TEXT = {
  bha: 'PC 2% BHA Gel — last step, nothing on top',
  pack: 'Skin1004 Hyalu-Cica Sleeping Pack',
  none: 'Nothing further tonight',
};

// Correct the day a spot cleared. Noticing it has gone and the day it went
// are different things, and a tap remembered three days late otherwise
// overstates how long it lasted for good — which is the one number the
// 8-week hold is being judged on.
function openClearedModal(id) {
  const l = lesionsAll().find(x => x.id === id);
  if (!l) return;
  const area = SKIN_AREAS.find(a => a.id === l.area);
  const today = dateKey();
  const m = openModal(`
    <h2>When did it go?</h2>
    <p class="small muted" style="margin-bottom:12px">${area ? area.label : l.area} —
      ${l.carried ? 'was already there when you started tracking' : `first seen ${fmtDate(l.appeared)}`}.
      Set the day you last saw it, not the day you remembered to tap.</p>
    <label class="field"><span>Cleared on</span>
      <input id="cl-date" type="date" value="${l.resolved}" min="${l.appeared}" max="${today}"></label>
    <button class="btn primary block" id="cl-save">Save</button>
    <button class="btn danger block" id="cl-undo" style="margin-top:8px">Still there — undo</button>
  `);
  m.querySelector('#cl-save').addEventListener('click', () => {
    const picked = m.querySelector('#cl-date').value;
    const set = resolveLesion(id, picked);
    closeModal();
    render();
    toast(set === picked ? 'Updated' : `Set to ${fmtDate(set)} — kept in range`);
  });
  m.querySelector('#cl-undo').addEventListener('click', () => {
    unresolveLesion(id);
    closeModal();
    render();
    toast('Back on the list');
  });
}

// Kept across re-renders: every +/− in the tracker re-renders the page, and a
// collapsing section after each tap would make it unusable.
let skinTrackerOpen = false;

function renderSkincare() {
  const today = dateKey();
  const tonight = SKIN_NIGHT[parseKey(today).getDay()];
  const sc = skincareFor(today);
  const areasToday = newAreasOn(today);        // { areaId: count }
  const newToday = newOnDate(today);
  // A day logged before areas existed carries only the old boolean.
  const legacyNew = !Object.keys(areasToday).length && !!sc.newLesion;
  const active = activeLesionsOn(today);
  const started = !!ledgerStart();
  // The "already there" row has to survive its own first tap — re-rendering
  // after one spot must not hide the control before the rest are placed. It
  // stays for the whole day the ledger begins, then goes.
  const setupMode = !started || ledgerStart() === today;
  const li = steps => steps.map(s => `<li${s.aside ? ' class="skin-aside"' : ''}>${s.t}</li>`).join('');

  // Evening variants, tonight's pick highlighted.
  const variant = (kind, prefix, text) => `
    <div class="${tonight === kind ? 'skin-tonight' : ''}">
      ${tonight === kind ? '<span class="badge">Tonight</span> ' : ''}<b>${prefix}</b> ${text}</div>`;

  // Active count is now DERIVED from the ledger, not typed in — that's what
  // makes it carry from day to day without re-entry.
  const count = activeCountOn(today);
  const cleared = recentlyCleared(14);

  // The 8-week observation hold ended 19 Sep 2026 and the owner isn't on an
  // observation period now (11 Oct), so the page is the routine itself. The
  // spot tracker stays available — collapsed, optional — and keeps all its
  // data; the hold's week counter, day-0 controls and weekly rollup are gone.
  const tracker = `
  <details class="card" id="skin-tracker" ${skinTrackerOpen ? 'open' : ''}>
    <summary class="row between" style="cursor:pointer;list-style:none">
      <h2 style="margin:0">🔎 Spot tracker</h2>
      <span class="small muted">${count ? `${count} active · ` : ''}optional</span>
    </summary>
    <div style="margin:12px 0 4px">
      <div class="small muted" style="margin-bottom:8px"><b>New</b> spots today — count them per area:</div>
      ${SKIN_AREAS.map(a => {
        const n = areasToday[a.id] || 0;
        return `
        <div class="row between skin-area-row">
          <span class="${n ? '' : 'muted'}">${a.label}</span>
          <div class="row" style="gap:8px">
            <button class="btn small" data-area-dec="${a.id}" aria-label="One fewer on ${a.label}" ${n ? '' : 'disabled'}>−</button>
            <b style="min-width:20px;text-align:center;${n ? '' : 'color:var(--muted);font-weight:400'}">${n}</b>
            <button class="btn small" data-area-inc="${a.id}" aria-label="One more on ${a.label}">+</button>
          </div>
        </div>`;
      }).join('')}
      <div class="small ${newToday ? '' : 'muted'}" style="margin-top:8px">
        ${newToday
          ? `<b>${newToday}</b> new today${legacyNew ? ' (logged before areas were tracked — add them above to place it)' : ''}.`
          : 'All zero = no new whiteheads today.'}
      </div>
    </div>
    <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">
      <div class="row between" style="margin-bottom:8px">
        <span>Still there <span class="small muted">— on your face now</span></span>
        <b style="font-size:18px">${count == null ? '—' : count}</b>
      </div>
      ${active.length ? active.map(l => {
        const area = SKIN_AREAS.find(a => a.id === l.area);
        const d = lesionDays(l, today);
        // A carried spot has no true start date — it predates tracking — so
        // it must never claim to have appeared on the day it was entered.
        const when = l.carried
          ? (d === 0 ? 'already there' : `already there, tracked ${d} day${d > 1 ? 's' : ''}`)
          : (d === 0 ? 'appeared today' : `day ${d + 1}`);
        return `
        <div class="row between skin-area-row">
          <span>${area ? area.label : l.area} <span class="small muted">— ${when}</span></span>
          <button class="btn small" data-clear="${l.id}">Gone</button>
        </div>`;
      }).join('') : `<p class="small muted" style="margin:0">${started
        ? 'Nothing active — clear skin today.'
        : 'None tracked yet. Add any new one above; if you already have some, place them below so they carry forward.'}</p>`}
      ${setupMode ? `
      <div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--line)">
        <div class="small muted" style="margin-bottom:6px">Already have some? Add them here — these won't count as new today.</div>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          ${SKIN_AREAS.map(a => `<button class="btn small" data-carry="${a.id}">+ ${a.label}</button>`).join('')}
        </div>
      </div>` : ''}
      ${cleared.length ? `
      <div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--line)">
        <div class="small muted" style="margin-bottom:6px">Recently cleared <span style="opacity:.7">— tap a date to correct it</span></div>
        ${cleared.map(l => {
          const area = SKIN_AREAS.find(a => a.id === l.area);
          const d = lesionDays(l);
          return `
          <div class="row between skin-area-row">
            <span class="muted">${area ? area.label : l.area}
              <span class="small">— ${l.carried ? 'started before tracking' : `lasted ${d + 1} day${d ? 's' : ''}`}</span></span>
            <button class="btn small" data-editclear="${l.id}">${l.resolved === today ? 'today' : fmtDate(l.resolved)}</button>
          </div>`;
        }).join('')}
      </div>` : ''}
    </div>
  </details>`;

  view.innerHTML = `
  <div style="margin-bottom:14px"><h1>Skincare</h1><div class="muted small">Daily routine</div></div>

  <div class="card">
    <h2>🏃 Morning — training days</h2>
    <ol class="skin-list">${li([
      { t: 'Water rinse only' },
      { t: 'Anessa Perfect UV Milk' },
      { t: 'Water-Fit Sun Serum, ~90 min in' },
      { t: 'Train, then shower', aside: true },
      { t: 'CeraVe Foaming Cleanser' },
      { t: 'CeraVe PM Lotion' },
      { t: 'Anessa Perfect UV Milk' },
      { t: 'Water-Fit Sun Serum at midday' },
    ])}</ol>
  </div>

  <div class="card">
    <h2>☀️ Morning — rest days</h2>
    <ol class="skin-list">${li([
      { t: 'CeraVe Foaming Cleanser' },
      { t: 'CeraVe PM Lotion' },
      { t: 'Anessa Perfect UV Milk' },
      { t: 'Water-Fit Sun Serum at midday' },
    ])}</ol>
  </div>

  <div class="card">
    <h2>🌙 Evening — every day</h2>
    <ol class="skin-list">${li([
      { t: 'TO Squalane Cleanser (oil cleanse)' },
      { t: 'CeraVe Foaming Cleanser' },
      { t: 'TO Niacinamide 10% + Zinc' }, // back in the routine from Oct 2026
      { t: 'CeraVe PM Lotion' },
      { t: `Tonight (${fmtDate(today).slice(0, 3)}): ${SKIN_NIGHT_TEXT[tonight]}`, aside: true },
    ])}</ol>
    <div class="skin-variants">
      ${variant('bha', '3 nights (Mon/Wed/Fri):', 'PC 2% BHA Gel — last step, nothing on top')}
      ${variant('pack', '2 nights (Tue/Sat):', 'Skin1004 Hyalu-Cica Sleeping Pack')}
      ${variant('none', 'Other nights (Thu/Sun):', 'nothing further')}
    </div>
  </div>

  <div class="card">
    <h2>📅 Weekly</h2>
    <ul class="skin-list">
      <li>Innisfree Clay Mask ×1, T-zone only, on a non-BHA night — <span class="muted">optional</span></li>
    </ul>
  </div>

  <div class="card">
    <div class="small muted" style="margin-bottom:8px">Not in the routine right now</div>
    <div class="skin-hold">
      TO Salicylic Acid 2%<br>
      Farmacy 10% Niacinamide Night Mask<br>
      BYOMA Gel Cream<br>
      LRP Effaclar Purifying Gel<br>
      COSRX patches — <span class="muted">only on an already-drained spot</span>
    </div>
  </div>

  ${tracker}`;

  view.querySelector('#skin-tracker').addEventListener('toggle', e => { skinTrackerOpen = e.target.open; });

  for (const b of view.querySelectorAll('[data-clear]')) {
    b.addEventListener('click', () => { resolveLesion(b.dataset.clear, today); render(); toast('Marked gone ✨'); });
  }
  for (const b of view.querySelectorAll('[data-editclear]')) {
    b.addEventListener('click', () => openClearedModal(b.dataset.editclear));
  }
  for (const b of view.querySelectorAll('[data-carry]')) {
    b.addEventListener('click', () => { addLesion(today, b.dataset.carry, true); render(); });
  }
  for (const b of view.querySelectorAll('[data-area-inc]')) {
    b.addEventListener('click', () => { bumpSkincareArea(today, b.dataset.areaInc, +1); render(); });
  }
  for (const b of view.querySelectorAll('[data-area-dec]')) {
    b.addEventListener('click', () => { bumpSkincareArea(today, b.dataset.areaDec, -1); render(); });
  }
}

function renderNews() {
  const days = newsDays();
  if (newsToday !== days[0].date || !days.some(d => d.date === newsSel)) newsSel = days[0].date;
  newsToday = days[0].date;
  view.innerHTML = `
  <h1 style="margin-bottom:14px">News</h1>
  <div class="subtabs">
    ${days.map(d => `<button data-nd="${d.date}" class="${d.date === newsSel ? 'active' : ''}">${d.label}</button>`).join('')}
  </div>
  <div id="news-body">
    <div class="card center" style="padding:38px 20px">
      <div style="font-size:40px;margin-bottom:10px">📰</div>
      <p class="muted small">Loading briefing…</p>
    </div>
  </div>`;
  for (const b of view.querySelectorAll('[data-nd]')) {
    b.addEventListener('click', () => { newsSel = b.dataset.nd; render(); });
  }
  const body = view.querySelector('#news-body');
  const date = newsSel;
  // Until the report is in, keep looking while the page is open: soon after
  // a failed load, every minute for one that isn't out yet.
  let tries = 0;
  const show = async force => {
    clearTimeout(newsTimer);
    const { rep, why } = await loadReport(date, force);
    if (tab !== 'news' || newsSel !== date || !body.isConnected) return;
    if (rep) { body.innerHTML = newsHtml(rep); return; }
    body.innerHTML = missingNewsHtml(date, why);
    body.querySelector('#news-retry').addEventListener('click', e => {
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = 'Checking…';
      show(true);
    });
    clearTimeout(newsTimer);
    if (why === 'failed' || date === dateKey()) {
      newsTimer = setTimeout(() => show(true), why === 'failed' ? [2, 5, 15, 30][tries++] * 1000 || 60000 : 60000);
    }
  };
  show(false);
}

function missingNewsHtml(date, why) {
  const isToday = date === dateKey();
  const [icon, title, text] = why === 'failed'
    ? ['📡', "Couldn't load the briefing", "The phone couldn't reach the news just now, so this doesn't say whether it's out. It keeps trying while this page is open."]
    : isToday
      ? ['⏳', 'Not published yet', "Today's briefing usually lands between 7:15 and 7:30am, and this page checks again every minute. If it's well past that, the morning run may have been missed — yesterday's report is one tap away."]
      : ['📭', 'No briefing this day', `No report was published on ${esc(fmtDate(date))} — that morning's run was missed.`];
  return `
  <div class="card center" style="padding:38px 20px">
    <div style="font-size:40px;margin-bottom:10px">${icon}</div>
    <h2>${title}</h2>
    <p class="muted small" style="max-width:300px;margin:6px auto 0">${text}</p>
    <button class="btn small" id="news-retry" style="margin-top:14px">Check again</button>
  </div>`;
}

function newsHtml(rep) {
  const gap = rep.gapNote ? `<div class="news-note">⚠️ ${esc(rep.gapNote)}</div>` : '';
  const w = rep.word || {};
  return `
  <div class="card">
    <h2 style="margin:0">Morning report — ${esc(fmtDate(rep.date))}</h2>
    <p class="small muted" style="margin-top:4px">${esc(rep.coverage?.label || '')}</p>
  </div>
  ${gap}
  ${newsSection('Global', rep.global)}
  ${newsSection('Singapore', rep.singapore)}
  <div class="card" style="margin-top:14px">
    <p class="small muted" style="margin:0 0 4px;letter-spacing:.06em;text-transform:uppercase">Word of the day</p>
    <h2 style="margin:0">${esc(w.word)} <span class="muted small">(${esc(w.pos)}) ${esc(w.pronunciation || '')}</span></h2>
    <p class="small" style="margin-top:8px">${esc(w.definition)}</p>
    <p class="small muted" style="margin-top:8px"><b>Etymology:</b> ${esc(w.etymology)}</p>
    <p class="small" style="margin-top:8px;font-style:italic">“${esc(w.example)}”</p>
  </div>`;
}

function newsSection(title, stories) {
  if (!stories?.length) return '';
  return `
  <p class="small muted" style="margin:16px 0 8px;letter-spacing:.06em;text-transform:uppercase">${esc(title)} — ${stories.length} ${stories.length === 1 ? 'story' : 'stories'}</p>
  ${stories.map(s => `
  <details class="card news-story" open>
    <summary>
      ${s.breaking ? '<span class="badge badge-breaking">Breaking</span> ' : ''}<b>${esc(s.headline)}</b>
    </summary>
    ${(s.summary || []).map(p => `<p class="small news-p">${esc(p)}</p>`).join('')}
    <p class="small news-p"><span class="news-label">Geopolitical</span> ${esc(s.geopolitical)}</p>
    <p class="small news-p"><span class="news-label">Socioeconomic</span> ${esc(s.socioeconomic)}</p>
  </details>`).join('')}`;
}

// ---------- init ----------

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Ask the browser to protect this origin's storage from eviction — every
// byte of user data is localStorage-only, so eviction would mean total loss.
if (navigator.storage?.persisted) {
  navigator.storage.persisted()
    .then(p => { if (!p) return navigator.storage.persist(); })
    .catch(() => {});
}

const startupNote = maybeAutoRecalc();
render();
if (startupNote) toast('📈 Targets auto-updated');
garminPull();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  newsWake();
  garminPull();
});
window.addEventListener('online', newsWake);
