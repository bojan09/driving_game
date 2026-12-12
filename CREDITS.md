# Credits

## Assets

**Photographic assets (CC0).** Sky HDRIs, PBR surface textures and street-furniture models
(street lamp, bench, bin, utility box, fire hydrant) come from
[Poly Haven](https://polyhaven.com) under [CC0 1.0](https://polyhaven.com/license) (public
domain; credit is not required but gladly given). Every file and its source page is listed in
[`public/assets/SOURCES.json`](public/assets/SOURCES.json) and
[`public/assets/props/SOURCES.json`](public/assets/props/SOURCES.json); they are downloaded and
processed by `scripts/fetch_assets.py` and `scripts/build_props.mjs`. Thank you to the Poly Haven team and its contributors (each asset's
author is shown on its source page).

**Everything else is generated in code** and covered by the project's MIT license: models (cars with
interiors and drivers, buildings, people, trees and palms, road lamps, seagulls, landmarks), the SVG
effect textures in `public/assets/fx/` (tyre smoke/dust, skid marks), road markings, foliage and bark textures, and all
sound (engine, music, effects). All vehicle brands and models, places and characters are fictional.

## Libraries

| Library | License |
|---|---|
| [Next.js](https://github.com/vercel/next.js) | MIT |
| [React](https://github.com/facebook/react) | MIT |
| [three.js](https://github.com/mrdoob/three.js) | MIT |
| [postprocessing](https://github.com/pmndrs/postprocessing) | Zlib |
| [N8AO](https://github.com/N8python/n8ao) | ISC |
| [Rapier](https://github.com/dimforge/rapier.js) (`@dimforge/rapier3d-compat`) | Apache-2.0 |
| [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) | MIT |
| [GSAP](https://gsap.com) | GSAP Standard "no charge" license — free to use, including commercially, but **not an OSI open-source license**. Used only for UI animation and replaceable (see docs/adr/0004). |

Font: system UI font stack (no web fonts are downloaded).
