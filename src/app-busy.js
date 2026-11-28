import { hasUnsavedSaves } from './save-status.js';

// Stay busy until startup has checked storage, including a resumed workout.
let activeWorkout = true;
export const isAppBusy = () => activeWorkout || hasUnsavedSaves();
export function setWorkoutActive(active) {
  activeWorkout = active;
  window.dispatchEvent(new Event('lift:busychange'));
}
