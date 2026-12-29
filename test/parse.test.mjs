// Import parsers: iCalendar round trip through our own serializer, a foreign
// iCalendar file, and copied event lists. Run: node test/parse.test.mjs
import assert from 'node:assert/strict';
import { detectKind, parseIcs, parseText, parseInput, parseRrule, parseDuration, parseDateLine, unescapeText, MAX_INPUT_CHARS } from '../parse.js';
import { serializeCalendar } from '../ics.js';
import { newEvent } from '../model.js';
import { A, B, C, D, OPTS } from './helpers/fixtures.mjs';

let checks = 0;
const eq = (a, b, m) => { assert.equal(a, b, m); checks++; };
const deq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; };
const ok = (c, m) => { assert.ok(c, m); checks++; };
const TODAY = '2026-10-01';
const TZ = 'Europe/Berlin';
const strip = ({ id, ...ev }) => ev;

// --- detection
eq(detectKind(''), 'empty', 'empty');
eq(detectKind('  \n'), 'empty', 'whitespace is empty');
eq(detectKind('BEGIN:VCALENDAR\r\nVERSION:2.0'), 'ics', 'calendar stream');
eq(detectKind('Sa 05.10.2026 Grillfest'), 'text', 'plain text');
eq(detectKind('\n  begin:vevent\nDTSTART:20261005'), 'ics', 'leading blank line, indentation and lower case still read as a stream');

// --- round trip: what we write, we read back unchanged (UTC → Europe/Berlin, floating series, all-day exclusive end, GEO, URL)
{
  const items = parseIcs(serializeCalendar([A, B, C, D], OPTS), { tz: TZ });
  eq(items.length, 4, 'four events back');
  deq(items.map((i) => strip(i.ev)), [A, B, C, D].map(strip), 'round trip is exact');
  deq(items.flatMap((i) => i.warnings), [], 'no warnings on our own output');
}
// The same UTC file read in another zone shifts the wall clock, not the instant.
{
  const [a] = parseIcs(serializeCalendar([A], OPTS), { tz: 'America/New_York' });
  eq(a.ev.startTime, '12:30', 'UTC 16:30 is 12:30 in New York');
  eq(a.ev.endTime, '16:00', 'end converted too');
}

