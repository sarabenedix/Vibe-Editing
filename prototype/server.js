// PartyGram: single-host prototype.
// Storage is Postgres (Supabase-compatible). Uses the pg driver and Node's built-in http module.
// Features: events, private per-guest links, RSVP with headcount, optional potluck
// sign-up, add-to-calendar (.ics), and a host page with per-guest text links.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- database ----------

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://postgres:test@localhost/potluck',
  // Hosted databases such as Supabase require SSL. Set DATABASE_SSL=true there.
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
  max: 10,
});

async function initDb() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
}

function newSecret(bytes = 18) {
  return crypto.randomBytes(bytes).toString('base64url');
}

// Loads one event with its guests and claims, in the shape the handlers use.
async function loadEvent(db, eventId) {
  const e = (await db.query('select * from events where id = $1', [eventId])).rows[0];
  if (!e) return null;
  const guests = (await db.query(
    'select * from guests where event_id = $1 order by created_at, id', [eventId])).rows;
  const claims = (await db.query(
    'select * from claims where event_id = $1 order by created_at, id', [eventId])).rows;
  const gifts = (await db.query(
    'select * from gifts where event_id = $1 order by created_at, id', [eventId])).rows;
  return {
    id: e.id,
    hostKey: e.host_key,
    title: e.title,
    hostName: e.host_name,
    startsAt: e.starts_at,
    location: e.location,
    message: e.message,
    potluck: e.potluck,
    categories: e.categories,
    allowFreeText: e.allow_free_text,
    maxPerCategory: e.max_per_category,
    partyType: e.party_type,
    holiday: e.holiday,
    secretSantaEnabled: e.secret_santa_enabled,
    registryEnabled: e.registry_enabled,
    registryUrl: e.registry_url,
    thankYouEnabled: e.thank_you_enabled,
    gifts: gifts.map((g) => ({ id: g.id, name: g.name, url: g.url, claimedBy: g.claimed_by })),
    guests: guests.map((g) => ({
      id: g.id, token: g.token, name: g.name, phone: g.phone, rsvp: g.rsvp, headcount: g.headcount,
      santaRecipientId: g.santa_recipient_id,
    })),
    claims: claims.map((c) => ({
      id: c.id, guestId: c.guest_id, guestName: '', item: c.item, note: c.note, quantity: c.quantity,
    })),
  };
}

// Fill in guest names on claims (kept separate so claims stay simple to query).
function attachGuestNames(event) {
  const names = new Map(event.guests.map((g) => [g.id, g.name]));
  for (const c of event.claims) c.guestName = names.get(c.guestId) || '';
  return event;
}

async function findEventByHostKey(hostKey) {
  const row = (await pool.query('select id from events where host_key = $1', [hostKey])).rows[0];
  if (!row) return null;
  return attachGuestNames(await loadEvent(pool, row.id));
}

async function findGuestByToken(token) {
  const row = (await pool.query(
    'select event_id from guests where token = $1', [token])).rows[0];
  if (!row) return null;
  const event = attachGuestNames(await loadEvent(pool, row.event_id));
  const guest = event.guests.find((g) => g.token === token);
  return guest ? { event, guest } : null;
}

// ---------- helpers ----------

const VALID_RSVP = ['yes', 'maybe', 'no'];

// Party types only choose the template. Every option (RSVP, potluck sign-up,
// gift registry, thank-you notes) is available for every type. A type's
// categories are only a starting suggestion for potluck sign-up.
const PARTY_TYPES = {
  potluck: { label: 'Potluck', categories: ['Appetizer', 'Main dish', 'Side', 'Dessert', 'Drinks'] },
  barbecue: { label: 'Barbecue', categories: ['Meat', 'Sides', 'Salads', 'Dessert', 'Drinks'] },
  wedding: { label: 'Wedding', categories: [] },
  birthday: { label: 'Birthday', categories: [] },
  baby_shower: { label: 'Baby shower', categories: [] },
  bridal_shower: { label: 'Bridal shower', categories: [] },
  other: { label: 'Other party', categories: [] },
  holiday: { label: 'Holiday', categories: [] },
};

