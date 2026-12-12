# ADR 0003 — Procedural assets only

**Status:** accepted

**Decision.** All meshes, textures and audio are generated in code (canvas textures, merged
geometry, Web Audio synthesis). No asset files.

**Why.** Zero licensing risk, tiny download (fast first load on mobile data), everything is
reviewable and editable as code.

**Trade-off.** Stylised/low-poly look. File assets can be added later if CC0 and credited.
