/** Read complete event objects without relying on property order or adjacent fields. */
export function parseTechnoEvents(text: string): Record<string, any>[] {
  const events: Record<string, any>[] = [];
  const seen = new Set<string>();
  const starts: number[] = [];
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === '{') starts.push(i);
    if (char !== '}' || !starts.length) continue;
    const start = starts.pop()!;
    // Nested venue/tag objects lack startDate; only parse potential events.
    const json = text.slice(start, i + 1);
    if (!json.includes('"startDate"')) continue;
    try {
      const event = JSON.parse(json);
      if (typeof event.id !== 'string' || typeof event.startDate !== 'string' || typeof event.title !== 'string' || seen.has(event.id)) continue;
      seen.add(event.id);
      events.push(event);
    } catch { /* Non-JSON RSC records are ignored. */ }
  }
  return events;
}
