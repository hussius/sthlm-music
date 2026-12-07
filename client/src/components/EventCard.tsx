import type { EventResponse } from '@/types/events';

interface EventCardProps {
  event: EventResponse;
}

export function EventCard({ event }: EventCardProps) {
  const ticketUrl = Array.isArray(event.ticketSources) ? event.ticketSources[0]?.url : undefined;
  const content = (
    <>
      <div className="event-card-heading">
        <h3>{event.name}</h3>
        <span className={`event-time${event.time ? '' : ' unknown-time'}`}>
          {event.time || 'Time not listed'}
        </span>
      </div>
      <div className="event-card-bottom">
        <p className="event-venue">@ {event.venue}</p>
        {ticketUrl && <span className="event-link-label">Details & tickets ↗<span className="sr-only"> (opens in a new tab)</span></span>}
      </div>
    </>
  );

  return (
    <li className="event-panel">
      {ticketUrl ? (
        <a href={ticketUrl} target="_blank" rel="noopener noreferrer" className="event-card">
          {content}
        </a>
      ) : <article className="event-card">{content}</article>}
    </li>
  );
}
