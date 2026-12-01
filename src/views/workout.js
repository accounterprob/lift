import {
  getFinishedWorkouts,
  get, put,
  deleteWorkoutAndSets,
  finishWorkoutAndSets,
  previousWorkoutSetsForExercise,
  buildPrevSlotMaps,
  prevSlotIn,
  performedSets, isFilledSet,
} from '../db.js';
import {
  trackedPut, trackedPutMany as putMany, trackedDel as del, trackedDelMany as delMany,
  getWorkoutSetsWithSaves,
  flushSaves, getAllWithSaves as getAll, getActiveWorkoutWithSaves as getActiveWorkout,
} from '../save-status.js';
import { watchHistory } from '../view-context.js';
import { setWorkoutActive } from '../app-busy.js';

import {
  uuid, esc, formatDuration, formatWeight, formatVolume, showSheet, emit, debounce, showToast,
  workoutElapsedMs,
} from '../utils.js';
import {
  MUSCLES, EQUIPMENT, primaryMuscleFor, muscleShares, displayName,
  exerciseRowMain, setCountLabel, muscleChipsHtml, isPerSide, setNumberLabel,
} from '../seed.js';
import {
  ROTATION, nextInRotation, lastRotationWorkout, normalizeDayName, dayForMuscle,
  colorForMuscle, textOnColor, dayColor, refreshDayTheme,
} from '../days.js';
import { downloadBackup } from '../backup.js';
import {
  prepareHistory, loadCalibration, warmCalibration, goalsForWorkout, goalMet, EFFORTS, formatRest,
  suggestExercises,
} from '../goals.js';
import { ensureGyms, getPrefs, savePrefs, gymForWorkout, gymForNewWorkout, maxWeightAt, libraryKey } from '../prefs.js';
import { openGymSheet, chooseGym } from '../gyms.js';
import { renderExerciseDetailPage } from './exercises.js';

export function renderWorkoutTab(parent) {
  const ctx = parent.page();
  let teardown = null;

  ctx.container.innerHTML = '';

  getActiveWorkout()
    .then((workout) => {
      if (!ctx.isCurrent()) return;
      if (!workout) {
        return renderStart(parent);
      } else {
        teardown = renderActive(parent, workout);
      }
    })
    .catch((err) => {
      if (!ctx.isCurrent()) return;
      ctx.fail(err);
    });

  return () => {
    ctx.dispose();
    if (typeof teardown === 'function') teardown();
  };
}

async function renderStart(parent) {
  const ctx = parent.page();
  try {
    ctx.setTitle('Workout');
    const finished = await getFinishedWorkouts();
    if (!ctx.isCurrent()) return;
    const last = finished[0]; // sorted newest first
    const lastRotation = lastRotationWorkout(finished);
    const todayName = lastRotation ? nextInRotation(lastRotation.normalized) : ROTATION[0];

    // If the last rotation workout was already done today, the recommendation
    // is for the NEXT session ("Tomorrow"), not today.
    const doneToday = lastRotation && relativeDay(lastRotation.startedAt) === 'today';
    const hintLabel = doneToday ? 'Tomorrow' : 'Today';

    const lastHint = last
      ? `<div class="last-workout-hint">Last: <strong>${esc(last.name)}</strong> · ${relativeDay(last.startedAt)}</div>`
      : '';
    const todayHint = `<div class="next-workout-hint">${hintLabel}: <strong>${esc(todayName)}</strong></div>`;

    ctx.container.innerHTML = `
      <div class="workout-start">
        <h2>No active workout</h2>
        <p>Start one to begin logging sets.</p>
        ${lastHint}
        ${todayHint}
      </div>
      <div class="action-section">
        <button id="start-btn" class="btn-primary">Start Empty Workout</button>
      </div>
    `;
    ctx.container.querySelector('#start-btn').addEventListener('click', () => startNewWorkout(todayName, hintLabel));
  } catch (err) { ctx.fail(err); }
}

// Day rotation + normalization live in days.js (shared with the Progress
// chart and the day theming).

function relativeDay(ts) {
  const now = new Date();
  const then = new Date(ts);
  const stripTime = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((stripTime(now) - stripTime(then)) / (24 * 60 * 60 * 1000));
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  if (diffDays < 14) return 'a week ago';
  return `${Math.round(diffDays / 7)} weeks ago`;
}

function startNewWorkout(recommendedName, badgeLabel = 'Today') {
  openWorkoutTypePicker(recommendedName, async (name) => {
    const prefs = await ensureGyms();
    const gym = gymForNewWorkout(prefs, await getFinishedWorkouts());
    const workout = {
      gym: gym.id,
      id: uuid(),
      name,
      startedAt: Date.now(),
      endedAt: null,
      notes: '',
    };
    setWorkoutActive(true);
    await trackedPut('workouts', workout);
    emit('workout:changed');
  }, badgeLabel);
}

function openWorkoutTypePicker(recommendedName, onPick, badgeLabel = 'Today') {
  const PRESETS = ROTATION;  // each preset renders in its own day color
  const dismiss = showSheet({
    html: `
      <div class="sheet-header">
        <button class="btn-text" id="wt-cancel">Cancel</button>
        <div class="title">New Workout</div>
        <span style="width: 60px;"></span>
      </div>
      <div class="sheet-content">
        <div class="section">Pick a type</div>
        <div class="form-section">
          ${PRESETS.map((p) => {
            const isRecommended = p === recommendedName;
            const tag = isRecommended ? ` <span class="badge">${esc(badgeLabel)}</span>` : '';
            return `
              <button class="list-row button" data-name="${esc(p)}">
                <div class="row-main"><div class="row-title" style="color: ${dayColor(p)}; font-weight: 600;">${esc(p)}${tag}</div></div>
              </button>
            `;
          }).join('')}
        </div>
        <div class="section">Other</div>
        <div class="form-section">
          <div class="form-row">
            <input id="wt-custom" placeholder="e.g. Push Day, Arms" style="text-align: left;" />
          </div>
        </div>
        <div class="action-section">
          <button class="btn-primary" id="wt-go" disabled>Start with custom name</button>
        </div>
      </div>
    `,
    onMount(sheet) {
      sheet.querySelector('#wt-cancel').addEventListener('click', () => dismiss());

      for (const btn of sheet.querySelectorAll('.list-row.button[data-name]')) {
        btn.addEventListener('click', () => {
          const name = btn.dataset.name;
          dismiss();
          onPick(name);
        });
      }

      const input = sheet.querySelector('#wt-custom');
      const goBtn = sheet.querySelector('#wt-go');
      input.addEventListener('input', () => {
        goBtn.disabled = input.value.trim().length === 0;
      });
      goBtn.addEventListener('click', () => {
        const name = input.value.trim();
        if (!name) return;
        dismiss();
        onPick(name);
      });

      setTimeout(() => input.focus(), 50);
    },
  });
}

