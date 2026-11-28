import { createViewContext, watchHistory } from '../view-context.js';
import { mountHistoryList } from '../history-list.js';
import { saveHistorySet } from '../history-edits.js';
import { flushSaves, getAllWithSaves as getAll, getWorkoutSetsWithSaves as getWorkoutSets } from '../save-status.js';
import {
  getFinishedWorkouts, get, deleteWorkoutAndSets,
  performedSets, isFilledSet,
} from '../db.js';
import {
  esc, formatVolumeLbs, formatDateShort, formatDateLong, formatDurationShort,
  formatLbs, emit, shareIcon, trashIcon, errorState, showSheet, e1rm, workoutElapsedMs,
} from '../utils.js';
import { openBackupSheet } from '../backup.js';
import { mountTimeSeriesChart } from '../charts.js';
import { openExerciseDetailSheet } from './exercises.js';
import { displayName, exerciseRowMain, setCountLabel, isPerSide, setNumberLabel } from '../seed.js';
import { ROTATION, DAYS, classifyWorkoutDays, dayColor } from '../days.js';

// Cached snapshot per render of the Progress tab so sub-pages don't reload
// from IndexedDB on every navigation.
let snapshot = null;

// The workout chart tracks strength, not work: the average change in each
// exercise's estimated 1RM from its baseline (first session on All, the
// window's start on shorter periods). Opens with the Avg line isolated; the
// period and isolated line survive re-renders for the rest of the session.
const chartState = { period: 'All', isolated: 'Avg' };

/** Signed percent: "+12%", "-3%", "+0.8%" (one decimal under 10). */
function formatPct(v) {
  return signedPct(Math.abs(v) < 10 ? Math.round(v * 10) / 10 : Math.round(v));
}

/** Axis ticks stay whole numbers unless the axis is too tight for them. */
function formatPctAxis(v, span) {
  return signedPct(span < 8 ? Math.round(v * 10) / 10 : Math.round(v));
}

function signedPct(r) {
  return `${r > 0 ? '+' : ''}${r}%`;
}

export function renderProgressTab(parent) {
  const ctx = parent.page();
  refreshProgress(ctx, () => renderOverview(parent));
  return () => parent.dispose();
}

async function refreshProgress(ctx, render) {
  try {
    const loaded = await loadSnapshot();
    if (!ctx.isCurrent()) return;
    snapshot = loaded;
    render();
  } catch (err) { ctx.fail(err); }
}

