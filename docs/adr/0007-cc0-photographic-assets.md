# ADR 0007 — CC0 photographic assets for realistic rendering

**Status:** accepted (supersedes [ADR 0003](0003-procedural-assets.md))

**Context.** The procedural, flat-shaded look of v0.1 was judged "terrible"; the goal is now a
realistic look. Realism mostly comes from real-world lighting and real surface detail, which code
alone produces poorly.

**Decision.**
- Use **CC0** assets from [Poly Haven](https://polyhaven.com) only: HDRI skies (time-of-day
  keyframes + overcast) and PBR texture sets (albedo, OpenGL normal, packed AO/roughness/metal).
- Assets are fetched and processed reproducibly by `scripts/fetch_assets.py` (cropped sky
  panoramas, small HDR environment maps for lighting, 1k/512 JPG texture sets) and committed under
  `public/assets/` (~14 MB) with `SOURCES.json` listing every source URL.
- Geometry stays procedural (lofted car bodies, buildings, vegetation), now shaded with
  physically based materials, image-based lighting and a post-processing pipeline
  (`postprocessing` + `n8ao`: ambient occlusion, bloom, ACES tone mapping, SMAA).
- No models with third-party branding; no assets under licenses requiring attribution or
  share-alike, so the project stays MIT + CC0.

**Consequences.**
- First load downloads ~14 MB of assets (cached by the browser afterwards). The low quality
  preset skips post-processing; textures are shared by all quality levels.
- Updating assets means editing the lists in `fetch_assets.py` and re-running it; the script
  caches downloads in `.asset-cache/` (git-ignored).