function renderActive(parent, workout) {
  const ctx = parent.page();
  const replans = new Set();
  watchHistory(ctx, () => ctx.refresh());
  let mounted = true;
  let closing = false;
  const changes = new Set();
  async function runChange(fn) {
    const task = fn();
    changes.add(task);
    try { return await task; } finally { changes.delete(task); }
  }
  let prefs = {};
  let allExercises = [];
  let allWorkouts = [];
  let sets = [];
  let prevByExercise = new Map();
  let setCountByExercise = new Map();
  let timerInterval = null;
  // Set goals (see goals.js): the model's view of history (everything but this
  // workout), its calibration, the current goal per set, and the finished set
  // whose "how did it feel?" strip is open.
  let goalHistory = null;
  let calibration = null;
  let goals = new Map();
  let ratingSetId = null;

  ctx.container.innerHTML = `
    <div class="active-workout">
      <div class="workout-header">
        <input class="workout-name-input" id="wname" value="${esc(workout.name)}" placeholder="Workout name" />
        <button class="chip gym-pill" id="workout-gym" disabled>Gym</button>
      </div>
      <div class="workout-progress" id="workout-progress"></div>
      <div id="exercise-sections"></div>
      <div class="action-section">
        <button id="add-exercise-btn" class="btn-secondary">+ Add Exercise</button>
      </div>
      <div class="action-section">
        <button id="finish-btn" class="btn-primary green">Finish Workout</button>
        <button id="discard-btn" class="btn-secondary" style="color: var(--red);">Discard Workout</button>
      </div>
    </div>
    <button id="calc-fab" class="calc-fab" aria-label="Calculator">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="4" y="2" width="16" height="20" rx="2"/>
        <line x1="8" y1="6" x2="16" y2="6"/>
        <line x1="8" y1="11" x2="8" y2="11"/><line x1="12" y1="11" x2="12" y2="11"/><line x1="16" y1="11" x2="16" y2="11"/>
        <line x1="8" y1="15" x2="8" y2="15"/><line x1="12" y1="15" x2="12" y2="15"/><line x1="16" y1="15" x2="16" y2="18"/>
        <line x1="8" y1="18" x2="12" y2="18"/>
      </svg>
    </button>
  `;

  ctx.container.querySelector('#workout-gym').addEventListener('click', () => {
    openGymSheet(workout, async (updated, gymId) => {
      prefs = updated;
      workout.gym = gymId;
      await trackedPut('workouts', { ...workout });
      if (!ctx.isCurrent()) return;
      ctx.container.querySelector('#workout-gym').textContent = gymForWorkout(prefs, workout).name;
      await refreshGoals();
      syncRowsInPlace();
    });
  });

  ctx.container.querySelector('#calc-fab').addEventListener('click', openCalculator);

  // Live timer in the nav bar. It stands still while the workout is paused.
  const updateTimer = () => {
    if (!ctx.isCurrent()) return;
    const time = formatDuration(workoutElapsedMs(workout) / 1000);
    ctx.setTitle(isPaused(workout) ? `Paused · ${time}` : time);
  };
  updateTimer();
  timerInterval = setInterval(updateTimer, 1000);

  // Pause / resume, from the nav bar beside the timer. Paused time is left out
  // of the workout's duration (here and in History). Rest between sets and
  // muscle recovery stay on the wall clock: the muscles rest through a pause
  // all the same.
  const showPauseButton = () => {
    const paused = isPaused(workout);
    ctx.setAction({
      label: paused ? 'Resume workout' : 'Pause workout',
      html: paused ? playIcon() : pauseIcon(),
      onClick: togglePause,
    });
  };
  async function togglePause() {
    if (!ctx.isCurrent() || closing) return;
    if (isPaused(workout)) endPause(workout, Date.now());
    else workout.pausedAt = Date.now();
    showPauseButton();
    updateTimer();
    await trackedPut('workouts', { ...workout });
  }
  showPauseButton();

  // Save name on input. Renaming can change which rotation day this is
  // (e.g. "Chest Day" → "Leg Day"), so re-theme without re-rendering.
  const nameInput = ctx.container.querySelector('#wname');
  nameInput.addEventListener('input', async () => {
    workout.name = nameInput.value;
    await trackedPut('workouts', { ...workout });
    if (!ctx.isCurrent()) return;
    refreshDayTheme();
  });

  // All-time best single-workout volume per muscle, across the whole history.
  let muscleRecords = new Map();
  let volOpen = false; // per-muscle volume dropdown starts closed
  // Exercise edits recreate the view and its per-object muscle cache.
  const sharesCache = new WeakMap();
  const sharesFor = (ex) => {
    let s = sharesCache.get(ex);
    if (!s) sharesCache.set(ex, (s = muscleShares(ex)));
    return s;
  };

  // Buttons
  ctx.container.querySelector('#add-exercise-btn').addEventListener('click', async () => {
    prefs = await ensureGyms();
    if (!ctx.isCurrent()) return;
    // Counts were built by the last reload(), which runs after every change.
    // Suggestions stay on today's rotation day (core fits any day) and
    // measure today against its last few workouts.
    const day = normalizeDayName(workout.name);
    const pastWorkoutIds = day
      ? allWorkouts
        .filter((w) => w.endedAt && w.id !== workout.id && normalizeDayName(w.name) === day)
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, 6)
        .map((w) => w.id)
      : [];
    // "Not today" hides a suggestion for the rest of this workout only.
    const computeSuggested = () => (goalHistory && calibration
      ? suggestExercises({
        history: goalHistory,
        params: calibration.params,
        exercises: allExercises,
        sets,
        now: Date.now(),
        pastWorkoutIds, prefs, day, gymId: gymForWorkout(prefs, workout)?.id,
        anyDayMuscle: (m) => dayForMuscle(m) == null,
        allow: (e) => (!day || [day, null].includes(dayForMuscle(primaryMuscleFor(e))))
          && !(workout.skipSuggest ?? []).includes(e.id),
      })
      : []);
    const pickerOptions = {
      // After a dismissal: re-rank so the next-best pick takes the slot.
      async recompute() {
        prefs = await getPrefs();
        return computeSuggested();
      },
      async skipToday(id) {
        workout.skipSuggest = [...new Set([...(workout.skipSuggest ?? []), id])];
        await trackedPut('workouts', { ...workout });
      },
    };
    openExercisePicker(allExercises, setCountByExercise, computeSuggested(), async (selectedIds) => {
      await runChange(async () => {
        await addExercisesToWorkout(workout, sets, selectedIds);
        historyReady = null;
        await reload();
      });
    }, gymForWorkout(prefs, workout), pickerOptions);
  });

  async function closeWorkout(discard) {
    if (!ctx.isCurrent() || closing) return;
    closing = true;
    ctx.container.inert = true;
    const controls = [...document.querySelectorAll('button:not([disabled]), .active-workout input:not([disabled])')];
    controls.forEach((el) => { el.disabled = true; });
    try {
      // Wait for additions that are still looking up their previous sets.
      await Promise.all([...changes]);
      if (!ctx.isCurrent()) return;
      await refreshGoals(true);
      if (!ctx.isCurrent()) return;
      const saved = await flushSaves();
      if (!ctx.isCurrent()) return;
      if (!saved) {
        await ui.alert('Your workout could not be saved yet. Your data is still on screen. Please try again.', { title: 'Not saved yet' });
        return;
      }
      if (!ctx.isCurrent()) return;
      const filled = sets.filter((s) => isFilledSet(s, allExercises.find((e) => e.id === s.exerciseId)));
      const empty = !sets.some((s) => s.completed) && filled.length === 0;
      if (discard || empty) {
        const message = discard ? "This can't be undone." : 'Nothing logged yet.';
        if (!(await ui.confirm(message, { title: 'Discard workout?', ok: 'Discard', danger: true }))) return;
        if (!ctx.isCurrent()) return;
        await deleteWorkoutAndSets(workout.id);
      } else {
        const message = !sets.some((s) => s.completed)
          ? `No sets are checked off. All ${filled.length} filled-in set${filled.length === 1 ? '' : 's'} will count as done.`
          : '';
        if (!(await ui.confirm(message, { title: 'Finish workout?', ok: 'Finish' }))) return;
        if (!ctx.isCurrent()) return;
        await finishWorkout(workout, sets, allExercises);
        try {
          const { filename } = await downloadBackup();
          if (ctx.isCurrent()) showToast(`Saved · backup: ${filename}`);
        } catch (err) {
          if (ctx.isCurrent()) showToast(`Saved · backup failed: ${err.message}`);
        }
        setTimeout(() => warmCalibration().catch((err) => console.warn('Goal calibration failed:', err)), 1500);
      }
      mounted = false;
      emit('workout:changed');
      setWorkoutActive(false);
    } catch (err) {
      console.error('Workout could not be closed', err);
      if (!ctx.isCurrent()) return;
      await ui.alert(`Your workout could not be ${discard ? 'discarded' : 'saved'} yet. Your data is still on screen. Please try again.`, { title: discard ? 'Could not discard' : 'Not saved yet' });
    } finally {
      closing = false;
      // A close may have refreshed the tab; only release the original screen.
      if (ctx.isCurrent()) ctx.container.inert = false;
      controls.forEach((el) => { el.disabled = false; });
    }
  }
  ctx.container.querySelector('#finish-btn').addEventListener('click', () => closeWorkout(false));
  ctx.container.querySelector('#discard-btn').addEventListener('click', () => closeWorkout(true));

  let historyReady = null;
  let reloadVersion = 0;
  let historySetCounts = new Map();
  async function loadHistory() {
    const [allSets, workoutsRead, exercises, savedPrefs] = await Promise.all([
      getAll('sets'), getAll('workouts'), getAll('exercises'), ensureGyms(),
    ]);
    if (!ctx.isCurrent()) return;
    prefs = savedPrefs;
    const gymPill = ctx.container.querySelector('#workout-gym');
    gymPill.textContent = gymForWorkout(prefs, workout).name;
    gymPill.disabled = false;
    allExercises = exercises;
    historySetCounts = new Map();
    allWorkouts = workoutsRead;
    prevByExercise = buildPrevSlotMaps(allSets, allWorkouts, workout.id);
    muscleRecords = computeMuscleRecords(allSets, exercises, workout.id);
    for (const s of allSets) {
      if (s.workoutId === workout.id) continue;
      historySetCounts.set(s.exerciseId, (historySetCounts.get(s.exerciseId) ?? 0) + 1);
    }
    goalHistory = prepareHistory({ sets: allSets, workouts: allWorkouts, exercises, excludeWorkoutId: workout.id });
    const loaded = await loadCalibration(goalHistory, {
      sets: allSets, workouts: allWorkouts, exercises, excludeWorkoutId: workout.id,
    });
    if (!ctx.isCurrent()) return;
    calibration = loaded;
  }

  async function reload() {
    if (!ctx.isCurrent()) return;
    const version = ++reloadVersion;
    const current = () => ctx.isCurrent() && version === reloadVersion;
    try {
      historyReady ??= loadHistory();
      await historyReady;
      if (!current()) return;
      const activeSets = await getWorkoutSetsWithSaves(workout.id);
      if (!current()) return;
      sets = activeSets;
      setCountByExercise = new Map(historySetCounts);
      for (const s of sets) {
        setCountByExercise.set(s.exerciseId, (setCountByExercise.get(s.exerciseId) ?? 0) + 1);
      }
      await adoptLegacyBumps();
      if (!current()) return;
      await refreshGoals();
      if (!current()) return;
      renderSections();
      updateRunningStats();
    } catch (err) {
      if (current()) ctx.fail(err);
    }
  }

  /** The set PREV used to show for a set's slot (type + position), or null. */
  function prevSlotFor(s) {
    return prevSlotIn(sets, prevByExercise, s);
  }

  /**
   * Recompute every set's goal, then move each still-autofilled set (one the
   * user hasn't typed in or checked off) onto its new goal — so finishing a
   * set, rating it, or changing its numbers re-plans the sets after it.
   */
  async function refreshGoals(allowClosing = false) {
    if (!ctx.isCurrent() || !mounted || (closing && !allowClosing) || !goalHistory || !calibration) return;
    goals = goalsForWorkout({
      history: goalHistory,
      params: calibration.params,
      workout,
      sets,
      prefs,
      prevFor: prevSlotFor,
      now: Date.now(),
    });
    const changed = [];
    for (const s of sets) {
      if (s.completed || !s.autofill) continue;
      const g = goals.get(s.id);
      const weight = Math.min(g?.weight ?? s.weight, maxWeightAt(allExercises.find((e) => e.id === s.exerciseId), gymForWorkout(prefs, workout)?.id));
      const reps = g?.reps ?? s.reps;
      if (s.weight === weight && s.reps === reps) continue;
      s.weight = weight;
      s.reps = reps;
      changed.push(s);
    }
    if (changed.length > 0) await putMany('sets', changed);
  }

  /** Sets auto-bumped by the old bump logic are suggestions too — hand them to the goals. */
  async function adoptLegacyBumps() {
    const legacy = sets.filter((s) => 'bumpedBy' in s || 'preBumpWeight' in s);
    for (const s of legacy) {
      if (s.bumpedBy != null && !s.completed) s.autofill = true;
      delete s.bumpedBy;
      delete s.preBumpWeight;
      delete s.preBumpReps;
    }
    if (legacy.length > 0) await putMany('sets', legacy);
  }

  /**
   * Bring every row's inputs and goal cell up to date without re-rendering,
   * so a field being typed in keeps focus.
   */
  function syncRowsInPlace() {
    if (!ctx.isCurrent()) return;
    const sectionsEl = ctx.container.querySelector('#exercise-sections');
    if (!sectionsEl) return;
    for (const s of sets) {
      const row = sectionsEl.querySelector(`.set-row[data-set-id="${s.id}"]`);
      if (!row) continue;
      const w = row.querySelector('.weight-input');
      const r = row.querySelector('.reps-input');
      if (w && document.activeElement !== w) w.value = s.weight > 0 ? String(s.weight) : '';
      if (r && document.activeElement !== r) r.value = s.reps > 0 ? String(s.reps) : '';
      const goalEl = row.querySelector('.goal');
      if (goalEl) {
        const cell = goalCell(s, goals.get(s.id));
        goalEl.className = cell.cls;
        goalEl.innerHTML = cell.html;
        goalEl.setAttribute('aria-label', cell.aria);
      }
    }
  }

  function updateRunningStats() {
    if (!ctx.isCurrent()) return;
    const exMap = new Map(allExercises.map((e) => [e.id, e]));
    // Muscles in this workout: every exercise's primary muscle in order of
    // first appearance (from every set, completed or not, so a section
    // appears the moment an exercise is added), then the helper muscles that
    // only compound lifts reach. Each muscle's completed volume so far counts
    // a set at its muscleShares weight — full for the primary, partial for
    // helpers — the same rule the records below use.
    const primaries = [];
    const helpers = [];
    const currentByMuscle = new Map();
    let totalVolume = 0;
    for (const s of sets) {
      const ex = exMap.get(s.exerciseId);
      if (!ex) continue;
      const shares = sharesFor(ex);
      for (const [muscle, w] of shares) {
        const list = w >= 1 ? primaries : helpers;
        if (!list.includes(muscle)) list.push(muscle);
      }
      if (!s.completed) continue;
      const vol = (s.weight || 0) * (s.reps || 0);
      if (vol <= 0) continue;
      totalVolume += vol;
      for (const [muscle, w] of shares) {
        currentByMuscle.set(muscle, (currentByMuscle.get(muscle) ?? 0) + vol * w);
      }
    }
    const muscles = [...primaries, ...helpers.filter((m) => !primaries.includes(m))];

    // One bar per muscle, stacked vertically. A bar's length is proportional
    // to the all-time best single-workout volume for that muscle (or today's
    // volume once it exceeds the record), relative to the biggest record in
    // this workout. The colored fill inside each bar is today's progress
    // toward that muscle's record.
    const progressEl = ctx.container.querySelector('#workout-progress');
    if (!progressEl) return;
    if (muscles.length === 0) {
      progressEl.innerHTML = '';
      return;
    }
    let shares = muscles.map((muscle) => {
      const record = muscleRecords.get(muscle) ?? 0;
      const cur = currentByMuscle.get(muscle) ?? 0;
      const helper = !primaries.includes(muscle);
      return { muscle, record, cur, helper, span: Math.max(record, cur) };
    });
    // Muscles with no record yet still get a visible bar.
    const maxSpan = Math.max(...shares.map((x) => x.span));
    const minSpan = maxSpan > 0 ? maxSpan * 0.12 : 1;
    shares = shares.map((x) => ({ ...x, span: Math.max(x.span, minSpan) }));
    const barMax = Math.max(...shares.map((x) => x.span));

    const bars = shares.map(({ muscle, record, cur, helper, span }) => {
      const widthPct = (span / barMax) * 100;
      const fillPct = cur > 0 ? Math.min(100, (cur / span) * 100) : 0;
      const stat = record > 0 ? `${Math.round((cur / record) * 100)}%` : 'new';
      const volText = record > 0
        ? `${formatVolume(cur)} / ${formatVolume(record)} · ${stat}`
        : `${formatVolume(cur)} · ${stat}`;
      const color = colorForMuscle(muscle);
      return `
        <div class="vol-muscle${helper ? ' helper' : ''}" style="width: ${widthPct.toFixed(2)}%; --mcolor: ${color}; --mtext: ${textOnColor(color)};" title="${esc(muscle)}${helper ? ' (helper)' : ''}: ${formatVolume(cur)} / record ${formatVolume(record)} lbs">
          <div class="vol-fill" style="width: ${fillPct.toFixed(2)}%;"></div>
          <div class="vol-info${fillPct > 55 && !helper ? ' on-fill' : ''}">
            <span class="seg-name">${esc(muscle)}</span>
            <span class="seg-vol">${volText}</span>
          </div>
        </div>
      `;
    }).join('');

    const label = `<strong>${formatVolume(totalVolume)} lbs</strong> total`;

    // The per-muscle bars sit in a dropdown under the total, closed by
    // default; re-renders keep whatever open/closed state was last chosen.
    progressEl.innerHTML = `
      <details class="vol-details"${volOpen ? ' open' : ''}>
        <summary class="vol-label">${label}<span class="vol-chevron" aria-hidden="true"></span></summary>
        <div class="vol-bars">${bars}</div>
      </details>
    `;
    // Auto-shrink each section's name/volume until the full text fits.
    // Bars have no width while closed, so fit them whenever they're shown.
    const fitAll = () => requestAnimationFrame(() => {
      for (const seg of progressEl.querySelectorAll('.vol-muscle')) {
        fitSegmentLabel(seg);
      }
    });
    const details = progressEl.querySelector('.vol-details');
    details.addEventListener('toggle', () => {
      volOpen = details.open;
      if (volOpen) fitAll();
    });
    if (volOpen) fitAll();
  }

  function fitSegmentLabel(segEl) {
    const nameEl = segEl.querySelector('.seg-name');
    const volEl = segEl.querySelector('.seg-vol');
    const innerW = segEl.clientWidth - 4; // small padding allowance
    if (innerW <= 0) return;

    // Volume first: shrink 10px → 6px until it fits.
    if (volEl) {
      let volSize = 10;
      volEl.style.fontSize = `${volSize}px`;
      while (volEl.scrollWidth > innerW && volSize > 6) {
        volSize -= 0.5;
        volEl.style.fontSize = `${volSize}px`;
      }
    }

    if (!nameEl) return;

    // Name: shrink 11px → 5px until it fits. Never hide — even at 5px the
    // user wants to see the muscle name. (5px is borderline-readable on
    // a 3x retina display but still better than nothing.)
    nameEl.style.display = '';
    let nameSize = 11;
    nameEl.style.fontSize = `${nameSize}px`;
    while (nameEl.scrollWidth > innerW && nameSize > 5) {
      nameSize -= 0.5;
      nameEl.style.fontSize = `${nameSize}px`;
    }
  }

  /**
   * All-time best single-workout volume for each muscle, across the entire
   * history regardless of day name, excluding the active workout. Which sets
   * count is decided by performedSets (the shared in-app vs imported rule).
   * Every past set is credited by muscleShares, same as today's bars, so the
   * records are always recomputed under one rule. Returns Map muscle → volume.
   */
  function computeMuscleRecords(setsAll, exercises, excludeId) {
    const exMap = new Map(exercises.map((e) => [e.id, e]));
    const records = new Map();
    const byWorkoutMuscle = new Map();  // workoutId → Map(muscle → volume)
    for (const s of performedSets(setsAll)) {
      if (s.workoutId === excludeId) continue;
      const ex = exMap.get(s.exerciseId);
      if (!ex) continue;
      const vol = (s.weight || 0) * (s.reps || 0);
      if (vol <= 0) continue;
      let byMuscle = byWorkoutMuscle.get(s.workoutId);
      if (!byMuscle) byWorkoutMuscle.set(s.workoutId, (byMuscle = new Map()));
      for (const [muscle, w] of sharesFor(ex)) {
        byMuscle.set(muscle, (byMuscle.get(muscle) ?? 0) + vol * w);
      }
    }
    for (const byMuscle of byWorkoutMuscle.values()) {
      for (const [muscle, vol] of byMuscle) {
        if (vol > (records.get(muscle) ?? 0)) records.set(muscle, vol);
      }
    }
    return records;
  }

  /** Bottom sheet explaining an open set's goal: last time, then each effect in reps. */
  function openGoalSheet(set) {
    const goal = goals.get(set.id);
    const exercise = allExercises.find((e) => e.id === set.exerciseId);
    const exSets = sets.filter((x) => x.exerciseId === set.exerciseId);
    const label = setDisplayLabel(exSets, set, isPerSide(exercise));
    const stats = calibration?.stats;
    const params = calibration?.params;

    let body;
    if (!goal) {
      body = `<div class="section-footer goal-empty">No goal yet. Log a set of ${esc(displayName(exercise))} and the rest of today's sets will follow it.</div>`;
    } else if (goal.kind === 'warmup') {
      const t = goal.target;
      const rows = t ? [
        ['Ramping to', `Set ${t.k} goal: ${formatGoal(t.weight, t.reps)}`, `${Math.round(goal.pct * 100)}%`],
        ['Weight', goal.otherSide ? 'Same as the other side' : goal.personal
          ? `Your usual step for this warm-up${goal.last ? ` (last time ${formatGoal(goal.last.weight, goal.last.reps)})` : ''}, scaled to today's working weight`
          : 'A standard ramp toward your working weight', null],
        ['Reps', 'Fewer as the weight climbs, so warm-ups prime the lift without tiring you for the working sets', null],
      ] : [];
      body = `
        <div class="goal-hero">
          <div class="goal-hero-value">${esc(formatGoal(goal.weight, goal.reps))}</div>
          ${t ? '' : '<div class="goal-hero-sub">Last time\'s warm-up (no working set after it to ramp to)</div>'}
        </div>
        ${goal.maxDetail ? `<div class="section-footer">${esc(goal.maxDetail)}</div>` : ''}
        ${t ? `
        <div class="section">What went into it</div>
        <div class="form-section">
          ${rows.map(([label, detail, value]) => `
            <div class="stat-row goal-reason">
              <div class="stat-label">
                <div class="goal-reason-title">${esc(label)}</div>
                <div class="goal-reason-detail">${esc(detail)}</div>
              </div>
              ${value ? `<div class="stat-value goal-effect">${esc(value)}</div>` : ''}
            </div>`).join('')}
        </div>
        <div class="section-footer">Warm-ups follow the goal for the working set after them, so they move when it does.</div>` : ''}`;
    } else {
      const shown = goal.reasons.filter((r) => r.always || r.reps == null || Math.abs(r.reps) >= 0.25);
      const last = goal.last
        ? `Last time ${formatGoal(goal.last.weight, goal.last.reps)} · ${relativeDay(goal.last.t)}`
        : 'Based on your sets so far today';
      body = `
        <div class="goal-hero">
          <div class="goal-hero-value">${esc(formatGoal(goal.weight, goal.reps))}</div>
          <div class="goal-hero-sub">${esc(last)}</div>
        </div>
        <div class="section">What went into it</div>
        <div class="form-section">
          ${shown.map((r) => `
            <div class="stat-row goal-reason">
              <div class="stat-label">
                <div class="goal-reason-title">${esc(r.label)}</div>
                <div class="goal-reason-detail">${esc(r.detail)}</div>
              </div>
              <div class="stat-value goal-effect${effectClass(r)}">${esc(r.text ?? (r.reps == null ? formatLbsChange(r.lbs) : formatRepEffect(r.reps)))}</div>
            </div>`).join('')}
        </div>
        <div class="section-footer">Effects are in reps at the goal weight, compared with last time. They decide the weight; the reps come from your own sets.</div>`;
    }

    const learned = [];
    if (stats?.sessions) learned.push(`Tuned to ${stats.sessions.toLocaleString()} past exercise sessions.`);
    if (stats?.replay) {
      const { workouts: w, goal: g, last: l } = stats.replay;
      learned.push(`Replaying your last ${w} workouts, goals matched what you lifted (same weight, reps within 1) ${Math.round(g * 100)}% of the time; repeating last time did ${Math.round(l * 100)}%.`);
    }
    if (stats?.restSamples >= 10 && params) learned.push(`You usually rest ${formatRest(params.typicalRestSec)} between sets.`);
    learned.push('Tap a finished set\'s goal to rate how it felt — Easy sets push the next goals up, Hard ones hold them.');

    const dismiss = showSheet({
      html: `
        <div class="sheet-header">
          <button class="btn-text" id="goal-done">Done</button>
          <div class="title">Set ${esc(label)} Goal</div>
          <span style="width: 60px;"></span>
        </div>
        <div class="sheet-content">
          <div class="section goal-exercise">${esc(displayName(exercise))}</div>
          ${body}
          <div class="section-footer goal-learned">${learned.map(esc).join(' ')}</div>
        </div>
      `,
      onMount(sheet) {
        sheet.querySelector('#goal-done').addEventListener('click', () => dismiss());
      },
    });
  }

  async function maybeShowPRToast(set) {
    if (!ctx.isCurrent() || !set.completed) return;
    if ((set.setType || 'working') === 'warmup') return;
    if (!(set.weight > 0) || !(set.reps > 0)) return;

    const exercise = allExercises.find((e) => e.id === set.exerciseId);
    if (!exercise) return;

    const allSets = await getAll('sets');
    if (!ctx.isCurrent()) return;
    const prior = performedSets(allSets).filter((s) =>
      s.exerciseId === set.exerciseId &&
      s.id !== set.id &&
      (s.setType || 'working') !== 'warmup' &&
      s.weight > 0 && s.reps > 0
    );
    if (prior.length === 0) return;  // First time doing this exercise — don't claim a PR

    const prs = [];

    // Heaviest weight ever lifted on this movement.
    const maxWeight = prior.reduce((m, s) => Math.max(m, s.weight), 0);
    if (set.weight > maxWeight) {
      prs.push(`Heaviest weight ever: ${formatWeight(set.weight)} lbs`);
    }

    // Biggest single-set volume (weight × reps).
    const setVol = set.weight * set.reps;
    const bestVol = prior.reduce((m, s) => Math.max(m, s.weight * s.reps), 0);
    if (setVol > bestVol) {
      prs.push(`Most volume in a set: ${formatWeight(set.weight)}×${set.reps} = ${formatVolume(setVol)} lbs`);
    }

    if (prs.length > 0) {
      const kind = prs.length > 1 ? 'New records' : 'New record';
      showToast(`${displayName(exercise)} — ${kind}!\n${prs.join('\n')}`, 0, { persistUntilClick: true });
    }
  }

  function renderSections() {
    if (!ctx.isCurrent()) return;
    for (const replan of replans) replan.cancel();
    replans.clear();
    const exMap = new Map(allExercises.map((e) => [e.id, e]));
    const exerciseIds = [];
    const setsByExercise = new Map();
    for (const s of sets) {
      if (!setsByExercise.has(s.exerciseId)) {
        setsByExercise.set(s.exerciseId, []);
        exerciseIds.push(s.exerciseId);
      }
      setsByExercise.get(s.exerciseId).push(s);
    }
    for (const [, arr] of setsByExercise) arr.sort((a, b) => a.order - b.order);

    const sectionsEl = ctx.container.querySelector('#exercise-sections');
    if (exerciseIds.length === 0) {
      sectionsEl.innerHTML = `
        <div class="empty-state" style="padding: 40px 24px; min-height: auto;">
          <p style="color: var(--text-secondary);">Add an exercise to start logging sets.</p>
        </div>`;
      return;
    }

    sectionsEl.innerHTML = exerciseIds
      .map((eid) => {
        const ex = exMap.get(eid);
        const exSets = setsByExercise.get(eid);
        return renderExerciseSection(eid, ex, exSets, goals, ratingSetId, setCountByExercise.get(eid) ?? 0);
      })
      .join('');

    // Wire up per-set events
    for (const wrap of sectionsEl.querySelectorAll('.set-row-wrap')) {
      const setRow = wrap.querySelector('.set-row');
      const setId = setRow.dataset.setId;
      const set = sets.find((s) => s.id === setId);
      if (!set) continue;

      const weightInput = setRow.querySelector('.weight-input');
      const repsInput = setRow.querySelector('.reps-input');
      const completeBtn = setRow.querySelector('.complete-btn');

      // Swipe left to reveal delete; tap delete to remove the set
      attachSwipeToDelete(wrap, async () => {
        await del('sets', set.id);
        await reload();
      });

      // Typing makes a set the user's own: goals stop moving it, and the sets
      // after it re-plan around the new numbers.
      const replan = debounce(async () => {
        if (!ctx.isCurrent() || !mounted || closing) return;
        try {
          await refreshGoals();
          if (!ctx.isCurrent()) return;
          syncRowsInPlace();
          if (set.completed) updateRunningStats();
        } catch (err) { ctx.fail(err); }
      }, 200);
      replans.add(replan);
      weightInput.addEventListener('input', () => {
        set.weight = parseFloat(weightInput.value) || 0;
        delete set.autofill;
        void trackedPut('sets', { ...set });
        replan();
      });
      repsInput.addEventListener('input', () => {
        set.reps = parseInt(repsInput.value, 10) || 0;
        delete set.autofill;
        void trackedPut('sets', { ...set });
        replan();
      });

      completeBtn.addEventListener('click', async () => {
        const wasCompleted = set.completed;
        set.completed = !set.completed;
        if (set.completed) {
          // Stamp the time (→ rest between sets) and the goal it was lifted
          // against (→ which goals get hit), and offer the effort rating.
          set.completedAt = Date.now();
          delete set.autofill;
          const goal = goals.get(set.id);
          if (goal) {
            set.goalWeight = goal.weight;
            set.goalReps = goal.reps;
          } else {
            delete set.goalWeight;
            delete set.goalReps;
          }
          ratingSetId = isWorkingSet(set) ? set.id : null;
        } else {
          delete set.completedAt;
          delete set.goalWeight;
          delete set.goalReps;
          delete set.effort;
          if (ratingSetId === set.id) ratingSetId = null;
        }
        await trackedPut('sets', set);
        if (!ctx.isCurrent()) return;
        await refreshGoals();
        if (!ctx.isCurrent()) return;
        renderSections();
        updateRunningStats();
        if (!wasCompleted && set.completed) await maybeShowPRToast(set);
      });

      // Goal cell: an open set explains its goal; a finished working set
      // opens (or closes) its effort rating.
      setRow.querySelector('.goal')?.addEventListener('click', () => {
        if (!set.completed) {
          openGoalSheet(set);
        } else if (isWorkingSet(set)) {
          ratingSetId = ratingSetId === set.id ? null : set.id;
          renderSections();
        }
      });

      // Tap set number to cycle Working → Warmup → Working
      const numBtn = setRow.querySelector('.set-number');
      if (numBtn) {
        numBtn.addEventListener('click', async () => {
          const current = set.setType || 'working';
          set.setType = current === 'warmup' ? 'working' : 'warmup';
          // Re-suggest this set's numbers for its new slot (a warmup ramps to
          // the working set after it; a working set takes its goal). Skip if it's
          // already completed (don't rewrite logged work).
          if (!set.completed) set.autofill = true;
          if (!isWorkingSet(set) && ratingSetId === set.id) ratingSetId = null;
          await trackedPut('sets', set);
          if (!ctx.isCurrent()) return;
          await refreshGoals();
          if (!ctx.isCurrent()) return;
          renderSections();  // re-render so set numbering updates correctly across the section
        });
      }
    }

    // One tap on the effort strip rates the set (tap the same one again to
    // clear it); the goals after it re-plan around the rating.
    for (const btn of sectionsEl.querySelectorAll('.effort-btn')) {
      btn.addEventListener('click', async () => {
        const s = sets.find((x) => x.id === btn.dataset.setId);
        if (!s) return;
        if (s.effort === btn.dataset.effort) delete s.effort;
        else s.effort = btn.dataset.effort;
        await trackedPut('sets', s);
        if (!ctx.isCurrent()) return;
        ratingSetId = null;
        await refreshGoals();
        if (!ctx.isCurrent()) return;
        renderSections();
      });
    }

    // Wire up add-set and exercise menu
    for (const addBtn of sectionsEl.querySelectorAll('.add-set-btn')) {
      addBtn.addEventListener('click', async () => {
        await runChange(async () => {
          await addSet(workout, sets, addBtn.dataset.exerciseId);
          await reload();
        });
      });
    }

    for (const menuBtn of sectionsEl.querySelectorAll('.exercise-menu')) {
      menuBtn.addEventListener('click', async () => {
        const eid = menuBtn.dataset.exerciseId;
        if (!(await ui.confirm('Its sets in this workout are removed too.', { title: 'Remove exercise?', ok: 'Remove', danger: true }))) return;
        if (!ctx.isCurrent()) return;
        await delMany('sets', sets.filter((s) => s.exerciseId === eid).map((s) => s.id));
        await reload();
      });
    }

    // Tap the exercise name → navigate to its full history/stats/chart page
    // (same page as the Exercises tab), back button returns to the workout.
    for (const nameBtn of sectionsEl.querySelectorAll('.exercise-name-btn')) {
      nameBtn.addEventListener('click', () => {
        // Stop the duration timer so it doesn't keep overwriting the nav title.
        if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
        renderExerciseDetailPage(parent, nameBtn.dataset.exerciseId, () => parent.refresh());
      });
    }
  }

  runChange(reload);

  const cleanup = () => {
    mounted = false;
    ctx.container.inert = false;
    if (timerInterval) clearInterval(timerInterval);
    for (const replan of replans) replan.cancel();
    replans.clear();
  };
  ctx.onDispose(cleanup);
  return () => ctx.dispose();
}

