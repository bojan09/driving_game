# ADR 0001 — Web stack: Next.js static export + three.js

**Status:** accepted

**Context.** The game must be 100% free to play and host, open source, mobile-first, and the owner
chose Next.js, three.js, GSAP and Tailwind with browser-only storage.

**Decision.** Next.js App Router with `output: "export"`; the game page is loaded client-only
(`dynamic(..., { ssr: false })`). three.js renders; React renders HUD/menus only.

**Consequences.** Hosts anywhere static (GitHub Pages) at zero cost. No server features (no API
routes, no SSR). Visual fidelity is bounded by WebGL on mobile — the game targets a stylised look,
not console realism.
