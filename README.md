# Leonida Wanderer

A fan-made exploration companion for GTA VI. Hit **Start exploring** to get a random waypoint somewhere in Leonida and a short list of things to do around it: side missions, activities, collectibles, random events, wildlife and vehicles. Tick things off as you go. Progress is saved in your browser (localStorage), and the generator steers you toward what you haven't done yet.

- No backend. Static HTML/CSS/JS, deployed with GitHub Pages.
- Settings has export/import so you can move progress between devices.
- The map is a 2D tile map ([Leaflet](https://leafletjs.com), BSD-2, vendored in `assets/vendor/leaflet`) using the community map from [GTADB.org](https://map.gtadb.org): tiles, landmark positions and the shops/services layer, CC BY 4.0, © GTADB.org and contributors. Tiles are used unchanged (zoom 0-5). Places without a GTADB match are positioned by other means and flagged as approximate in the app.
- Collectible, activity and service markers (about 9,300: cocaine flamingos, cards, hidden packages, WAiNK, stunt jumps, Ammu-Nation and so on) come from [Open GTA 6 Map](https://github.com/fbritoferreira/gta6), CC BY 4.0, © fbritoferreira and contributors. Changes: regrouped into this app's categories and converted to its coordinates; screenshots and source links dropped. Each marker can be ticked off, and runs add one or two un-ticked ones near the waypoint.
- Positions for places GTADB has no exact name for were researched against GTADB, Open GTA 6 Map and [GTAVIMap](https://jeanropke.github.io/GTAVIMap/) (jeanropke); see `build/research/positions.json` for the evidence per place.
- On phones the map fills the screen and everything else lives in a bottom drawer (drag, flick or tap the handle; tap the open tab again to tuck it away).

## Data

`js/data.js` is generated from the research files in `build/research/`:

```sh
# one-time: sparse checkout of GTADB data (see the header of build/map.mjs)
npm run build:map    # copies tiles, writes the landmark/services index
npm run build:data   # js/data.js (places, regions, objectives)
# marker data: download Open GTA 6 Map's public/data/locations.json to build/.ogm/ (see build/markers.mjs)
npm run build:markers  # assets/data/markers.json
```

The research was compiled from community guides in December 2026. Sources are listed in the app's Settings tab. Hand-written travel rules and "while you're there" prompts live in `build/flavor.json`.

Not affiliated with Rockstar Games or Take-Two Interactive.