// --- a foreign file: TZID, VALUE=DATE, DURATION, folded and escaped text, VALARM, unsupported rule parts
const FOREIGN = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Some Club//Events 1.0//DE',
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Berlin',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'UID:1@club',
  'DTSTAMP:20260901T000000Z',
  'DTSTART;TZID=Europe/Berlin:20261005T190000',
  'DTEND;TZID=Europe/Berlin:20261005T213000',
  'BEGIN:VALARM',
  'TRIGGER:-PT15M',
  'DESCRIPTION:Reminder',
  'ACTION:DISPLAY',
  'END:VALARM',
  'SUMMARY:Mitgliederversammlung\\, Teil 1',
  'DESCRIPTION:Tagesordnung:\\n1. Bericht\\n2. Wahlen\\; Anträge bis Freitag. Dieser Te',
  ' xt ist über zwei Zeilen gefaltet.',
  'LOCATION:Vereinsheim\\, Raum 2',
  'GEO:50.73743;7.098207',
  'URL:https://club.example/mv',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:2@club',
  'DTSTART;VALUE=DATE:20261024',
  'DTEND;VALUE=DATE:20261026',
  'SUMMARY:Herbstfreizeit',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:3@club',
  'DTSTART:20261007T160000Z',
  'DURATION:PT1H30M',
  'SUMMARY:Training',
  'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=WE;COUNT=8;WKST=MO',
  'EXDATE:20261021T160000Z',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:4@club',
  'DTSTART;TZID=Europe/Berlin:20261101T100000',
  'SUMMARY:Erster Sonntag',
  'RRULE:FREQ=MONTHLY;BYDAY=1SU',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:5@club',
  'DTSTART;TZID=America/Los_Angeles:20261110T180000',
  'DTEND;TZID=America/Los_Angeles:20261110T190000',
  'SUMMARY:Call',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:6@club',
  'DTSTART;TZID=Mars/Olympus:20261110T180000',
  'SUMMARY:Unknown zone',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:7@club',
  'DTSTART;TZID=America/Los_Angeles:20261110T180000',
  'SUMMARY:LA series',
  'RRULE:FREQ=WEEKLY',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:8@club',
  'DTSTART;TZID=Europe/Berlin:20261012T100000',
  'SUMMARY:Montagsrunde',
  'RRULE:FREQ=WEEKLY;BYDAY=MO',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:8@club',
  'RECURRENCE-ID;TZID=Europe/Berlin:20261019T100000',
  'DTSTART;TZID=Europe/Berlin:20261020T100000',
  'SUMMARY:Montagsrunde (verschoben)',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:9@club',
  'DTSTART;TZID=Europe/Berlin:20270328T013000',
  'DURATION:PT2H',
  'SUMMARY:Über die Zeitumstellung',
  'URL:webcal://club.example/feed',
  'DESCRIPTION:' + 'x'.repeat(8001),
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:10@club',
  'DTSTART:20261005T250000Z',
  'SUMMARY:Bad time',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:11@club',
  'DTSTART;VALUE=DATE:20261101',
  'DURATION:P3D',
  'SUMMARY:Drei Tage',
  'RDATE;VALUE=DATE:20261201',
  'RRULE:FREQ=YEARLY',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:12@club',
  'DTSTART;TZID=Europe/Berlin:20261105T190000',
  'DTEND;TZID=Europe/Berlin:20261104T180000',
  'SUMMARY:Ende vor Anfang',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:13@club',
  'DTSTART;TZID=Europe/Berlin:20261005T070000',
  'SUMMARY:Daily for three years',
  'RRULE:FREQ=DAILY;COUNT=1095',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:14@club',
  'DTSTART;TZID=W. Europe Standard Time:20261105T190000',
  'SUMMARY:Outlook Berlin',
  'RRULE:FREQ=WEEKLY',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:15@club',
  'DTSTART;TZID=Pacific Standard Time:20261110T180000',
  'DTEND;TZID=Pacific Standard Time:20261110T190000',
  'SUMMARY:Outlook Pacific',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n') + '\r\n';
{
  const items = parseIcs(FOREIGN, { tz: TZ });
  eq(items.length, 16, 'sixteen events, the VALARM is not one');
  const [mv, frei, tr, first, call, mars, la, master, moved, dst, badTime, threeDays, endBefore, tooMany, winBerlin, winPacific] = items;
  deq(strip(mv.ev), strip(newEvent({
    title: 'Mitgliederversammlung, Teil 1', date: '2026-10-05', startTime: '19:00', endTime: '21:30',
    description: 'Tagesordnung:\n1. Bericht\n2. Wahlen; Anträge bis Friday. Dieser Text ist über zwei Zeilen gefaltet.'.replace('Friday', 'Freitag'),
    location: 'Vereinsheim, Raum 2', geo: '50.73743,7.098207', url: 'https://club.example/mv',
  })), 'TZID in the page zone, unescaped and unfolded text, GEO and URL');
  deq(mv.warnings, [], 'nothing to warn about');
  deq([frei.ev.allDay, frei.ev.date, frei.ev.endDate], [true, '2026-10-24', '2026-10-25'], 'all-day exclusive DTEND becomes the last day');
  deq([tr.ev.date, tr.ev.startTime, tr.ev.endTime], ['2026-10-07', '18:00', '19:30'], 'UTC start converted, DURATION applied');
  deq(tr.ev.recurrence, { freq: 'weekly', interval: 2, byDay: ['WE'], count: 8, until: null }, 'rule with WKST read');
  deq(tr.warnings, ['imp_warn_series_tz', 'imp_warn_exdate'], 'a UTC series is flagged (DST) and its EXDATE reported');
  eq(first.ev.recurrence.freq, 'none', 'ordinal BYDAY cannot be represented: rule dropped');
  deq(first.warnings, ['imp_warn_rule'], '… and reported');
  deq([call.ev.date, call.ev.startTime, call.ev.endTime], ['2026-11-11', '03:00', '04:00'], 'foreign TZID converted across midnight');
  deq([mars.ev.startTime, mars.warnings], ['18:00', ['imp_warn_tz']], 'unknown TZID: wall clock kept, warned');
  deq([la.ev.date, la.ev.startTime, la.ev.recurrence.freq, la.warnings], ['2026-11-11', '03:00', 'none', ['imp_warn_rule']], 'a weekly series whose start moves to another day in the page zone loses its rule (it would silently run on Wednesdays), with a note');
  deq([master.ev.recurrence.freq, master.warnings], ['weekly', ['imp_warn_exdate']], 'a master with a moved instance (RECURRENCE-ID) is flagged');
  deq([moved.ev.date, moved.ev.recurrence.freq, moved.warnings], ['2026-10-20', 'none', ['imp_warn_exdate']], 'the moved instance is a flagged single event');
  deq([dst.ev.startTime, dst.ev.endTime], ['01:30', '04:30'], 'DURATION is added to the instant: the DST gap counts');
  deq([dst.ev.url, [...dst.ev.description].length, dst.warnings], ['', 8000, ['imp_warn_fields']], 'webcal URL dropped and overlong description cut, reported once');
  deq([badTime.ev.date, badTime.warnings], ['', ['imp_warn_start']], 'an impossible time is no start');
  deq([threeDays.ev.allDay, threeDays.ev.endDate, threeDays.ev.recurrence.freq, threeDays.warnings], [true, '2026-11-03', 'yearly', ['imp_warn_exdate']], 'all-day DURATION P3D ends two days later; RDATE alone is reported');
  deq([endBefore.ev.endDate, endBefore.ev.endTime], ['2026-11-05', '18:00'], 'DTEND before DTSTART: the date is clamped (the time error is for validation)');
  deq([tooMany.ev.recurrence.freq, tooMany.warnings], ['none', ['imp_warn_rule_range']], 'a series beyond the editor range is dropped with its own reason, not clamped');
  deq([winBerlin.ev.date, winBerlin.ev.startTime, winBerlin.warnings], ['2026-11-05', '19:00', []], 'a Windows zone name that maps to the page zone: time as written, no warning (also for a series: not a foreign zone)');
  deq([winPacific.ev.date, winPacific.ev.startTime, winPacific.ev.endTime, winPacific.warnings], ['2026-11-11', '03:00', '04:00', []], 'a Windows zone name is converted like its IANA zone');
}
{
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:u', 'DTSTART;TZID=UTC:20261005T190000', 'SUMMARY:x', 'RRULE:FREQ=WEEKLY', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  deq(parseIcs(ics, { tz: 'UTC' })[0].warnings, [], 'a TZID equal to the page zone is not foreign, even when it is also a Windows key (UTC)');
}
{
  // Zones are compared by their offsets over the year, not by name.
  const series = (dtstart) => ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:u', dtstart, 'SUMMARY:x', 'RRULE:FREQ=WEEKLY', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const notes = (dtstart, tz) => parseIcs(series(dtstart), { tz })[0].warnings;
  deq(notes('DTSTART;TZID=W. Europe Standard Time:20261105T190000', 'Europe/Vienna'), [], 'Berlin series, Vienna page: same offsets all year, no zone note');
  deq(notes('DTSTART;TZID=India Standard Time:20261105T190000', 'Asia/Kolkata'), [], 'CLDR legacy Asia/Calcutta is the page zone Asia/Kolkata');
  deq(notes('DTSTART:20261105T190000Z', 'Etc/UTC'), [], 'a UTC series on a UTC page is not foreign');
  deq(notes('DTSTART;TZID=W. Europe Standard Time:20261105T190000', 'Europe/London'), ['imp_warn_series_tz'], 'same DST dates, other offset: still foreign');
  deq(notes('DTSTART;TZID=Europe/Berlin:20261105T190000', 'Africa/Lagos'), ['imp_warn_series_tz'], 'same winter offset, no DST on the page: foreign');
  const running = (dtstart, rule, tz) => parseInput(series(dtstart).replace('RRULE:FREQ=WEEKLY', rule), { tz, today: TODAY }).items[0].warnings;
  deq(running('DTSTART;TZID=Europe/Istanbul:20080107T190000', 'RRULE:FREQ=WEEKLY', 'Europe/Athens'), ['imp_warn_series_tz'], 'a series from 2008 still running: Istanbul left Athens\' offsets in 2016, so it drifts today');
  deq(running('DTSTART;TZID=America/Denver:20211231T190000', 'RRULE:FREQ=WEEKLY;UNTIL=20221231', 'America/Ciudad_Juarez'), ['imp_warn_series_tz'], 'a series starting in late December is compared in the years it runs, not only its start year');
  deq(running('DTSTART;TZID=America/Denver:20201231T190000', 'RRULE:FREQ=WEEKLY;UNTIL=20211231', 'America/Ciudad_Juarez'), [], '… and one that ended before the zones split gets no note');
  deq(running('DTSTART;TZID=America/Denver:20211231T190000', 'RRULE:FREQ=WEEKLY;UNTIL=20400101', 'America/Ciudad_Juarez'), ['imp_warn_series_tz'], 'a far UNTIL does not push the window past the years that already ran');
  deq(running('DTSTART;TZID=Europe/Istanbul:20080108T190000', 'RRULE:FREQ=WEEKLY;COUNT=3', 'Europe/Athens'), [], 'a COUNT series is compared in the weeks it ran, not up to today');
  deq(running('DTSTART;TZID=Europe/Berlin:20260105T190000', 'RRULE:FREQ=YEARLY;INTERVAL=9;COUNT=999', 'Europe/London'), ['imp_warn_series_tz'], 'an estimated end beyond year 9999 (five-digit year) still ends the window at next year');
}
{
  const single = (dtstart) => parseIcs(['BEGIN:VEVENT', 'UID:u', dtstart, 'SUMMARY:x', 'END:VEVENT'].join('\r\n'), { tz: TZ })[0];
  const plain = single('DTSTART;TZID=tzone://Microsoft/Utc:20261105T190000');
  deq([plain.ev.date, plain.ev.startTime, plain.warnings], ['2026-11-05', '20:00', []], 'Outlook\'s unquoted TZID=tzone://Microsoft/Utc: the value is after the last colon, the zone is UTC');
  const quoted = single('DTSTART;TZID="tzone://Microsoft/Utc":20261105T190000');
  deq([quoted.ev.startTime, quoted.warnings], ['20:00', []], '… and quoted');
}
eq(unescapeText(String.raw`a\\b\;c\,d\ne\Nf`), 'a\\b;c,d\ne\nf', 'unescape all five');

