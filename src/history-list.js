// Append history in small batches; the button works without IntersectionObserver.
export function mountHistoryList({ list, more, workouts, renderRow, onSelect, root, isCurrent }) {
  let count = 0;
  let observer;
  let disposed = false;
  const current = () => !disposed && isCurrent();
  function append() {
    if (!current()) return;
    const batch = workouts.slice(count, count + 40);
    list.insertAdjacentHTML('beforeend', batch.map(renderRow).join(''));
    count += batch.length;
    more.hidden = count >= workouts.length;
    if (more.hidden) observer?.disconnect();
  }
  function select(event) {
    const row = event.target.closest('[data-workout-id]');
    if (current() && row && list.contains(row)) onSelect(row.dataset.workoutId);
  }
  list.addEventListener('click', select);
  more.addEventListener('click', append);
  append();
  if (!more.hidden && typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) append();
    }, { root, rootMargin: '240px' });
    observer.observe(more);
  }
  return () => {
    disposed = true;
    observer?.disconnect();
    list.removeEventListener('click', select);
    more.removeEventListener('click', append);
  };
}