function isWorkingSet(set) {
  return (set.setType || 'working') !== 'warmup';
}

const isPaused = (workout) => workout.pausedAt != null;

/** Close the current pause, adding its length to the workout's paused total. */
function endPause(workout, now) {
  workout.pausedMs = (workout.pausedMs || 0) + Math.max(0, now - workout.pausedAt);
  workout.pausedAt = null;
}

function pauseIcon() {
  return `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/></svg>`;
}

function playIcon() {
  return `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z"/></svg>`;
}

/** "W2" / "3": warmups and working sets are numbered separately. */
function setDisplayLabel(exSets, set, perSide) {
  const sorted = [...exSets].sort((a, b) => a.order - b.order);
  let n = 0;
  for (const s of sorted) {
    if (isWorkingSet(s) === isWorkingSet(set)) n += 1;
    if (s.id === set.id) break;
  }
  return isWorkingSet(set) ? setNumberLabel(n, perSide) : `W${setNumberLabel(n, perSide)}`;
}

function renderExerciseSection(exerciseId, exercise, sets, goals, ratingSetId, totalSetCount = 0) {
  // Warmups get their own counter (W1, W2, W3); working sets get 1, 2, 3.
  // Iso-lateral exercises number by round, with A and B for the two sides.
  const perSide = isPerSide(exercise);
  let workingIndex = 0;
  let warmupIndex = 0;
  const setBlocks = sets.map((s) => {
    const display = isWorkingSet(s) ? setNumberLabel(++workingIndex, perSide) : `W${setNumberLabel(++warmupIndex, perSide)}`;
    const rating = s.id === ratingSetId && s.completed && isWorkingSet(s);
    return renderSetRow(s, display, goals.get(s.id), rating);
  }).join('');

  return `
    <div class="exercise-section">
      <div class="exercise-section-header">
        <button class="exercise-name-btn" data-exercise-id="${esc(exerciseId)}">${exerciseRowMain(exercise)}</button>
        <div class="row-trailing trailing-stack">${setCountLabel(totalSetCount)}</div>
        <button class="menu exercise-menu" data-exercise-id="${esc(exerciseId)}" aria-label="Remove ${esc(displayName(exercise))} from workout">×</button>
      </div>
      <div class="set-table-header">
        <div class="col-set">SET</div>
        <div>GOAL</div>
        <div>LBS</div>
        <div>REPS</div>
        <div></div>
      </div>
      ${setBlocks}
      <button class="add-set-btn" data-exercise-id="${esc(exerciseId)}">+ Add Set</button>
    </div>
  `;
}