// --- rules and durations in isolation
deq(parseRrule('FREQ=WEEKLY', '2026-10-05'), { freq: 'weekly', interval: 1, byDay: ['MO'], count: null, until: null }, 'weekly without BYDAY: the start weekday');
deq(parseRrule('FREQ=DAILY;UNTIL=20261231T225959Z', '2026-10-05', TZ), { freq: 'daily', interval: 1, byDay: [], count: null, until: '2026-12-31' }, 'UNTIL keeps its date');
eq(parseRrule('FREQ=DAILY;UNTIL=20261230T233000Z', '2026-12-01', TZ).until, '2026-12-31', 'a UTC UNTIL is read in the page zone: 23:30Z is already Dec 31 in Berlin');
eq(parseRrule('FREQ=DAILY;UNTIL=20261230', '2026-12-01', TZ).until, '2026-12-30', 'a date UNTIL stays');
eq(parseRrule('FREQ=DAILY;UNTIL=garbage', '2026-12-01', TZ), null, 'malformed UNTIL refuses the rule instead of making it endless');
eq(parseRrule('FREQ=DAILY;INTERVAL=0', '2026-10-05'), null, 'INTERVAL 0 refused');
eq(parseRrule('FREQ=DAILY;INTERVAL=100', '2026-10-05'), 'range', 'INTERVAL above the editor range: refused as range');
eq(parseRrule('FREQ=DAILY;COUNT=0', '2026-10-05'), null, 'COUNT 0 refused');
eq(parseRrule('FREQ=DAILY;COUNT=1000', '2026-10-05'), 'range', 'COUNT above the editor range: refused as range');
eq(parseRrule('FREQ=DAILY;COUNT=999', '2026-10-05').count, 999, 'COUNT at the editor limit is kept');
eq(parseRrule('FREQ=DAILY;COUNT=3;UNTIL=20261231', '2026-10-05'), null, 'COUNT and UNTIL together (RFC 5545 forbids it) is refused, not read as COUNT');
eq(parseRrule('FREQ=DAILY;COUNT=0x10', '2026-10-05'), null, 'COUNT in hex is no number');
eq(parseRrule('FREQ=DAILY;INTERVAL=1e3', '2026-10-05'), null, 'INTERVAL in exponent form is no number, not a range');
eq(parseRrule('FREQ=DAILY;INTERVAL=99', '2026-10-05').interval, 99, 'INTERVAL at the editor limit is kept');
eq(parseRrule('FREQ=WEEKLY;INTERVAL=100;BYDAY=1MO', '2026-10-05'), null, 'a range overrun next to an unsupported part is plainly unsupported');
eq(parseRrule('FREQ=WEEKLY;BYDAY=TU', '2026-10-05'), null, 'BYDAY without the start weekday is refused');
eq(parseRrule('FREQ=WEEKLY;BYDAY=1MO', '2026-10-05'), null, 'ordinal BYDAY is refused even in a weekly rule');
{
  const weekly = (parts) => parseRrule('FREQ=WEEKLY;' + parts, '2026-10-06');
  const imported = parseIcs([
    'BEGIN:VEVENT', 'DTSTART:20261006T090000', 'SUMMARY:Club',
    'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,SU;WKST=SU;COUNT=4', 'END:VEVENT',
  ].join('\r\n'), { tz: TZ })[0];
  deq([imported.ev.date, imported.ev.recurrence.freq, imported.warnings], ['2026-10-06', 'none', ['imp_warn_rule']],
    'a Sunday week start moves the first Sunday from Oct 11 to Oct 18: keep the first date and warn');
  eq(weekly('INTERVAL=3;BYDAY=FR,TU;WKST=WE'), null, 'a midweek boundary between selected days matters too');
  eq(weekly('INTERVAL=2;BYDAY=TU,FR;WKST=XX'), null, 'invalid week start');
  deq(weekly('INTERVAL=2;BYDAY=TU,FR;WKST=SU'), weekly('INTERVAL=2;BYDAY=TU,FR'), 'both days before the boundary');
  deq(weekly('INTERVAL=2;BYDAY=TU,FR;WKST=TU'), weekly('INTERVAL=2;BYDAY=TU,FR'), 'both days on or after the boundary');
  deq(weekly('BYDAY=SU,TU;WKST=SU'), weekly('BYDAY=SU,TU'), 'every week includes the same dates regardless of WKST');
}
eq(parseRrule('FREQ=MONTHLY;BYMONTHDAY=15', '2026-10-05'), null, 'BYMONTHDAY unsupported');
eq(parseRrule('FREQ=HOURLY', '2026-10-05'), null, 'HOURLY unsupported');
eq(parseDuration('P1DT2H'), 1560, 'P1DT2H');
eq(parseDuration('PT45M'), 45, 'PT45M');
eq(parseDuration('P2W'), 20160, 'weeks');
eq(parseDuration('-PT1H'), null, 'negative unsupported');

