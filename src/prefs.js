import { getMeta, setMeta } from './db.js';
import { uuid } from './utils.js';

// The one appMeta entry that is user data and travels with backups.
export const PREFS_KEY = 'prefs';
export const getPrefs = async () => (await getMeta(PREFS_KEY)) ?? {};
export const savePrefs = (prefs) => setMeta(PREFS_KEY, prefs);

let ensuringGyms = null;
export function ensureGyms() {
  // Two sheets can first need gyms while the initial history read is pending.
  ensuringGyms ??= (async () => {
    const prefs = await getPrefs();
    if (!prefs.gyms?.length) {
      prefs.gyms = [{ id: uuid(), name: 'My gym' }];
      await savePrefs(prefs);
    }
    return prefs;
  })().finally(() => { ensuringGyms = null; });
  return ensuringGyms;
}

export function gymForWorkout(prefs, workout) {
  return prefs.gyms?.find((g) => g.id === workout?.gym) ?? prefs.gyms?.[0] ?? null;
}

export function gymForNewWorkout(prefs, workouts) {
  const last = workouts.filter((w) => w.endedAt).sort((a, b) => b.startedAt - a.startedAt)[0];
  return gymForWorkout(prefs, last);
}

export function maxWeightAt(exercise, gymId) {
  const max = exercise?.maxWeight?.[gymId];
  return Number.isFinite(max) && max > 0 ? max : Infinity;
}

export function libraryKey(exercise) {
  return JSON.stringify([exercise.name, exercise.equipment]);
}

export function suggestionDismissed(value, gymId) {
  return value?.noSuggest === true || (gymId != null && value?.noSuggestAt?.includes(gymId));
}
