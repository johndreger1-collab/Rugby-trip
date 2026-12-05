// rate-form.js: the rating screen. Questions come from the Criteria tab for the
// place's category (never hard-coded). Each question: Poor / OK / Good / Great,
// or Skip. Unanswered counts as Skip. The score updates live with the same
// formula the server uses (section 4.2); the server's number is the one saved.

import { api } from './api.js';
import { el, toast, withBusy, openSheet, chipGroup, field } from './ui.js';
import { state, setting, thresholds, CATEGORY_LABELS, submitRating } from './store.js';
import { scoreBand } from './map.js';

const LEVELS = [
  { value: 1, label: 'Poor' }, { value: 2, label: 'OK' }, { value: 3, label: 'Good' }, { value: 4, label: 'Great' },
];

/** Same rule as personScore_ in Data.gs: weighted mean of answered questions -> 0-100, or null. */
export function computeScore(answers, criteria) {
  let sum = 0;
  let weights = 0;
  for (const c of criteria) {
    const v = answers[c.key];
    if (v === null || v === undefined || !(c.weight > 0)) continue;
    sum += v * c.weight;
    weights += c.weight;
  }
  return weights ? Math.round(((sum / weights - 1) / 3) * 100) : null;
}

/** Extra wording so each label is unambiguous (section 4.2: noise is scored as comfort). */
function questionLabel(c) {
  if (c.key === 'noise') return `${c.label} (4 = easy to talk)`;
  if (c.key === 'crowds') return `${c.label} (4 = comfortable)`;
  return c.label;
}

/**
 * Open the rating form.
 * mode 'new': a new visit, starting blank.
 * mode 'edit': correct my latest visit; answers are loaded from getRatings and the
 *              save keeps that visit's time, so the corrected row replaces it.
 */
export async function openRateForm(place, { mode = 'new', onSaved, onSaveNext } = {}) {
  const criteria = state.criteria[place.category] || [];
  if (!criteria.length) {
    toast(`No rating questions are set up for ${CATEGORY_LABELS[place.category] || place.category}. Check the Criteria tab.`, 'error', 7000);
    return;
  }

  let previous = null;
  if (mode === 'edit') {
    let all = null;
    try { all = await api('getRatings', { placeId: place.placeId }); }
    catch (err) { toast(`Could not load your earlier answers (${err.message}). Starting a new rating instead.`, 'error', 6000); all = []; }
    previous = all.find((r) => r.email.toLowerCase() === state.me.email.toLowerCase()) || null;
    if (!previous) mode = 'new';
  }

  const answers = {};
  criteria.forEach((c) => { answers[c.key] = previous?.scores?.[c.key] ?? null; });
  const wouldReturn = new Set(previous?.wouldReturn ? [previous.wouldReturn] : []);

  // ---------- live score header ----------
  const liveBadge = el('span', { class: 'badge badge--lg' });
  const liveText = el('span', { class: 'live-score__text' });
  const header = el('div', { class: 'live-score', 'aria-live': 'polite' }, liveBadge, liveText);
  function updateLive() {
    const score = computeScore(answers, criteria);
    const answered = criteria.filter((c) => answers[c.key] !== null).length;
    liveBadge.className = `badge badge--lg badge--${scoreBand(score, thresholds())}`;
    liveBadge.textContent = score === null ? '–' : String(score);
    liveText.textContent = score === null
      ? 'Answer at least one question to get a score.'
      : `Your score · ${answered} of ${criteria.length} answered (skips don't count)`;
  }

  // ---------- one row per question ----------
  function question(c) {
    const row = el('div', { class: 'q-row', role: 'radiogroup', 'aria-label': questionLabel(c) });
    const render = () => {
      row.replaceChildren(...[...LEVELS, { value: null, label: 'Skip' }].map((lvl) => el('button', {
        type: 'button',
        class: `q-btn${lvl.value === null ? ' q-btn--skip' : ''}`,
        role: 'radio',
        'aria-checked': String(lvl.value === null ? answers[c.key] === null : answers[c.key] === lvl.value),
        onclick: () => { answers[c.key] = lvl.value; render(); updateLive(); },
      }, lvl.value === null ? 'Skip' : [el('span', { class: 'q-btn__num' }, String(lvl.value)), el('span', {}, lvl.label)])));
    };
    render();
    return el('fieldset', { class: 'q' }, el('legend', {}, questionLabel(c)), row);
  }

  const isPub = place.category === 'Pub';
  const currency = setting('Currency', 'GBP');
  const pint = el('input', { type: 'number', inputmode: 'decimal', min: '0', max: '100', step: '0.01', placeholder: 'e.g. 5.80' });
  if (previous?.pintPrice !== null && previous?.pintPrice !== undefined) pint.value = String(previous.pintPrice);
  const notes = el('textarea', { rows: 3, maxlength: 1000, placeholder: 'Just for this visit, e.g. "Guinness flat tonight"' });
  notes.value = previous?.notes || '';

  const saveBtn = el('button', { class: 'btn btn--wide', type: 'submit' }, mode === 'edit' ? 'Save correction' : 'Save rating');
  // When rating a run of places: save and go straight to the next one.
  let thenNext = false;
  const saveNextBtn = onSaveNext ? el('button', { class: 'btn btn--wide btn--quiet', type: 'button', onclick: () => { thenNext = true; submit(); } }, 'Save & next place ›') : null;
  const form = el('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); submit(); } },
    header,
    mode === 'edit' && previous ? el('p', { class: 'muted small' }, `Correcting your visit of ${new Date(previous.visitTimestamp).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.`) : null,
    criteria.map(question),
    el('div', { class: 'field' }, el('span', { class: 'field__label' }, 'Would you go back?'),
      chipGroup({ label: 'Would you go back', multi: false, selected: wouldReturn, options: ['Yes', 'Maybe', 'No'].map((v) => ({ value: v, label: v })) })),
    isPub ? field(`Pint price (${currency})`, pint, 'Only if you bought one.') : null,
    field('Notes', notes),
    el('div', { class: 'sheet__actions stack-sm' }, saveBtn, saveNextBtn));

  const sheet = openSheet({ title: `Rate ${place.name}`, tall: true, content: form });
  updateLive();

  async function submit() {
    if (saveNextBtn) saveNextBtn.disabled = true;
    await withBusy(thenNext ? saveNextBtn : saveBtn, async () => {
      // Online: saved on the server (which works out the blended score and split).
      // No signal: kept on the phone and sent later (see store.submitRating).
      const saved = await submitRating({
        placeId: place.placeId,
        scores: answers,
        wouldReturn: [...wouldReturn][0] || '',
        pintPrice: isPub && pint.value !== '' ? Number(pint.value) : null,
        notes: notes.value.trim(),
        visitTimestamp: mode === 'edit' && previous ? previous.visitTimestamp : undefined,
      });
      sheet.close();
      const scoreText = saved.personScore === null ? 'no score: everything skipped' : `your score ${saved.personScore}`;
      toast(saved.queued ? `Saved on this phone (${scoreText}). It will send when you have signal.` : `Saved: ${scoreText}`, 'ok', saved.queued ? 6000 : 4500);
      if (thenNext && onSaveNext) onSaveNext(saved); else onSaved?.(saved);
    }, () => { thenNext = false; });
    if (saveNextBtn) saveNextBtn.disabled = false;
  }
}
