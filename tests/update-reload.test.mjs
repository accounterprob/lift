import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
function page(controller = {}) {
  const window = new EventTarget();
  const document = new EventTarget();
  document.visibilityState = 'visible';
  const serviceWorker = new EventTarget();
  serviceWorker.controller = controller;
  serviceWorker.register = async () => ({ update: async () => {} });
  let reloads = 0;
  runInNewContext(script, { window, document, navigator: { serviceWorker }, location: { reload() { reloads++; } } });
  window.dispatchEvent(new Event('load'));
  return { window, document, serviceWorker, reloads: () => reloads };
}
test('controller changes defer through startup, active workout and pending saves, then reload once', () => {
  const p = page();
  p.serviceWorker.dispatchEvent(new Event('controllerchange'));
  assert.equal(p.reloads(), 0);
  let active = true, pending = false;
  p.window.liftBusy = () => active || pending;
  p.window.dispatchEvent(new Event('lift:busychange'));
  assert.equal(p.reloads(), 0);
  active = false; pending = true;
  p.window.dispatchEvent(new Event('lift:busychange'));
  assert.equal(p.reloads(), 0);
  pending = false;
  p.window.dispatchEvent(new Event('lift:busychange'));
  p.window.dispatchEvent(new Event('pageshow'));
  assert.equal(p.reloads(), 1);
});
test('first install never reloads; later update waits until visible and safe', () => {
  const p = page(null);
  p.window.liftBusy = () => false;
  p.serviceWorker.dispatchEvent(new Event('controllerchange'));
  assert.equal(p.reloads(), 0);
  p.document.visibilityState = 'hidden';
  p.serviceWorker.dispatchEvent(new Event('controllerchange'));
  assert.equal(p.reloads(), 0);
  p.document.visibilityState = 'visible';
  p.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(p.reloads(), 1);
});
