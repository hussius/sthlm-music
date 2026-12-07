import { formatInTimeZone } from 'date-fns-tz';
import { STOCKHOLM_TZ } from '../lib/date';
import { useEvents } from '../hooks/useEvents';
import { useFilterState } from '../hooks/useFilterState';
import { EventCard } from './EventCard';
import { SkeletonCard } from './SkeletonCard';
import type { EventResponse } from '../types/events';

export function EventList() {
  const { filters } = useFilterState();
  const { data, isLoading, isError, refetch } = useEvents(filters);

  if (isLoading) {
    return (
      <div role="status" aria-label="Loading events">
        <span className="sr-only">Loading events…</span>
        <div className="loading-grid" aria-hidden="true">
          {Array.from({ length: 6 }).map((_, i) => <SkeletonCard key={i} />)}
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="status-panel" role="alert">
        <h2>We couldn’t load the lineup.</h2>
        <p>Please try again in a moment.</p>
        <button onClick={() => void refetch()}>Try again ↻</button>
      </div>
    );
  }

  const events = data?.events ?? [];
  if (events.length === 0) {
    return <div className="status-panel" role="status"><h2>No gigs in this episode.</h2><p>Try another month or clear your filters.</p></div>;
  }

  const days = new Map<string, EventResponse[]>();
  for (const event of events) {
    const day = formatInTimeZone(event.date, STOCKHOLM_TZ, 'yyyy-MM-dd');
    const group = days.get(day) ?? [];
    group.push(event);
    days.set(day, group);
  }

  return (
    <div className="event-days">
      <p className="results-count" role="status">{events.length} events in your lineup</p>
      {[...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, dayEvents]) => (
        <section key={day} aria-labelledby={`day-${day}`}>
          <div className="day-heading">
            <h2 id={`day-${day}`}>{formatInTimeZone(dayEvents[0].date, STOCKHOLM_TZ, 'EEE · MMM d')}</h2>
            <span>{dayEvents.length} {dayEvents.length === 1 ? 'gig' : 'gigs'}</span>
          </div>
          <ul className="event-grid">
            {dayEvents.map(event => <EventCard key={event.id} event={event} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}
