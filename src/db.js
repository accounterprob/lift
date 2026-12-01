const DB_NAME = 'lift';
// Schema version. Must only ever INCREASE — opening with a number lower than a
// device has already used makes IndexedDB refuse to open the database.
// v5 adds appMeta for device settings; its prefs entry now holds backed-up user preferences.
// v7 drops the mood + medication stores (stateOfMind, medications, and the
// older doseEvents) — Lift is workouts only.
const DB_VERSION = 7;

// Retired stores, deleted on upgrade wherever they still exist.
const RETIRED_STORES = ['stateOfMind', 'medications', 'doseEvents'];

// Every object store holding user data, so clear/replace operations can't
// forget one. Deliberately excludes appMeta: it holds device-local state (and,
// on older installs, the passphrase for old encrypted backups) that a restore
// must not replace. The prefs entry is the exception, restored explicitly.
export const ALL_STORES = ['exercises', 'workouts', 'sets'];

let _db = null;
let _opening = null;

function resetConnection(db) {
  if (_db === db) _db = null;
  db.close();
}

export function openDB() {
  if (_db) return Promise.resolve(_db);
  if (_opening) return _opening;
  _opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => resetConnection(db);
      db.onversionchange = () => resetConnection(db);
      _db = db;
      resolve(db);
    };
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('exercises')) {
        const s = db.createObjectStore('exercises', { keyPath: 'id' });
        s.createIndex('name', 'name', { unique: false });
        s.createIndex('category', 'category', { unique: false });
      }
      if (!db.objectStoreNames.contains('workouts')) {
        const s = db.createObjectStore('workouts', { keyPath: 'id' });
        s.createIndex('startedAt', 'startedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('sets')) {
        const s = db.createObjectStore('sets', { keyPath: 'id' });
        s.createIndex('workoutId', 'workoutId', { unique: false });
        s.createIndex('exerciseId', 'exerciseId', { unique: false });
      }
      // Device-local settings (the backup passphrase, the goal model's
      // calibration) plus user prefs. Only prefs is included in backup/restore.
      if (!db.objectStoreNames.contains('appMeta')) {
        db.createObjectStore('appMeta', { keyPath: 'key' });
      }
      // Mood + medication tracking was removed; drop its data outright rather
      // than leave it orphaned on the device.
      for (const name of RETIRED_STORES) {
        if (db.objectStoreNames.contains(name)) db.deleteObjectStore(name);
      }
    };
  }).finally(() => { _opening = null; });
  return _opening;
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function createTransaction(stores, mode) {
  const db = await openDB();
  try {
    return db.transaction(stores, mode);
  } catch (err) {
    if (!['InvalidStateError', 'UnknownError'].includes(err.name)) throw err;
    // Safari can lose its storage connection while the PWA is backgrounded.
    // Only retry transaction creation; never replay a partly executed callback.
    resetConnection(db);
    return (await openDB()).transaction(stores, mode);
  }
}

async function txStore(name) {
  return (await createTransaction(name, 'readonly')).objectStore(name);
}

/**
 * Run a readwrite transaction over `stores`, invoking `fn(tx)` to queue the
 * writes and resolving with its return value once the transaction commits.
 * Consolidates the repeated oncomplete/onerror/onabort wiring. If `fn` throws
 * synchronously (e.g. a bad record makes store.put throw during a restore),
 * the transaction is aborted so a partial write can never commit.
 */
