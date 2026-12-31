# Website logbook

Append dated entries for consequential decisions, rationale, discoveries, failed approaches, and important verification limitations that Git history alone would not preserve. Routine edits do not need an entry; see `AGENTS.md`. Keep this public-repository log free of personal, private, or unpublished material.

## 2026-12-29 — Site design refresh

- Promoted the approved visual redesign to the regular site: typography, navigation, spacing, project cards, photo gallery and fiction reader.
- Preserved the existing page prose; the Follow the Blue page uses the approved Grand Lightning screenshot and six story paintings, and the Sailing Canoe page embeds the adventure video.
- Removed the temporary design-review directory, banner, internal URL prefixes, and no-index metadata; relocated the shared stylesheet, gallery script and artwork to regular site paths. Existing Google Analytics configuration and public URLs are preserved.
- Updated the Shadow of Victory publisher so new chapters retain the redesign and receive their own canonical URLs. Verified the publisher against the existing pinned reader edition (30 chapters plus prologue, 93,040 words); its check passes with no generated changes after refreshing the release manifest.
- Established this logbook, STATUS.md, and maintainer guidance.

## 2026-12-29 — Airship Simulator page and hosted simulator

- Added `projects/airship-simulator.html` with five of Florentin's screenshots (web copies in `assets/airship-simulator/`, cropped to remove app overlays) and a card on the Projects page. The home page "Latest projects" grid was left unchanged.
- Hosted a copy of the simulator (round 2, Lauterbrunnen, about 30 MB) at `/airship-simulator/`. Its source of truth is `simulator/` on the `claude/lauterbrunnen-round2` branch of the private airship-studies repository; this folder is a deployable copy and is not edited here.
- The simulator's `vendor/` folder is renamed `lib/` here, because GitHub Pages' Jekyll build excludes folders named `vendor` by default. Import paths in `airship-simulator/js/` were rewritten to match.
- Third-party data and assets are credited on the project page and in `airship-simulator/data/lauterbrunnen/README.md`: swisstopo terrain and aerial photos, EU-DEM, OpenStreetMap (ODbL), Poly Haven (CC0), EZ-Tree (MIT), three.js (MIT).
- Verified locally: pages render on desktop and phone widths, all images load, and the simulator loads to Ready in a headless browser with a software renderer. After publishing, the live project page and images were checked, and the live simulator loaded its scripts and data; the checking browser had no WebGL, so 3D rendering on the live site was not seen. Not yet verified on a real GPU.
- Later the same day: added the simulator's background music (two takes of "Cloudborne Caravan", `airship-simulator/music/`, about 7 MB, streamed after the Fly button rather than preloaded), playing by default and alternating, with Music on/off and volume in the simulator menu.

## 2026-12-29 — Cloudspire progress update

- Updated the existing Cloudspire project page and card to reflect the move from silhouette-focused Blender experiments to agent-assisted, human-scale architectural composition and first-person browser exploration. Retained the earlier renders as historical context.
- Published the five supplied images under `assets/cloudspire/`; the project card uses concept imagery, explicitly distinguished from screenshots of the running prototype. World Labs Atlas/Chisel renders illustrate the visual goal rather than claiming finished in-game fidelity.
- No playable build or private source was published; VR headset behavior and the exact implementation of the latest local changes remain unverified.
- Checked the updated HTML and new media paths locally. Local headless browser rendering was unavailable; live deployment/layout verification is a separate check.

## 2026-12-29 — Cloudspire development journal

- Reorganized the existing Cloudspire public page into chronological entries for May 18–20 (original vision and Blender feedback loop), September 14 (modular composition, browser-first validation and human-scale geometry), and December 29 (walkable prototype and Chisel experiments). Dates and early implementation history are drawn from contemporaneous project notes. The latest local implementation remains subject to confirmation; concept imagery is still clearly separate from prototype screenshots.
- Retained the established project URL, project card, and all previously published artwork; no private source or prototype build was added.

## 2026-12-31 — Cloudspire gameplay and year-end update

- Added the supplied December 30 gameplay recording as a native, click-to-play H.264 MP4 (52 seconds, no audio, about 5 MB) with a poster and no preload. The recording predates the latest magic and multiplayer changes. The original recording remains untouched.
- Added a dated development journal entry with actual in-game screenshots selected from the game's development documentation, cropped from labeled contact sheets and converted to WebP. Retained the chronological history and the explicitly labeled concept-art card. No source, audio libraries, or playable game build were published.
- The update distinguishes implemented features from remaining playtesting and VR performance work. Local static HTML and media-link checks passed and the MP4 decoded in full; local browser rendering was unavailable because its executable was missing. Live deployment/layout verification is separate.