async function loadSnapshot() {
  const [workouts, allSets, allExercises] = await Promise.all([
    getFinishedWorkouts(),
    getAll('sets'),
    getAll('exercises'),
  ]);
  const exMap = new Map(allExercises.map((e) => [e.id, e]));
  // performedSets: the shared in-app vs imported rule, so Progress totals and
  // history agree with the volume bars, records, and PR detection.
  const setsByWorkout = new Map();
  for (const s of performedSets(allSets)) {
    if (!setsByWorkout.has(s.workoutId)) setsByWorkout.set(s.workoutId, []);
    setsByWorkout.get(s.workoutId).push(s);
  }

  let totalVolume = 0;
  let totalSets = 0;
  const exerciseCounts = new Map();
  const bestByExercise = new Map();

  // Every workout gets one of the three rotation days — named days as-is,
  // the rest classified by trained muscles or, failing that, by rotation
  // position. Nothing falls outside the cycle.
  const dayById = classifyWorkoutDays(workouts, setsByWorkout, exMap);

  for (const w of workouts) {
    const completed = setsByWorkout.get(w.id) || [];
    const vol = completed.reduce((s, x) => s + x.weight * x.reps, 0);
    totalVolume += vol;
    totalSets += completed.length;

    for (const s of completed) {
      const ex = exMap.get(s.exerciseId);
      if (!ex) continue;
      const ec = exerciseCounts.get(s.exerciseId) || { id: s.exerciseId, exercise: ex, count: 0 };
      ec.count += 1;
      exerciseCounts.set(s.exerciseId, ec);

      if (isFilledSet(s, ex)) {
        const cur = bestByExercise.get(s.exerciseId);
        if (!cur || s.weight > cur.weight || (s.weight === cur.weight && s.reps > cur.reps)) {
          bestByExercise.set(s.exerciseId, {
            id: s.exerciseId, weight: s.weight, reps: s.reps, date: w.startedAt, name: displayName(ex),
          });
        }
      }
    }
  }

  const topExercises = Array.from(exerciseCounts.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .map(([, e]) => e);
  const prs = Array.from(bestByExercise.values()).sort((a, b) => b.weight - a.weight);

  // Strength % rebases to the chart's period: All compares to each lift's
  // first session, shorter windows to where it stood when the window opened.
  const strengthFor = (cutoff) => seriesByDay(strengthPointsByDay(workouts, setsByWorkout, dayById, cutoff));
  const strengthSeries = strengthFor(null);

  return { workouts, allSets, allExercises, exMap, setsByWorkout, totalVolume, totalSets, strengthSeries, strengthFor, topExercises, prs };
}

/**
 * Strength % points by rotation day: each exercise compared only to itself,
 * so a heavy-but-easy lift can't drown out a light-but-hard one.
 *
 * cutoff null: the baseline is each exercise's first session ever. With a
 * cutoff (ms), it's the last session before the window opened, or the first
 * one inside it for a lift that's new since. A baseline isn't a data point.
 */
function strengthPointsByDay(workouts, setsByWorkout, dayById, cutoff) {
  const byDay = new Map();
  const baselineE1rm = new Map();  // exerciseId → baseline best e1RM
  // Workouts come newest-first; walk oldest → newest.
  for (let i = workouts.length - 1; i >= 0; i--) {
    const w = workouts[i];
    const best = bestE1rmByExercise(setsByWorkout.get(w.id) || []);
    if (cutoff != null && w.startedAt < cutoff) {
      for (const [exerciseId, est] of best) baselineE1rm.set(exerciseId, est);
      continue;
    }
    const changes = [];
    for (const [exerciseId, est] of best) {
      const base = baselineE1rm.get(exerciseId);
      if (base === undefined) baselineE1rm.set(exerciseId, est);
      else changes.push((est / base - 1) * 100);
    }
    if (changes.length === 0) continue;
    const day = dayById.get(w.id);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({
      date: w.startedAt,
      value: changes.reduce((a, b) => a + b, 0) / changes.length,
    });
  }
  return byDay;
}

/** Map exerciseId → best e1RM among a workout's weighted working sets. */
function bestE1rmByExercise(sets) {
  const best = new Map();
  for (const s of sets) {
    if (s.weight <= 0 || s.reps <= 0) continue;
    if ((s.setType || 'working') === 'warmup') continue;
    const v = e1rm(s.weight, s.reps);
    if (v > (best.get(s.exerciseId) ?? 0)) best.set(s.exerciseId, v);
  }
  return best;
}

/**
 * One series per rotation day, in cycle order (days with no points drop
 * out), plus an all-days "Avg" line: the rolling average of the last full
 * rotation (one Chest + Legs + Back/Bi), so it tracks the overall trend
 * without zig-zagging between days. Dashed alongside the day lines, solid
 * when isolated on its own.
 */
function seriesByDay(pointsByDay) {
  const series = ROTATION
    .filter((day) => pointsByDay.has(day))
    .map((day) => ({
      label: DAYS[day].short,
      color: dayColor(day),
      points: pointsByDay.get(day),
    }));
  if (series.length === 0) return series;

  const chrono = [...pointsByDay.values()].flat().sort((a, b) => a.date - b.date);
  // Start once a full rotation exists (partial windows would just echo
  // whichever day came first); with fewer workouts, average what's there.
  const n = Math.min(ROTATION.length, chrono.length);
  series.push({
    label: 'Avg',
    color: 'var(--day-avg)',
    dashed: true,
    points: chrono.slice(n - 1).map((p, i) => {
      const window = chrono.slice(i, i + n);
      return { date: p.date, value: window.reduce((sum, x) => sum + x.value, 0) / n };
    }),
  });
  return series;
}

function renderOverview(parent) {
  if (!parent.isCurrent()) return;
  const ctx = parent.page();
  watchHistory(ctx, () => refreshProgress(ctx, () => renderOverview(parent)));
  ctx.setTitle('Progress');
  ctx.setBack(null);
  ctx.setAction({
    label: 'Backup and restore',
    html: shareIcon(),
    onClick: () => openBackupSheet(),
  });
  ctx.container.scrollTop = 0;

  if (!snapshot || snapshot.workouts.length === 0) {
    ctx.container.innerHTML = `
      <div class="empty-state" style="padding: 48px 24px; min-height: auto;">
        <h2>No data yet</h2>
        <p>Finish a workout and your stats and trends will show up here.</p>
      </div>
    `;
    return;
  }

  const { workouts, totalVolume, totalSets, strengthSeries, topExercises, prs } = snapshot;

  ctx.container.innerHTML = `
    <div class="section">Totals</div>
    <div class="form-section">
      <div class="stat-row"><div class="stat-label">Total Volume</div><div class="stat-value" data-summary="volume">${formatVolumeLbs(totalVolume)}</div></div>
      <div class="stat-row"><div class="stat-label">Total Sets</div><div class="stat-value">${totalSets.toLocaleString()}</div></div>
    </div>

    <div class="section">Estimated 1RM Change</div>
    <div class="strength-chart-mount"></div>

    <div class="list" style="margin-top: 16px;">
      <button class="list-row" data-page="trained">
        <div class="row-main">
          <div class="row-title">Most-Trained Exercises</div>
          <div class="row-subtitle">${topExercises.length} tracked</div>
        </div>
        <div class="chevron">›</div>
      </button>
      <button class="list-row" data-page="prs">
        <div class="row-main">
          <div class="row-title">Personal Records</div>
          <div class="row-subtitle">${prs.length} exercises</div>
        </div>
        <div class="chevron">›</div>
      </button>
      <button class="list-row" data-page="history">
        <div class="row-main">
          <div class="row-title">Workout History</div>
          <div class="row-subtitle">${workouts.length} workout${workouts.length === 1 ? '' : 's'}</div>
        </div>
        <div class="chevron">›</div>
      </button>
    </div>
  `;

  const chartMount = ctx.container.querySelector('.strength-chart-mount');
  if (strengthSeries.length === 0) {
    chartMount.innerHTML = `<p class="chart-empty">Log an exercise a second time to see how it's changed.</p>`;
  } else {
    mountTimeSeriesChart(chartMount, strengthSeries, {
      format: formatPct,
      axisFormat: formatPctAxis,
      zeroLine: true,
      rebase: snapshot.strengthFor,
      defaultPeriod: chartState.period,
      isolated: chartState.isolated,
      onStateChange: ({ period, isolated }) => {
        chartState.period = period;
        chartState.isolated = isolated;
      },
    });
  }

  wirePageLinks(ctx, parent);
}

/** Wire the overview's sub-page rows. */
function wirePageLinks(ctx, parent) {
  for (const row of ctx.container.querySelectorAll('[data-page]')) {
    row.addEventListener('click', () => {
      const page = row.dataset.page;
      if (page === 'trained') renderMostTrained(parent);
      else if (page === 'prs') renderPRs(parent);
      else if (page === 'history') renderHistoryList(parent);
    });
  }
}

function renderMostTrained(parent) {
  if (!parent.isCurrent()) return;
  const ctx = parent.page();
  watchHistory(ctx, () => refreshProgress(ctx, () => renderMostTrained(parent)));
  ctx.setTitle('Most-Trained');
  ctx.setBack(() => renderOverview(parent));
  ctx.setAction(null);

  const { topExercises } = snapshot;
  ctx.container.innerHTML = `
    <div class="list" style="margin-top: 16px;">
      ${topExercises.map((e) => `
        <button class="list-row" data-exercise-id="${esc(e.id)}">
          ${exerciseRowMain(e.exercise)}
          <div class="row-trailing trailing-stack">${setCountLabel(e.count)}</div>
          <div class="chevron">›</div>
        </button>
      `).join('')}
    </div>
  `;
  ctx.container.scrollTop = 0;

  wireExerciseLinks(ctx);
}

function renderPRs(parent) {
  if (!parent.isCurrent()) return;
  const ctx = parent.page();
  watchHistory(ctx, () => refreshProgress(ctx, () => renderPRs(parent)));
  ctx.setTitle('Personal Records');
  ctx.setBack(() => renderOverview(parent));
  ctx.setAction(null);

  const { prs } = snapshot;
  ctx.container.innerHTML = `
    <div class="section-footer" style="margin-top: 16px;">Heaviest set ever recorded per exercise.</div>
    <div class="list">
      ${prs.map((pr) => `
        <button class="list-row" data-exercise-id="${esc(pr.id)}" style="align-items: flex-start;">
          <div class="row-main">
            <div class="row-title">${esc(pr.name)}</div>
            <div class="row-subtitle">${formatDateShort(pr.date)}</div>
          </div>
          <div class="row-trailing" style="text-align: right;">
            <div style="font-weight: 600; color: var(--text);">${formatLbs(pr.weight)}</div>
            <div style="font-size: 12px; color: var(--text-tertiary);">${pr.reps} rep${pr.reps === 1 ? '' : 's'}</div>
          </div>
          <div class="chevron">›</div>
        </button>
      `).join('')}
    </div>
  `;
  ctx.container.scrollTop = 0;

  wireExerciseLinks(ctx);
}

/**
 * Wires every `[data-exercise-id]` element in the current view to open that
 * movement's history/stats page in a bottom sheet — used by Most-Trained,
 * Personal Records, and the workout-history detail.
 */
function wireExerciseLinks(ctx) {
  for (const el of ctx.container.querySelectorAll('[data-exercise-id]')) {
    el.addEventListener('click', () => {
      openExerciseDetailSheet(el.dataset.exerciseId, ctx);
    });
  }
}

function renderHistoryList(parent) {
  if (!parent.isCurrent()) return;
  const ctx = parent.page();
  watchHistory(ctx, () => refreshProgress(ctx, () => renderHistoryList(parent)));
  ctx.setTitle('Workout History');
  ctx.setBack(() => renderOverview(parent));
  ctx.setAction(null);

  const { workouts, setsByWorkout, exMap } = snapshot;
  ctx.container.innerHTML = `
    <div class="list history-list" style="margin-top: 16px;"></div>
    <div class="action-section" style="text-align: center;">
      <button class="chip" id="history-more">Show more</button>
    </div>
  `;
  ctx.container.scrollTop = 0;
  ctx.onDispose(mountHistoryList({
    list: ctx.container.querySelector('.history-list'),
    more: ctx.container.querySelector('#history-more'),
    workouts,
    renderRow: (w) => renderHistoryRow(w, setsByWorkout.get(w.id) || [], exMap),
    onSelect: (id) => renderWorkoutDetail(parent, id),
    root: ctx.container,
    isCurrent: ctx.isCurrent,
  }));
}

function renderHistoryRow(workout, sets, exMap) {
  // `sets` already passed through performedSets in loadSnapshot.
  const completed = sets;
  const volume = completed.reduce((sum, s) => sum + s.weight * s.reps, 0);
  const duration = workoutElapsedMs(workout) / 1000;
  const exNames = [];
  const seen = new Set();
  for (const s of sets) {
    if (seen.has(s.exerciseId)) continue;
    seen.add(s.exerciseId);
    const ex = exMap.get(s.exerciseId);
    if (ex) exNames.push(ex.name);
    if (exNames.length >= 3) break;
  }

  return `
    <button class="list-row" data-workout-id="${workout.id}">
      <div class="row-main">
        <div class="row-title" style="font-weight: 600;">${esc(workout.name)}</div>
        <div class="row-subtitle" style="margin-top: 4px;">
          ${formatDateShort(workout.startedAt)} · ${formatDurationShort(duration)} · ${completed.length} sets · ${formatVolumeLbs(volume)}
        </div>
        ${exNames.length > 0
          ? `<div class="row-subtitle" style="margin-top: 4px;">${esc(exNames.join(' · '))}${seen.size > 3 ? ' …' : ''}</div>`
          : ''}
      </div>
      <div class="chevron">›</div>
    </button>
  `;
}

/**
 * Summary + per-exercise set list for a finished workout. Shared by the
 * history detail page and the workout sheet opened from "Recent Sets".
 * Returns null if the workout doesn't exist.
 */
async function buildWorkoutDetail(workoutId) {
  const [workout, allExercises, allSets] = await Promise.all([
    get('workouts', workoutId),
    getAll('exercises'),
    getWorkoutSets(workoutId),
  ]);
  if (!workout) return null;

  const exMap = new Map(allExercises.map((e) => [e.id, e]));
  const setsByExercise = new Map();
  const exerciseIds = [];
  for (const s of allSets) {
    if (!setsByExercise.has(s.exerciseId)) {
      setsByExercise.set(s.exerciseId, []);
      exerciseIds.push(s.exerciseId);
    }
    setsByExercise.get(s.exerciseId).push(s);
  }

  const counted = performedSets(allSets);
  const countedIds = new Set(counted.map((s) => s.id));
  const totalVolume = counted.reduce((sum, s) => sum + s.weight * s.reps, 0);
  const completedCount = counted.length;
  const duration = workoutElapsedMs(workout) / 1000;

  const html = `
    <div class="section">Summary</div>
    <div class="form-section">
      <div class="stat-row"><div class="stat-label">Date</div><div class="stat-value">${formatDateLong(workout.startedAt)}</div></div>
      <div class="stat-row"><div class="stat-label">Duration</div><div class="stat-value">${formatDurationShort(duration)}</div></div>
      <div class="stat-row"><div class="stat-label">Total Volume</div><div class="stat-value" data-summary="volume">${formatVolumeLbs(totalVolume)}</div></div>
      <div class="stat-row"><div class="stat-label">Completed Sets</div><div class="stat-value" data-summary="sets">${completedCount}</div></div>
    </div>

    ${exerciseIds.map((eid) => {
      const ex = exMap.get(eid);
      const allRows = setsByExercise.get(eid);
      const sets = allRows.filter((s) => countedIds.has(s.id));
      const skipped = allRows.filter((s) => !countedIds.has(s.id));
      const perSide = isPerSide(ex);
      let workingIdx = 0;
      let warmupIdx = 0;
      const heading = ex
        ? `<button class="section section-link" data-exercise-id="${esc(eid)}">${esc(displayName(ex))}<span class="name-chevron">›</span></button>`
        : `<div class="section">Unknown exercise</div>`;
      return `
        ${heading}
        <div class="form-section">
          ${sets.map((s) => {
            const type = s.setType || 'working';
            const label = type === 'warmup' ? `W${setNumberLabel(++warmupIdx, perSide)}` : setNumberLabel(++workingIdx, perSide);
            return `
              <div class="stat-row">
                <div class="stat-label">Set ${label}</div>
                <div class="stat-value hist-edit">
                  <input class="hist-input" type="number" inputmode="decimal" step="0.5" aria-label="Weight in pounds for set ${label}"
                         data-set-id="${s.id}" data-field="weight" value="${s.weight > 0 ? s.weight : ''}" placeholder="0" />
                  <span>lbs ×</span>
                  <input class="hist-input" type="number" inputmode="numeric" step="1" aria-label="Repetitions for set ${label}"
                         data-set-id="${s.id}" data-field="reps" value="${s.reps > 0 ? s.reps : ''}" placeholder="0" />
                </div>
              </div>
            `;
          }).join('')}
          ${skipped.map((s) => `
            <div class="stat-row skipped-set">
              <div class="stat-label">Skipped</div>
              <div class="stat-value">${s.weight > 0 ? `${formatLbs(s.weight)} × ${s.reps}` : `${s.reps} reps`}</div>
            </div>
          `).join('')}
        </div>
      `;
    }).join('')}
  `;

  return { workout, html, sets: allSets };
}

/**
 * Makes every set's weight/reps in a workout detail editable in place —
 * fixes like a swapped 10 lbs × 205 save straight to the set record, so all
 * derived stats (records, PRs, charts) pick them up on next render.
 */
function wireSetEditors(rootEl, sets) {
  for (const input of rootEl.querySelectorAll('input.hist-input[data-set-id]')) {
    input.addEventListener('input', async () => {
      const set = sets.find((s) => s.id === input.dataset.setId);
      if (!set) return;
      if (input.dataset.field === 'weight') set.weight = parseFloat(input.value) || 0;
      else set.reps = parseInt(input.value, 10) || 0;
      const counted = performedSets(sets);
      const volume = rootEl.querySelector('[data-summary="volume"]');
      const count = rootEl.querySelector('[data-summary="sets"]');
      if (volume) volume.textContent = formatVolumeLbs(counted.reduce((sum, s) => sum + s.weight * s.reps, 0));
      if (count) count.textContent = String(counted.length);
      await saveHistorySet(set);
    });
  }
}

async function renderWorkoutDetail(parent, workoutId) {
  const ctx = parent.page();
  try {
    // Edits made here change volumes/PRs, so reload the snapshot on the way back.
    ctx.setBack(() => refreshProgress(ctx, () => renderHistoryList(parent)));
    ctx.setAction({
      label: 'Delete workout',
      html: trashIcon(),
      onClick: async () => {
        if (!(await ui.confirm('This can\'t be undone.', { title: 'Delete workout?', ok: 'Delete', danger: true }))) return;
        if (!ctx.isCurrent()) return;
        const saved = await flushSaves();
        if (!ctx.isCurrent()) return;
        if (!saved) {
          await ui.alert('Your edits could not be saved yet. Please try again.', { title: 'Not saved yet' });
          return;
        }
        if (!ctx.isCurrent()) return;
        await deleteWorkoutAndSets(workoutId);
        emit('data:changed');
      },
    });

    const detail = await buildWorkoutDetail(workoutId);
    if (!ctx.isCurrent()) return;
    if (!detail) {
      ctx.container.innerHTML = errorState({ message: 'Workout not found.' });
      return;
    }

    ctx.setTitle(detail.workout.name);
    ctx.container.innerHTML = detail.html;
    ctx.container.scrollTop = 0;
    wireExerciseLinks(ctx);
    wireSetEditors(ctx.container, detail.sets);
  } catch (err) { ctx.fail(err); }
}

/**
 * Opens a finished workout's summary + sets in a bottom sheet — used by the
 * exercise detail's "Recent Sets" so tapping a set jumps to the workout it
 * came from without leaving the current view (or an active workout).
 */
export async function openWorkoutDetailSheet(workoutId, parent) {
  if (!parent.isCurrent()) return;
  try {
    const detail = await buildWorkoutDetail(workoutId);
    if (!parent.isCurrent() || !detail) return;
    let ctx;
    const dismiss = showSheet({
      html: `
        <div class="sheet-header">
          <button class="btn-text" id="wd-close">Done</button>
          <div class="title">${esc(detail.workout.name)}</div>
          <span style="width: 60px;"></span>
        </div>
        <div class="sheet-content">${detail.html}</div>
      `,
      onDismiss: () => ctx.dispose(),
      onMount(sheet) {
        ctx = createViewContext({ ...parent, container: sheet });
        parent.onDispose(() => { ctx.dispose(); dismiss(); });
        sheet.querySelector('#wd-close').addEventListener('click', () => dismiss());
        for (const el of sheet.querySelectorAll('[data-exercise-id]')) {
          el.addEventListener('click', () => openExerciseDetailSheet(el.dataset.exerciseId, ctx));
        }
        wireSetEditors(sheet, detail.sets);
      },
    });
  } catch (err) { parent.fail(err); }
}
