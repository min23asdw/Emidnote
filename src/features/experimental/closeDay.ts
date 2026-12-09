import type { ISODate } from '@/domain/types';

const DAY_MS = 86_400_000;

const addDays = (d: ISODate, n: number): ISODate =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * The trading day the newest weekly close stands for. A weekly series is keyed by the week's Monday, but its close is
 * the Friday's once the week is over, or the last close before the fetch while the week still runs. The fetch day
 * (UTC) is taken as not yet closed, since US markets close late in the UTC day; weekends step back to Friday.
 * Exchange holidays are not known here.
 */
export function lastCloseDay(monday: ISODate, fetchedOn: ISODate): ISODate {
  const friday = addDays(monday, 4);
  const beforeFetch = addDays(fetchedOn, -1);
  let day = friday < beforeFetch ? friday : beforeFetch;
  for (;;) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return day;
    day = addDays(day, -1);
  }
}
