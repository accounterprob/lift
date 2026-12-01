// Checks a backup before a restore touches anything. A bad file has to fail
// here, while the current data is still in place, and imported ids end up in
// the app's HTML, so they're held to characters that can't break out of it.

export const BACKUP_VERSION = 5;

const SAFE_ID = /^[\w-]+$/;

const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const safeId = (v) => typeof v === 'string' && SAFE_ID.test(v) && !['__proto__', 'constructor', 'prototype'].includes(v);
function checkDismissal(value, label) {
  if (!isObject(value)) damaged(`${label} is unreadable`);
  if (value.noSuggest != null && typeof value.noSuggest !== 'boolean') damaged(`${label} has a bad suggestion setting`);
  if (value.noSuggestAt != null && (!Array.isArray(value.noSuggestAt) || !value.noSuggestAt.every(safeId))) damaged(`${label} has bad gym exclusions`);
}

const isNumberOrUnset = (v) => v == null || Number.isFinite(v);
const isStringOrUnset = (v) => v == null || typeof v === 'string';

function damaged(what) {
  throw new Error(`This backup is damaged: ${what}.`);
}

function checkIds(rows, label) {
  const ids = new Set();
  rows.forEach((row, i) => {
    if (!row || typeof row !== 'object') damaged(`${label} ${i + 1} is unreadable`);
    if (typeof row.id !== 'string' || !SAFE_ID.test(row.id)) damaged(`${label} ${i + 1} has a bad id`);
    if (ids.has(row.id)) damaged(`${label} ${i + 1} is a duplicate`);
    ids.add(row.id);
  });
  return ids;
}

/** Throws a plain-English error for anything a restore couldn't safely load. */
export function validateSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.exercises) || !Array.isArray(snapshot.workouts) || !Array.isArray(snapshot.sets)) {
    throw new Error('File doesn\'t look like a Lift backup.');
  }
  if (snapshot.version > BACKUP_VERSION) {
    throw new Error('This backup came from a newer version of Lift. Update the app first.');
  }

  if (snapshot.prefs != null) {
    const p = snapshot.prefs;
    if (!isObject(p)) damaged('preferences are unreadable');
    if (p.gyms != null) {
      if (!Array.isArray(p.gyms)) damaged('gyms are unreadable');
      checkIds(p.gyms, 'gym');
      for (const gym of p.gyms) {
        if (!safeId(gym.id) || typeof gym.name !== 'string' || !gym.name.trim()) damaged('a gym has a bad name or id');
      }
    }
    if (p.libraryDismissals != null) {
      if (!isObject(p.libraryDismissals)) damaged('library preferences are unreadable');
      for (const [key, value] of Object.entries(p.libraryDismissals)) {
        let pair;
        try { pair = JSON.parse(key); } catch { damaged('a library preference has a bad key'); }
        if (!Array.isArray(pair) || pair.length !== 2 || !pair.every((v) => typeof v === 'string' && v.trim())) damaged('a library preference has a bad key');
        checkDismissal(value, 'library preference');
      }
    }
  }

  const exerciseIds = checkIds(snapshot.exercises, 'exercise');
  const workoutIds = checkIds(snapshot.workouts, 'workout');
  checkIds(snapshot.sets, 'set');

  snapshot.exercises.forEach((e, i) => {
    checkDismissal(e, `exercise ${i + 1}`);
    if (e.maxWeight != null && (!isObject(e.maxWeight) || !Object.entries(e.maxWeight).every(([id, max]) => safeId(id) && Number.isFinite(max) && max > 0))) damaged(`exercise ${i + 1} has bad max weights`);
    if (typeof e.name !== 'string' || !e.name.trim()) damaged(`exercise ${i + 1} has no name`);
    if (!isStringOrUnset(e.category) || !isStringOrUnset(e.equipment)) damaged(`exercise ${i + 1} has a bad muscle or equipment`);
  });
  snapshot.workouts.forEach((w, i) => {
    if (w.gym != null && !safeId(w.gym)) damaged(`workout ${i + 1} has a bad gym`);
    if (!Number.isFinite(w.startedAt)) damaged(`workout ${i + 1} has no start time`);
    if (!isNumberOrUnset(w.endedAt)) damaged(`workout ${i + 1} has a bad end time`);
    if (!isNumberOrUnset(w.pausedAt) || !isNumberOrUnset(w.pausedMs)) damaged(`workout ${i + 1} has a bad pause time`);
    if (!isStringOrUnset(w.name)) damaged(`workout ${i + 1} has a bad name`);
  });
  snapshot.sets.forEach((s, i) => {
    if (!workoutIds.has(s.workoutId)) damaged(`set ${i + 1} belongs to a missing workout`);
    if (!exerciseIds.has(s.exerciseId)) damaged(`set ${i + 1} belongs to a missing exercise`);
    if (!isNumberOrUnset(s.weight) || !isNumberOrUnset(s.reps) || !isNumberOrUnset(s.order)) damaged(`set ${i + 1} has bad numbers`);
    if (!isStringOrUnset(s.setType)) damaged(`set ${i + 1} has a bad set type`);
  });
}