// Holiday templates, used when the party type is "holiday".
const HOLIDAYS = {
  thanksgiving: { label: 'Thanksgiving', categories: ['Turkey and mains', 'Sides', 'Pies and desserts', 'Drinks'] },
  christmas_hanukkah: { label: 'Christmas or Hanukkah', categories: [] },
  july_4th: { label: 'July 4th', categories: ['Grilled meats', 'Salads', 'Desserts', 'Drinks'] },
  new_years_eve: { label: "New Year's Eve", categories: [] },
  halloween: { label: 'Halloween', categories: [] },
  easter: { label: 'Easter', categories: [] },
  valentines: { label: "Valentine's Day", categories: [] },
  other_holiday: { label: 'Other holiday', categories: [] },
};
const MAX_GIFTS = 100;

function cleanUrl(value) {
  const v = cleanString(value, 300);
  return /^https?:\/\//i.test(v) ? v : '';
}

function clampHeadcount(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(n, 20));
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  res.end(JSON.stringify(body));
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) {
        reject(new Error('Request too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function cleanString(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

// Guests see the event, their own RSVP, and the potluck list.
// They never see other guests' phone numbers.
function publicEventView(event) {
  return {
    title: event.title,
    hostName: event.hostName,
    startsAt: event.startsAt,
    location: event.location,
    message: event.message,
    potluck: event.potluck,
    categories: event.categories,
    allowFreeText: event.allowFreeText,
    maxPerCategory: event.maxPerCategory,
    partyType: event.partyType,
    holiday: event.holiday,
    secretSantaEnabled: event.secretSantaEnabled,
    registryEnabled: event.registryEnabled,
    registryUrl: event.registryUrl,
  };
}

function eventToIcs(event, guest) {
  const start = new Date(event.startsAt);
  if (isNaN(start)) return null;
  const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const status = guest.rsvp === 'maybe' ? 'TENTATIVE' : 'CONFIRMED';
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PartyGram//Prototype//EN',
    'BEGIN:VEVENT',
    `UID:${event.id}-${guest.id}@partygram-prototype`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${esc(event.title)}`,
    `LOCATION:${esc(event.location || '')}`,
    `DESCRIPTION:${esc(event.message || '')}`,
    `STATUS:${status}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

// ---------- API routes ----------

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const method = req.method;

  // POST /api/events  -> host creates an event
  if (method === 'POST' && url.pathname === '/api/events') {
    const body = await readBody(req);
    const title = cleanString(body.title, 120);
    if (!title) return sendError(res, 400, 'Title is required.');
    const partyType = Object.prototype.hasOwnProperty.call(PARTY_TYPES, body.partyType)
      ? body.partyType : 'other';
    const typeInfo = PARTY_TYPES[partyType];
    const holiday = partyType === 'holiday' && Object.prototype.hasOwnProperty.call(HOLIDAYS, body.holiday)
      ? body.holiday : (partyType === 'holiday' ? 'other_holiday' : '');
    const holidayInfo = HOLIDAYS[holiday];
    const potluck = body.potluck === true;
    let categories = Array.isArray(body.categories)
      ? body.categories.map((c) => cleanString(c, 60)).filter(Boolean).slice(0, 20)
      : [];
    if (potluck && categories.length === 0) categories = holidayInfo ? holidayInfo.categories : typeInfo.categories;
    const id = newSecret(9);
    const hostKey = newSecret(24);
    await pool.query(
      `insert into events (id, host_key, title, host_name, starts_at, location, message,
                           potluck, categories, allow_free_text, max_per_category,
                           party_type, registry_enabled, registry_url, thank_you_enabled,
                           holiday, secret_santa_enabled)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
        id,
        hostKey,
        title,
        cleanString(body.hostName, 80),
        cleanString(body.startsAt, 40),
        cleanString(body.location, 200),
        cleanString(body.message, 1000),
        potluck,
        categories,
        body.allowFreeText !== false,
        Math.max(1, Math.min(Number(body.maxPerCategory) || 3, 50)),
        partyType,
        body.registryEnabled === true,
        cleanUrl(body.registryUrl),
        body.thankYouEnabled === true,
        holiday,
        body.secretSanta === true,
      ]
    );
    return sendJson(res, 201, { hostKey });
  }

  // GET /api/host/:hostKey  -> host dashboard data (includes guest links)
  if (method === 'GET' && parts[1] === 'host' && parts.length === 3) {
    const event = await findEventByHostKey(parts[2]);
    if (!event) return sendError(res, 404, 'Event not found.');
    return sendJson(res, 200, {
      event: { ...publicEventView(event), hostKey: event.hostKey, thankYouEnabled: event.thankYouEnabled },
      guests: event.guests.map((g) => ({
        id: g.id,
        name: g.name,
        phone: g.phone,
        rsvp: g.rsvp,
        headcount: g.headcount ?? (g.rsvp === 'no' ? 0 : 1),
        link: `/i/${g.token}`,
      })),
      claims: event.claims.map((c) => ({
        guestName: c.guestName, item: c.item, note: c.note || '', quantity: c.quantity,
      })),
      secretSanta: {
        enabled: event.secretSantaEnabled,
        drawn: event.guests.some((g) => g.santaRecipientId),
        participants: event.guests.filter((g) => g.rsvp === 'yes' || g.rsvp === 'maybe').length,
      },
      // The host sees whether each gift is claimed, never who claimed it.
      gifts: event.gifts.map((g) => ({ id: g.id, name: g.name, url: g.url, claimed: !!g.claimedBy })),
    });
  }

  // POST /api/host/:hostKey/guests  -> host adds a guest
  if (method === 'POST' && parts[1] === 'host' && parts[3] === 'guests' && parts.length === 4) {
    const event = await findEventByHostKey(parts[2]);
    if (!event) return sendError(res, 404, 'Event not found.');
    const body = await readBody(req);
    const name = cleanString(body.name, 80);
    const phone = cleanString(body.phone, 30);
    if (!name) return sendError(res, 400, 'Guest name is required.');
    if (!phone) return sendError(res, 400, 'Guest phone number is required.');
    const token = newSecret(18);
    await pool.query(
      'insert into guests (id, event_id, token, name, phone) values ($1, $2, $3, $4, $5)',
      [newSecret(6), event.id, token, name, phone]
    );
    return sendJson(res, 201, { link: `/i/${token}` });
  }

  // GET /api/invite/:token  -> guest's view of the event
  if (method === 'GET' && parts[1] === 'invite' && parts.length === 3) {
    const found = await findGuestByToken(parts[2]);
    if (!found) return sendError(res, 404, 'This invitation link is not valid.');
    const { event, guest } = found;
    return sendJson(res, 200, {
      event: publicEventView(event),
      guest: { name: guest.name, rsvp: guest.rsvp, headcount: guest.headcount ?? 1 },
      secretSanta: {
        enabled: event.secretSantaEnabled,
        drawn: event.guests.some((g) => g.santaRecipientId),
        participating: guest.rsvp === 'yes' || guest.rsvp === 'maybe',
        // Only this guest's own match is shown: the name the host entered, never contact details.
        recipientName: (() => {
          if (!guest.santaRecipientId) return null;
          const match = event.guests.find((g) => g.id === guest.santaRecipientId);
          return match ? match.name : null;
        })(),
      },
      gifts: event.registryEnabled ? event.gifts.map((g) => ({
        id: g.id,
        name: g.name,
        url: g.url,
        claimed: !!g.claimedBy,
        mine: g.claimedBy === guest.id,
      })) : [],
      claims: event.potluck ? event.claims.map((c) => ({
        id: c.id,
        guestName: c.guestName,
        item: c.item,
        note: c.note || '',
        quantity: c.quantity,
        mine: c.guestId === guest.id,
      })) : [],
    });
  }

  // POST /api/invite/:token/rsvp
  if (method === 'POST' && parts[1] === 'invite' && parts[3] === 'rsvp' && parts.length === 4) {
    const found = await findGuestByToken(parts[2]);
    if (!found) return sendError(res, 404, 'This invitation link is not valid.');
    const body = await readBody(req);
    if (!VALID_RSVP.includes(body.status)) return sendError(res, 400, 'Choose yes, maybe, or no.');
    // Headcount is how many people this guest is bringing, including themselves.
    // A "no" always counts as zero.
    const headcount = body.status === 'no' ? 0 : clampHeadcount(body.headcount);
    await pool.query('update guests set rsvp = $1, headcount = $2 where id = $3',
      [body.status, headcount, found.guest.id]);
    return sendJson(res, 200, { rsvp: body.status, headcount });
  }

  // POST /api/invite/:token/claims  -> guest signs up for a potluck item
  if (method === 'POST' && parts[1] === 'invite' && parts[3] === 'claims' && parts.length === 4) {
    const found = await findGuestByToken(parts[2]);
    if (!found) return sendError(res, 404, 'This invitation link is not valid.');
    const { event, guest } = found;
    if (!event.potluck) return sendError(res, 400, 'This event does not have a potluck sign-up.');
    const body = await readBody(req);
    const item = cleanString(body.item, 80);
    if (!item) return sendError(res, 400, 'Please enter what you are bringing.');
    if (!event.allowFreeText && !event.categories.includes(item)) {
      return sendError(res, 400, 'Please choose one of the listed categories.');
    }
    const note = cleanString(body.note, 120);
    const quantity = Math.max(1, Math.min(Number(body.quantity) || 1, 99));
    const claimId = newSecret(6);

    // Lock the event row so two guests can't both take the last spot in a category.
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query('select id from events where id = $1 for update', [event.id]);
      const taken = (await client.query(
        'select count(*)::int as n from claims where event_id = $1 and item = $2',
        [event.id, item])).rows[0].n;
      if (event.categories.includes(item) && taken >= event.maxPerCategory) {
        await client.query('rollback');
        return sendError(res, 400, `${item} is full. Please choose another.`);
      }
      await client.query(
        'insert into claims (id, event_id, guest_id, item, note, quantity) values ($1, $2, $3, $4, $5, $6)',
        [claimId, event.id, guest.id, item, note, quantity]);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    return sendJson(res, 201, { id: claimId });
  }

  // DELETE /api/invite/:token/claims/:claimId  -> guest removes their own claim
  if (method === 'DELETE' && parts[1] === 'invite' && parts[3] === 'claims' && parts.length === 5) {
    const found = await findGuestByToken(parts[2]);
    if (!found) return sendError(res, 404, 'This invitation link is not valid.');
    const removed = await pool.query(
      'delete from claims where id = $1 and guest_id = $2 returning id',
      [parts[4], found.guest.id]);
    if (removed.rowCount === 0) return sendError(res, 404, 'Claim not found.');
    return sendJson(res, 200, { ok: true });
  }

  // POST /api/host/:hostKey/secret-santa/draw  -> host draws names, once
  if (method === 'POST' && parts[1] === 'host' && parts[3] === 'secret-santa' && parts[4] === 'draw' && parts.length === 5) {
    const event = await findEventByHostKey(parts[2]);
    if (!event) return sendError(res, 404, 'Event not found.');
    if (!event.secretSantaEnabled) return sendError(res, 400, 'This event does not have Secret Santa.');
    const client = await pool.connect();
    try {
      await client.query('begin');
      // Lock the event so the draw can't run twice at once.
      await client.query('select id from events where id = $1 for update', [event.id]);
      const existing = (await client.query(
        'select count(*)::int as n from guests where event_id = $1 and santa_recipient_id is not null',
        [event.id])).rows[0].n;
      if (existing > 0) {
        await client.query('rollback');
        return sendError(res, 409, 'Names have already been drawn.');
      }
      const people = (await client.query(
        "select id from guests where event_id = $1 and rsvp in ('yes', 'maybe')", [event.id])).rows.map((r) => r.id);
      if (people.length < 3) {
        await client.query('rollback');
        return sendError(res, 400, 'At least three guests need to RSVP yes or maybe to draw names.');
      }
      // Shuffle, then give each person the next one in the order. That makes a single loop,
      // so nobody gets themselves and everybody gives and receives exactly one gift.
      for (let i = people.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [people[i], people[j]] = [people[j], people[i]];
      }
      for (let i = 0; i < people.length; i++) {
        await client.query('update guests set santa_recipient_id = $1 where id = $2',
          [people[(i + 1) % people.length], people[i]]);
      }
      await client.query('commit');
      return sendJson(res, 200, { drawn: true, participants: people.length });
    } catch (err) {
      await client.query('rollback').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // POST /api/host/:hostKey/gifts  -> host adds a gift to the registry
  if (method === 'POST' && parts[1] === 'host' && parts[3] === 'gifts' && parts.length === 4) {
    const event = await findEventByHostKey(parts[2]);
    if (!event) return sendError(res, 404, 'Event not found.');
    if (!event.registryEnabled) return sendError(res, 400, 'This event does not have a gift registry.');
    if (event.gifts.length >= MAX_GIFTS) return sendError(res, 400, 'The registry is full.');
    const body = await readBody(req);
    const name = cleanString(body.name, 120);
    if (!name) return sendError(res, 400, 'Gift name is required.');
    const gift = { id: newSecret(6), name, url: cleanUrl(body.url) };
    await pool.query('insert into gifts (id, event_id, name, url) values ($1, $2, $3, $4)',
      [gift.id, event.id, gift.name, gift.url]);
    return sendJson(res, 201, { id: gift.id });
  }

  // POST /api/invite/:token/gifts/:giftId/claim  -> guest claims a gift
  // DELETE /api/invite/:token/gifts/:giftId/claim  -> guest releases their own claim
  if (parts[1] === 'invite' && parts[3] === 'gifts' && parts[5] === 'claim' && parts.length === 6) {
    const found = await findGuestByToken(parts[2]);
    if (!found) return sendError(res, 404, 'This invitation link is not valid.');
    const { event, guest } = found;
    if (!event.registryEnabled) return sendError(res, 400, 'This event does not have a gift registry.');
    const giftId = parts[4];
    if (method === 'POST') {
      // Only one guest can win this update, so two guests can't claim the same gift.
      const won = await pool.query(
        'update gifts set claimed_by = $1 where id = $2 and event_id = $3 and claimed_by is null returning id',
        [guest.id, giftId, event.id]);
      if (won.rowCount === 1) return sendJson(res, 201, { claimed: true });
      const gift = event.gifts.find((g) => g.id === giftId);
      if (!gift) return sendError(res, 404, 'Gift not found.');
      if (gift.claimedBy === guest.id) return sendJson(res, 200, { claimed: true });
      return sendError(res, 409, 'Someone already claimed this gift.');
    }
    if (method === 'DELETE') {
      const released = await pool.query(
        'update gifts set claimed_by = null where id = $1 and event_id = $2 and claimed_by = $3 returning id',
        [giftId, event.id, guest.id]);
      if (released.rowCount === 0) return sendError(res, 404, 'Gift not found.');
      return sendJson(res, 200, { claimed: false });
    }
  }

  // GET /api/invite/:token/calendar.ics
  if (method === 'GET' && parts[1] === 'invite' && parts[3] === 'calendar.ics') {
    const found = await findGuestByToken(parts[2]);
    if (!found) return sendError(res, 404, 'This invitation link is not valid.');
    const ics = eventToIcs(found.event, found.guest);
    if (!ics) return sendError(res, 400, 'The event date is not valid.');
    res.writeHead(200, {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="invitation.ics"',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    });
    return res.end(ics);
  }

  return sendError(res, 404, 'Not found.');
}

// ---------- static pages ----------

const PAGES = {
  '/': 'host.html',
  '/host': 'host.html',
  '/host.html': 'host.html',
  '/guest.html': 'guest.html',
};

function serveFile(res, filename, contentType) {
  fs.readFile(path.join(PUBLIC_DIR, filename), (err, content) => {
    if (err) return sendError(res, 404, 'Not found.');
    res.writeHead(200, {
      'Content-Type': contentType,
      'X-Robots-Tag': 'noindex, nofollow',
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url);
    }

    // Guest invitation pages: /i/<token> show the same guest page.
    if (url.pathname.startsWith('/i/')) {
      return serveFile(res, 'guest.html', 'text/html; charset=utf-8');
    }

    // Host pages: /host/<hostKey> show the host dashboard.
    if (url.pathname.startsWith('/host/')) {
      return serveFile(res, 'host.html', 'text/html; charset=utf-8');
    }

    if (PAGES[url.pathname]) {
      return serveFile(res, PAGES[url.pathname], 'text/html; charset=utf-8');
    }

    // Home-screen (installable) files.
    if (url.pathname === '/manifest.webmanifest') {
      return serveFile(res, 'manifest.webmanifest', 'application/manifest+json; charset=utf-8');
    }
    if (url.pathname === '/sw.js') {
      return serveFile(res, 'sw.js', 'text/javascript; charset=utf-8');
    }
    const icon = url.pathname.match(/^\/icons\/(icon-(?:180|192|512)\.png|icon\.svg)$/);
    if (icon) {
      const type = icon[1].endsWith('.svg') ? 'image/svg+xml' : 'image/png';
      return serveFile(res, path.join('icons', icon[1]), type);
    }

    return sendError(res, 404, 'Not found.');
  } catch (err) {
    const status = err.message === 'Invalid JSON' || err.message === 'Request too large' ? 400 : 500;
    if (status === 500) console.error(err);
    return sendError(res, status, status === 500 ? 'Something went wrong.' : err.message);
  }
});

if (require.main === module) {
  initDb()
    .then(() => {
      server.listen(PORT, () => {
        console.log(`PartyGram prototype running at http://localhost:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Could not connect to the database. Check DATABASE_URL.', err.message);
      process.exit(1);
    });
}

module.exports = { server, pool, initDb, eventToIcs };
