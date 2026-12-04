// colour-key.js: what the pin colours and marks mean, with the colour-blind
// palette switch right there. Opened from the map's "🎨 Key" button.

import { el, openSheet, chipGroup } from './ui.js';
import { state, thresholds, setPalette } from './store.js';

export function openColourKey() {
  const body = el('div', { class: 'stack' });
  const draw = () => {
    const t = thresholds();
    const row = (badge, text) => el('li', { class: 'key-line' }, badge, el('span', {}, text));
    const b = (band, label) => el('span', { class: `badge badge--${band}` }, label);
    body.replaceChildren(
      el('div', { class: 'field' }, el('span', { class: 'field__label' }, 'Colours on this phone'),
        chipGroup({
          label: 'Score colours', multi: false, selected: new Set([state.palette]),
          options: [{ value: 'standard', label: 'Standard' }, { value: 'cb', label: 'Colour-blind friendly' }],
          onChange: (set) => { setPalette([...set][0]); draw(); },
        })),
      el('ul', { class: 'plain-list key-list' },
        row(b('darkgreen', `${t.lightGreen}`), `${t.lightGreen}–100: great`),
        row(b('lightgreen', `${t.amber}`), `${t.amber}–${t.lightGreen - 1}: good`),
        row(b('amber', `${t.red}`), `${t.red}–${t.amber - 1}: so-so`),
        row(b('red', '0'), `0–${t.red - 1}: poor`),
        row(b('unrated', '–'), 'Not rated yet (a number like 3.5 is how keen you both are to try it, 1–4)'),
        row(b('anchor', '⚑'), 'Landmark: stadium, station, lodging (not rated)')),
      el('ul', { class: 'plain-list key-list small' },
        el('li', {}, 'The number on a pin is always the score, so the colour is only a quick guide.'),
        el('li', {}, 'Faded pin: you skipped it. Dashed outline: its location has not been checked yet.'),
        el('li', {}, 'Blue ring: the place you opened, or the next stop on your route.'),
        el('li', {}, 'Small numbered circles: stops on the route; ✓ = visited.')));
  };
  draw();
  openSheet({ title: 'Colour key', content: body });
}