const formatGoal = (weight, reps) => (weight > 0 ? `${formatWeight(weight)} × ${reps}` : `${reps} reps`);

/**
 * The GOAL cell for a set row: an open set shows its goal (tap for why); a
 * finished working set shows the goal it was lifted against, marked when hit,
 * with its effort rating underneath.
 */
function goalCell(set, goal) {
  if (set.completed) {
    const felt = EFFORTS[set.effort];
    const met = goalMet(set);
    const main = set.goalReps > 0 ? formatGoal(set.goalWeight, set.goalReps)
      : '—';
    const rateable = isWorkingSet(set);
    return {
      cls: `goal done${met ? ' met' : ''}`,
      html: `<span class="goal-main">${esc(main)}</span>${felt ? `<span class="goal-sub">${esc(felt.label)}</span>` : ''}`,
      aria: `${set.goalReps > 0 ? `Goal was ${main}${met ? ', hit' : ''}` : 'No goal'}${felt ? `, felt ${felt.label}` : ''}${rateable ? ', tap to rate effort' : ''}`,
    };
  }
  if (!goal) return { cls: 'goal none', html: '—', aria: 'No goal yet, tap for details' };
  const text = formatGoal(goal.weight, goal.reps);
  return { cls: `goal ${goal.kind}`, html: esc(text), aria: `Goal ${text}, tap for details` };
}