async function runTx(stores, fn) {
  const tx = await createTransaction(stores, 'readwrite');
  return new Promise((resolve, reject) => {
    let result;
    try {
      result = fn(tx);
    } catch (err) {
      try { tx.abort(); } catch { /* already aborting/inactive */ }
      reject(err);
      return;
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || new Error('Storage transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('Storage transaction failed.'));
  });
}

export async function getAll(store) {
  return promisify((await txStore(store)).getAll());
}

export async function get(store, id) {
  return promisify((await txStore(store)).get(id));
}

export async function put(store, value) {
  return runTx(store, (tx) => {
    tx.objectStore(store).put(value);
    return value;
  });
}

export async function putMany(store, values) {
  return runTx(store, (tx) => {
    const s = tx.objectStore(store);
    for (const v of values) s.put(v);
  });
}

export async function del(store, id) {
  return runTx(store, (tx) => { tx.objectStore(store).delete(id); });
}

/** Delete many ids in one transaction (one disk commit instead of N). */
export async function delMany(store, ids) {
  if (ids.length === 0) return;
  return runTx(store, (tx) => {
    const s = tx.objectStore(store);
    for (const id of ids) s.delete(id);
  });
}

/** Device-local setting (appMeta store). Returns null when unset. */
export async function getMeta(key) {
  const row = await get('appMeta', key);
  return row ? row.value : null;
}

export async function setMeta(key, value) {
  await put('appMeta', { key, value });
  return value;
}

export async function getByIndex(store, indexName, value) {
  const s = await txStore(store);
  return promisify(s.index(indexName).getAll(value));
}

export async function clearAll() {
  return runTx(ALL_STORES, (tx) => {
    for (const name of ALL_STORES) tx.objectStore(name).clear();
  });
}

/** Replace the complete Lift database in one transaction. Every store is
 * cleared and repopulated from `rowsByStore` (a store missing from the object
 * is emptied). If any record is invalid, runTx aborts the transaction so the
 * existing data is never left half-erased. */
export async function replaceAllData(rowsByStore) {
  return runTx([...ALL_STORES, 'appMeta'], (tx) => {
    tx.objectStore('appMeta').put({ key: 'prefs', value: rowsByStore.prefs ?? {} });
    for (const name of ALL_STORES) {
      const store = tx.objectStore(name);
      store.clear();
      for (const row of rowsByStore[name] ?? []) store.put(row);
    }
  });
}

// ---------- Domain helpers ----------

// Zero added weight is valid only for a bodyweight exercise.
export function isFilledSet(set, exercise) {
  return set.reps > 0 && (set.weight > 0 || (set.weight === 0 && exercise?.equipment === 'Bodyweight'));
}

/**
 * The single source of truth for which sets count as "performed":
 * in-app workouts mark sets completed, so only those count (prefilled-but-
 * unchecked rows don't masquerade as work). Imported HEVY history has no
 * completed flags at all — a workout with zero completed sets is treated as
 * fully performed. Judged per workout across the whole input, so pass sets
 * spanning any number of workouts. Used by the volume bars, PR detection,
 * Progress totals/history, and exercise stats so they can never disagree.
 */
export function performedSets(sets) {
  const completedWorkouts = new Set();
  for (const s of sets) if (s.completed) completedWorkouts.add(s.workoutId);
  return sets.filter((s) => s.completed || !completedWorkouts.has(s.workoutId));
}

export async function getActiveWorkout() {
  const workouts = await getAll('workouts');
  return workouts.find((w) => !w.endedAt) ?? null;
}

export async function getFinishedWorkouts() {
  const workouts = await getAll('workouts');
  return workouts
    .filter((w) => w.endedAt)
    .sort((a, b) => b.startedAt - a.startedAt);
}

export async function getWorkoutSets(workoutId) {
  const sets = await getByIndex('sets', 'workoutId', workoutId);
  return sets.sort((a, b) => a.order - b.order);
}

export async function getExerciseSets(exerciseId) {
  return await getByIndex('sets', 'exerciseId', exerciseId);
}

/**
 * Sets from the most recent prior workout where this exercise was actually
 * performed, ordered by `order` ASC. Used to prefill a newly added exercise.
 * Same rule as performedSets: in a workout with any checked-off set, only the
 * checked-off ones count, so a skipped (or auto-bumped but never lifted) row
 * can't be copied forward as if it happened. A workout where this exercise
 * wasn't performed is skipped in favour of an older one.
 * Doesn't require endedAt to be set — that filter was excluding legitimate
 * imported data where the source CSV had no end time.
 */
export async function previousWorkoutSetsForExercise(exerciseId, excludeWorkoutId = null) {
  const [allSets, exercise] = await Promise.all([getExerciseSets(exerciseId), get('exercises', exerciseId)]);
  const byWorkout = new Map();
  for (const s of allSets) {
    if (excludeWorkoutId && s.workoutId === excludeWorkoutId) continue;
    if (!byWorkout.has(s.workoutId)) byWorkout.set(s.workoutId, []);
    byWorkout.get(s.workoutId).push(s);
  }
  if (byWorkout.size === 0) return [];

  const workouts = await Promise.all(
    Array.from(byWorkout.keys()).map((id) => get('workouts', id))
  );
  const candidates = workouts
    .filter(Boolean)
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));

  const byOrder = (a, b) => a.order - b.order;
  for (const w of candidates) {
    const mine = byWorkout.get(w.id).filter((s) => isFilledSet(s, exercise));
    if (!mine.length) continue;
    if (mine.some((s) => s.completed)) return mine.filter((s) => s.completed).sort(byOrder);
    // None of this exercise's rows were checked off. They only count when the
    // whole workout has no checked-off sets (imported / never-checked history).
    const whole = await getByIndex('sets', 'workoutId', w.id);
    if (!whole.some((s) => s.completed)) return mine.sort(byOrder);
  }
  return [];
}

