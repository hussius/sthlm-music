/** Format an explicit timestamp in Stockholm, independently of the server timezone. */
export function stockholmTime(value: Date | string): string | undefined {
  // Date-only and timezone-less strings do not establish an instant.
  if (typeof value === 'string' && !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date);
}

interface TimedEvent {
  date: Date;
  time?: string | null;
  sourcePlatform?: string;
}

/** Only Tickster is known to store its authoritative startUtc in date.
 * Do not infer a time from arbitrary sources: some store date-only placeholders.
 */
export function displayTime(event: TimedEvent): string | null {
  return event.time?.trim() ||
    (event.sourcePlatform === 'tickster' ? stockholmTime(event.date) : undefined) || null;
}

/** Enrich a missing time without changing an existing event's date or known time. */
export function mergeDisplayTime(existing: TimedEvent, incoming: Partial<TimedEvent>): string | null {
  const known = displayTime(existing);
  if (known || !incoming.date) return known;
  const day = (date: Date) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
  if (day(existing.date) !== day(incoming.date)) return null;
  return displayTime({ ...incoming, date: incoming.date });
}

/** Venue JSON-LD and RA startTime sometimes omit the offset; these sources publish Stockholm local time. */
export function venueStart(value: string): { date: string; time?: string } {
  const explicit = stockholmTime(value);
  if (explicit) return { date: value, time: explicit };
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!match) return { date: value };
  const wall = `${match[1]}T${match[2]}:${match[3]}:${match[4] || '00'}`;
  const utc = new Date(`${wall}${match[5] ? `.${match[5]}` : ''}Z`).getTime();
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const candidates = [60, 120].map(offset => new Date(utc - offset * 60_000))
    .filter(date => Number.isFinite(date.getTime()) && formatter.format(date).replace(' ', 'T') === wall);
  // Avoid guessing through ambiguous or nonexistent daylight-saving clock changes.
  if (candidates.length !== 1) return { date: match[1] };
  return { date: candidates[0].toISOString(), time: `${match[2]}:${match[3]}` };
}

/** RA startTime is an actual Stockholm event start; listingDate is a calendar
 * grouping value (often midnight), not evidence of a start time. */
export function raSchedule(startTime: unknown, listingDate: unknown): { date: string; time?: string } {
  if (typeof startTime === 'string' && startTime.trim()) return venueStart(startTime.trim());
  if (typeof listingDate !== 'string') return { date: '' };
  const match = /^(\d{4}-\d{2}-\d{2})(?:T.*)?$/.exec(listingDate.trim());
  return { date: match?.[1] ?? '' };
}

/** Keep timestamp and display time aligned when refreshing the same source record. */
export function mergeEventSchedule(
  existing: TimedEvent & { sourceId?: string },
  incoming: Partial<TimedEvent> & { sourceId?: string },
): { date: Date; time: string | null } {
  const time = mergeDisplayTime(existing, incoming);
  const sameSource = existing.sourceId && existing.sourceId === incoming.sourceId &&
    existing.sourcePlatform === incoming.sourcePlatform;
  const enrichesMissingTime = !existing.time?.trim() && incoming.time?.trim() && time === incoming.time.trim();
  return {
    date: sameSource && enrichesMissingTime && incoming.date ? incoming.date : existing.date,
    time,
  };
}
