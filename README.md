# DEADWEIGHT

First-person **vector space shooter** — you fly a clamped-out salvage tug with a
half-broken hardlight sensor display, hunting bounties through asteroid pockets.
The big money is bringing them in **alive**.

Canvas 2D. Zero runtime dependencies. All audio is synthesised. No assets.

- **Design doc / roadmap:** [`DESIGN.md`](DESIGN.md)
- **Current milestone:** M1 — first kill (DART, bolts/ion loadout, lead pip, shatter)

---

## Quick start

```bash
npm run dev        # serve on :8000  → open dev.html (ES modules) or index.html (bundle)
npm run test:all   # build, then run the 234-check suite against BOTH build and modules
```

No install step — there are no dependencies. Node 18+ for the tooling.

| File | What it is |
|---|---|
| `dev.html` | Development entry. Loads real ES modules from `src/`. **Edit sources, reload.** |
| `index.html` | **Built deliverable.** One self-contained file, no network fetches. |
| `build.mjs` | Concatenates `src/*.js` → `index.html`. Run after editing sources. |
| `smoke.mjs` | 234-check headless suite. Runs the real game with a stubbed DOM/canvas. |
| `deploy.sh` | Pull, build, test, install to a web root, with rollback. See [DEPLOY.md](DEPLOY.md). |

`index.html` is generated — **do not edit it directly.** Edit `src/`, then `npm run build`.

Why two entries? The in-app file viewer renders in a sandbox with **no network
access**, so the shareable artefact must be a single file. Development still gets
proper modules, hot reload, and per-file diffs.

---

## Deploying

```bash
sudo ./deploy.sh                      # → /var/www/html/deadweight/
sudo ./deploy.sh --branch m2-clamp    # test a milestone branch
sudo ./deploy.sh --rollback           # undo the last deploy
```

Pulls, rebuilds, tests, backs up, installs, verifies checksum. Full guide
including web-server config and troubleshooting: **[DEPLOY.md](DEPLOY.md)**.

### Git identity after a workspace recovery

A restored `.git` directory does not preserve the repository-local author
configuration. **Before making the first commit after recovery**, restore the
GitHub credential and run:

```bash
node tools/git-identity.mjs          # verify token owner; set repo-local identity
node tools/git-identity.mjs --check  # fail if the local identity does not match
```

The helper checks the authenticated account against the `origin` repository
owner and configures GitHub's ID-based private noreply email. It never changes
global Git configuration and never prints the token. Authentication alone does
not determine commit authorship; do not substitute a guessed username/email.

---

## Architecture

```
src/
  math.js      vectors, quaternions                        (pure)
  config.js    DEFAULTS, HULLS, WEAPONS, BARKS             (pure data)
  state.js     ship + sim state, flight law                (S container)
  world.js     rocks, planet, derelict, buoys, stars, dust, DART mesh
  audio.js     all-synth WebAudio engine
  barks.js     ship AI voice
  power.js     M2 reactor pips: guns/shields/engines        (POWER container)
  economy.js   M2 haul vs bank, upgrades, eject penalty     (WALLET container)
  contracts.js M2 board, run lifecycle, payout rules        (BOARD, RUN)
  combat.js    enemy roster AI, guns, subsystems, shatter   (C container)
  clamp.js     M2 capture: hold-to-clamp channel, tow physics + penalties
  render.js    projection, clipping, glow buckets, solids, scene primitives (VIEW)
  hud.js       cockpit HUD + combat HUD
  ui.js        tuning panel, overlays, loadout selection    (I container)
  board.js     M2 contract board / hangar DOM overlay
  main.js      bootstrap, input wiring, flight update, main loop, __dw hooks
```

Dependency direction is acyclic:

```
math → config → state → world → audio → barks → power → economy → contracts
     → combat → clamp → render → hud → ui → board → main
```

`main.js` owns all DOM/event wiring so `ui` never imports `main` — that keeps the
graph acyclic and avoids ES-module evaluation-order (TDZ) traps.

### Shared mutable state

ES module imports are live **read-only** bindings, so cross-module mutable
scalars live in exported containers. Objects (`ship`, `params`, `enemies`,
`rocks`, …) are exported directly and mutated in place.

