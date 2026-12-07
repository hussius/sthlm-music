import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTechnoEvents } from './techno-data.js';

test('extracts events with new fields, reordered keys, nested objects and escaped text', () => {
  const event = {id:'one', title:'DJ "Example" {live}', startDate:'2026-12-11T20:00:00Z', endDate:'2026-12-12T02:00:00Z', staffFavorite:false, venues:[{name:'Fållan'}], tickets:[{url:'https://example.com'}]};
  const text = `1:${JSON.stringify({events:[event,event]})}\n2:${JSON.stringify({...event,id:'two'})}`;
  const result = parseTechnoEvents(text);
  assert.equal(result.length, 2);
  assert.deepEqual(result[0], event);
  assert.equal(parseTechnoEvents('not JSON').length, 0);
});