function renderSetRow(set, displayLabel, goal, showRating) {
  const type = set.setType || 'working';
  const cell = goalCell(set, goal);
  const strip = showRating ? `
    <div class="effort-strip" role="group" aria-label="How did set ${displayLabel} feel?">
      <span class="effort-q">How did it feel?</span>
      ${Object.entries(EFFORTS).map(([key, e]) => `
        <button class="effort-btn${set.effort === key ? ' selected' : ''}" data-set-id="${set.id}" data-effort="${key}">
          <span class="effort-label">${e.label}</span><span class="effort-hint">${e.hint}</span>
        </button>`).join('')}
    </div>` : '';
  return `
    <div class="set-row-wrap" data-set-id="${set.id}">
      <button class="set-swipe-delete" data-set-id="${set.id}" aria-label="Delete set ${displayLabel}">Delete</button>
      <div class="set-row type-${type}${set.completed ? ' completed' : ''}" data-set-id="${set.id}">
        <button class="set-number${displayLabel.length > 2 ? ' compact' : ''}" aria-label="Set ${displayLabel}, tap to mark as ${type === 'warmup' ? 'working' : 'warmup'}">${displayLabel}</button>
        <button class="${cell.cls}" aria-label="${esc(cell.aria)}">${cell.html}</button>
        <input class="weight-input" type="number" inputmode="decimal" step="0.5" aria-label="Weight in pounds for set ${displayLabel}"
               placeholder="0" value="${set.weight > 0 ? set.weight : ''}" />
        <input class="reps-input" type="number" inputmode="numeric" step="1" aria-label="Repetitions for set ${displayLabel}"
               placeholder="0" value="${set.reps > 0 ? set.reps : ''}" />
        <button class="complete-btn" aria-label="${set.completed ? 'Mark incomplete' : 'Mark complete'} set ${displayLabel}">${checkIcon(set.completed)}</button>
      </div>
    </div>${strip}
  `;
}

/** "+1 rep", "−½ rep", "+1½ reps", "±0" — an effect rounded to the half rep. */
function formatRepEffect(reps) {
  const half = Math.round(reps * 2) / 2;
  if (half === 0) return '±0';
  const abs = Math.abs(half);
  const whole = Math.floor(abs);
  const num = `${whole > 0 ? whole : ''}${abs > whole ? '½' : ''}`;
  return `${half > 0 ? '+' : '−'}${num} rep${abs > 1 ? 's' : ''}`;
}

function formatLbsChange(lbs) {
  return `${lbs > 0 ? '+' : '−'}${formatWeight(Math.abs(lbs))} lbs`;
}

function effectClass(reason) {
  const v = reason.reps ?? reason.lbs ?? 0;
  if (reason.reps != null && Math.abs(v) < 0.25) return '';
  return v > 0 ? ' up' : v < 0 ? ' down' : '';
}

/**
 * Attaches iOS-style swipe-left-to-delete behavior to a set row. However far the
 * swipe goes it only snaps open to reveal the Delete button, so deleting always
 * takes a tap on it. onDelete runs the delete. Only one row stays open at a
 * time — any other open row auto-closes.
 */
