import { trackedPut, onSaveStatus } from './save-status.js';
import { emit } from './utils.js';

let changed = false;
onSaveStatus(({ pending }) => {
  if (pending || !changed) return;
  changed = false;
  emit('history:changed');
});

// Also notify after a failed edit succeeds on the save tracker's later retry.
export function saveHistorySet(set) {
  changed = true;
  return trackedPut('sets', { ...set });
}