/**
 * For every set "slot" (type + position-within-type) each exercise has ever
 * had, find the matching set from the most recent prior workout that actually
 * contains that slot. Walks workouts newest→oldest, so e.g. set 5 falls back to
 * an older workout when the last one only had 4 sets, while sets 1–4 still come
 * from the latest. Warmups fall back independently of working sets. Returns a
 * Map of exerciseId → slot Map keyed `${type}#${position}` (1-indexed). Slots
 * no prior workout ever had simply won't be present — a genuinely new set →
 * blank PREV.
 *
 * Only real, performed sets participate (performedSets, plus weight > 0 and
 * reps > 0): leftover prefilled rows like 155×0, or a skipped row still
 * holding an auto-bumped number, would otherwise occupy a slot and show a
 * PREV that was never lifted.
 *
 * Imported HEVY data and workouts that predate warmup flags have no setType on
 * any set, so their warmups are indistinguishable from working sets. Those
 * typeless workouts must NOT claim typed slots (a warmup-weight set would
 * wrongly become working#1 once the current workout has warmups); they're
 * indexed only by absolute position (`any#n`), which lookups fall back to when
 * no typed history has a slot.
 *
 * Pure function over pre-loaded data so one getAll('sets')/getAll('workouts')
 * serves every exercise in the workout.
 */
export function buildPrevSlotMaps(allSets, allWorkouts, excludeWorkoutId = null) {
  const startedAt = new Map(allWorkouts.map((w) => [w.id, w.startedAt ?? 0]));
  // exerciseId → workoutId → sets
  const byExercise = new Map();
  for (const s of performedSets(allSets)) {
    if (s.workoutId === excludeWorkoutId || !startedAt.has(s.workoutId)) continue;
    // These slots also feed goals; retain the model's positive-load rule.
    if (!isFilledSet(s)) continue;
    let byW = byExercise.get(s.exerciseId);
    if (!byW) byExercise.set(s.exerciseId, (byW = new Map()));
    let arr = byW.get(s.workoutId);
    if (!arr) byW.set(s.workoutId, (arr = []));
    arr.push(s);
  }

  const maps = new Map();
  for (const [exerciseId, byW] of byExercise) {
    const orderedWids = [...byW.keys()].sort((a, b) => startedAt.get(b) - startedAt.get(a));
    const result = new Map();
    for (const wid of orderedWids) {
      const sets = byW.get(wid).sort((a, b) => a.order - b.order);
      const isTypeless = sets.every((s) => s.setType == null);
      let working = 0;
      let warmup = 0;
      sets.forEach((s, i) => {
        if (isTypeless) {
          const anyKey = `any#${i + 1}`;
          if (!result.has(anyKey)) result.set(anyKey, s);
          return;
        }
        const type = s.setType || 'working';
        const pos = type === 'warmup' ? (warmup += 1) : (working += 1);
        const key = `${type}#${pos}`;
        if (!result.has(key)) result.set(key, s);  // newest workout wins per slot
      });
    }
    maps.set(exerciseId, result);
  }
  return maps;
}

