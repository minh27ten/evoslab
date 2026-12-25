EVOSLAB v0.15.4 — SAMPLE WORLD PACK

This folder provides official pre-evolved world snapshots (.evoslab.json and
.evoslab.bin, Schema v2) for the Top Bar LOAD button in EvoSlab (100% free
offline tool).

Included Worlds (3x Continental Arena: 1920x1200, cellScale=4 -> 480x300 Fields):
1. balanced-oasis-thriving.evoslab.json
   - Scenario: balanced_oasis | Seed: 42 | JSON Schema v2 format (25.53 MiB)
   - Radiated ecosystems (tick 2800, 1323 creatures [1180H / 41O / 102C], 360 species, 20 body plans, 603 migrations, max gen 8, avg 3.77 segs, avg 0.97 hidden [T1 0.79 / T2 0.19], 10.97 syn, depth 1.77, 37.0% flora cover across 5 patches, flora defense 0.417, temp 0.426, 5 symbiosis events, 757 seed dispersals, 90 biome shifts, 0 wildfires, 397 aposematic avoids, avg clutch 1.53, avg immune 0.36, 99.4% mean HP, 36 gravid, 0 active / 1275 total parasite events, 5.7% Lindeman flux, creature #3824 selected [T1=1, T2=1, 18 syn])
2. lenia-blooms-toroidal.evoslab.bin
   - Scenario: lenia_blooms | Seed: 77 | Binary Schema v2 format (17.69 MiB)
   - Continuous toroidal Lenia blooms (tick 2800, 1348 creatures [1198H / 21O / 129C], 350 species, 20 body plans, 682 migrations, max gen 10, avg 3.71 segs, avg 0.91 hidden [T1 0.71 / T2 0.20], 10.80 syn, depth 1.71, 49.1% flora cover across 2 patches, flora defense 0.388, temp 0.415, 24 symbiosis events, 705 seed dispersals, 66 biome shifts, 1 wildfire, 429 aposematic avoids, avg clutch 1.50, avg immune 0.36, 99.3% mean HP, 28 gravid, 6 active / 2205 total parasite events, 8.0% Lindeman flux, creature #4040 selected [T1=2, T2=1, 18 syn])
3. thermal-vents-abyss.evoslab.bin
   - Scenario: thermal_vents | Seed: 77 | Binary Schema v2 format (17.19 MiB)
   - Vent-driven extremophile lineages (tick 2800, 1262 creatures [1164H / 11O / 87C], 375 species, 20 body plans, 655 migrations, max gen 8, avg 3.79 segs, avg 0.99 hidden [T1 0.82 / T2 0.16], 10.97 syn, depth 1.75, 31.7% flora cover across 15 patches, flora defense 0.458, temp 0.444, 0 symbiosis events, 713 seed dispersals, 285 biome shifts, 1 wildfire, 497 aposematic avoids, avg clutch 1.46, avg immune 0.35, 99.4% mean HP, 31 gravid, 0 active / 898 total parasite events, 6.2% Lindeman flux, creature #3621 selected [T1=2, T2=1, 19 syn])

How to import snapshots in EvoSlab.html:
1. Click LOAD in the Top Bar (or use Quick-Save Slots S1-S3 to store in browser).
2. Select any .evoslab.json or .evoslab.bin file from this folder.
3. The simulation restores the exact tick, 1920x1200 (480x300 fields) continental
   borderless toroidal biome terrain (including biome succession & persisted
   floraVariety state), circadian light phase, spatial physical temperature (Q10),
   dynamic soil fertility, occupancy fallow & co-evolving floraDefense, static
   elevation flow field, cellular wildfire fire buffer & spatially localized
   environmental disturbance state (drought, heatwave, toxic_bloom, and wildfire),
   4 continuous fields (nutrients, signed polarized pheromones [-1, 1], hazard,
   carcass), closed-loop 32x16x16x8 NEAT organisms with structural health (HP),
   active courtship & 2-pass gestation state, gut-fill, wasteBuffer, gutSeeds,
   symbiosisCount, aposematic aversion memory, generalized oasis home & refuge
   spatial memory, anabolic juvenile somaticMaturity, clutchSize/juvenileAgeFrac/
   immuneInvestment/parasitism genes & host tether, strain-specific SIR pathogen/
   immunity state (H/O/C), rigid objects, and selected dual-core Gen + NEAT organism
   inspector (supports 1x-4x 640x400..2560x1600 Schema v2 snapshots).

Page: https://minh27ten.itch.io/evoslab
Support: minh27ten@gmail.com