// --- date lines
{
  const l = (s) => parseDateLine(s, TODAY);
  deq(l('Sa, 05.10.2026 19:00 Uhr Grillfest am Vereinsheim'), {
    date: '2026-10-05', endDate: '2026-10-05', startTime: '19:00', endTime: '', allDay: false, title: 'Grillfest Vereinsheim', warnings: new Set(),
  }, 'numeric date, time with Uhr, weekday and glue removed');
  eq(l('12. Oktober 2026, 18.30 – 21 Uhr: Vortrag').startTime, '18:30', 'dotted time before Uhr');
  eq(l('12. Oktober 2026, 18.30 – 21 Uhr: Vortrag').endTime, '21:00', 'whole-hour end');
  eq(l('12. Oktober 2026, 18.30 – 21 Uhr: Vortrag').title, 'Vortrag', 'title after the colon');
  deq([l('17.–18.10.2026 Hüttenwochenende').date, l('17.–18.10.2026 Hüttenwochenende').endDate], ['2026-10-17', '2026-10-18'], 'day range before the month');
  deq([l('17. – 19. Oktober 2026 Freizeit').date, l('17. – 19. Oktober 2026 Freizeit').endDate], ['2026-10-17', '2026-10-19'], 'day range with month name');
  deq([l('vom 28.12.2026 bis 02.01.2027 Ferien').date, l('vom 28.12.2026 bis 02.01.2027 Ferien').endDate], ['2026-12-28', '2027-01-02'], 'two full dates');
  eq(l('2026-11-03 Treffen').date, '2026-11-03', 'ISO date');
  eq(l('October 3, 2026 7pm Party').date, '2026-10-03', 'English month first');
  eq(l('Nov 7 Match').date, '2026-11-07', 'English month, no year: this year');
  const noYear = l('15.3. Frühjahrsputz');
  eq(noYear.date, '2027-03-15', 'past date without year rolls to next year');
  ok(noYear.warnings.has('imp_warn_year'), 'guessed year is reported');
  eq(l('Am 20.11. ab 19 Uhr Stammtisch').date, '2026-11-20', 'near-future date without year stays this year');
  eq(l('Am 20.11. ab 19 Uhr Stammtisch').startTime, '19:00', 'bare hour with Uhr');
  eq(l('Preis: 12.50 Euro für alle'), null, 'a price is not a date');
  deq([l('Sa 05.10.2026 Flohmarkt, Standgebühr 12.50 Euro').startTime, l('Sa 05.10.2026 Flohmarkt, Standgebühr 12.50 Euro').allDay], ['', true], 'a dotted number without "Uhr" on the line is no time');
  eq(l('Kein Datum hier, nur 20:00 Uhr'), null, 'a time alone is no event');
  eq(l('Fr 23.10.2026 20:15 Uhr, Halle 3').title, 'Halle 3', 'title after a trailing comma');
  eq(l('31.02.2026 Unmöglich'), null, 'invalid calendar date is refused');
  eq(l('Ort: Marktplatz 5'), null, 'a street name starting like a month is no date');
  eq(l('Treffpunkt Junkerweg 4'), null, 'nor "Jun" inside a word');
  eq(l('3. Marathon der Stadt'), null, 'nor "D. Mar…" inside a word');
  eq(l('12. März 2026 Lauf').date, '2026-03-12', 'the full month name still reads');
  eq(l('12. Mär. 2026 Lauf').date, '2026-03-12', 'the abbreviated month with a dot still reads');
  deq([l('Sa 05.10.2026 – Grillfest (Ausweichtermin 12.10.2026)').endDate, l('Sa 05.10.2026 – Grillfest (Ausweichtermin 12.10.2026)').title], ['2026-10-05', 'Grillfest (Ausweichtermin 12.10.2026)'], 'a dash followed by words is no date range');
  deq([l('05.10.2026 18:00 – Konzert, Ende ca. 22:00').endTime, l('05.10.2026 18:00 – Konzert, Ende ca. 22:00').title], ['', 'Konzert, Ende ca. 22:00'], 'a dash followed by words is no time range either');
  eq(l('01.09. Herbstputz').date, '2026-09-01', 'a date 30 days back without a year stays in this year');
  eq(l('15.7. Sommerfest').date, '2027-07-15', 'a date 78 days back without a year is next year');
  eq(l('Oct 3 12am Party').startTime, '00:00', '12am is midnight');
  eq(l('Oct 3 12pm Lunch').startTime, '12:00', '12pm is noon');
  eq(l('05.10.2026 Wanderung, Dauer 3 h').startTime, '', 'a bare "h" is no time unit');
  deq([l('20.–18.10.2026 Rückwärts').date, l('20.–18.10.2026 Rückwärts').endDate], ['2026-10-18', '2026-10-18'], 'a day range running backwards is ignored');
  deq([parseDateLine('28.12. – 02.01.2027 Ferien', '2027-03-01').date, parseDateLine('28.12. – 02.01.2027 Ferien', '2027-03-01').endDate], ['2026-12-28', '2027-01-02'], 'a span over New Year takes the end year minus one for the start');
  const span = l('26.10.2026 (09:00) – 30.10.2026 (16:00) Feriencamp');
  deq([span.date, span.startTime, span.endDate, span.endTime, span.title], ['2026-10-26', '09:00', '2026-10-30', '16:00', 'Feriencamp'], 'a span with a time after each date');
  deq([l('Mo 26.10.2026, um 9 Uhr bis Fr 30.10.2026, 16 Uhr').endDate, l('Mo 26.10.2026, um 9 Uhr bis Fr 30.10.2026, 16 Uhr').endTime], ['2026-10-30', '16:00'], 'the same with "um", "Uhr" and weekdays');
  eq(l('26.10.2026 09:00 10:00 – 30.10.2026 16:00 X').endDate, '2026-10-26', 'two times after the start date: no span');
  eq(l('26.10.2026 Camp 09:00 – 30.10.2026 16:00').endDate, '2026-10-26', 'words before the start time: no span');
  eq(l('26.10.2026 09:00 Treffen – 30.10.2026 16:00').endDate, '2026-10-26', 'words after the start time: no span');
  eq(l('26.10.2026 (09:00) – 30.10.2026 Camp').endDate, '2026-10-26', 'no time after the end date: no span');
  eq(l('26.10.2026 (09:00) – 30.10.2026 Camp 16:00').endDate, '2026-10-26', 'words before the end time: no span');
  deq([l('20.11. 18:00 Stammtisch').date, l('20.11. 18:00 Stammtisch').startTime], ['2026-11-20', '18:00'], 'the hour after a date without a year is no two-digit year');
  deq([l('20.11. 18.30 Uhr Stammtisch').date, l('20.11. 14 Uhr Stammtisch').date], ['2026-11-20', '2026-11-20'], 'nor a dotted time or a bare hour with "Uhr"');
  eq(l('05.11.26 Treffen').date, '2026-11-05', 'a two-digit year still reads');
  deq([l('05.10.26 18:00 Treffen').date, l('05.10.26 18:00 Treffen').startTime, l('5.10.26, 18 Uhr Treffen').startTime], ['2026-10-05', '18:00', '18:00'], 'a two-digit year followed by a time');
  eq(l('20.11. 18-20 Uhr Stammtisch').date, '2026-11-20', 'an hour range after a space is no two-digit year');
  for (const [line, time] of [['20.11.18:00 Stammtisch', '18:00'], ['20.11.18 Uhr Stammtisch', '18:00'], ['20.11.18.30 Uhr Stammtisch', '18:30']]) {
    deq([l(line)?.date, l(line)?.startTime], ['2026-11-20', time], `a time right at the date's dot: ${line}`);
  }
  for (const line of ['Version 1.2.345 freigegeben', 'Version 2.3.4.5 im Club', 'Server 10.1.1.1 neu', 'Version 1.2.10.11.5', 'Version 1.2.10.11.5 ab 18 Uhr', 'Build 1.2.3.12.2026', 'Ergebnis 3.4.1:0 Sieg', 'Kapitel 12.3.4 Uhr']) {
    eq(l(line), null, `digits right after "D.M." that are no two-digit hour end the match: ${line}`);
  }
  deq([l('17.10.18 - 20 Uhr Fest').date, l('17.10.18 bis 20 Uhr Fest').date], ['2026-10-17', '2026-10-17'], 'an hour range right at the dot is no year either');
  deq([l('Sa 05.10.27 - 19 Uhr Konzert').date, l('05.10.27 bis 20 Uhr Flohmarkt').date, l('05.10.27 bis 20 Uhr Flohmarkt').title], ['2027-10-05', '2027-10-05', 'Flohmarkt'], 'a number that is no hour (24–99) before an hour range stays the year');
  deq([l('14.10.19.30 Chor').date, l('14.10.19.30 Chor').title], ['2026-10-14', '19.30 Chor'], 'a date glued to a dotted time stays a visible event (the dotted time needs "Uhr")');
  eq(l('Server 10.1.10.11 neu').date, '2027-01-10', 'an address of that shape reads alike: visible, deselectable');
  // Shapes a calendar's quick add reads (2026-10-01: measured as missing or wrong before).
  const shape = (s) => { const r = l(s); return r && [r.date, r.endDate, r.startTime, r.endTime, r.title]; };
  deq(shape('12.10.2026 18-20 Uhr Vortrag'), ['2026-10-12', '2026-10-12', '18:00', '20:00', 'Vortrag'], 'an hour range without minutes');
  deq(shape('12.10.2026 18 bis 20 Uhr Vortrag'), ['2026-10-12', '2026-10-12', '18:00', '20:00', 'Vortrag'], 'the same with "bis"');
  deq(shape('20.11. 18–20 Uhr Stammtisch'), ['2026-11-20', '2026-11-20', '18:00', '20:00', 'Stammtisch'], 'the same without a year');
  deq(shape('12.10.2026 18:00-20 Uhr Vortrag'), ['2026-10-12', '2026-10-12', '18:00', '20:00', 'Vortrag'], 'a start with minutes is read once');
  deq(shape('12.10.2026 18 h Treffen'), ['2026-10-12', '2026-10-12', '18:00', '', 'Treffen'], '"18 h" right behind the date');
  deq(shape('12.10. 18h Treffen'), ['2026-10-12', '2026-10-12', '18:00', '', 'Treffen'], '"18h" is no two-digit year');
  eq(l('12.10.2026 9:30h Treffen').startTime, '09:30', 'a one-digit hour with minutes and "h"');
  deq(shape('12.10.2026, um 18:30h Treffen'), ['2026-10-12', '2026-10-12', '18:30', '', 'Treffen'], '"um 18:30h"');
  deq(shape('Fr 23.10. – So 25.10. Hüttenwochenende'), ['2026-10-23', '2026-10-25', '', '', 'Hüttenwochenende'], 'a weekday before the end date');
  deq(shape('Fr 23.10.2026 bis So 25.10.2026 Hüttenwochenende'), ['2026-10-23', '2026-10-25', '', '', 'Hüttenwochenende'], 'the same with years and "bis"');
  deq(shape('12 October 2026 Concert'), ['2026-10-12', '2026-10-12', '', '', 'Concert'], 'day before an English month name, no dot');
  deq(shape('Mon 12 Oct 2026 18:00 Concert'), ['2026-10-12', '2026-10-12', '18:00', '', 'Concert'], 'with weekday and time');
  deq(shape('3.10.9:00 Lauf'), ['2026-10-03', '2026-10-03', '09:00', '', 'Lauf'], 'a one-digit hour right at the date');
  deq(shape('12.10.7pm Party'), ['2026-10-12', '2026-10-12', '19:00', '', 'Party'], '"7pm" right at the date');
  deq(shape('Fr 23.10. – So 25.10. 18h Treffen'), ['2026-10-23', '2026-10-25', '18:00', '', 'Treffen'], '"18h" after a range');
  for (const [line, time] of [['12.10. 3 h Wanderung ab 9 Uhr', '09:00'], ['12.10.2026 2 h Führung um 14 Uhr', '14:00'], ['12.10. 2h Yoga ab 10 Uhr', '10:00'], ['12.10. 2 h Workshop', ''], ['12.10.2026 2h Workshop', ''], ['12.10.2026 8h Wanderung', ''], ['12.10.2026 12h Lauf, Start 9 Uhr', '09:00']]) {
    eq(l(line).startTime, time, `a duration behind the date is no time: ${line}`);
  }
  deq([l('12.10.2026 Konzert, Einlass 17:30h').startTime, l('12.10.2026 Konzert, Einlass 17:30h').title], ['17:30', 'Konzert, Einlass'], '"17:30h" elsewhere on the line leaves no "h" in the title');
  deq(shape('12.10.11pm Party'), ['2026-10-12', '2026-10-12', '23:00', '', 'Party'], '"11pm" right at the date is no two-digit year');
  for (const line of ['12.10.2026 Kurs für 3-4 Personen', '12.10.2026 25-27 Uhr Kurs', '12.10.2026 25h Kurs', '12.10.2026 18:75h Kurs']) eq(l(line).startTime, '', `no time: ${line}`);
  for (const [line, from] of [['12.10. Saal 3 – 19 Uhr Konzert', '19:00'], ['12.10. Bühne 1 - 20 Uhr Jazz', '20:00'], ['12.10. Halle 8 - 18 Uhr', '18:00'], ['12.10. 22-2 Uhr Party', '02:00']]) {
    deq([l(line).startTime, l(line).endTime], [from, ''], `a room number or an implausible range is no start hour: ${line}`);
  }
  deq([l('12.10. 3 - 19 Uhr Fest').startTime, l('12.10. 3 - 19 Uhr Fest').endTime], ['19:00', ''], 'a range over 12 hours is no hour range');
  deq([l('12.10.2026 9:10-11 Uhr Kurs').startTime, l('12.10.2026 9:10-11 Uhr Kurs').endTime], ['09:10', '11:00'], 'the minutes of a start time are no start hour');
  eq(l('12.10.2026, 3-4 Teams').startTime, '', 'a count range without "Uhr" is no time');
  deq([l('Sa 12.10. von 9-12 Uhr Basar').startTime, l('Sa 12.10. von 9-12 Uhr Basar').endTime], ['09:00', '12:00'], 'glue before an hour range');
  deq([l('05.11.21 am Rathaus Gründung').date, l('05.11.21 am Rathaus Gründung').startTime], ['2021-11-05', ''], 'German "am" after a two-digit year is no "a.m."');
  for (const line of ['Abschnitt 2.1.3 am Ende', 'Kapitel 3.4.5 pm']) eq(l(line), null, `an outline number before "am"/"pm" is no date: ${line}`);
  for (const line of ['Children under 12 may attend free of charge.', 'Raum 4 Jan', 'Halle 3 Mai bis Oktober geöffnet', 'Treffpunkt: Eingang 5 Jan-Wellem-Platz', 'Gate 2 Mar closed']) {
    eq(l(line), null, `a number before a month word without year or time is no date: ${line}`);
  }
  eq(l('12 Oktober 18:00 Konzert').date, '2026-10-12', 'a month word followed by a time');
  eq(l('Version 1.2.3:45').date, '2027-02-01', '"D.M.H:MM" reads as date and time, a version number alike');
  deq([l('20. 11. 26 Fest').date, l('20. 11. 26 Fest').title, l('20.11. 26 18:00 Fest').date], ['2026-11-20', 'Fest', '2026-11-20'], 'a two-digit year after a space still reads');
  for (const [line, from, to] of [['30.12.–2.1. Ferien', '2026-12-30', '2027-01-02'], ['31.12.2026 – 01.01. Silvester', '2026-12-31', '2027-01-01'], ['Dec 30 – Jan 2 Trip', '2026-12-30', '2027-01-02']]) {
    deq([l(line).date, l(line).endDate], [from, to], `an end without a year before the start is next year: ${line}`);
  }
  deq(parseInput('31.12.2026 – 01.01.2026 Jahr genannt', { tz: TZ, today: TODAY }).items[0].errors, ['err_end_before_start'], 'a reversed span with both years written is refused');
  for (const [line, to, long] of [['20.10.–3.1. Ausstellung', '2027-01-03', false], ['1.11. – 1.3. Wintersaison', '2027-03-01', true], ['15.10.2026 – 10.10. Tippfehler', '2027-10-10', true]]) {
    const it = parseInput(line, { tz: TZ, today: TODAY }).items[0];
    deq([it.ev.endDate, it.errors, it.warnings.includes('imp_warn_long')], [to, [], long], `an end without a year is its next occurrence from the start, flagged beyond three months: ${line}`);
  }
  ok(!parseInput('30.12.–2.1. Ferien', { tz: TZ, today: TODAY }).items[0].warnings.includes('imp_warn_long'), 'a short span over New Year is not flagged');
  ok(parseInput('1.10.2026 – 2.1.2027 Lang', { tz: TZ, today: TODAY }).items[0].warnings.includes('imp_warn_long'), 'nor is the flag tied to a missing year');
  ok(!parseInput('1.10.2026 – 1.1.2027 Grenze', { tz: TZ, today: TODAY }).items[0].warnings.includes('imp_warn_long'), '92 days is not yet long');
  eq(l('Konferenz 26.10.2026 (09:00) – 30.10.2026 (16:00)').title, 'Konferenz', 'the parenthesis after the end time is not part of a leading title');
  deq([l('28.12. 18:00 – 02.01.2027 10:00 Ferien').date, l('28.12. 18:00 – 02.01.2027 10:00 Ferien').endDate], ['2026-12-28', '2027-01-02'], 'a span over New Year without the start year still reads');
  eq(l('26.10.2026 18.30 – 30.10.2026 16.00 Uhr Camp').endTime, '16:00', 'dotted times count when the line says "Uhr" anywhere');
  const t0 = performance.now();
  const long = parseText('05.10.2026 Lang ' + ' -'.repeat(30000) + ' Ende', { today: TODAY });
  ok(long.length === 1 && long[0].ev.title.length <= 2000 && performance.now() - t0 < 500, 'a line with 60 000 punctuation characters mid-line is cut (the trim regex is quadratic: 2.5 s at 40 000 uncut)');
}

