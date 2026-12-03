// ui.js: small DOM helpers shared by every screen.
// Text always goes in with textContent (via el()), never innerHTML, so names
// and notes typed by users can never inject HTML.

/**
 * el('button', { class: 'btn', onclick: fn, 'aria-label': 'Close' }, 'Text', childNode, ...)
 * Attributes starting with "on" become event listeners; `hidden`/`disabled` booleans are honoured.
 * Children may be strings (inserted as text), nodes, arrays, or null/false (skipped).
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const $ = (sel, root = document) => root.querySelector(sel);

/**
 * Brief message at the top of the screen. kind: 'info' | 'ok' | 'error'.
 * action: optional { label, onClick } button (e.g. Undo); the toast then stays a bit longer.
 */
export function toast(message, kind = 'info', ms = 4500, action = null) {
  const box = $('#toasts');
  const t = el('div', { class: `toast toast--${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    el('span', {}, message),
    action ? el('button', { class: 'toast__action', onclick: () => { t.remove(); action.onClick(); } }, action.label) : null);
  // One at a time: a new message replaces the last, so quick taps (e.g. logging a round)
  // never bury the buttons under a stack of toasts. The newest Undo is the one you want.
  box.replaceChildren(t);
  setTimeout(() => t.remove(), action ? Math.max(ms, 7000) : ms);
}

/**
 * Run fn with a spinner on btn. Errors become an error toast (and go to onError);
 * the promise resolves to fn's result, or undefined on error.
 */
export async function withBusy(btn, fn, onError) {
  if (btn) { btn.disabled = true; btn.classList.add('is-busy'); btn.setAttribute('aria-busy', 'true'); }
  try {
    return await fn();
  } catch (err) {
    toast(err.message || String(err), 'error', 6000);
    if (onError) onError(err);
    return undefined;
  } finally {
    if (btn) { btn.disabled = false; btn.classList.remove('is-busy'); btn.removeAttribute('aria-busy'); }
  }
}

let openSheetCount = 0;

/**
 * Bottom sheet (phone-style panel). Returns { close, body, setTitle }.
 * Closes on the ✕ button, the Escape key, or a tap on the dim backdrop.
 * onClose runs once, however it was closed.
 */
export function openSheet({ title, content, onClose, tall = false }) {
  const titleEl = el('h2', { class: 'sheet__title', id: `sheet-title-${++openSheetCount}` }, title);
  const body = el('div', { class: 'sheet__body' }, content);
  const closeBtn = el('button', { class: 'icon-btn', 'aria-label': 'Close' }, '✕');
  const panel = el('section', { class: `sheet${tall ? ' sheet--tall' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleEl.id },
    el('header', { class: 'sheet__head' }, titleEl, closeBtn), body);
  const backdrop = el('div', { class: 'sheet-backdrop' });
  const previousFocus = document.activeElement;

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    panel.classList.remove('sheet--open');
    backdrop.classList.remove('sheet-backdrop--open');
    // Let taps through at once, not after the 200 ms fade (e.g. straight onto the map to drop a pin).
    panel.style.pointerEvents = 'none';
    backdrop.style.pointerEvents = 'none';
    setTimeout(() => { panel.remove(); backdrop.remove(); }, 200);
    previousFocus?.focus?.();
    onClose?.();
  }
  function onKey(e) { if (e.key === 'Escape') close(); }

  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop, panel);
  requestAnimationFrame(() => { panel.classList.add('sheet--open'); backdrop.classList.add('sheet-backdrop--open'); closeBtn.focus(); });
  return { close, body, setTitle: (t) => { titleEl.textContent = t; } };
}

/**
 * A row of toggle chips. options: [{ value, label }]. selected: Set of values.
 * multi=false makes it single-choice. onChange(selectedSet) after each tap.
 */
export function chipGroup({ options, selected = new Set(), multi = true, onChange, label }) {
  const group = el('div', { class: 'chips', role: 'group', 'aria-label': label || 'Options' });
  const render = () => {
    group.replaceChildren(...options.map((o) => el('button', {
      type: 'button', class: 'chip-btn', 'aria-pressed': String(selected.has(o.value)),
      onclick: () => {
        if (multi) { if (selected.has(o.value)) selected.delete(o.value); else selected.add(o.value); }
        else { selected.clear(); selected.add(o.value); }
        render();
        onChange?.(selected);
      },
    }, o.label)));
  };
  render();
  return group;
}

/** Labelled form field. */
export function field(labelText, input, hint) {
  return el('label', { class: 'field' }, el('span', { class: 'field__label' }, labelText), input, hint ? el('span', { class: 'field__hint' }, hint) : null);
}

/** "3 min ago" style relative time. */
export function timeAgo(iso) {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (!isFinite(s)) return '';
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
