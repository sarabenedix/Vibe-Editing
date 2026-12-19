// Browser checks for the prototype pages, run in a headless browser at phone size.
//
//   node prototype/browser-test.js                      # starts a local server on the test database
//   BASE_URL=https://your-site.example node prototype/browser-test.js   # tests a deployed site
//
// Needs Playwright with Chromium. On this environment it is pre-installed;
// elsewhere run `npm i playwright` then `npx playwright install chromium`.

const fs = require('fs');
const path = require('path');
const assert = require('assert');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (err) {
  console.error('Playwright is not installed. See the comment at the top of this file.');
  process.exit(1);
}

async function startLocalServer() {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
    || 'postgres://postgres:test@localhost/potluck_test';
  const { server, pool, initDb } = require('./server.js');
  await initDb();
  await new Promise((resolve) => server.listen(0, resolve));
  return {
    base: `http://localhost:${server.address().port}`,
    close: async () => { server.close(); await pool.end(); },
  };
}

async function api(base, method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

async function run() {
  const local = process.env.BASE_URL ? null : await startLocalServer();
  const base = (process.env.BASE_URL || local.base).replace(/\/$/, '');
  const browser = await chromium.launch();
  const results = [];
  const pageErrors = [];

  async function check(name, fn) {
    try {
      await fn();
      results.push(['PASS', name]);
    } catch (err) {
      results.push(['FAIL', name, err.message]);
    }
  }

  // Set up one event with two guests and a potluck, through the API.
  const created = await api(base, 'POST', '/api/events', {
    title: 'Browser Check Potluck',
    partyType: 'potluck',
    hostName: 'Maria',
    startsAt: '2030-05-10T18:00:00.000Z',
    location: 'Oak St',
    message: 'Bring a dish!',
    potluck: true,
    categories: ['Appetizer', 'Dessert'],
    allowFreeText: true,
    maxPerCategory: 2,
  });
  const hostKey = created.hostKey;
  await api(base, 'POST', `/api/host/${hostKey}/guests`, { name: 'Sam', phone: '555-0101' });
  await api(base, 'POST', `/api/host/${hostKey}/guests`, { name: 'Lee', phone: '555-0102' });
  const host = await api(base, 'GET', `/api/host/${hostKey}`);
  const samLink = host.guests.find((g) => g.name === 'Sam').link;
  const leeLink = host.guests.find((g) => g.name === 'Lee').link;

  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 };
  const screenshots = process.env.SCREENSHOT_DIR;

  await check('guest page loads and shows the event', async () => {
    const page = await browser.newPage(phone);
    page.on('pageerror', (e) => pageErrors.push('guest: ' + e.message));
    await page.goto(base + samLink);
    await page.waitForSelector('#content:not(.hidden)');
    assert.strictEqual(await page.textContent('#title'), 'Browser Check Potluck');
    await page.close();
  });

  await check('guest sees the headcount box only after Yes or Maybe', async () => {
    const page = await browser.newPage(phone);
    await page.goto(base + samLink);
    await page.waitForSelector('#content:not(.hidden)');
    assert.strictEqual(await page.isVisible('#headcountRow'), false);
    await page.click('[data-rsvp="yes"]');
    await page.waitForFunction(() => document.getElementById('rsvpStatus').textContent.includes('yes'));
    assert.strictEqual(await page.isVisible('#headcountRow'), true);
    await page.close();
  });

  await check('guest RSVP with a party size of 4 shows in the status', async () => {
    const page = await browser.newPage(phone);
    await page.goto(base + samLink);
    await page.waitForSelector('#content:not(.hidden)');
    await page.click('[data-rsvp="yes"]');
    await page.waitForFunction(() => document.getElementById('rsvpStatus').textContent.includes('yes'));
    await page.fill('#headcount', '4');
    await page.click('#saveHeadcount');
    await page.waitForFunction(() => document.getElementById('rsvpStatus').textContent.includes('party of 4'));
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'guest.png'), fullPage: true });
    await page.close();
  });

  await check('guest signs up for a dish with a description, and it shows on the page', async () => {
    const page = await browser.newPage(phone);
    await page.goto(base + samLink);
    await page.waitForSelector('#content:not(.hidden)');
    await page.fill('[data-category="Dessert"] input', 'Chocolate chip cookies');
    await page.click('[data-category="Dessert"] [data-signup]');
    await page.waitForSelector('[data-category="Dessert"] .signup');
    const text = await page.textContent('[data-category="Dessert"]');
    assert.ok(text.includes('Chocolate chip cookies'));
    await page.close();
  });

  await check('a second guest sees the first guest sign-up', async () => {
    const page = await browser.newPage(phone);
    await page.goto(base + leeLink);
    await page.waitForSelector('#content:not(.hidden)');
    const text = await page.textContent('[data-category="Dessert"]');
    assert.ok(text.includes('Chocolate chip cookies'));
    assert.ok(text.includes('Sam'));
    await page.close();
  });

  await check('host dashboard shows the headcount and the text link', async () => {
    const page = await browser.newPage(phone);
    page.on('pageerror', (e) => pageErrors.push('host: ' + e.message));
    await page.goto(`${base}/host/${hostKey}`);
    await page.waitForFunction(() => document.getElementById('totals').textContent.includes('Total if all maybes come'));
    const totals = await page.textContent('#totals');
    assert.ok(totals.includes('Confirmed people'));
    const href = await page.getAttribute('a.btn', 'href');
    assert.ok(href.startsWith('sms:'), 'text link should start with sms:');
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'host.png'), fullPage: true });
    await page.close();
  });

  await check('service worker registers so the home-screen version can cache its pages', async () => {
    const page = await browser.newPage(phone);
    await page.goto(base + samLink);
    await page.waitForSelector('#content:not(.hidden)');
    const registered = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return !!reg.active;
    });
    assert.strictEqual(registered, true);
    await page.close();
  });

  await check('create page: every party type can offer potluck sign-up, on by default for food types', async () => {
    const page = await browser.newPage(phone);
    await page.goto(base + '/');
    await page.waitForSelector('#createView:not(.hidden)');
    assert.strictEqual(await page.isVisible('#potluckBlock'), true, 'potluck section shown for potluck');
    assert.strictEqual(await page.isChecked('#c_potluck'), true, 'potluck is on by default for potluck');
    await page.click('[data-type="wedding"]');
    assert.strictEqual(await page.isVisible('#potluckBlock'), true, 'potluck section still shown for wedding');
    assert.strictEqual(await page.isChecked('#c_potluck'), false, 'potluck is off by default for wedding');
    await page.check('#c_potluck');
    assert.strictEqual(await page.isVisible('#potluckOptions'), true, 'host can turn it on for a wedding');
    await page.click('[data-type="barbecue"]');
    assert.strictEqual(await page.isChecked('#c_potluck'), true, 'barbecue is on by default');
    await page.close();
  });

  await check('create page: choosing a type fills in its template wording', async () => {
    const page = await browser.newPage(phone);
    await page.goto(base + '/');
    await page.waitForSelector('#createView:not(.hidden)');
    await page.click('[data-type="wedding"]');
    assert.strictEqual(await page.inputValue('#c_title'), 'Our Wedding Celebration');
    await page.close();
  });

  await check('registry: a guest claims a gift, and the claim shows on their page', async () => {
    const wedding = await api(base, 'POST', '/api/events', {
      title: 'Wedding Registry Check', partyType: 'wedding', registryEnabled: true,
      startsAt: '2030-06-01T18:00:00.000Z',
    });
    await api(base, 'POST', `/api/host/${wedding.hostKey}/gifts`, { name: 'Espresso machine', url: 'https://example.com/espresso' });
    const guest = await api(base, 'POST', `/api/host/${wedding.hostKey}/guests`, { name: 'Pat', phone: '555-0601' });
    const page = await browser.newPage(phone);
    page.on('pageerror', (e) => pageErrors.push('guest registry: ' + e.message));
    await page.goto(base + guest.link);
    await page.waitForSelector('#registrySection:not(.hidden)');
    await page.click('[data-claim]');
    await page.waitForSelector('[data-release]');
    const status = await page.textContent('#gifts');
    assert.ok(status.includes("You're bringing this"));
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'registry-guest.png'), fullPage: true });
    await page.close();
  });

  await check('create page: choosing Holiday shows holiday templates, and Thanksgiving fills its wording', async () => {
    const page = await browser.newPage(phone);
    await page.goto(base + '/');
    await page.waitForSelector('#createView:not(.hidden)');
    assert.strictEqual(await page.isVisible('#holidayPicker'), false);
    await page.click('[data-type="holiday"]');
    assert.strictEqual(await page.isVisible('#holidayPicker'), true, 'holiday chooser appears');
    await page.click('[data-holiday="thanksgiving"]');
    assert.strictEqual(await page.inputValue('#c_title'), 'Thanksgiving Dinner');
    assert.strictEqual(await page.isChecked('#c_potluck'), true, 'Thanksgiving turns potluck on by default');
    await page.close();
  });

  await check('secret santa: the host draws names and a guest sees only their own match', async () => {
    const event = await api(base, 'POST', '/api/events', {
      title: 'Secret Santa Check', partyType: 'holiday', holiday: 'christmas_hanukkah', secretSanta: true,
      startsAt: '2030-12-20T18:00:00.000Z',
    });
    const names = ['Ivy', 'Jon', 'Kai'];
    const links = [];
    for (let i = 0; i < names.length; i++) {
      const g = await api(base, 'POST', `/api/host/${event.hostKey}/guests`, { name: names[i], phone: '555-09' + i });
      links.push(g.link);
      await api(base, 'POST', `/api/invite/${g.link.replace('/i/', '')}/rsvp`, { status: 'yes' });
    }
    const host = await browser.newPage(phone);
    host.on('dialog', (d) => d.accept());
    await host.goto(`${base}/host/${event.hostKey}`);
    await host.waitForSelector('#santaDraw:not(.hidden)');
    await host.click('#santaDraw');
    await host.waitForFunction(() => document.getElementById('santaInfo').textContent.includes('drawn'));
    const hostText = await host.textContent('#santaInfo');
    assert.ok(!names.some((n) => hostText.includes(n)), 'host must not see any names in the match');
    await host.close();

    const page = await browser.newPage(phone);
    await page.goto(base + links[0]);
    await page.waitForSelector('#santaSection:not(.hidden)');
    const message = await page.textContent('#santaMessage');
    assert.ok(message.startsWith('Your Secret Santa match is '), message);
    const match = message.replace('Your Secret Santa match is ', '').replace('. Keep it secret!', '');
    assert.ok(names.includes(match) && match !== names[0], 'match should be another guest');
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'secret-santa-guest.png'), fullPage: true });
    await page.close();
  });

  await check('no JavaScript errors on any page', async () => {
    assert.deepStrictEqual(pageErrors, []);
  });

  await browser.close();
  if (local) await local.close();

  let failed = 0;
  for (const [status, name, detail] of results) {
    console.log(`${status}  ${name}${detail ? `\n      ${detail}` : ''}`);
    if (status === 'FAIL') failed++;
  }
  console.log(`\n${results.length - failed} passed, ${failed} failed (${base})`);
  process.exitCode = failed ? 1 : 0;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