// --- copied lists: title on the date line, or on the line after, or on the line before
{
  const after = [
    'Termine',
    'Sa, 05.10.2026, 19:00 Uhr',
    'Grillfest',
    'Ort: Vereinsheim',
    'Bitte Salate mitbringen.',
    '17.–18.10.2026',
    'Hüttenwochenende',
    '',
    'Mi 21.10.2026 18:30–20:00 Vorstandssitzung',
  ].join('\n');
  const items = parseText(after, { today: TODAY });
  eq(items.length, 3, 'three events');
  deq(strip(items[0].ev), strip(newEvent({ title: 'Grillfest', date: '2026-10-05', startTime: '19:00', location: 'Vereinsheim', description: 'Bitte Salate mitbringen.' })), 'title, location and description from the following lines');
  deq(strip(items[1].ev), strip(newEvent({ title: 'Hüttenwochenende', allDay: true, date: '2026-10-17', endDate: '2026-10-18' })), 'all-day span');
  deq(strip(items[2].ev), strip(newEvent({ title: 'Vorstandssitzung', date: '2026-10-21', startTime: '18:30', endTime: '20:00' })), 'inline title with time range');
}
const before = ['Grillfest', '05.10.2026 19:00', 'Hüttenwochenende', '17.10.2026 – 18.10.2026', 'Vorstandssitzung', '21.10.2026 18:30'].join('\n');
{
  const items = parseText(before, { today: TODAY });
  deq(items.map((i) => i.ev.title), ['Grillfest', 'Hüttenwochenende', 'Vorstandssitzung'], 'title-before layout detected');
  deq(items.map((i) => i.ev.description), ['', '', ''], 'the next title is not this description');
}
{
  // ssfbonn.de/de/termine as copied (2026-10-01): a heading, then date line and title line per event.
  const ssf = ['Termine', '28.09.2026 (19:00 – 21:00)', 'Mitgliederinformationsveranstaltung', '26.10.2026 (09:00) – 30.10.2026 (16:00)', 'Feriencamp im Sportpark Nord', '29.10.2026 (18:00 – 19:30)', 'Datenschutzschulung'].join('\n');
  deq(parseText(ssf, { today: TODAY }).map((i) => i.ev.title), ['Mitgliederinformationsveranstaltung', 'Feriencamp im Sportpark Nord', 'Datenschutzschulung'], 'a heading above a title-after list does not shift the titles');
  deq(parseText(['01.10.2026', 'A', '02.10.2026', 'B', '03.10.2026'].join('\n'), { today: TODAY }).map((i) => i.ev.title), ['A', 'B', ''], 'nothing above the first date line: titles follow');
  const titles = (lines) => parseText(lines.join('\n'), { today: TODAY }).map((i) => i.ev.title);
  // Title-before lists with one more line per event (found by review: the first rule of this commit read them as title-after).
  deq(titles(['Grillfest', '12.10.2026 18 Uhr', 'Im Garten', 'Flohmarkt', '17.10.2026 10 Uhr', 'Alles muss raus']), ['Grillfest', 'Flohmarkt'], 'title before, a description after');
  deq(titles(['A', '01.11.2026 10:00', 'Ort: X', 'B', '02.11.2026 10:00', 'Ort: Y', 'C', '03.11.2026 10:00', 'Ort: Z']), ['A', 'B', 'C'], 'title before, a location after');
  deq(titles(['Termine', '01.11.2026 10:00', 'A', 'da', '02.11.2026 10:00', 'B', 'db', '03.11.2026 10:00', 'C', 'dc']), ['A', 'B', 'C'], 'heading, then title and description after');
  deq(titles(['Termine', '01.11.2026 10:00', 'A', 'da', '02.11.2026 10:00', 'B', 'db', '03.11.2026 10:00', 'C', 'dc', 'dc2', '04.11.2026 10:00', 'D', 'dd']), ['A', 'B', 'C', 'D'], 'the most frequent gap decides, not the last one');
  deq(titles(['Termine', '01.11.2026 10:00', 'A', 'da', 'db', '02.11.2026 10:00', 'B', 'da', 'db', '03.11.2026 10:00', 'C']), ['A', 'B', 'C'], 'a start longer than the lines above the first date line is no title-before list');
  deq(titles(['Grillfest', '05.10.2026 19:00', 'Im Garten']), ['Grillfest'], 'a single date line: the line above titles it');
  deq(titles(['X', '01.11.2026 10:00 A', 'Y', '02.11.2026 10:00 B']), ['A', 'B'], 'date lines with their own titles never take the line above');
  deq(parseText(['Termine', ...before.split('\n')].join('\n'), { today: TODAY }).map((i) => i.ev.title), ['Grillfest', 'Hüttenwochenende', 'Vorstandssitzung'], 'a heading above a title-before list keeps the before reading');
}
deq(parseText('Nur Text ohne ein Datum.\nNoch eine Zeile.', { today: TODAY }), [], 'no date, no events');
{
  const items = parseText(['05.10.2026 Grillfest', 'Ort: Marktplatz 5', 'Mit Musik.'].join('\n'), { today: TODAY });
  deq([items.length, items[0].ev.location, items[0].ev.description], [1, 'Marktplatz 5', 'Mit Musik.'], '"Ort: Marktplatz 5" is the location, not a phantom event');
}

