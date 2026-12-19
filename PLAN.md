# PartyGram: Feature Plan

A web-based invitation platform for hosting potlucks and other events. Hosts create private events, and only the people they invite can see the details.

## Core

1. Hosts create an account and build events.
2. Each guest gets a private, unguessable invitation link. Only people with that link can see the event.
3. Texting is done from the host's own phone, one guest at a time, with a prefilled template the host sends with one tap. No group texts.
4. Guests RSVP Yes, Maybe, or No without logging in.
5. Potluck sign-up is optional. Hosts turn it on per event. When it's on, guests can claim items, and everyone with the link sees what's been claimed. Hosts can set limits, such as how many guests can bring each category of dish.

## Invitation design

6. Hosts choose from a set of ready-made templates.
7. Hosts customize colors, fonts, photos, and wording, with a live preview.
8. Invitations look good on any phone.
9. The link preview shows only a generic "You're invited" card, not event details.

## Calendar

10. After Yes or Maybe, guests can tap "Add to Calendar" to save the event on their phone. Maybe is saved as tentative.

## Gift registry (optional)

11. Hosts can turn on a gift registry for their event.
12. Hosts can link an existing registry or build a list of gifts.
13. Guests can claim a gift without logging in. The host doesn't see who claimed what.

## Lost invitation recovery

14. Guests enter the phone number or email the host invited them with.
15. If it matches the guest list, the platform sends the link to that number or address. Nothing is shown on screen until the match is confirmed.
16. A one-time verification code is an optional extra step.
17. Hosts can resend any guest's link from their dashboard.

## Texting

32. The app opens the host's messaging app with a prefilled template for each guest. The host taps Send.
33. Each text identifies the host and event, and includes the guest's link.
34. Group texts are not offered, so guests never see each other's numbers.
35. A true one-button send from the platform is a later option, once U.S. texting registration is in place.

## Tiers

18. **Free:** A limited number of events and guests per year, with platform branding on invitations and a small banner on the host's dashboard.
19. **Paid:** No ads, custom branding (the host's name or logo instead of the platform's), and higher limits on events, guests, and gift registry items.
20. **One-time purchase (optional):** Pay for a single premium template or a larger guest list for one event.
21. Tier limits and prices are to be decided once the prototype is working.

## Revenue

22. Paid subscriptions for hosts, through the website or an app store (Apple and Google take a cut of in-app payments).
23. One-time purchases for premium templates or single-event upgrades.
24. Optional affiliate links on the gift registry, disclosed to guests.
25. No ads on invitation pages, to protect guest privacy and keep the link preview clean. Any ads would be limited to the host's dashboard.
26. No selling or sharing of guest data.

## Before launch

27. Privacy policy, terms of service, and a review of state privacy laws.
28. Security review of access rules and link handling.
29. Abuse controls such as rate limits and reporting.
30. Texting compliance, including carrier registration, before the platform sends any texts.
31. Decide whether the platform will be a website, an app, or both, since app store fees and review rules depend on that choice.

## Party types

36. Hosts choose a party type first: potluck, barbecue, wedding, birthday, baby shower, bridal shower, or other.
37. The party type only chooses the template: colors, starting title and message, and a thank-you note. Every option is available for every type.
38. Potluck sign-up is available for every type. It is on by default for potluck and barbecue, which also come with dish categories filled in. The host can turn it on or off for any type.
39. RSVP tracking is included for every type.
40. Gift registry is available for every type. Hosts can link a store registry or add gifts one by one. Guests claim a gift without logging in. Other guests see it as claimed, never by whom. The host sees claimed status, not names.
41. Thank-you notes are offered under the gift registry. The host sends each one from their own phone, as with invitations. Platform-sent thank-you notes come later, with the texting or email work in item 32 and the privacy work in items 27–28.

## Holidays and Secret Santa

43. Holiday is a party type with its own templates: Thanksgiving, Christmas or Hanukkah, July 4th, New Year's Eve, Halloween, Easter, Valentine's Day, and other holiday. Each one sets colors, wording, and a thank-you note. Thanksgiving and July 4th suggest dish categories.
44. Potluck sign-up, RSVP tracking, gift registry, and thank-you notes are available for holidays, like every other type.
45. Secret Santa (optional, any type). Once at least three guests have said yes or maybe, the host draws names once. The draw is a single loop, so nobody gets themselves and everyone gives and receives exactly one gift. Each guest sees only their own match, by the name the host entered, on their invitation page. The host sees that the draw happened and how many took part, but not who matched whom.
46. Secret Santa matches are shown on the invitation page, not texted. Sending them by text or email comes later, with the texting work in item 32.

## Photo sharing (planned, not built)

42. Guests and hosts can upload photos from the event and download them. This needs file storage (Supabase Storage), per-event access rules so only invited people see the photos, limits on file size and count, and a way to report or remove inappropriate photos. It is a separate phase after the party types and registry are tested.

## Open decisions

- Storage: Supabase (Postgres) is the chosen database. The prototype already runs on it.
- Platform: website, app, or both.
- Tier limits and prices.

## Suggested order

1. Single-host prototype: features 1–5.
2. Templates, calendar, gift registry, recovery, and tiers.
3. Legal and security work before real users.
