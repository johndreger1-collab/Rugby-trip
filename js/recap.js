// recap.js: v1.1 trip history and "best of" recap. Pick any of your trips; the
// recap is worked out on the server from ratings and check-ins (getTripRecap).
// "Copy" / "Share" turn it into plain text for the group chat.

import { api } from './api.js';
import { el, toast, withBusy, openSheet, field } from './ui.js';
import { state, setting, CATEGORY_LABELS } from './store.js';

function money(n) {
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: setting('Currency', 'GBP') }).format(n); }
  catch { return n.toFixed(2); }
}

function tripLabel(t) {
  return `${t.city}${t.fixture ? `: ${t.fixture}` : ''}${t.startDate ? ` (${t.startDate})` : ''}`;
}

/** The recap as plain text (for WhatsApp etc.). */
function asText(r) {
  const t = r.trip;
  const lines = [`🏉 ${t ? tripLabel(t) : 'Trip'} — best of`, ''];
  lines.push(`${r.counts.visited} places visited, ${r.counts.rated} rated${r.counts.skipped ? `, ${r.counts.skipped} skipped` : ''}.`);
  if (r.top.length) { lines.push('', '🏆 Top places:'); r.top.forEach((p, i) => lines.push(`${i + 1}. ${p.name} (${p.score})`)); }
  if (r.awards.length) { lines.push('', '🥇 Awards:'); r.awards.forEach((a) => lines.push(`${a.title}: ${a.place} (${a.average}/4)`)); }
  if (r.pints) lines.push('', `🍺 Pints: cheapest ${money(r.pints.cheapest.price)} at ${r.pints.cheapest.place}, dearest ${money(r.pints.dearest.price)} at ${r.pints.dearest.place} (average ${money(r.pints.average)}).`);
  if (r.goBack.length) lines.push('', `🔁 We'd all go back to: ${r.goBack.join(', ')}.`);
  if (r.splits.length) lines.push('', `⚡ Split decisions: ${r.splits.map((s) => `${s.name} (${s.scores})`).join('; ')}.`);
  if (r.worst) lines.push('', `🙅 Not again: ${r.worst.name} (${r.worst.score}).`);
  if (r.people.length) {
    lines.push('', '👥 Tally:');
    r.people.forEach((p) => lines.push(`${p.name}: ${p.pints} pints, ${p.whiskies} whiskies, ${p.otherDrinks} other, ${p.food} food${p.favourite ? `; favourite ${p.favourite.name} (${p.favourite.score})` : ''}`));
  }
  return lines.join('\n');
}

function render(r) {
  const section = (title, ...kids) => el('section', { class: 'recap__section' }, el('h3', { class: 'section-title' }, title), ...kids);
  return el('div', { class: 'stack recap' },
    el('p', { class: 'recap__counts' }, `${r.counts.visited} visited · ${r.counts.rated} rated · ${r.counts.places} on the list${r.counts.skipped ? ` · ${r.counts.skipped} skipped` : ''}`),
    r.top.length
      ? section('🏆 Top places', el('ol', { class: 'recap__top' }, r.top.map((p) => el('li', {}, el('strong', {}, p.name), el('span', { class: 'muted' }, ` · ${CATEGORY_LABELS[p.category]} · ${p.score}`)))))
      : el('p', { class: 'muted' }, 'Nothing rated yet on this trip.'),
    r.awards.length ? section('🥇 Awards', el('ul', { class: 'plain-list' }, r.awards.map((a) => el('li', {}, `${a.title}: `, el('strong', {}, a.place), ` (${a.average}/4)`)))) : null,
    r.pints ? section('🍺 Pints', el('p', {},
      `Cheapest ${money(r.pints.cheapest.price)} at ${r.pints.cheapest.place}; dearest ${money(r.pints.dearest.price)} at ${r.pints.dearest.place}. Average ${money(r.pints.average)} over ${r.pints.count}.`)) : null,
    r.goBack.length ? section('🔁 Everyone would go back', el('p', {}, r.goBack.join(', '))) : null,
    r.splits.length ? section('⚡ Split decisions', el('ul', { class: 'plain-list' }, r.splits.map((s) => el('li', {}, el('strong', {}, s.name), ` · ${s.scores}`)))) : null,
    r.worst ? section('🙅 Not again', el('p', {}, `${r.worst.name} (${r.worst.score})`)) : null,
    r.people.length ? section('👥 Tally', el('ul', { class: 'plain-list' }, r.people.map((p) => el('li', {},
      el('strong', {}, p.name), `: ${p.pints} pints · ${p.whiskies} whiskies · ${p.otherDrinks} other · ${p.food} food`,
      p.favourite ? el('span', { class: 'muted small' }, ` · favourite ${p.favourite.name} (${p.favourite.score})`) : null)))) : null);
}

export function openRecap() {
  const trips = [...state.trips].sort((a, b) => String(b.startDate || b.createdAt).localeCompare(String(a.startDate || a.createdAt)));
  const select = el('select', { 'aria-label': 'Trip' }, trips.map((t) => el('option', { value: t.tripId }, tripLabel(t))));
  select.value = state.trip?.tripId || trips[0]?.tripId || '';
  const out = el('div', {});
  const copyBtn = el('button', { class: 'btn', type: 'button', disabled: true }, navigator.share ? '📤 Share' : '📋 Copy');
  let current = null;

  async function load() {
    out.replaceChildren(el('p', { class: 'muted' }, 'Working it out…'));
    copyBtn.disabled = true;
    await withBusy(null, async () => {
      current = await api('getTripRecap', { tripId: select.value });
      out.replaceChildren(render(current));
      copyBtn.disabled = false;
    }, () => out.replaceChildren(el('p', { class: 'warn-line' }, 'Could not load this recap.')));
  }

  copyBtn.addEventListener('click', async () => {
    if (!current) return;
    const text = asText(current);
    try {
      if (navigator.share) await navigator.share({ title: 'Trip recap', text });
      else { await navigator.clipboard.writeText(text); toast('Recap copied: paste it in the group chat', 'ok'); }
    } catch (err) {
      if (err?.name === 'AbortError') return; // share sheet closed
      try { await navigator.clipboard.writeText(text); toast('Recap copied', 'ok'); } catch { toast('Could not copy. Press and hold the text instead.', 'error'); }
    }
  });
  select.addEventListener('change', load);

  openSheet({
    title: '📜 Trip recap',
    tall: true,
    content: el('div', { class: 'stack' },
      trips.length > 1 ? field('Trip (your history)', select) : null,
      out,
      el('div', { class: 'sheet__actions' }, copyBtn)),
  });
  load();
}
