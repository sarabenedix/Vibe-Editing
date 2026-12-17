# Potluck invitation prototype (single host)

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

Set `PORT` or `DATA_FILE` to change the port or where data is stored. Data is saved to `prototype/data.json`, which is git-ignored.

## Test

```
node prototype/test.js                 # API and privacy checks (23)
node prototype/browser-test.js         # browser checks of the pages at phone size (7)
```

To run the browser checks against a deployed site instead of a local server:

```
BASE_URL=https://your-site.example node prototype/browser-test.js
```

## Deploy (for testing on real phones)

`render.yaml` describes the prototype for Render, or any host that reads that file:

1. Create an account at Render and connect the GitHub repository `sarabenedix/vibe-editing`.
2. Choose "New Blueprint" and select the branch `claude/lucid-ritchie-v9o4t8`. Render reads `render.yaml`.
3. When the service is live, open its address. Create an event, add yourself as a guest, and test on your phone.
4. Run `BASE_URL=<that address> node prototype/browser-test.js` to repeat the browser checks against it.

The free tier stores data on the server's disk, which can be erased when the service restarts or sleeps. That's fine for testing, but not for real invitations.

## Limits of this prototype

- It runs on one computer. To let other people use it, it needs to be hosted and use a real database (Supabase is the planned option).
- There are no host accounts. Anyone with the host dashboard link can manage the event, so that link is treated as a password and should not be shared.
- Texting uses `sms:` links. Their behavior on iPhone and Android should be tested on real devices; the iPhone and Android formats differ slightly.
- Not yet built: templates, gift registry, lost-invitation recovery, tiers, and privacy policy and terms.
- Phone numbers are stored in plain text. This needs to be addressed before real guests' data is stored.