function attachSwipeToDelete(wrap, onDelete) {
  const row = wrap.querySelector('.set-row');
  const deleteBtn = wrap.querySelector('.set-swipe-delete');
  if (!row || !deleteBtn) return;

  const REVEAL_WIDTH = 88;  // px the row rests open at, exposing Delete

  let startX = 0;
  let startY = 0;
  let currentDX = 0;
  let tracking = false;
  let horizontal = false;
  let isOpen = false;
  let startedOnControl = false;

  function setOffset(px, animate) {
    row.style.transition = animate ? 'transform 0.18s ease' : 'none';
    row.style.transform = `translateX(${px}px)`;
  }
  function close(animate = true) {
    isOpen = false;
    setOffset(0, animate);
    wrap.classList.remove('swiped-open');
  }
  function open(animate = true) {
    // Close any other open row first
    document.querySelectorAll('.set-row-wrap.swiped-open').forEach((el) => {
      if (el !== wrap) {
        const r = el.querySelector('.set-row');
        if (r) { r.style.transition = 'transform 0.18s ease'; r.style.transform = 'translateX(0)'; }
        el.classList.remove('swiped-open');
      }
    });
    isOpen = true;
    setOffset(-REVEAL_WIDTH, animate);
    wrap.classList.add('swiped-open');
  }

  // Start tracking anywhere on the row — including over the inputs and buttons —
  // so the whole row is a swipe zone, not just the gaps between controls. We
  // only take the gesture over once it's clearly horizontal, so a plain tap
  // still focuses an input or fires a button.
  row.addEventListener('touchstart', (e) => {
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    currentDX = isOpen ? -REVEAL_WIDTH : 0;
    tracking = true;
    horizontal = false;
    startedOnControl = !!e.target.closest('input, button, select, textarea');
  }, { passive: true });

  row.addEventListener('touchmove', (e) => {
    if (!tracking) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    if (!horizontal) {
      if (Math.abs(dy) > Math.abs(dx) + 4) {
        // Looks like a vertical scroll; bail and let the page scroll.
        tracking = false;
        return;
      }
      if (Math.abs(dx) > 8) {
        horizontal = true;
        // Hand the gesture off from any focused input so we don't drag a caret
        // or select text while swiping.
        if (startedOnControl && document.activeElement?.blur) document.activeElement.blur();
      }
    }
    if (!horizontal) return;
    // Now that we own a horizontal swipe, stop the input/page from reacting.
    if (e.cancelable) e.preventDefault();
    const base = isOpen ? -REVEAL_WIDTH : 0;
    currentDX = Math.min(0, Math.max(-REVEAL_WIDTH, base + dx));
    setOffset(currentDX, false);
  }, { passive: false });

  function endSwipe() {
    if (!tracking) return;
    tracking = false;
    if (!horizontal) return;
    if (currentDX < -REVEAL_WIDTH / 2) open();
    else close();
  }
  row.addEventListener('touchend', endSwipe);
  row.addEventListener('touchcancel', endSwipe);

  deleteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onDelete();
  });
}