/**
 * The set PREV shows for `set`'s slot: same type and position within its
 * exercise among `sets` (its workout's rows, in order), from maps built by
 * buildPrevSlotMaps. Falls back to the raw position in typeless history
 * (imported HEVY workouts whose warm-ups weren't flagged). Null when the slot
 * is genuinely new.
 */
export function prevSlotIn(sets, prevMaps, set) {
  const map = prevMaps.get(set.exerciseId);
  if (!map) return null;
  const type = set.setType || 'working';
  let typePos = 0;
  let overallPos = 0;
  for (const x of sets) {
    if (x.exerciseId !== set.exerciseId) continue;
    overallPos += 1;
    if ((x.setType || 'working') === type) typePos += 1;
    if (x.id === set.id) break;
  }
  return map.get(`${type}#${typePos}`) ?? map.get(`any#${overallPos}`) ?? null;
}

/**
 * One-time cleanup: exercise names like "Preacher Curl (Barbell)" or
 * "Seated Row Machine" duplicate the equipment field. Strip the trailing
 * equipment marker from the name and sync the equipment field from it (the
 * name's marker is the more specific source, e.g. HEVY imports). Only plain
 * equipment words are stripped — meaningful variants like "(Smith Machine)",
 * "(Sumo)", "(Seated)", or "Dip (Chest)" stay in the name. Idempotent.
 * The UI derives the "(Barbell)" suffix from the equipment field instead.
 */
const EQUIPMENT_WORDS = {
  barbell: 'Barbell', dumbbell: 'Dumbbell', machine: 'Machine', cable: 'Cable',
  bodyweight: 'Bodyweight', kettlebell: 'Kettlebell', band: 'Bands', bands: 'Bands',
};
const EQUIP_SUFFIX = /\s*\((barbell|dumbbell|machine|cable|bodyweight|kettlebell|bands?)\)$|\s+(Machine|Barbell|Dumbbell|Cable|Kettlebell)$/i;

/**
 * Remap every set from one exercise onto another and delete the source —
 * atomically, so a crash can't leave half the history moved. Returns the
 * number of sets moved. All derived views (PREV, records, charts, stats)
 * recompute from set data at render time, so the merge is fully retroactive.
 */
export async function mergeExercises(sourceId, targetId) {
  const sets = await getByIndex('sets', 'exerciseId', sourceId);
  return runTx(['sets', 'exercises'], (tx) => {
    const setStore = tx.objectStore('sets');
    for (const s of sets) setStore.put({ ...s, exerciseId: targetId });
    tx.objectStore('exercises').delete(sourceId);
    return sets.length;
  });
}

/**
 * One-time cleanup: "Butterfly (Pec Deck)" logged the same movement as
 * "Chest Fly (Machine)". Move all Butterfly sets onto the machine Chest Fly
 * and remove Butterfly. ("Reverse Pec Deck" doesn't match — different
 * movement.) Idempotent: once no Butterfly exercise exists it's a no-op.
 */
export async function mergeButterflyIntoChestFly() {
  const exercises = await getAll('exercises');
  const sources = exercises.filter((e) => /butterfly/i.test(e.name || ''));
  if (sources.length === 0) return 0;
  const flys = exercises.filter(
    (e) => /chest fly/i.test(e.name || '') && !sources.some((s) => s.id === e.id)
  );
  const target = flys.find((e) => (e.equipment || '') === 'Machine') || flys[0];
  let moved = 0;
  for (const source of sources) {
    if (target) {
      moved += await mergeExercises(source.id, target.id);
    } else {
      // No Chest Fly to merge into — Butterfly simply becomes it.
      await put('exercises', { ...source, name: 'Chest Fly', equipment: 'Machine' });
    }
  }
  return moved;
}

