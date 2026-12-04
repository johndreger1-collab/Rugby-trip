// matchday.js: the match-day banner (section 8). Shown on the Map and List from
// MatchDayWindowHoursBefore before kickoff to MatchDayWindowHoursAfter after it
// (or while "Preview match-day mode" is on), with a live countdown.

import { el } from './ui.js';
import { state, on, matchDay, formatDuration } from './store.js';

/** A banner element that keeps itself up to date. */
export function matchBanner() {
  const node = el('div', { class: 'match-banner', role: 'status', hidden: true });
  const render = () => {
    const md = matchDay();
    node.hidden = !md.active;
    if (!md.active) return;
    const fixture = state.trip?.fixture ? `${state.trip.fixture} · ` : '';
    let when;
    if (!md.kickoff) when = 'set the kickoff time on the Trip tab';
    else if (md.msToKickoff > 0) when = `kickoff in ${formatDuration(md.msToKickoff)}`;
    else if (md.msToKickoff > -2 * 3600e3) when = `kicked off ${formatDuration(md.msToKickoff)} ago`;
    else when = `kicked off at ${md.kickoff.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    node.replaceChildren(el('strong', {}, '🏉 Match day'), el('span', {}, ` · ${fixture}${when}${md.preview ? ' (preview)' : ''}`));
  };
  ['trip', 'tripinfo', 'settings', 'filters'].forEach((e) => on(e, render));
  setInterval(render, 30000);
  render();
  return node;
}
