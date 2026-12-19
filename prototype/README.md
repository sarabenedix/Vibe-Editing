# PartyGram prototype (single host)

A working prototype of the core features in `PLAN.md` (features 1–5, plus the calendar, texting, and optional potluck pieces):

- Host creates an event and adds guests (name and phone number).
- Each guest gets a private, unguessable link. Only that link shows the event.
- Guests RSVP Yes, Maybe, or No, without logging in.
- Potluck sign-up is optional per event. Guests claim items and see what others claimed.
- "Add to my calendar" downloads a calendar file (Maybe is saved as tentative).
- The host taps **Text invitation** next to each guest, which opens their own messaging app with a prefilled message. The host sends it. No group texts.

## Run it

No packages to install. Needs Node.js 18 or newer.

```
cd prototype
node server.js
```

Then open:

- `http://localhost:3000/` to create an event. You'll be taken to your host dashboard.
- The host dashboard shows each guest's link. Open one in another browser or on your phone to see the guest page.

The server needs a Postgres database. To try it locally, set `DATABASE_URL` to a Postgres connection string (the default is `postgres://postgres:test@localhost/potluck`). Tables are created automatically when the server starts. `PORT` changes the port.

Setup for local testing with Postgres installed on your machine:

```
npm --prefix prototype install
createdb potluck
DATABASE_URL=postgres://localhost/potluck node prototype/server.js
```

## Test

```
node prototype/test.js                 # API, privacy, registry, holiday, Secret Santa, and concurrency checks (37)
node prototype/browser-test.js         # browser checks of the pages at phone size (13)
```

To run the browser checks against a deployed site instead of a local server:

```
BASE_URL=https://your-site.example node prototype/browser-test.js
```

## Party types, gift registry, and thank-you notes

- Hosts choose a party type first. The type only chooses the template (colors, starting wording, and a thank-you note). Every option is available for every type.
- Potluck sign-up is on by default for **potluck** and **barbecue**, and the host can turn it on for any type.
- RSVP tracking is included for every type.
- A **gift registry** can be turned on for any type. Hosts can link a store registry, or add gifts one by one. Guests claim a gift without logging in, and other guests see it as claimed but not by whom.
- **Thank-you notes** are offered under the gift registry. The host sends each one from their own phone.
- **Holiday** is a party type with its own templates: Thanksgiving, Christmas or Hanukkah, July 4th, New Year's Eve, Halloween, Easter, Valentine's Day, and other holiday.
- **Secret Santa** is optional for any type. The host draws names once, with at least three guests who said yes or maybe. Each guest sees only their own match on their invitation page. The host can't see who matched whom.
- Photo sharing is planned but not built yet (see `PLAN.md`, item 42).

## Deploy (for testing on real phones)

The database is Supabase. Set it up first:

1. Create a free project at supabase.com. Note the database password you choose.
2. In the project, click **Connect** and copy the **Session pooler** connection string. It looks like `postgres://postgres.<project>:<password>@<region>.pooler.supabase.com:5432/postgres`.

`render.yaml` describes the server for Render, or any host that reads that file:

1. Create an account at Render and connect the GitHub repository `sarabenedix/vibe-editing`.
2. Choose "New Blueprint" and select the branch `claude/lucid-ritchie-v9o4t8`. Render reads `render.yaml`.
3. In the service's Environment settings, add `DATABASE_URL` with the Supabase connection string from step 2. Keep it private.
4. When the service is live, open its address. Create an event, add yourself as a guest, and test on your phone.
5. Run `BASE_URL=<that address> node prototype/browser-test.js` to repeat the browser checks against it.

Supabase's free projects pause after a week without activity, so use Supabase Pro for live events. See the cost table in the planning discussion.

## Add to home screen

Once the site is on an HTTPS address (Render provides one), it can be installed like an app, without the App Store:

- **iPhone (Safari):** open the site, tap the Share button, then **Add to Home Screen**.
- **Android (Chrome):** open the site, tap the menu (three dots), then **Install app** or **Add to Home screen**.

The installed icon opens the host page, where events are created and managed. Guests don't need to install anything. They open the link in their text message.

The service worker caches only the page files and icons. Invitation details, RSVPs, and sign-ups always come from the server and are never saved on the phone.

## Limits of this prototype

- Storage is Postgres, which is what Supabase runs. The guest and host access rules are enforced by the server, not by Supabase's public API.
- There are no host accounts. Anyone with the host dashboard link can manage the event, so that link is treated as a password and should not be shared.
- Texting uses `sms:` links. Their behavior on iPhone and Android should be tested on real devices; the iPhone and Android formats differ slightly.
- Not yet built: templates, gift registry, lost-invitation recovery, tiers, and privacy policy and terms.
- Phone numbers are stored in plain text. This needs to be addressed before real guests' data is stored.
