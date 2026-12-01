import { ensureGyms, savePrefs, gymForWorkout } from './prefs.js';
import { esc, uuid, showSheet, showToast } from './utils.js';

/** The active workout's gym picker; the first gym is always the default. */
export async function openGymSheet(workout, onChange) {
  const prefs = await ensureGyms();
  let selected = gymForWorkout(prefs, workout).id;
  showSheet({
    html: `<div class="sheet-header"><button class="btn-text" id="gym-done">Done</button><div class="title">Gym</div><span></span></div>
      <div class="sheet-content" id="gym-content"></div>`,
    onMount(sheet, dismiss) {
      sheet.querySelector('#gym-done').onclick = dismiss;
      const content = sheet.querySelector('#gym-content');
      let busy = false;
      async function change(fn) {
        if (busy) return;
        busy = true;
        try {
          if (await fn() === false) return;
          await savePrefs(prefs);
          await onChange(prefs, selected);
          render();
        } catch (err) { showToast(`Could not save gym: ${err.message}`); }
        finally { busy = false; }
      }
      function render() {
        content.innerHTML = `<div class="section">This workout</div><div class="form-section">
          ${prefs.gyms.map((g, i) => `<button class="list-row button" data-gym="${g.id}" aria-pressed="${g.id === selected}">
            <div class="row-main"><div class="row-title">${esc(g.name)}</div>${i === 0 ? '<div class="row-subtitle">Default</div>' : ''}</div>
            <div class="row-trailing">${g.id === selected ? '✓' : ''}</div></button>`).join('')}</div>
          <div class="section">Manage gyms</div><div class="form-section">
            <button class="list-row button" id="gym-add">Add gym</button>
            <button class="list-row button" id="gym-rename">Rename ${esc(prefs.gyms.find((g) => g.id === selected).name)}</button>
            <button class="list-row button" id="gym-default" ${selected === prefs.gyms[0].id ? 'disabled' : ''}>Make default</button>
          </div>`;
        for (const btn of content.querySelectorAll('[data-gym]')) btn.onclick = () => change(() => { selected = btn.dataset.gym; });
        content.querySelector('#gym-add').onclick = () => change(async () => {
          const name = (await ui.prompt('', { title: 'Add gym', placeholder: 'Gym name', ok: 'Add' }))?.trim();
          if (!name) return false;
          const gym = { id: uuid(), name };
          prefs.gyms.push(gym);
          selected = gym.id;
        });
        content.querySelector('#gym-rename').onclick = () => change(async () => {
          const gym = prefs.gyms.find((g) => g.id === selected);
          const name = (await ui.prompt('', { title: 'Rename gym', value: gym.name, ok: 'Save' }))?.trim();
          if (!name) return false;
          gym.name = name;
        });
        content.querySelector('#gym-default').onclick = () => change(() => {
          prefs.gyms.sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
        });
      }
      render();
    },
  });
}

/** Small themed choice sheet, used while editing each gym's machine limit. */
export function chooseGym(gyms, selected, onPick) {
  showSheet({
    html: `<div class="sheet-header"><button class="btn-text" id="choose-gym-done">Done</button><div class="title">Max weight at</div><span></span></div>
      <div class="sheet-content"><div class="form-section">${gyms.map((g) => `<button class="list-row button" data-gym="${g.id}"><div class="row-main">${esc(g.name)}</div><div class="row-trailing">${g.id === selected ? '✓' : ''}</div></button>`).join('')}</div></div>`,
    onMount(sheet, dismiss) {
      sheet.querySelector('#choose-gym-done').onclick = dismiss;
      for (const btn of sheet.querySelectorAll('[data-gym]')) btn.onclick = () => { onPick(btn.dataset.gym); dismiss(); };
    },
  });
}