function checkIcon(completed) {
  if (completed) {
    return `<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/></svg>`;
}

export async function addExercisesToWorkout(workout, existingSets, exerciseIds) {
  const prefs = await ensureGyms();
  const gymId = gymForWorkout(prefs, workout).id;
  let order = existingSets.reduce((m, s) => Math.max(m, s.order), -1) + 1;
  for (const exerciseId of exerciseIds) {
    const max = maxWeightAt(await get('exercises', exerciseId), gymId);
    // Recreate last workout's set structure for this exercise, prefilling each
    // set with its own previous weight/reps (and warmup/working type). So if
    // last time you did W1 95×12, W2 135×12, then 3 working sets at 155×10,
    // those 5 sets come pre-populated and you just tweak + check them off.
    // Empty rows are skipped; bodyweight sets only need a rep count.
    const prevSets = await previousWorkoutSetsForExercise(exerciseId, workout.id);
    const template = prevSets.length > 0
      ? prevSets
      : [{ weight: 0, reps: 0, setType: 'working' }];
    // Prefilled numbers are last time's until reload() moves each set onto
    // its goal; `autofill` marks them as suggestions the goals may update.
    const newSets = template.map((prev) => ({
      id: uuid(),
      workoutId: workout.id,
      exerciseId,
      weight: Math.min(prev.weight ?? 0, max),
      reps: prev.reps ?? 0,
      setType: prev.setType || 'working',
      completed: false,
      autofill: true,
      order: order++,
      createdAt: Date.now(),
    }));
    await putMany('sets', newSets);
  }
}

/**
 * Append a working set to an exercise. It starts as a copy of the exercise's
 * last set and is flagged autofill, so reload() moves it onto its goal when
 * there is one (history, or sets already done today).
 */
export async function addSet(workout, existingSets, exerciseId) {
  const prefs = await ensureGyms();
  const max = maxWeightAt(await get('exercises', exerciseId), gymForWorkout(prefs, workout).id);
  const setsForEx = existingSets.filter((s) => s.exerciseId === exerciseId);
  const last = setsForEx[setsForEx.length - 1];
  const set = {
    id: uuid(),
    workoutId: workout.id,
    exerciseId,
    weight: Math.min(last?.weight ?? 0, max),
    reps: last?.reps ?? 0,
    setType: 'working',
    completed: false,
    autofill: true,
    order: (last?.order ?? -1) + 1,
    createdAt: Date.now(),
  };
  await trackedPut('sets', set);
}

export async function finishWorkout(workout, sets, exercises = null) {
  exercises ??= await getAll('exercises');
  const exMap = new Map(exercises.map((e) => [e.id, e]));
  // Drop unchecked empty rows (e.g. a prefilled 155×0). Bodyweight sets
  // need reps but no added weight. Empty rows would otherwise be recreated by
  // prefill in every future workout and mask real history in the PREV column.
  const unusedIds = sets
    .filter((s) => !s.completed && !isFilledSet(s, exMap.get(s.exerciseId)))
    .map((s) => s.id);
  const finished = { ...workout };
  const now = Date.now();
  // Finishing while paused: the pause runs to the end, so none of it counts.
  if (isPaused(finished)) endPause(finished, now);
  finished.endedAt = now;
  await finishWorkoutAndSets(finished, unusedIds);
}

// ----------------- Exercise picker sheet -----------------

/** Three-dot "more" glyph for a row's options button. */
function moreIcon() {
  return '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
}

function openExercisePicker(allExercises, setCountByExercise, suggested, onConfirm, gym, options = {}) {
  let selected = new Set();
  let search = '';
  let category = null;

  const dismiss = showSheet({
    html: `
      <div class="sheet-header">
        <button class="btn-text" id="picker-cancel">Cancel</button>
        <div class="title">Add Exercises</div>
        <button class="btn-text primary" id="picker-add" disabled>Add</button>
      </div>
      <div class="search-bar">
        <input class="search-input" id="picker-search" placeholder="Search exercises" />
      </div>
      <div class="chip-row" id="picker-chips"></div>
      <div class="sheet-content">
        <div id="picker-suggested"></div>
        <div class="list" id="picker-list"></div>
        <div class="action-section">
          <button class="btn-secondary" id="picker-custom">+ Create Custom Exercise</button>
        </div>
      </div>
    `,
    onMount(sheet) {
      const listEl = sheet.querySelector('#picker-list');
      const suggestedEl = sheet.querySelector('#picker-suggested');
      const addBtn = sheet.querySelector('#picker-add');
      const cancelBtn = sheet.querySelector('#picker-cancel');
      const customBtn = sheet.querySelector('#picker-custom');
      const searchInput = sheet.querySelector('#picker-search');
      const chipRow = sheet.querySelector('#picker-chips');

      function renderChips() {
        chipRow.innerHTML = muscleChipsHtml(allExercises, category);
        for (const chip of chipRow.querySelectorAll('.chip')) {
          chip.addEventListener('click', () => {
            const c = chip.dataset.cat;
            category = c === 'All' ? null : c;
            renderChips();
            renderList();
          });
        }
      }

      function renderList() {
        const filtered = allExercises
          .filter((e) => !category || primaryMuscleFor(e) === category)
          .filter((e) =>
            !search || e.name.toLowerCase().includes(search.toLowerCase())
          )
          .sort((a, b) => {
            // Exercises with prior sets bubble to the top; then alphabetical.
            const ca = setCountByExercise.get(a.id) ?? 0;
            const cb = setCountByExercise.get(b.id) ?? 0;
            if (ca !== cb) return cb - ca;
            return a.name.localeCompare(b.name);
          });

        listEl.innerHTML = filtered.length === 0
          ? `<div class="list-row"><div class="row-main" style="color:var(--text-secondary)">No matches</div></div>`
          : filtered.map((e) => `
                <button class="list-row" data-id="${e.id}">
                  ${exerciseRowMain(e)}
                  <div class="row-trailing trailing-stack">
                    ${setCountLabel(setCountByExercise.get(e.id) ?? 0)}
                    ${selected.has(e.id) ? checkmarkBlue() : ''}
                  </div>
                </button>
              `).join('');

        // Suggested (only on the unfiltered list): what to do next, see suggestExercises.
        suggestedEl.innerHTML = suggested.length > 0 && !search && !category
          ? `<div class="section">Suggested</div>
             <div class="list">${suggested.map(({ exercise: e, muscle, done, usual, perWorkout, isNew }) => `
                <div class="suggestion-row"><button class="list-row" data-id="${e.id}">
                  <div class="row-main">
                    <div class="row-title">${esc(e.name)}${isNew ? ' <span class="badge">New</span>' : ''}</div>
                    <div class="row-subtitle">${e.equipment ? `${esc(e.equipment)} · ` : ''}${esc(muscle)} · ${done} of your usual ${usual} set${usual === 1 ? '' : 's'}${perWorkout ? ' today' : ' this week'}</div>
                  </div>
                  <div class="row-trailing trailing-stack">${selected.has(e.id) ? checkmarkBlue() : ''}</div>
                </button><button class="menu suggestion-more" data-dismiss="${e.id}" aria-label="Options for ${esc(e.name)}">${moreIcon()}</button></div>
              `).join('')}</div>
             <div class="section">All Exercises</div>`
          : '';

        for (const row of sheet.querySelectorAll('#picker-suggested .list-row[data-id], #picker-list .list-row[data-id]')) {
          row.addEventListener('click', () => {
            const id = row.dataset.id;
            if (selected.has(id)) selected.delete(id);
            else selected.add(id);
            addBtn.disabled = selected.size === 0;
            addBtn.textContent = selected.size === 0 ? 'Add' : `Add (${selected.size})`;
            renderList();
          });
        }
      }

      suggestedEl.addEventListener('click', (event) => {
        const button = event.target.closest('[data-dismiss]');
        if (!button) return;
        const item = suggested.find((x) => x.exercise.id === button.dataset.dismiss);
        if (!item) return;
        const choice = (key, title, sub) => `<button class="list-row button" data-choice="${key}">
          <div class="row-main"><div class="row-title choice-title">${title}</div><div class="row-subtitle">${sub}</div></div></button>`;
        showSheet({
          html: `<div class="sheet-header"><button class="btn-text" id="dismiss-done">Cancel</button><div class="title">Suggestion</div><span></span></div>
            <div class="sheet-content"><div class="section">${esc(item.exercise.name)}</div><div class="form-section">
              ${choice('today', 'Not today', 'Hide it for the rest of this workout')}
              ${choice('gym', `Not at ${esc(gym?.name ?? 'this gym')}`, 'Stop suggesting it at this gym')}
              ${choice('never', 'Never suggest', item.isNew ? 'It won\u2019t come up again' : 'Turn it back on in Edit Exercise')}
            </div></div>`,
          onMount(sheetEl, close) {
            sheetEl.querySelector('#dismiss-done').onclick = close;
            for (const btn of sheetEl.querySelectorAll('[data-choice]')) btn.onclick = async () => {
              btn.disabled = true;
              try {
                if (btn.dataset.choice === 'today') {
                  await options.skipToday?.(item.exercise.id);
                } else {
                  const prefs = await getPrefs();
                  const key = libraryKey(item.exercise);
                  const value = { ...(item.isNew ? prefs.libraryDismissals?.[key] : item.exercise) };
                  if (btn.dataset.choice === 'never') value.noSuggest = true;
                  else value.noSuggestAt = [...new Set([...(value.noSuggestAt ?? []), gym.id])];
                  if (item.isNew) {
                    prefs.libraryDismissals = { ...prefs.libraryDismissals, [key]: value };
                    await savePrefs(prefs);
                  } else {
                    await put('exercises', value);
                    Object.assign(item.exercise, value);
                  }
                }
                suggested = (await options.recompute?.()) ?? suggested.filter((x) => x !== item);
                selected.delete(item.exercise.id);
                addBtn.disabled = selected.size === 0;
                addBtn.textContent = selected.size === 0 ? 'Add' : `Add (${selected.size})`;
                close();
                renderList();
              } catch (err) { showToast(`Could not save: ${err.message}`); btn.disabled = false; }
            };
          },
        });
      });

      searchInput.addEventListener('input', () => {
        search = searchInput.value;
        renderList();
      });

      cancelBtn.addEventListener('click', () => dismiss());
      addBtn.addEventListener('click', async () => {
        addBtn.disabled = true;
        try {
          const ids = [];
          const prefs = await getPrefs();
          for (const id of [...selected]) {
            const item = suggested.find((x) => x.isNew && x.exercise.id === id);
            if (!item) { ids.push(id); continue; }
            const e = item.exercise;
            const exercise = { ...e, ...prefs.libraryDismissals?.[libraryKey(e)], id: uuid(),
              muscle: primaryMuscleFor(e), notes: '', isCustom: true, createdAt: Date.now() };
            await put('exercises', exercise);
            allExercises.push(exercise);
            // A retry reuses the row already created.
            selected.delete(id);
            selected.add(exercise.id);
            item.exercise = exercise;
            item.isNew = false;
            ids.push(exercise.id);
          }
          await onConfirm([...new Set(ids)]);
          dismiss();
        } catch (err) { showToast(`Could not add exercises: ${err.message}`); addBtn.disabled = false; }
      });

      customBtn.addEventListener('click', () => {
        openExerciseForm(null, async (newExercise) => {
          allExercises.push(newExercise);
          selected.add(newExercise.id);
          renderChips();
          renderList();
          addBtn.disabled = false;
          addBtn.textContent = `Add (${selected.size})`;
        });
      });

      renderChips();
      renderList();
    },
  });
}

function checkmarkBlue() {
  return `<svg viewBox="0 0 24 24" width="22" height="22" fill="var(--green)"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>`;
}

// ----------------- Create / edit exercise sheet -----------------

/**
 * One sheet for both creating and editing an exercise — same fields, layout,
 * and save path. Pass `existing` to edit: fields come prefilled and Save
 * updates the same record, so every view and every historical set (which
 * reference the exercise by id) reflect the change immediately. The chosen
 * muscle is stored as an explicit override that primaryMuscleFor honors
 * app-wide. Create mode emits data:changed; edit mode leaves refresh to the
 * caller via onSaved so it can keep its own view in place.
 */
async function openExerciseForm(existing, onSaved) {
  const prefs = await ensureGyms();
  const activeWorkout = await getActiveWorkout();
  let gymId = gymForWorkout(prefs, activeWorkout).id;
  const maxWeights = { ...existing?.maxWeight };
  const isEdit = !!existing;
  // Current values may fall outside the canonical lists (imported data, legacy
  // categories) — surface them as an extra option so the select shows reality.
  const currentMuscle = isEdit ? primaryMuscleFor(existing) : null;
  const muscleOptions = !currentMuscle || MUSCLES.includes(currentMuscle)
    ? MUSCLES : [currentMuscle, ...MUSCLES];
  const currentEquip = existing?.equipment;
  const equipOptions = !currentEquip || EQUIPMENT.includes(currentEquip)
    ? EQUIPMENT : [currentEquip, ...EQUIPMENT];

  const dismiss = showSheet({
    html: `
      <div class="sheet-header">
        <button class="btn-text" id="ce-cancel">Cancel</button>
        <div class="title">${isEdit ? 'Edit Exercise' : 'New Exercise'}</div>
        <button class="btn-text primary" id="ce-save" ${isEdit ? '' : 'disabled'}>Save</button>
      </div>
      <div class="sheet-content">
        <div class="section">Name</div>
        <div class="form-section">
          <div class="form-row">
            <input id="ce-name" placeholder="e.g. Cable Lateral Raise" style="text-align: left;" value="${esc(existing?.name ?? '')}" />
          </div>
        </div>
        <div class="section">Muscle</div>
        <div class="form-section">
          <div class="form-row">
            <label for="ce-cat">Muscle</label>
            <select id="ce-cat">${muscleOptions.map((c) => `<option${c === currentMuscle ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
          </div>
        </div>
        <div class="section">Equipment</div>
        <div class="form-section">
          <div class="form-row">
            <label for="ce-eq">Equipment</label>
            <select id="ce-eq">${equipOptions.map((e) => `<option${e === currentEquip ? ' selected' : ''}>${esc(e)}</option>`).join('')}</select>
          </div>
        </div>
        <div class="section">Machine limit</div>
        <div class="form-section">
          <button class="list-row button" id="ce-gym">${esc(gymForWorkout(prefs, activeWorkout).name)} · Change gym</button>
          <div class="form-row">
            <label for="ce-max" id="ce-max-label">Max weight at ${esc(gymForWorkout(prefs, activeWorkout).name)}</label>
            <input id="ce-max" type="number" inputmode="decimal" min="0" step="any" placeholder="No limit" value="${maxWeights[gymId] ?? ''}" />
          </div>
        </div>
        <div class="section-footer">Leave blank for no limit. Goals and warm-ups stay within this gym’s max.</div>
        <div class="form-section">
          <div class="form-row"><label for="ce-suggest">Suggest this exercise</label><input id="ce-suggest" type="checkbox"${existing?.noSuggest ? '' : ' checked'} /></div>
          <div id="ce-gym-suggest-row" class="form-row"><label for="ce-gym-suggest" id="ce-gym-suggest-label">Suggest at ${esc(gymForWorkout(prefs, activeWorkout).name)}</label><input id="ce-gym-suggest" type="checkbox" /></div>
        </div>
        <div class="section">Iso-lateral</div>
        <div class="form-section">
          <div class="form-row">
            <label for="ce-side">Each side is its own set</label>
            <input id="ce-side" type="checkbox"${isEdit && isPerSide(existing) ? ' checked' : ''} />
          </div>
        </div>
        <div class="section-footer">
          Sets pair up as 1A and 1B. The second side's goal matches the first, and it doesn't count as an extra set or as rest.
        </div>
      </div>
    `,
    onMount(sheet) {
      const nameInput = sheet.querySelector('#ce-name');
      const saveBtn = sheet.querySelector('#ce-save');
      const sideInput = sheet.querySelector('#ce-side');
      const maxInput = sheet.querySelector('#ce-max');
      const noSuggestAt = new Set(existing?.noSuggestAt ?? []);
      const gymSuggest = sheet.querySelector('#ce-gym-suggest');
      gymSuggest.checked = !noSuggestAt.has(gymId);
      gymSuggest.onchange = () => { if (gymSuggest.checked) noSuggestAt.delete(gymId); else noSuggestAt.add(gymId); };
      function saveMax() {
        if (maxInput.validity?.badInput) return false;
        if (maxInput.value.trim() === '') { delete maxWeights[gymId]; return true; }
        const max = Number(maxInput.value);
        if (!Number.isFinite(max) || max <= 0) return false;
        maxWeights[gymId] = max;
        return true;
      }
      sheet.querySelector('#ce-gym').onclick = async () => {
        if (!saveMax()) { await ui.alert('Use a positive weight, or leave it blank.', { title: 'Max weight' }); return; }
        chooseGym(prefs.gyms, gymId, (id) => {
          gymId = id;
          const name = prefs.gyms.find((g) => g.id === id).name;
          sheet.querySelector('#ce-gym').textContent = `${name} · Change gym`;
          sheet.querySelector('#ce-max-label').textContent = `Max weight at ${name}`;
          sheet.querySelector('#ce-gym-suggest-label').textContent = `Suggest at ${name}`;
          maxInput.value = maxWeights[id] ?? '';
          gymSuggest.checked = !noSuggestAt.has(id);
        });
      };

      nameInput.addEventListener('input', () => {
        saveBtn.disabled = nameInput.value.trim().length === 0;
        if (!isEdit) sideInput.checked = isPerSide({ name: nameInput.value });
      });

      sheet.querySelector('#ce-cancel').addEventListener('click', () => dismiss());
      saveBtn.addEventListener('click', async () => {
        const name = nameInput.value.trim();
        if (!name) return;
        const muscle = sheet.querySelector('#ce-cat').value;
        const equipment = sheet.querySelector('#ce-eq').value;
        if (!saveMax()) { await ui.alert('Use a positive weight, or leave it blank.', { title: 'Max weight' }); return; }
        const perSide = sideInput.checked;
        const exercise = isEdit
          ? { ...existing, name, muscle, equipment, perSide }
          : {
              id: uuid(),
              name,
              muscle,
              category: muscle,
              equipment,
              perSide,
              notes: '',
              isCustom: true,
              createdAt: Date.now(),
            };
        exercise.maxWeight = maxWeights;
        exercise.noSuggest = !sheet.querySelector('#ce-suggest').checked;
        exercise.noSuggestAt = [...noSuggestAt];
        await put('exercises', exercise);
        dismiss();
        onSaved?.(exercise);
        if (!isEdit) emit('data:changed');
      });

      if (!isEdit) setTimeout(() => nameInput.focus(), 50);
    },
  });
}

// ----------------- Quick calculator -----------------

function openCalculator() {
  const KEYS = [
    ['(', 'open', 'paren'], [')', 'close', 'paren'],
    ['AC', 'clear', 'fn'], ['±', 'sign', 'fn'], ['⌫', 'back', 'fn'], ['÷', 'op', 'op'],
    ['7', 'digit'], ['8', 'digit'], ['9', 'digit'], ['×', 'op', 'op'],
    ['4', 'digit'], ['5', 'digit'], ['6', 'digit'], ['−', 'op', 'op'],
    ['1', 'digit'], ['2', 'digit'], ['3', 'digit'], ['+', 'op', 'op'],
    ['0', 'digit', 'zero'], ['.', 'dot'], ['=', 'equals', 'op'],
  ];
  const buttons = KEYS.map(([label, action, cls]) =>
    `<button class="calc-key${cls ? ` calc-${cls}` : ''}" data-action="${action}" data-key="${esc(label)}">${esc(label)}</button>`
  ).join('');

  showSheet({
    html: `
      <div class="sheet-header">
        <span style="width: 60px;"></span>
        <div class="title">Calculator</div>
        <button class="btn-text primary" id="calc-done">Done</button>
      </div>
      <div class="sheet-content">
        <div class="calc-screen">
          <div class="calc-expr" id="calc-expr"></div>
          <div class="calc-result" id="calc-result">0</div>
        </div>
        <div class="calc-grid">${buttons}</div>
      </div>
    `,
    onMount(sheet, dismiss) {
      const exprEl = sheet.querySelector('#calc-expr');
      const resultEl = sheet.querySelector('#calc-result');
      const OPS = { '+': (a, b) => a + b, '−': (a, b) => a - b, '×': (a, b) => a * b, '÷': (a, b) => b === 0 ? NaN : a / b };
      const PREC = { '+': 1, '−': 1, '×': 2, '÷': 2 };
      const isOp = (t) => t === '+' || t === '−' || t === '×' || t === '÷';
      // A token a value can't directly follow — after these, a number or "("
      // starts a new operand rather than extending one.
      const isValueEnd = (t) => t != null && !isOp(t) && t !== '(';

      /**
       * Evaluate a token list with the usual precedence (× ÷ before + −) and
       * parentheses, via shunting-yard into RPN. Returns NaN for anything
       * malformed, which surfaces as "Error" the same as a divide by zero.
       */
      function evaluate(input) {
        const out = [];
        const ops = [];
        for (const tok of input) {
          if (tok === '(') {
            ops.push(tok);
          } else if (tok === ')') {
            while (ops.length && ops[ops.length - 1] !== '(') out.push(ops.pop());
            if (!ops.length) return NaN;  // unbalanced
            ops.pop();
          } else if (isOp(tok)) {
            // All four operators are left-associative, so equal precedence pops.
            while (ops.length && isOp(ops[ops.length - 1]) && PREC[ops[ops.length - 1]] >= PREC[tok]) {
              out.push(ops.pop());
            }
            ops.push(tok);
          } else {
            const n = parseFloat(tok);
            if (!isFinite(n)) return NaN;
            out.push(n);
          }
        }
        while (ops.length) {
          const op = ops.pop();
          if (op === '(') return NaN;  // unclosed
          out.push(op);
        }
        const stack = [];
        for (const item of out) {
          if (typeof item === 'number') { stack.push(item); continue; }
          const b = stack.pop();
          const a = stack.pop();
          if (a === undefined || b === undefined) return NaN;
          stack.push(OPS[item](a, b));
        }
        return stack.length === 1 ? stack[0] : NaN;
      }

      /** "(2 + 3) × 4" — tight against the brackets, spaced around operators. */
      const renderExpr = (t) => t.reduce(
        (s, tok, i) => (i === 0 ? tok : s + (t[i - 1] === '(' || tok === ')' ? '' : ' ') + tok),
        ''
      );

      const fmt = (n) => {
        if (!isFinite(n)) return 'Error';
        let s = parseFloat(n.toFixed(8)).toString();
        if (s.replace('-', '').replace('.', '').length > 12) s = n.toPrecision(10).replace(/\.?0+$/, '');
        return s;
      };

      // The whole equation is kept as a token list so it stays visible exactly
      // as typed (e.g. "45 × 3 + 2"), instead of collapsing to intermediates.
      let tokens = ['0'];
      let justEval = false;  // a result is showing; next digit starts fresh
      let error = false;
      let prevEq = '';       // the just-evaluated equation, shown above the result
      const last = () => tokens[tokens.length - 1];

      function render() {
        exprEl.textContent = error ? '' : prevEq;
        resultEl.textContent = error ? 'Error' : renderExpr(tokens);
        const pending = !error && isOp(last()) ? last() : null;
        for (const k of sheet.querySelectorAll('.calc-op')) {
          k.classList.toggle('selected', k.dataset.key === pending);
        }
      }

      function inputDigit(d) {
        if (error) { tokens = ['0']; error = false; }
        if (justEval) { tokens = [d]; justEval = false; return render(); }
        // A digit straight after ")" means multiplication — make it explicit
        // rather than swallowing the tap.
        if (last() === ')') tokens.push('×', d);
        else if (isOp(last()) || last() === '(') tokens.push(d);
        else tokens[tokens.length - 1] = last() === '0' ? d : last() + d;
        render();
      }
      function inputDot() {
        if (error) { tokens = ['0']; error = false; }
        if (justEval) { tokens = ['0.']; justEval = false; return render(); }
        if (last() === ')') tokens.push('×', '0.');
        else if (isOp(last()) || last() === '(') tokens.push('0.');
        else if (!last().includes('.')) tokens[tokens.length - 1] = last() + '.';
        render();
      }
      function inputOp(sym) {
        if (error) return;
        justEval = false;
        if (last() === '(') return;                         // no operator can open a group
        if (isOp(last())) tokens[tokens.length - 1] = sym;   // swap operator
        else tokens.push(sym);
        render();
      }
      const openCount = () => tokens.filter((t) => t === '(').length - tokens.filter((t) => t === ')').length;
      function openParen() {
        if (error) { tokens = ['0']; error = false; }
        if (justEval) { tokens = ['(']; justEval = false; return render(); }
        // The untouched leading "0" is a placeholder, not an operand — a group
        // opened first replaces it rather than multiplying against it.
        if (tokens.length === 1 && last() === '0') tokens = ['('];
        // "2(" reads as "2 × (", same implicit multiply as after ")".
        else if (isValueEnd(last())) tokens.push('×', '(');
        else tokens.push('(');
        render();
      }
      function closeParen() {
        if (error || justEval) return;
        // Only close a group that's open and has something in it.
        if (openCount() <= 0 || !isValueEnd(last())) return;
        tokens.push(')');
        render();
      }
      function clearAll() { tokens = ['0']; justEval = false; error = false; render(); }
      function toggleSign() {
        if (error || isOp(last()) || last() === '(' || last() === ')') return;
        const v = last();
        tokens[tokens.length - 1] = v.startsWith('-') ? v.slice(1) : (v === '0' ? '0' : '-' + v);
        render();
      }
      function backspace() {
        if (error) return clearAll();
        justEval = false;
        if (isOp(last()) || last() === '(' || last() === ')') {
          tokens.pop();
          if (tokens.length === 0) tokens = ['0'];
          return render();
        }
        const trimmed = last().slice(0, -1);
        if (trimmed === '' || trimmed === '-') {
          if (tokens.length > 1) tokens.pop();  // drop the number, keep the operator before it
          else tokens = ['0'];
        } else {
          tokens[tokens.length - 1] = trimmed;
        }
        render();
      }
      function equals() {
        if (error) return;
        const t = tokens.slice();
        while (t.length && (isOp(t[t.length - 1]) || t[t.length - 1] === '(')) t.pop();  // drop dangling input
        if (!t.some(isOp)) return;  // a bare number (or group) has nothing to solve
        // Close any groups still open, so "=" doesn't need a tidy expression.
        for (let i = t.filter((x) => x === '(').length - t.filter((x) => x === ')').length; i > 0; i--) t.push(')');
        const result = evaluate(t);
        if (!isFinite(result)) { error = true; return render(); }
        prevEq = `${renderExpr(t)} =`;  // keep the equation visible above the result
        tokens = [fmt(result)];
        justEval = true;
        render();
      }

      function activate(btn) {
        const { action, key } = btn.dataset;
        // Any fresh input clears the previous equation shown above the result.
        if (action !== 'equals') prevEq = '';
        if (action === 'digit') inputDigit(key);
        else if (action === 'open') openParen();
        else if (action === 'close') closeParen();
        else if (action === 'dot') inputDot();
        else if (action === 'clear') clearAll();
        else if (action === 'sign') toggleSign();
        else if (action === 'back') backspace();
        else if (action === 'op') inputOp(key);
        else if (action === 'equals') equals();
      }

      // Act on pointerup, not click: click drops fast/rapid taps on mobile
      // (double-tap-zoom heuristics), which made keys feel stuck. Touch pointers
      // get implicit capture, so pointerup lands on the key that got pointerdown.
      let downBtn = null;
      for (const btn of sheet.querySelectorAll('.calc-key')) {
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          downBtn = btn;
          btn.classList.add('pressed');
        });
        btn.addEventListener('pointerup', (e) => {
          e.preventDefault();
          btn.classList.remove('pressed');
          if (downBtn === btn) activate(btn);
          downBtn = null;
        });
        btn.addEventListener('pointercancel', () => { btn.classList.remove('pressed'); downBtn = null; });
        btn.addEventListener('pointerleave', () => btn.classList.remove('pressed'));
      }

      sheet.querySelector('#calc-done').addEventListener('click', () => dismiss());
    },
  });
}

export { openExerciseForm };
