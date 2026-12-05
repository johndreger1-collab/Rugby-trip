// outbox.js: offline mode's queue. Changes that can wait for signal (check-ins,
// "want to try", ratings, route edits) are kept on the phone and sent in order
// when the server can be reached. Every entry carries its own ID, and the server
// stores a resent change only once, so a retry can never double-log a pint.
//
// The queue survives closing the app (localStorage). Entries:
//   { id, kind, payload, label, createdAt, key? }   key: newer entries with the same key replace older ones

const STORE_KEY = 'rt.outbox';
const NETWORK_CODES = new Set(['NETWORK', 'TIMEOUT']);

/** A random UUID (crypto.randomUUID where available). */
export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Is this error "no signal" (keep and retry) rather than "the server said no" (give up)? */
export const isNetworkError = (err) => NETWORK_CODES.has(err?.code);

/**
 * send(entry) must resolve when the server has the change, or throw. Network
 * errors keep the entry for later; any other error drops it and calls onDropped.
 * onChange() runs whenever the queue changes; onSent(entry, result) after each success.
 */
export function createOutbox({ send, onChange, onSent, onDropped }) {
  let items = load();
  let flushing = null;

  function load() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch { return []; }
  }
  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(items)); } catch { /* full or blocked: still works this session */ }
    onChange?.();
  }

  function add(kind, payload, { label = '', key = null } = {}) {
    if (key) items = items.filter((x) => x.key !== key || x.kind !== kind);
    const entry = { id: uuid(), kind, payload, label, key, createdAt: new Date().toISOString() };
    items.push(entry);
    persist();
    flush();
    return entry;
  }

  /** Take an entry out without sending it (e.g. undoing a pint that never left the phone). */
  function remove(predicate) {
    const before = items.length;
    items = items.filter((x) => !predicate(x));
    if (items.length !== before) persist();
    return before - items.length;
  }

  /** Send everything waiting, oldest first. Stops at the first "no signal". Resolves { sent, left }. */
  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      let sent = 0;
      while (items.length) {
        const entry = items[0];
        try {
          const result = await send(entry);
          items = items.filter((x) => x.id !== entry.id);
          persist();
          sent++;
          onSent?.(entry, result);
        } catch (err) {
          if (isNetworkError(err)) break; // still offline: try again later
          items = items.filter((x) => x.id !== entry.id);
          persist();
          onDropped?.(entry, err);
        }
      }
      return { sent, left: items.length };
    })().finally(() => { flushing = null; });
    return flushing;
  }

  return {
    add, remove, flush,
    get items() { return items; },
    get size() { return items.length; },
    find: (predicate) => items.find(predicate) || null,
    filter: (predicate) => items.filter(predicate),
  };
}