| Container | Owner | Holds |
|---|---|---|
| `S` | `state.js` | `state`, `simT`, `bootT`, `playT`, `glitchT`, `shake`, `fovKick`, `fps`, `boundaryWarn`, `activeHull`, `loadout` |
| `VIEW` | `render.js` | `W`, `H`, `DPR`, `focal`, `vignette`, `camB`, `camPos`, `shX`, `shY` |
| `C` | `combat.js` | `kills`, `disabledCount`, `targetId`, `firing`, `heat`, `overheated`, `fireCool`, `gunSide`, `respawnT`, … |
| `I` | `ui.js` | `mouseX`, `mouseY` |
| `CLAMP` | `clamp.js` | `progress`, `target`, `towed`, `captures`, `salvage`, `breaking` |
| `POWER` | `power.js` | `guns`, `shields`, `engines` (6 pips, max 4 each) |
| `WALLET` | `economy.js` | `haul` (at risk), `salvage` (banked), `lifetime`, `lost`, `ejects`, `runs` |
| `BOARD` / `RUN` | `contracts.js` | offers; active contract, phase, outcome, payout |

Read/write them as `S.simT`, `VIEW.focal`, `C.heat`, `I.mouseX`.

---

## Testing

```bash
npm test              # against the built bundle (what ships)
npm run test:modules  # against the real ES module graph (catches bad imports/cycles)
SEED=42 npm test      # deterministic RNG seed (default 20261117)
```

The suite boots the game, then drives thousands of simulated frames with scripted
input. It covers the flight law (corner-speed advantage, drift, RCS interlock per
hull), boost/brake, collisions, loadout selection, heat/overheat, swept-sphere hit
math, the lead solver, bolt-kill vs ion-disable, shatter lifecycle, DART attack-run
state cycling, population flow, panel wiring, an aim-bot winnability check, and a
30-second combat soak.

RNG is seeded, so failures are reproducible. **Run both modes** — the bundle
strips `import`/`export`, so only `test:modules` catches module-graph mistakes.

---

## Controls

| Key | Action |
|---|---|
| Mouse | steer (virtual stick — ship chases the reticle) |
| W / S | throttle |
| Space | brake (throttle setting preserved) |
| Shift | afterburner |
| A / D | roll |
| Q / E | lateral RCS — **interlocks above 100 u/s** on the Tug |
| LMB / F | fire |
| Tab | cycle target |
| G | swap BOLTS / ION |
| **C (hold)** | clamp a disabled hulk — needs <48m and relative speed <26 u/s |
| **X** | release the tow |
| **1 / 2 / 3** | power pips → guns / shields / engines (takes from another system) |
| **0** | balance pips 2/2/2 |
| **J** | extract at a nav buoy (<260m) — banks the haul |
| **B** | contract board (between runs) |
| T | live tuning panel |
| H | help · **M** mute · **R** reset |

**The joust:** turn rate peaks at corner speed (50% throttle). Boost past, cut
throttle, pitch 180°, re-merge. BOLTS kill hull; ION kills engines and leaves the
target drifting.

**The capture (M2):** disable with ion, close to <48m, match speed, then hold **C**
for 4 seconds while everything else is still shooting at you. Success clamps the
hulk and credits salvage — but the tow costs **40% turn authority, 30% top speed,
and your afterburner entirely**. You cannot run from a fight carrying a ship.

**The loop (M2):** board → loadout → jump → resolve the bounty → **extract**.
Earnings sit in **HAUL** (at risk) until you fly within 260m of a nav buoy and
press **J**; only then do they become **BANK** and buy upgrades. Hull zero under
contract means **eject: the hold is lost, upgrades and bank are not**.

| Contract | Kill | Capture |
|---|---|---|
| DEAD ONLY | full | impossible — no pilot aboard |
| DEAD OR ALIVE | base | **2x** |
| WANTED ALIVE | **25% scrap** | **2.6x** |

**Reactor pips:** six pips, max four per system, baseline 2/2/2 (all modifiers
exactly 1.0). Guns cut heat and speed cooling; shields cut incoming damage and
raise repair; engines raise top speed and turn authority. Adding always takes
from another system — there is no free upgrade.
