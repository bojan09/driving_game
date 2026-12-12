# ADR 0004 — GSAP for UI animation only

**Status:** accepted

**Decision.** GSAP animates React UI (menus, toasts, counters, countdown). It is never used in the
game loop.

**Note.** GSAP is free to use (including commercially) but its license is not OSI-approved. Keeping
it UI-only means it can be swapped for CSS transitions or the Web Animations API without touching the
engine if a fully OSI-licensed dependency tree is ever required.
