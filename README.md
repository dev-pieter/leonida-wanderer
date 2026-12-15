# Leonida Wanderer

A fan-made exploration companion for GTA VI. Hit **Start exploring** to get a random waypoint somewhere in Leonida and a short list of things to do around it: side missions, activities, collectibles, random events, wildlife and vehicles. Tick things off as you go. Progress is saved in your browser (localStorage), and the generator steers you toward what you haven't done yet.

- No backend. Static HTML/CSS/JS, deployed with GitHub Pages.
- Settings has export/import so you can move progress between devices.
- The map is a stylised sketch and positions are approximate.

## Data

`js/data.js` is generated from the research files in `build/research/`:

```sh
node build/build.mjs
```

The research was compiled from community guides in December 2026. Sources are listed in the app's Settings tab. Hand-written travel rules and "while you're there" prompts live in `build/flavor.json`.

Not affiliated with Rockstar Games or Take-Two Interactive.
