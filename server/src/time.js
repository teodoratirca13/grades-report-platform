// Fusul orar al aplicației. Momentele se salvează și se trimit în UTC (Contracte → „Date
// calendaristice”); o zi calendaristică aleasă de utilizator (ex. filtrul „de la 2027-01-25” din
// istoricul importurilor) e însă o zi din România (capcana C11), nu din UTC.
export const APP_TIME_ZONE = 'Europe/Bucharest';

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: APP_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Diferența (ms) dintre ora din APP_TIME_ZONE și UTC, în momentul dat. */
function zoneOffsetMs(date) {
  const parts = Object.fromEntries(
    partsFormatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Începutul zilei `YYYY-MM-DD` în APP_TIME_ZONE, ca moment UTC.
 * Ex.: '2027-01-25' → 2027-01-24T22:00:00.000Z (iarna, UTC+2); '2027-07-01' → …T21:00:00.000Z.
 */
export function startOfZonedDay(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const guess = Date.UTC(year, month - 1, day);
  // A doua iterație corectează zilele în care se schimbă ora (offset-ul de la miezul nopții local).
  let result = guess - zoneOffsetMs(new Date(guess));
  result = guess - zoneOffsetMs(new Date(result));
  return new Date(result);
}

/** Începutul zilei următoare (limita exclusivă a unui interval „până la ziua X inclusiv”). */
export function startOfNextZonedDay(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  return startOfZonedDay(next);
}
