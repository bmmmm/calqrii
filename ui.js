// What both pages render the same way: today's date, an event's "when" line,
// the QR code as a node and a paragraph that hides when empty.

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** `allDayLabel` comes from the page, so that the gate sees every i18n key in the page's own module (§9). */
export function whenText(ev, lang, allDayLabel) {
  const df = new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const fmt = (d) => df.format(new Date(d + 'T00:00:00Z'));
  if (ev.allDay) {
    return (ev.endDate === ev.date ? fmt(ev.date) : `${fmt(ev.date)} – ${fmt(ev.endDate)}`) + ` · ${allDayLabel}`;
  }
  if (ev.endDate === ev.date) return `${fmt(ev.date)}, ${ev.startTime}${ev.endTime ? '–' + ev.endTime : ''}`;
  return `${fmt(ev.date)}, ${ev.startTime} – ${fmt(ev.endDate)}, ${ev.endTime}`;
}

export function svgNode(text) {
  // Parsed as XML and inserted as a node, never assigned as an HTML string:
  // qr.js emits geometry only, but that invariant lives in another module.
  const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
  if (root.nodeName !== 'svg' || root.querySelector('parsererror')) return null;
  return document.importNode(root, true);
}

export function showText(el, s) {
  el.textContent = s;
  el.hidden = s === '';
}
