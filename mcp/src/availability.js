import { CAL_EVENTS, CAL_URL, CAL_USERNAME } from '../../src/lib/site-actions.mjs';

const options = CAL_EVENTS.map(slug => ({ slug, url: `${CAL_URL}/${slug}` }));
const links = {
  booking_page: CAL_URL,
  options,
  note: 'No time has been reserved. Choose and confirm a time on Cal.com.',
};

const shiftDate = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);

export async function bookMeeting(args = {}) {
  if (!Object.keys(args).length) return links;
  const { event, time_zone = 'UTC', days = 7 } = args;
  const option = options.find(o => o.slug === event);
  if (!option) throw new Error('Choose an event from ' + CAL_EVENTS.join(', ') + '.');
  if (!Number.isInteger(days) || days < 1 || days > 7) throw new Error('Request 1 to 7 days.');

  let today;
  try {
    const date = new Intl.DateTimeFormat('en', {
      timeZone: time_zone, year: 'numeric', month: '2-digit', day: '2-digit',
    });
    const parts = Object.fromEntries(date.formatToParts(Date.now()).map(({ type, value }) => [type, value]));
    today = `${parts.year}-${parts.month}-${parts.day}`;
  } catch {
    throw new Error('Use an IANA time_zone such as America/Los_Angeles or UTC.');
  }
  const start = args.start ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(Date.parse(start)) ||
      shiftDate(start, 0) !== start || start < today) {
    throw new Error('Use today or a future date in YYYY-MM-DD format.');
  }
  const end = shiftDate(start, days - 1);
  const result = { ...links, event, url: option.url, time_zone, start, end };
  // Cal.com interprets date-only bounds in UTC but groups results by local
  // date. Request a margin on both sides to cover offsets and DST changes.
  const query = new URLSearchParams({
    username: CAL_USERNAME, eventTypeSlug: event, timeZone: time_zone,
    start: shiftDate(start, -1), end: shiftDate(end, 1),
  });
  try {
    const response = await fetch('https://api.cal.com/v2/slots?' + query, {
      headers: { 'cal-api-version': '2024-09-04' },
      signal: AbortSignal.timeout(5000), redirect: 'manual',
    });
    if (!response.ok) throw new Error('Slots unavailable');
    const { status, data } = await response.json();
    if (status !== 'success' || !data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid slot response');
    }
    const starts = Object.keys(data).sort()
      .filter(date => date >= start && date <= end)
      .flatMap(date => data[date].map(slot => slot.start));
    if (starts.some(time => typeof time !== 'string' || !Number.isFinite(Date.parse(time)))) {
      throw new Error('Invalid slot date');
    }
    return { ...result, available_starts: starts.filter(time => Date.parse(time) > Date.now()) };
  } catch {
    return { ...result, available_starts: null, note: 'Live availability unavailable. Check times and book directly on Cal.com.' };
  }
}
