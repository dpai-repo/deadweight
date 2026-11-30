M2: clamp channel + tow — the capture-alive verb

The north-star mechanic lands. Killing a DART is still the easy answer; taking
one alive is now a genuinely different fight instead of a strictly better kill.

## What's in here

**`src/clamp.js`** — a new module holding the clamp state machine and tow
physics (`CLAMP`, `clampInfo`, `updateClamp`, `releaseTow`, `resetClamp`,
`towPenalty`, `towing`).

- **Hold `C`** to run the clamp channel on a disabled target.
  Requires range ≤ 48 m and relative speed ≤ 26 u/s, sustained for 4.0 s.
  Breaking either condition aborts the channel and you start over.
- **`X`** releases the tow.
- Once clamped the hulk is held at ~29 m by feedforward + `k = 1 - exp(-6 dt)`
  station-keeping, so it tracks cleanly through turns without rubber-banding.
- Tow value **150** salvage on recovery.

**The cost of the tow** — this is the point of the mechanic:

- Turn authority × **0.60**
- Top speed × **0.70**
- Boost inhibited entirely

You cannot fight well while towing. The playtest verdict was exactly the
target: *"capture mechanic feels good, and the turn rate suffers accordingly
when clamped."*

**HUD** (`src/hud.js`) — clamp prompt when a disabled hulk is in range, a
progress ring during the channel, and persistent tow status + salvage readout.

## Testing

120/120 checks pass on all three CI paths:

- `node smoke.mjs` (bundled `index.html`)
- `MODULES=1 node smoke.mjs` (raw ES modules)
- `SEED=42 node smoke.mjs` (alternate deterministic seed)

`index.html` is regenerated and the stale-bundle guard is clean.

## Scope notes

Salvage currently **only accrues** — spending it is the next milestone.
Contract board (DEAD ONLY / DEAD OR ALIVE / WANTED ALIVE), upgrade purchases,
eject penalty, energy pips, and the remaining roster (gunship, ring platform)
are deliberately deferred to `m2-contracts`.

Module order stays acyclic:
`math → config → state → world → audio → barks → combat → clamp → render → hud → ui → main`
