// Single-host prototype for the potluck invitation platform.
// No external packages: Node's built-in http module and a JSON file for storage.
// Features covered: events, private per-guest links, RSVP, optional potluck
// sign-up, add-to-calendar (.ics), and a host page with per-guest text links.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- storage ----------

function loadData() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return { events: [] };
    throw err;
  }
}

let data = loadData();

function saveData() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

function newSecret(bytes = 18) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function findEventByHostKey(hostKey) {
  return data.events.find((e) => e.hostKey === hostKey) || null;
}

function findGuestByToken(token) {
  for (const event of data.events) {
    const guest = event.guests.find((g) => g.token === token);
    if (guest) return { event, guest };
  }
  return null;
}

// ---------- helpers ----------

const VALID_RSVP = ['yes', 'maybe', 'no'];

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
    'PRODID:-//Potluck Invitations//Prototype//EN',
    'BEGIN:VEVENT',
    `UID:${event.id}-${guest.id}@potluck-prototype`,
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
    const categories = Array.isArray(body.categories)
      ? body.categories.map((c) => cleanString(c, 60)).filter(Boolean).slice(0, 20)
      : [];
    const event = {
      id: newSecret(9),
      hostKey: newSecret(24),
      title,
      hostName: cleanString(body.hostName, 80),
      startsAt: cleanString(body.startsAt, 40),
      location: cleanString(body.location, 200),
      message: cleanString(body.message, 1000),
      potluck: body.potluck === true,
      categories,
      allowFreeText: body.allowFreeText !== false,
      maxPerCategory: Math.max(1, Math.min(Number(body.maxPerCategory) || 3, 50)),
      createdAt: new Date().toISOString(),
      guests: [],
      claims: [],
    };
    data.events.push(event);
    saveData();
    return sendJson(res, 201, { hostKey: event.hostKey });
  }

  // GET /api/host/:hostKey  -> host dashboard data (includes guest links)
  if (method === 'GET' && parts[1] === 'host' && parts.length === 3) {
    const event = findEventByHostKey(parts[2]);
    if (!event) return sendError(res, 404, 'Event not found.');
    return sendJson(res, 200, {
      event: { ...publicEventView(event), hostKey: event.hostKey },
      guests: event.guests.map((g) => ({
        id: g.id,
        name: g.name,
        phone: g.phone,
        rsvp: g.rsvp,
        headcount: g.headcount ?? (g.rsvp === 'no' ? 0 : 1),
        link: `/i/${g.token}`,
      })),
      claims: event.claims.map((c) => ({ guestName: c.guestName, item: c.item, note: c.note || '', quantity: c.quantity })),
    });
  }

  // POST /api/host/:hostKey/guests  -> host adds a guest
  if (method === 'POST' && parts[1] === 'host' && parts[3] === 'guests' && parts.length === 4) {
    const event = findEventByHostKey(parts[2]);
    if (!event) return sendError(res, 404, 'Event not found.');
    const body = await readBody(req);
    const name = cleanString(body.name, 80);
    const phone = cleanString(body.phone, 30);
    if (!name) return sendError(res, 400, 'Guest name is required.');
    if (!phone) return sendError(res, 400, 'Guest phone number is required.');
    const guest = {
      id: newSecret(6),
      token: newSecret(18),
      name,
      phone,
      rsvp: null,
    };
    event.guests.push(guest);
    saveData();
    return sendJson(res, 201, { link: `/i/${guest.token}` });
  }

  // GET /api/invite/:token  -> guest's view of the event
  if (method === 'GET' && parts[1] === 'invite' && parts.length === 3) {
    const found = findGuestByToken(parts[2]);
    if (!found) return sendError(res, 404, 'This invitation link is not valid.');
    const { event, guest } = found;
    return sendJson(res, 200, {
      event: publicEventView(event),
      guest: { name: guest.name, rsvp: guest.rsvp, headcount: guest.headcount ?? 1 },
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
    const found = findGuestByToken(parts[2]);
    if (!found) return sendError(res, 404, 'This invitation link is not valid.');
    const body = await readBody(req);
    if (!VALID_RSVP.includes(body.status)) return sendError(res, 400, 'Choose yes, maybe, or no.');
    found.guest.rsvp = body.status;
    // Headcount is how many people this guest is bringing, including themselves.
    // A "no" always counts as zero.
    found.guest.headcount = body.status === 'no' ? 0 : clampHeadcount(body.headcount);
    saveData();
    return sendJson(res, 200, { rsvp: found.guest.rsvp, headcount: found.guest.headcount });
  }

  // POST /api/invite/:token/claims  -> guest signs up for a potluck item
  if (method === 'POST' && parts[1] === 'invite' && parts[3] === 'claims' && parts.length === 4) {
    const found = findGuestByToken(parts[2]);
    if (!found) return sendError(res, 404, 'This invitation link is not valid.');
    const { event, guest } = found;
    if (!event.potluck) return sendError(res, 400, 'This event does not have a potluck sign-up.');
    const body = await readBody(req);
    const item = cleanString(body.item, 80);
    if (!item) return sendError(res, 400, 'Please enter what you are bringing.');
    if (!event.allowFreeText && !event.categories.includes(item)) {
      return sendError(res, 400, 'Please choose one of the listed categories.');
    }
    const claimsInCategory = event.claims.filter((c) => c.item === item).length;
    if (event.categories.includes(item) && claimsInCategory >= event.maxPerCategory) {
      return sendError(res, 400, `${item} is full. Please choose another.`);
    }
    const claim = {
      id: newSecret(6),
      guestId: guest.id,
      guestName: guest.name,
      item,
      note: cleanString(body.note, 120),
      quantity: Math.max(1, Math.min(Number(body.quantity) || 1, 99)),
    };
    event.claims.push(claim);
    saveData();
    return sendJson(res, 201, { id: claim.id });
  }

  // DELETE /api/invite/:token/claims/:claimId  -> guest removes their own claim
  if (method === 'DELETE' && parts[1] === 'invite' && parts[3] === 'claims' && parts.length === 5) {
    const found = findGuestByToken(parts[2]);
    if (!found) return sendError(res, 404, 'This invitation link is not valid.');
    const { event, guest } = found;
    const index = event.claims.findIndex((c) => c.id === parts[4] && c.guestId === guest.id);
    if (index === -1) return sendError(res, 404, 'Claim not found.');
    event.claims.splice(index, 1);
    saveData();
    return sendJson(res, 200, { ok: true });
  }

  // GET /api/invite/:token/calendar.ics
  if (method === 'GET' && parts[1] === 'invite' && parts[3] === 'calendar.ics') {
    const found = findGuestByToken(parts[2]);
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

    return sendError(res, 404, 'Not found.');
  } catch (err) {
    const status = err.message === 'Invalid JSON' || err.message === 'Request too large' ? 400 : 500;
    if (status === 500) console.error(err);
    return sendError(res, status, status === 500 ? 'Something went wrong.' : err.message);
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Potluck prototype running at http://localhost:${PORT}`);
  });
}

module.exports = { server, eventToIcs };
