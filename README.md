# Pub Golf · Aaron's Birthday Open

A phone-first pub golf app: 7 pairs, 9 bars, a pixel-art course map, a big tap button for logging sips, live pair standings.

It runs as one **Cloudflare Worker**: the Worker serves the files in `public/` and has a tiny API, with scores stored in **Workers KV**. There's no database or server to look after.

```
public/         the app (plain HTML, CSS, JS, no build step)
src/course.json pairs, bars, drinks, pars, challenges  ← edit this one
src/worker.js   API: GET /api/state, POST /api/score
wrangler.jsonc  Cloudflare config
```

## Deploy (about 10 minutes, once)

You need Node 18+ and your Cloudflare account.

```sh
npm install
npx wrangler login                          # opens the browser to sign in
npx wrangler kv namespace create SCORES     # prints an id
```

Paste that id into `wrangler.jsonc` where it says `PASTE_KV_NAMESPACE_ID_HERE` (if Wrangler offers to add the binding for you, say yes and then delete the placeholder entry, so there's only one `SCORES`). Then deploy, and set the event code after (the Worker has to exist first):

```sh
npx wrangler deploy                         # prints your URL, e.g. https://pubgolf.<you>.workers.dev
npx wrangler secret put EVENT_CODE          # the name stays EVENT_CODE; type your code (e.g. AARON26) as the value
```

**Custom domain (optional):** Cloudflare dashboard → Workers & Pages → pubgolf → Settings → Domains & Routes → Add → Custom domain, e.g. `golf.yourdomain.com`.

## Event code (optional)

It's a hobby app, so the code is optional. With no `EVENT_CODE` secret set, anyone with the link can save scores and nobody is ever asked for a code. To turn it off after setting one: `npx wrangler secret delete EVENT_CODE`.

## The QR code for the night

Players open the app from this link, which carries the event code:

```
https://YOUR-URL/?k=AARON30
```

Turn it into a QR code with any QR generator and print it. The phone stores the code, so nobody types anything. Anyone who opens the plain link without `?k=` can look but can't save scores.

## Changing the course

Everything lives in `src/course.json`:

- `pairs`: the 7 pairs (`id` must stay unique, e.g. `p1`)
- `holes`: bar name, address, `lat`/`lng` (right-click the pin in Google Maps to copy them), drink, par, and the challenge: `name`, `rule`, `fail` (text shown), `step` (points per "Challenge" tap)
- `penalties`: spill, loo, munt, gimme

Then run `npx wrangler deploy` again.

## How scoring works

- One phone per pair. Tap your pair once; the phone remembers it.
- On each hole both players drink and do the challenge. Log the first player's sips on the big button, switch tab, log the second's. Save unlocks once both are in.
- Player strokes = sips (or 1 if downed in one) + penalties. Spill +1, loo +1, munt +5, and each "Challenge" tap adds that hole's `step`.
- Gimme: can't finish the drink, or choose to skip it? Take a gimme and score par + 3 for that drink instead of counting sips.
- Pair score for a hole = both players added. The leaderboard ranks pairs by strokes over or under par for the holes they've played (`thru`).
- No signal? The save stays on the phone and syncs on the next check (every 10 seconds).
- Wrong score? Tap the bar on the scorecard to fix it.

## Before the night: clear test scores

Mac/Linux:

```sh
for p in p1 p2 p3 p4 p5 p6 p7; do npx wrangler kv key delete --binding SCORES "pair:$p" --remote; done
```

Windows PowerShell:

```powershell
1..7 | ForEach-Object { npx wrangler kv key delete --binding SCORES "pair:p$_" --remote }
```

Check it worked: `npx wrangler kv key list --binding SCORES --remote` should print `[]`.

Any phone that tested the app will pick up the empty board by itself. It also still remembers which pair it was: tap SWITCH PAIR on the Score screen, or clear the site's data in the browser.

## Run it locally

```sh
echo "EVENT_CODE=TEST" > .dev.vars
npm run dev                                 # http://localhost:8787/?k=TEST
```

## Notes

- Free tier is plenty: about 63 saves all night (1,000 a day free) and roughly 20k reads (100k a day free).
- KV can take up to a minute to show a new score on other phones. Fine for a pub crawl.