export async function stripEquipmentFromNames() {
  const exercises = await getAll('exercises');
  const toUpdate = [];
  for (const e of exercises) {
    const m = (e.name || '').match(EQUIP_SUFFIX);
    if (!m) continue;
    const stripped = e.name.slice(0, m.index).trim();
    if (!stripped) continue;         // never blank a name (e.g. an exercise just called "Machine")
    if (/smith$/i.test(stripped)) continue;  // "Smith Machine" is a variant, not redundancy
    const word = (m[1] || m[2]).toLowerCase();
    toUpdate.push({ ...e, name: stripped, equipment: EQUIPMENT_WORDS[word] || e.equipment });
  }
  if (toUpdate.length > 0) await putMany('exercises', toUpdate);
  return toUpdate.length;
}


/**
 * One-time cleanup for the retired "Cardio" category: deletes every exercise
 * filed under it along with all sets logged against those exercises. Idempotent
 * and cheap — a no-op once no cardio data remains, so it's safe to run on every
 * launch (which also scrubs cardio out of any restored backup).
 */
export async function purgeCardioData() {
  const [exercises, sets, workouts] = await Promise.all([
    getAll('exercises'),
    getAll('sets'),
    getAll('workouts'),
  ]);
  const cardioIds = new Set(
    exercises.filter((e) => e.category === 'Cardio').map((e) => e.id)
  );
  if (cardioIds.size === 0) return { exercises: 0, sets: 0, workouts: 0 };

  const setsToDelete = sets.filter((s) => cardioIds.has(s.exerciseId));

  // Workouts whose every set was cardio become empty shells once those sets
  // go — drop them too. Mixed workouts keep their non-cardio sets and survive.
  const nonCardioByWorkout = new Map();
  for (const s of sets) {
    if (cardioIds.has(s.exerciseId)) continue;
    nonCardioByWorkout.set(s.workoutId, (nonCardioByWorkout.get(s.workoutId) || 0) + 1);
  }
  const affectedWorkouts = new Set(setsToDelete.map((s) => s.workoutId));
  const workoutsToDelete = workouts.filter(
    (w) => affectedWorkouts.has(w.id) && !nonCardioByWorkout.get(w.id)
  );

  await runTx(['exercises', 'sets', 'workouts'], (tx) => {
    const exStore = tx.objectStore('exercises');
    const setStore = tx.objectStore('sets');
    const woStore = tx.objectStore('workouts');
    for (const id of cardioIds) exStore.delete(id);
    for (const s of setsToDelete) setStore.delete(s.id);
    for (const w of workoutsToDelete) woStore.delete(w.id);
  });
  return { exercises: cardioIds.size, sets: setsToDelete.length, workouts: workoutsToDelete.length };
}

/**
 * Empties out the retired "Other" category. Cardio movements filed there are
 * deleted (with their sets, and any workout left with nothing else), and every
 * other movement is reassigned to its best-fit category via `classify(name)`,
 * which returns a target category or 'Cardio' to signal deletion. Idempotent —
 * a no-op once nothing remains under "Other".
 */
