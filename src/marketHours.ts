// When the New York Stock Exchange is open, including its holidays and early closes.

const DAY_MS = 86_400_000;
const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day));
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** The nth given weekday of a month (0 is Sunday); -1 is the last one. */
function nthWeekday(year: number, month: number, weekday: number, n: number): Date {
  if (n > 0) {
    const first = utc(year, month, 1);
    return utc(year, month, 1 + ((weekday - first.getUTCDay() + 7) % 7) + (n - 1) * 7);
  }
  const last = utc(year, month + 1, 0);
  return new Date(last.getTime() - ((last.getUTCDay() - weekday + 7) % 7) * DAY_MS);
}

/** Easter Sunday, by the anonymous Gregorian algorithm. */
function easter(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return utc(year, month, ((h + l - 7 * m + 114) % 31) + 1);
}

function holidays(year: number): Set<string> {
  // A Saturday holiday is taken on the Friday before, a Sunday one on the Monday after
  const observed = (date: Date) => new Date(date.getTime() + (date.getUTCDay() === 6 ? -DAY_MS : date.getUTCDay() === 0 ? DAY_MS : 0));
  const newYear = utc(year, 1, 1);
  return new Set(
    [
      // The exchange doesn't close early for a Saturday New Year, because that Friday ends the business year
      ...(newYear.getUTCDay() === 6 ? [] : [observed(newYear)]),
      nthWeekday(year, 1, 1, 3),
      nthWeekday(year, 2, 1, 3),
      new Date(easter(year).getTime() - 2 * DAY_MS),
      nthWeekday(year, 5, 1, -1),
      observed(utc(year, 6, 19)),
      observed(utc(year, 7, 4)),
      nthWeekday(year, 9, 1, 1),
      nthWeekday(year, 11, 4, 4),
      observed(utc(year, 12, 25)),
    ].map(iso),
  );
}

function closesEarly(date: string): boolean {
  const year = Number(date.slice(0, 4));
  const dayAfterThanksgiving = new Date(nthWeekday(year, 11, 4, 4).getTime() + DAY_MS);
  return date === iso(dayAfterThanksgiving) || date === `${year}-12-24` || date === `${year}-07-03`;
}

const OPEN = 9 * 60 + 30;
const newYork = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function isMarketOpen(now = new Date()): boolean {
  const parts = Object.fromEntries(newYork.formatToParts(now).map((part) => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6 || holidays(Number(parts.year)).has(date)) return false;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= OPEN && minutes < (closesEarly(date) ? 13 : 16) * 60;
}
