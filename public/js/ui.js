// Small DOM helpers for menus, toasts and invites. All player-provided text goes in via textContent.
import { el } from './util.js';

const SCREENS = ['auth', 'menu', 'race', 'garage', 'friends', 'lobby', 'results', 'pause'];

export function showScreen(name) {
  for (const s of SCREENS) {
    const e = document.getElementById('scr-' + s);
    if (e) e.classList.toggle('on', s === name);
  }
}

export function setHidden(id, hidden) {
  const e = typeof id === 'string' ? document.getElementById(id) : id;
  if (e) e.classList.toggle('hidden', hidden);
}

export function toast(text, kind = 'info', ms = 3400) {
  const box = document.getElementById('toasts');
  const t = el('div', { class: 'toast ' + kind, text });
  box.append(t);
  while (box.children.length > 4) box.firstElementChild.remove();
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 350);
  }, ms);
}

/** Segmented buttons: options = [{value, label}] */
export function seg(container, options, selected, onPick, disabled = false) {
  container.textContent = '';
  for (const o of options) {
    const b = el('button', { type: 'button', class: o.value === selected ? 'on' : '', text: o.label });
    if (disabled) b.disabled = true;
    b.addEventListener('click', () => onPick(o.value));
    container.append(b);
  }
}

export function icon(name, cls = '', color = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'ic ' + cls);
  if (color) svg.style.color = color;
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#' + name);
  svg.append(use);
  return svg;
}

export const MEDAL_COLORS = ['#ffc93c', '#d6dde8', '#e0965a', '#8fa0bf'];

export function miniBtn(text, cls, onClick) {
  const b = el('button', { type: 'button', class: 'mini ' + cls, text });
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await onClick(); } finally { b.disabled = false; }
  });
  return b;
}

/** Friend invite card with a 30 second timer. */
export function invitePopup(from, mode, onAnswer) {
  const box = document.getElementById('invites');
  let done = false;
  const card = el('div', { class: 'invite' });
  const finish = (yes) => {
    if (done) return;
    done = true;
    card.remove();
    onAnswer(yes);
  };
  const who = el('div', { class: 'who' });
  who.append(el('em', { text: from }), document.createTextNode(mode === 'race' ? ' challenges you to a race!' : ' wants to ride with you!'));
  card.append(
    el('div', { class: 'what', text: mode === 'race' ? 'RACE INVITE · CORAL CIRCUIT' : 'FREE ROAM INVITE · SUNSET ISLANDS' }),
    who,
    el('div', { class: 'acts' }, [
      el('button', { type: 'button', class: 'cta small', onclick: () => finish(true) }, [el('span', { text: 'JOIN' }), el('i', { text: '»' })]),
      el('button', { type: 'button', class: 'ghost', text: 'NOT NOW', onclick: () => finish(false) }),
    ]),
    el('div', { class: 'timer' }),
  );
  box.append(card);
  setTimeout(() => finish(false), 30000);
  return card;
}
