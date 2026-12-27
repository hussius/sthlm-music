import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockholmTime, displayTime, mergeDisplayTime, raSchedule } from './event-time.js';

test('Wise Guys UTC timestamp becomes 18:00 Stockholm time', () => {
  assert.equal(stockholmTime('2026-12-07T17:00:00.000Z'), '18:00');
  assert.equal(displayTime({date: new Date('2026-12-07T17:00:00Z'), time: null, sourcePlatform: 'tickster'}), '18:00');
});
test('handles daylight saving, explicit offsets and midnight', () => {
  assert.equal(stockholmTime('2026-07-07T17:00:00Z'), '19:00');
  assert.equal(stockholmTime('2026-12-07T18:00:00+01:00'), '18:00');
  assert.equal(stockholmTime('2026-12-07T23:00:00Z'), '00:00');
});
test('does not invent times from date-only, invalid or unknown-source dates', () => {
  for (const date of ['2026-12-07', 'invalid', '2026-12-07T18:00:00']) assert.equal(stockholmTime(date), undefined);
  assert.equal(displayTime({date:new Date('2026-12-07'), sourcePlatform:'venue-direct'}), null);
});
test('preserves explicit times and enriches missing times only on the same Stockholm day', () => {
  const date = new Date('2026-12-07T17:00:00Z');
  assert.equal(displayTime({date, time:'20:00', sourcePlatform:'tickster'}), '20:00');
  assert.equal(mergeDisplayTime({date, time:null}, {date, time:'18:00'}), '18:00');
  assert.equal(mergeDisplayTime({date, time:'20:00'}, {date, time:'18:00'}), '20:00');
  assert.equal(mergeDisplayTime({date}, {date, sourcePlatform:'tickster'}), '18:00');
  assert.equal(mergeDisplayTime({date}, {date:new Date('2026-12-08T17:00:00Z'), time:'18:00'}), null);
  assert.equal(mergeDisplayTime({date, time:'18:00'}, {time:null}), '18:00');
});

test('venue JSON-LD preserves Stockholm local times and explicit offsets', async () => {
  const { venueStart } = await import('./event-time.js');
  assert.deepEqual(venueStart('2026-12-25T18:00'), {date:'2026-12-25T17:00:00.000Z',time:'18:00'});
  assert.deepEqual(venueStart('2026-07-25T18:00'), {date:'2026-07-25T16:00:00.000Z',time:'18:00'});
  assert.equal(venueStart('2026-12-11T19:00:00+01:00').time, '19:00');
  assert.equal(venueStart('2026-12-17T17:30:00+01:00').time, '17:30');
  assert.deepEqual(venueStart('2026-12-11'), {date:'2026-12-11'});
  assert.equal(venueStart('2026-03-29T02:30').time, undefined);
  assert.equal(venueStart('2026-10-25T02:30').time, undefined);
});

test('enriching a source record corrects its timestamp along with its local time', async () => {
  const { mergeEventSchedule } = await import('./event-time.js');
  const existing = {date:new Date('2026-12-25T18:00:00Z'),time:null,sourcePlatform:'venue-direct',sourceId:'klubbdod-jul'};
  const incoming = {...existing,date:new Date('2026-12-25T17:00:00Z'),time:'18:00'};
  assert.deepEqual(mergeEventSchedule(existing,incoming), {date:incoming.date,time:'18:00'});
  assert.equal(mergeEventSchedule(existing,{...incoming,sourceId:'another-source'}).date, existing.date);
  assert.equal(mergeEventSchedule(existing,{...incoming,date:new Date('2026-12-26T17:00:00Z')}).date,existing.date);
});


test('RA observed offsetless fractional startTime becomes the correct Stockholm instant and display time', () => {
  // Public RA listing 2615163: listingDate groups the calendar day, startTime is local 20:00.
  const schedule = raSchedule('2026-12-27T20:00:00.000', '2026-12-27T00:00:00.000');
  assert.deepEqual(schedule, { date: '2026-12-27T19:00:00.000Z', time: '20:00' });
  assert.equal(displayTime({date: new Date(schedule.date),time:schedule.time,sourcePlatform:'venue-direct'}), '20:00');
  assert.deepEqual(raSchedule('2027-07-07T20:00:00.250', '2027-07-07T00:00:00.000'), {date:'2027-07-07T18:00:00.250Z',time:'20:00'});
  assert.deepEqual(raSchedule('2027-07-07T18:00:00.000Z', '2027-07-07T00:00:00.000'), {date:'2027-07-07T18:00:00.000Z',time:'20:00'});
  assert.deepEqual(raSchedule('2027-07-07T20:00:00+02:00', null), {date:'2027-07-07T20:00:00+02:00',time:'20:00'});
  assert.deepEqual(raSchedule('2027-07-07T00:00:00.000', null), {date:'2027-07-06T22:00:00.000Z',time:'00:00'});
  // New Year's listings: preserve the source's actual startTime date, not listingDate.
  assert.deepEqual(raSchedule('2026-12-31T20:00:00.000','2026-12-31T00:00:00.000'),{date:'2026-12-31T19:00:00.000Z',time:'20:00'});
  assert.deepEqual(raSchedule('2026-12-31T23:00:00.000','2026-12-31T00:00:00.000'),{date:'2026-12-31T22:00:00.000Z',time:'23:00'});
  assert.deepEqual(raSchedule('2026-12-31T01:00:00.000','2026-12-31T00:00:00.000'),{date:'2026-12-31T00:00:00.000Z',time:'01:00'});
  assert.deepEqual(raSchedule('2027-01-01T01:00:00.000','2026-12-31T00:00:00.000'),{date:'2027-01-01T00:00:00.000Z',time:'01:00'});
});
test('RA listingDate fallback and ambiguous DST times never fabricate midnight or an ambiguous hour', () => {
  assert.deepEqual(raSchedule(null,'2026-12-27T00:00:00.000'),{date:'2026-12-27'});
  assert.deepEqual(raSchedule('','2026-12-27'),{date:'2026-12-27'});
  assert.deepEqual(raSchedule(null,'invalid'),{date:''});
  assert.deepEqual(raSchedule('2026-10-25T02:30:00.000',null),{date:'2026-10-25'});
  assert.deepEqual(raSchedule('2026-03-29T02:30:00.000',null),{date:'2026-03-29'});
});