export async function reorganizeOtherExercises(classify) {
  const [exercises, sets, workouts] = await Promise.all([
    getAll('exercises'),
    getAll('sets'),
    getAll('workouts'),
  ]);
  const others = exercises.filter((e) => e.category === 'Other');
  if (others.length === 0) return { recategorized: 0, deleted: 0, workouts: 0 };

  const toUpdate = [];
  const deleteIds = new Set();
  for (const e of others) {
    const target = classify(e.name);
    if (target === 'Cardio') deleteIds.add(e.id);
    else toUpdate.push({ ...e, category: target && target !== 'Other' ? target : 'Full Body' });
  }

  const setsToDelete = sets.filter((s) => deleteIds.has(s.exerciseId));
  // Workouts whose every set belonged to a deleted cardio movement become empty
  // shells — drop them too. Anything with a surviving set stays.
  const survivingByWorkout = new Map();
  for (const s of sets) {
    if (deleteIds.has(s.exerciseId)) continue;
    survivingByWorkout.set(s.workoutId, (survivingByWorkout.get(s.workoutId) || 0) + 1);
  }
  const affected = new Set(setsToDelete.map((s) => s.workoutId));
  const workoutsToDelete = workouts.filter(
    (w) => affected.has(w.id) && !survivingByWorkout.get(w.id)
  );

  await runTx(['exercises', 'sets', 'workouts'], (tx) => {
    const exStore = tx.objectStore('exercises');
    const setStore = tx.objectStore('sets');
    const woStore = tx.objectStore('workouts');
    for (const e of toUpdate) exStore.put(e);
    for (const id of deleteIds) exStore.delete(id);
    for (const s of setsToDelete) setStore.delete(s.id);
    for (const w of workoutsToDelete) woStore.delete(w.id);
  });
  return { recategorized: toUpdate.length, deleted: deleteIds.size, workouts: workoutsToDelete.length };
}

/**
 * One-time cleanup for the retired "Other" equipment category. Most movements
 * name their own equipment, so infer from the name first ("Landmine Press" →
 * Barbell); anything left is bodyweight-driven with an implement, which is
 * where the ab wheel lands. Idempotent — a no-op once nothing is under "Other".
 * Returns the remapped exercises so the caller can report what moved.
 */
const OTHER_EQUIPMENT_HINTS = [
  [/\b(barbell|landmine|ez[- ]?bar|smith)\b/i, 'Barbell'],
  [/\b(dumbbell|db)\b/i, 'Dumbbell'],
  [/\b(cable|pulley|rope)\b/i, 'Cable'],
  [/\b(plate[- ]?loaded|hammer strength)\b/i, 'Machine Plates'],
  [/\b(machine|sled|press)\b/i, 'Machine'],
];

export async function reassignOtherEquipment() {
  const exercises = await getAll('exercises');
  const others = exercises.filter((e) => (e.equipment || '') === 'Other');
  if (others.length === 0) return [];
  const toUpdate = others.map((e) => {
    const hit = OTHER_EQUIPMENT_HINTS.find(([re]) => re.test(e.name || ''));
    return { ...e, equipment: hit ? hit[1] : 'Bodyweight' };
  });
  await putMany('exercises', toUpdate);
  return toUpdate.map((e) => `${e.name} → ${e.equipment}`);
}

/** Delete an exercise together with any sets still pointing at it, atomically,
 * so no orphaned set can render as "Unknown exercise". */
export async function deleteExerciseAndSets(exerciseId) {
  const sets = await getByIndex('sets', 'exerciseId', exerciseId);
  return runTx(['exercises', 'sets'], (tx) => {
    tx.objectStore('exercises').delete(exerciseId);
    const setStore = tx.objectStore('sets');
    for (const s of sets) setStore.delete(s.id);
  });
}

export async function deleteWorkoutAndSets(workoutId) {
  const sets = await getByIndex('sets', 'workoutId', workoutId);
  return runTx(['workouts', 'sets'], (tx) => {
    tx.objectStore('workouts').delete(workoutId);
    const setStore = tx.objectStore('sets');
    for (const s of sets) setStore.delete(s.id);
  });
}

/** Commit the finished workout and remove its unused rows together. */
export async function finishWorkoutAndSets(workout, unusedIds) {
  return runTx(['workouts', 'sets'], (tx) => {
    for (const id of unusedIds) tx.objectStore('sets').delete(id);
    tx.objectStore('workouts').put(workout);
  });
}