// --- the text path cuts long fields like the .ics path: by code points, and it says so
{
  const one = (title, body = []) => parseText(['05.10.2026 ' + title, ...body].join('\n'), { today: TODAY })[0];
  deq(one('t'.repeat(1001)).warnings, ['imp_warn_fields'], 'a cut title is reported');
  deq(one('T', ['Ort: ' + 'o'.repeat(1001)]).warnings, ['imp_warn_fields'], 'a cut location is reported');
  deq(one('T', Array(5).fill('d'.repeat(1999))).warnings, ['imp_warn_fields'], 'a cut description is reported');
  const wide = one('T', ['Ort: ' + '\u{1F389}'.repeat(600)]);
  deq([[...wide.ev.location].length, wide.warnings], [600, []], 'characters outside the BMP count once, as the model counts them');
  deq(one('t'.repeat(1000)).warnings, [], 'a title at the limit is left alone');
}

// --- parseInput: ids, errors, past
{
  const { kind, items } = parseInput('01.09.2026 Vergangen\n15.10.2026 Kommt noch\n16.10.2026', { tz: TZ, today: TODAY });
  eq(kind, 'text', 'kind');
  deq(items.map((i) => i.ev.id), [1, 2, 3], 'sequential ids');
  deq(items.map((i) => i.past), [true, false, false], 'past flag');
  deq(items[2].errors, ['err_title_required'], 'a date without any title is an error, not an event');
  for (const line of ['12.10.2026 um 18 Uhr bis 11.10.2026 um 9 Uhr Treffen', '12.10.2026 um 9 Uhr bis 11.10.2026 um 18 Uhr Treffen', '12.10.2026 bis 11.10.2026 Treffen']) {
    deq(parseInput(line, { tz: TZ, today: TODAY }).items[0].errors, ['err_end_before_start'], `a span ending before it starts is refused, not shortened: ${line}`);
  }
  eq(parseInput('', { tz: TZ, today: TODAY }).kind, 'empty', 'empty input');
  const ics = parseInput(serializeCalendar([C], OPTS), { tz: TZ, today: '2027-01-01' });
  eq(ics.kind, 'ics', 'ics detected');
  eq(ics.items[0].past, false, 'a series without an end is never past');
  eq(ics.truncated, false, 'not truncated');
  const ended = parseInput('BEGIN:VEVENT\nDTSTART;VALUE=DATE:20200101\nSUMMARY:Alt\nRRULE:FREQ=YEARLY;UNTIL=20210101\nEND:VEVENT', { tz: TZ, today: TODAY });
  eq(ended.items[0].past, true, 'a series that ended before today is past');
  const big = parseInput('A'.repeat(MAX_INPUT_CHARS) + '\n05.10.2026 Hidden', { tz: TZ, today: TODAY });
  deq([big.truncated, big.items.length], [true, 0], 'input beyond the cap is cut and reported');
}

console.log(`parse.test.mjs: ${checks} checks passed`);
