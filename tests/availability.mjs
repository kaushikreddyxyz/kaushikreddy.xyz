import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookMeeting } from '../mcp/src/availability.js';
import { CAL_URL, CAL_USERNAME } from '../src/lib/site-actions.mjs';

test('links need no network access, and invalid slot requests stay local', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected request'));
  const links = await bookMeeting();
  assert.equal(links.booking_page, CAL_URL);
  assert.deepEqual(links.options.map(o => o.slug), ['15min', '30min']);
  for (const args of [{ event: 'other' }, { start: '2030-01-01' }, { event: '15min', days: 8 },
    { event: '30min', time_zone: 'nowhere' }, { event: '30min', start: '2030-02-30' }]) {
    await assert.rejects(bookMeeting(args));
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('read only public slots in the requested local dates, including the DST transition', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2030-03-10T04:30:00Z'));
  const slot = '2030-03-10T19:30:00-07:00';
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    status: 'success',
    data: {
      '2030-03-08': [{ start: '2030-03-08T13:00:00-08:00' }],
      '2030-03-10': [{ start: slot, bookingUid: 'ignore', attendeesCount: 3 }],
      '2030-03-11': [{ start: '2030-03-11T11:00:00-07:00' }],
    },
  }));
  const result = await bookMeeting({ event: '30min', days: 2, time_zone: 'America/Los_Angeles' });
  assert.equal(result.start, '2030-03-09');
  assert.equal(result.end, '2030-03-10');
  assert.equal(result.url, CAL_URL + '/30min');
  assert.deepEqual(result.available_starts, [slot]);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  const req = new Request(url, init);
  assert.equal(req.method, 'GET');
  assert.equal(req.headers.has('authorization'), false);
  assert.equal(req.headers.get('cal-api-version'), '2024-09-04');
  assert.equal(url.split('?')[0], 'https://api.cal.com/v2/slots');
  assert.deepEqual(Object.fromEntries(new URL(url).searchParams), {
    username: CAL_USERNAME, eventTypeSlug: '30min', timeZone: result.time_zone,
    start: '2030-03-08', end: '2030-03-11',
  });
});

test('distinguish an empty schedule from a provider outage and preserve the booking link', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'success', data: {} }));
  const args = { event: '15min' };
  assert.deepEqual((await bookMeeting(args)).available_starts, []);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 429 }));
  const unavailable = await bookMeeting(args);
  assert.equal(unavailable.available_starts, null);
  assert.equal(unavailable.url, CAL_URL + '/15min');
});
