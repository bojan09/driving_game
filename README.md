# Solenne Bay — open-world driving in the browser

A free, open-source, kid-friendly open-world driving and exploration game.
Drive a fictional coastal city, race rivals, deliver parcels, run a taxi,
take photos of landmarks, collect Sun Tokens and customise your cars.
No violence, no crime, no gambling, no ads, no tracking, no accounts.

**Stack:** Next.js (static export) · three.js · Rapier physics (WASM) · GSAP · Tailwind CSS.
Progress is saved in your browser only (IndexedDB, with export/import to a file).

## Play

- Desktop: `W A S D` / arrows to drive or walk, `Shift` boost/run, `Space` handbrake/jump,
  `E` interact (get in/out, start activities), `C` camera, `R` reset car, `M` map, `Esc` pause.
  Gamepads work too.
- Phone / tablet (landscape): on-screen steering arrows, pedals, boost and handbrake,
  or tilt steering (Settings). On foot: joystick, sprint and jump.

## What's in the box (v0.1)

| Area | Content |
|---|---|
| World | ~1 km² coastal city plus surrounding hills and coast: downtown, suburbs, waterfront boardwalk, industrial district, hills, off-road park, beach, pier with Ferris wheel, lighthouse |
| Life | Traffic that follows lanes and obeys traffic lights, pedestrians, day/night cycle, clear/cloudy/rain/fog weather |
| Vehicles | 6 fictional cars (sedan, sports, pickup, SUV, van, hypercar), each with data-driven handling; paint and rim colours |
| Activities | 2 races against rivals, 2 time trials, an off-road rally, parcel delivery, taxi fares, a parking challenge, 3 photo spots |
| Progression | Credits, XP and levels, vehicle and activity unlocks, medals, best times, 20 collectibles, region discovery |
| UI | Minimap with GPS routing, full map with waypoints, garage/dealership, character editor, settings, pause menu |

## Develop

```bash
npm install
```

```bash
npm run dev
```

```bash
npm run check        # lint + typecheck + unit tests
```

```bash
npm run build && npm run smoke   # static export + headless browser smoke test
```

The smoke test needs Playwright with Chromium available (`npm i --no-save playwright && npx playwright install chromium`).

Docs: [architecture](docs/ARCHITECTURE.md) · [roadmap](docs/ROADMAP.md) · [decision records](docs/adr/) ·
[contributing](CONTRIBUTING.md) · [credits](CREDITS.md).

## Deploy

Any static host works: `npm run build` writes the site to `out/`.
The included GitHub Actions workflow publishes to GitHub Pages on every push to `main`
(enable Pages → "GitHub Actions" in the repository settings).

## License

Code: MIT. Sky HDRIs, surface textures and street-furniture models are CC0 from Poly Haven
(~15 MB, `public/assets/`, reproducible with `python3 scripts/fetch_assets.py` and
`node scripts/build_props.mjs`); all other models and audio are generated in code.
See [CREDITS.md](CREDITS.md).
