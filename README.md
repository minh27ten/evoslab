# EvoSlab

Offline single-file HTML artificial life & evolution simulator (MIT). WebGL2, 32x16x16x8 NEAT, 20 body plans, closed-loop ecology.

**EvoSlab** is a 100% free, single-build community tool distributed under the [MIT License](LICENSE).

## Highlights

- 100% free single-file offline HTML simulator (file:///, WebGL2 + Canvas2D fallback, zero telemetry)
- Closed-loop ecology with zero artificial animal respawns across 1x-4x (default 1920x1200) borderless toroidal worlds
- 2-tier 32x16x16x8 NEAT neural networks and 20 body plans radiating from 3 minimal primordial archetypes
- 4 continuous fields (nutrients, signed pheromones, hazard, soil-first carcass), spatial Q10 temperature, K Thermal Heatmap, cellular wildfires, HP combat, courtship/gestation, SIR disease, and ectoparasitism
- Terrarium Glass mode, Auto-Tour camera, Dual-Core Gen+NEAT inspector, offline 3-layer Web Audio, and pure-TS AST + 5x5 MAP-Elites Meta-Evolution lab

## Links

- **Live Browser App & Downloads:** https://minh27ten.itch.io/evoslab
- **GitHub Releases (Offline HTML & ZIP):** https://github.com/minh27ten/evoslab/releases
- **Launch Demo Video:** https://www.youtube.com/watch?v=Lnav8ZohQZw
- **Repository:** https://github.com/minh27ten/evoslab
- **Creator Hub:** https://minh27ten.itch.io/tools
- **Support (Async):** `minh27ten@gmail.com`

## Quick Start

Requires Node.js:

```bash
npm install
npm run dev
```

## Commands

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start Vite dev server on port 3000. |
| `npm run lint` | Run TypeScript type-check (`tsc --noEmit`). |
| `npm test` | Run unit tests under `src/`. |
| `npm run build` | Build offline single-file HTML (`dist/EvoSlab.html`). |
| `npm run clean` | Remove `dist/`. |

## Offline & Security Architecture

- Builds to a single self-contained offline HTML file via `vite-plugin-singlefile` with bundled `.woff2` fonts.
- Zero external CDN requests, zero accounts, zero telemetry, and isolated client-side browser storage (`localStorage` / `IndexedDB`).

## Samples

Reference fixtures for supported import/upload slots live in `samples/` (`README_SAMPLES.txt`).

## License

[MIT](LICENSE) — Copyright (c) 2026 minh27ten

[![As seen on Open Source Alternatives](https://www.opensourcealternatives.to/badge-osa.svg)](https://www.opensourcealternatives.to)

<!-- slug: evoslab | edition: single | version: v0.15.4 -->
