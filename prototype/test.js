// Run with: node prototype/test.js
// Starts the server on a random port with a throwaway data file and checks the main flows.

const assert = require('assert');

// Use a test database. It is emptied at the start of every run.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
  || 'postgres://postgres:test@localhost/potluck_test';

const { server, pool, initDb, eventToIcs } = require('./server.js');

let base;

async function call(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* not JSON (e.g. .ics) */ }
  return { status: res.status, json, text, headers: res.headers };
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (err) {
    results.push(['FAIL', name, err.message]);
  }
}

(async () => {
  await pool.query('drop table if exists claims, guests, events');
  await initDb();
  await new Promise((resolve) => server.listen(0, resolve));

  base = `http://localhost:${server.address().port}`;

  let hostKey;
  let yesGuest;
  let maybeGuest;
  let otherGuest;
  let claimId;

  await test('create event requires a title', async () => {
    const r = await call('POST', '/api/events', { title: '' });
    assert.strictEqual(r.status, 400);
  });

  await test('create potluck event with categories', async () => {
    const r = await call('POST', '/api/events', {
      title: 'Spring Potluck',
      hostName: 'Maria',
      startsAt: '2030-05-10T18:00:00.000Z',
      location: '123 Oak St',
      message: 'Bring a dish!',
      potluck: true,
      categories: ['Appetizer', 'Dessert'],
      allowFreeText: false,
      maxPerCategory: 1,
    });
    assert.strictEqual(r.status, 201);
    hostKey = r.json.hostKey;
    assert.ok(hostKey && hostKey.length > 20);
  });

  await test('host dashboard requires the correct host key', async () => {
    const bad = await call('GET', '/api/host/not-a-real-key');
    assert.strictEqual(bad.status, 404);
    const good = await call('GET', `/api/host/${hostKey}`);
    assert.strictEqual(good.status, 200);
    assert.strictEqual(good.json.event.title, 'Spring Potluck');
  });

  await test('host adds guests and gets private links', async () => {
    const a = await call('POST', `/api/host/${hostKey}/guests`, { name: 'Sam', phone: '555-0101' });
    const b = await call('POST', `/api/host/${hostKey}/guests`, { name: 'Lee', phone: '555-0102' });
    const c = await call('POST', `/api/host/${hostKey}/guests`, { name: 'Dana', phone: '555-0103' });
    assert.strictEqual(a.status, 201);
    assert.ok(a.json.link.startsWith('/i/'));
    yesGuest = a.json.link;
    maybeGuest = b.json.link;
    otherGuest = c.json.link;
    assert.notStrictEqual(yesGuest, maybeGuest);
  });

  await test('invalid guest link returns 404', async () => {
    const r = await call('GET', '/api/invite/doesnotexist');
    assert.strictEqual(r.status, 404);
  });

  await test('guest view shows event but not other guests phone numbers', async () => {
    const token = yesGuest.replace('/i/', '');
    const r = await call('GET', `/api/invite/${token}`);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.event.title, 'Spring Potluck');
    assert.strictEqual(r.json.guest.name, 'Sam');
    const text = r.text;
    assert.ok(!text.includes('555-0102'), 'guest view leaked another guest phone number');
    assert.ok(!text.includes('hostKey'), 'guest view leaked the host key');
  });

  await test('RSVP yes, then maybe, rejects invalid values', async () => {
    const token = yesGuest.replace('/i/', '');
    const bad = await call('POST', `/api/invite/${token}/rsvp`, { status: 'sure' });
    assert.strictEqual(bad.status, 400);
    const yes = await call('POST', `/api/invite/${token}/rsvp`, { status: 'yes' });
    assert.strictEqual(yes.json.rsvp, 'yes');
    const mtoken = maybeGuest.replace('/i/', '');
    const maybe = await call('POST', `/api/invite/${mtoken}/rsvp`, { status: 'maybe' });
    assert.strictEqual(maybe.json.rsvp, 'maybe');
  });

  await test('headcount: guest sets party size, saved and shown to host', async () => {
    const token = yesGuest.replace('/i/', '');
    const r = await call('POST', `/api/invite/${token}/rsvp`, { status: 'yes', headcount: 3 });
    assert.strictEqual(r.json.headcount, 3);
    const view = await call('GET', `/api/invite/${token}`);
    assert.strictEqual(view.json.guest.headcount, 3);
    const host = await call('GET', `/api/host/${hostKey}`);
    assert.strictEqual(host.json.guests.find((g) => g.name === 'Sam').headcount, 3);
  });

  await test('headcount: clamped between 1 and 20, and defaults to 1', async () => {
    const token = maybeGuest.replace('/i/', '');
    const high = await call('POST', `/api/invite/${token}/rsvp`, { status: 'maybe', headcount: 500 });
    assert.strictEqual(high.json.headcount, 20);
    const low = await call('POST', `/api/invite/${token}/rsvp`, { status: 'maybe', headcount: 0 });
    assert.strictEqual(low.json.headcount, 1);
    const missing = await call('POST', `/api/invite/${token}/rsvp`, { status: 'maybe' });
    assert.strictEqual(missing.json.headcount, 1);
  });

  await test('headcount: a "no" counts as zero', async () => {
    const token = otherGuest.replace('/i/', '');
    const r = await call('POST', `/api/invite/${token}/rsvp`, { status: 'no', headcount: 4 });
    assert.strictEqual(r.json.headcount, 0);
    await call('POST', `/api/invite/${token}/rsvp`, { status: 'yes', headcount: 2 });
  });

  await test('potluck: guest can claim a category', async () => {
    const token = yesGuest.replace('/i/', '');
    const r = await call('POST', `/api/invite/${token}/claims`, { item: 'Dessert', note: 'Chocolate chip cookies' });
    assert.strictEqual(r.status, 201);
    claimId = r.json.id;
  });

  await test('potluck: the description is saved and shown to other guests', async () => {
    const token = otherGuest.replace('/i/', '');
    const r = await call('GET', `/api/invite/${token}`);
    assert.strictEqual(r.json.claims[0].note, 'Chocolate chip cookies');
    const host = await call('GET', `/api/host/${hostKey}`);
    assert.strictEqual(host.json.claims[0].note, 'Chocolate chip cookies');
  });

  await test('potluck: description is trimmed and limited to 120 characters', async () => {
    const token = otherGuest.replace('/i/', '');
    const long = 'x'.repeat(300);
    const r = await call('POST', `/api/invite/${token}/claims`, { item: 'Appetizer', note: '  ' + long + '  ' });
    assert.strictEqual(r.status, 201);
    const view = await call('GET', `/api/invite/${token}`);
    const saved = view.json.claims.find((c) => c.item === 'Appetizer');
    assert.strictEqual(saved.note.length, 120);
    await call('DELETE', `/api/invite/${token}/claims/${saved.id}`);
  });

  await test('potluck: a full category is rejected', async () => {
    const token = maybeGuest.replace('/i/', '');
    const r = await call('POST', `/api/invite/${token}/claims`, { item: 'Dessert' });
    assert.strictEqual(r.status, 400);
  });

  await test('potluck: free text rejected when only categories are allowed', async () => {
    const token = maybeGuest.replace('/i/', '');
    const r = await call('POST', `/api/invite/${token}/claims`, { item: 'Lasagna' });
    assert.strictEqual(r.status, 400);
  });

  await test('potluck: other guests see claims, marked as not theirs', async () => {
    const token = otherGuest.replace('/i/', '');
    const r = await call('GET', `/api/invite/${token}`);
    assert.strictEqual(r.json.claims.length, 1);
    assert.strictEqual(r.json.claims[0].guestName, 'Sam');
    assert.strictEqual(r.json.claims[0].mine, false);
  });

  await test('potluck: a guest cannot remove someone else claim', async () => {
    const token = otherGuest.replace('/i/', '');
    const r = await call('DELETE', `/api/invite/${token}/claims/${claimId}`);
    assert.strictEqual(r.status, 404);
  });

  await test('potluck: owner can remove their own claim', async () => {
    const token = yesGuest.replace('/i/', '');
    const r = await call('DELETE', `/api/invite/${token}/claims/${claimId}`);
    assert.strictEqual(r.status, 200);
  });

  await test('calendar file downloads with correct status for yes and maybe', async () => {
    const yesToken = yesGuest.replace('/i/', '');
    const r = await call('GET', `/api/invite/${yesToken}/calendar.ics`);
    assert.strictEqual(r.status, 200);
    assert.ok(r.text.includes('BEGIN:VEVENT'));
    assert.ok(r.text.includes('STATUS:CONFIRMED'));
    const mToken = maybeGuest.replace('/i/', '');
    const m = await call('GET', `/api/invite/${mToken}/calendar.ics`);
    assert.ok(m.text.includes('STATUS:TENTATIVE'));
  });

  await test('calendar escapes commas and semicolons in the location', async () => {
    const ics = eventToIcs(
      { id: 'e1', title: 'A, B; C', startsAt: '2030-05-10T18:00:00.000Z', location: 'Oak, St; #4', message: '' },
      { id: 'g1', rsvp: 'yes' }
    );
    assert.ok(ics.includes('SUMMARY:A\\, B\\; C'));
    assert.ok(ics.includes('LOCATION:Oak\\, St\\; #4'));
  });

  await test('home-screen manifest is served and valid', async () => {
    const r = await fetch(`${base}/manifest.webmanifest`);
    assert.strictEqual(r.status, 200);
    assert.ok(r.headers.get('content-type').startsWith('application/manifest+json'));
    const manifest = await r.json();
    assert.strictEqual(manifest.display, 'standalone');
    assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
  });

  await test('service worker is served and never caches the API', async () => {
    const r = await fetch(`${base}/sw.js`);
    assert.strictEqual(r.status, 200);
    const text = await r.text();
    assert.ok(text.includes("startsWith('/api/')"), 'service worker must skip API requests');
  });

  await test('home-screen icons are served as images', async () => {
    for (const name of ['icon-180.png', 'icon-192.png', 'icon-512.png']) {
      const r = await fetch(`${base}/icons/${name}`);
      assert.strictEqual(r.status, 200, name);
      assert.strictEqual(r.headers.get('content-type'), 'image/png');
    }
    const missing = await fetch(`${base}/icons/../schema.sql`);
    assert.notStrictEqual(missing.status, 200);
  });

  await test('guest and host pages link to the manifest and icons', async () => {
    for (const url of [`/i/${yesGuest.replace('/i/', '')}`, `/host/${hostKey}`]) {
      const html = await (await fetch(base + url)).text();
      assert.ok(html.includes('rel="manifest"'), url);
      assert.ok(html.includes('apple-touch-icon'), url);
    }
  });

  await test('pages are marked noindex', async () => {
    const r = await fetch(`${base}/host`);
    assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  });

  await test('host page and guest page both load', async () => {
    const host = await fetch(`${base}/host/${hostKey}`);
    assert.strictEqual(host.status, 200);
    const guest = await fetch(base + yesGuest);
    assert.strictEqual(guest.status, 200);
  });

  await test('data is stored in the database', async () => {
    const rows = (await pool.query('select count(*)::int as n from guests')).rows[0].n;
    assert.strictEqual(rows, 3);
  });

  await test('claim limit holds when many guests sign up at once', async () => {
    // Create a fresh event with a limit of 2, and 6 guests who all try to take the same dish.
    const created = await call('POST', '/api/events', {
      title: 'Race test', startsAt: '2030-05-10T18:00:00.000Z', potluck: true,
      categories: ['Dessert'], allowFreeText: false, maxPerCategory: 2,
    });
    const key = created.json.hostKey;
    const tokens = [];
    for (let i = 0; i < 6; i++) {
      const g = await call('POST', `/api/host/${key}/guests`, { name: 'G' + i, phone: '555-02' + i });
      tokens.push(g.json.link.replace('/i/', ''));
    }
    const attempts = await Promise.all(tokens.map((t) =>
      call('POST', `/api/invite/${t}/claims`, { item: 'Dessert', note: 'Pie' })));
    const accepted = attempts.filter((r) => r.status === 201).length;
    assert.strictEqual(accepted, 2, `expected exactly 2 accepted, got ${accepted}`);
    const host = await call('GET', `/api/host/${key}`);
    assert.strictEqual(host.json.claims.length, 2);
  });

  server.close();
  let failed = 0;
  for (const [status, name, detail] of results) {
    console.log(`${status}  ${name}${detail ? `\n      ${detail}` : ''}`);
    if (status === 'FAIL') failed++;
  }
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
  await pool.end();
})();
