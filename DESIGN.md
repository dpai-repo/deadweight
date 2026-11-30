# DEADWEIGHT — Design Plan & Build Roadmap

*First-person vector space shooter · bounty-hunting scavenger sim*
Status: brainstorm converged 2026-11-17 · M0 flight toy ✅ · M0.5 lateral RCS ✅ ·
**M1 first kill built & tested (96/96 checks)** — DART, bolts/ion loadout, lead pip, shatter

> **Pitch:** Star Wars arcade's look, Elite's cockpit, a repo agent's loop.
> You fly a clamped-out salvage tug with a half-broken hardlight sensor display,
> hunting bounties through asteroid pockets — and the big money is bringing
> them in **alive**.

---

## 1. Design pillars

1. **The joust dance.** Combat is merge → shoot → blow past → knife-turn →
   re-merge. Throttle management *is* the skill, via corner speed.
2. **Capture is a different fight, never a better kill.** Bringing a bounty
   in alive costs precision, time, and handling — and pays in signature gear.
3. **The ship is a character.** The vector world is diegetic: a salvaged
   hardlight sensor display, 61% calibrated, glitching under damage.

## 2. Tone & fiction

- You are a **scrappy scavenger / repo agent**, not a licensed professional.
  Your clamp is worth more than your hull. You are paying down a **lien on
  your own ship** while repossessing everyone else's.
- **No windows.** The cockpit is a sealed hull; everything you see is the
  hardlight sensor rendering. This justifies wireframes, phosphor trails
  (sensor refresh), color-coded threats (sensor classification), and flicker.
- **Ship AI:** salvaged, half-broken, dry, wrong priorities.
  *"Hull breach imminent. Salvage secured."* Reboots mid-sentence occasionally.
- **Glitch rule: cosmetic, never informational.** Damage causes line jitter,
  red/cyan channel splits, slice displacement, HUD dropouts that reboot —
  but the radar never lies.
- Boot sequence every jump-in: `HARDLIGHT ARRAY 61% — RECALIBRATING…`
- Working title: **DEADWEIGHT** (towing captured ships + carrying debt).

## 3. Flight model (implemented in M0)

Arcade-leaning "Newtonian-ish": velocity chases the nose at a tunable rate.

| Parameter | Default | Range | Meaning |
|---|---|---|---|
| Drift assist | 3.5 /s | 0.5–8 | velocity→nose alignment rate (the drift dial) |
| Corner speed | 50% of max | 20–80% | speed of peak turn authority |
| Turn rate | 90°/s | 40–140 | max pitch rate at corner speed |
| Max speed | 120 u/s | — | cruise ceiling |
| Boost speed | 220 u/s | — | afterburner, 3s capacitor, 6s recharge |
| Brake | 150 u/s² | — | SPACE overlay; throttle setting preserved |
| Strafe RCS | 40 u/s | 0–60 | Q/E lateral; full ≤40 u/s, fades to the hull's interlock limit |

**RCS interlock (per-hull, M1).** Above its limit a hull gets *zero* lateral
authority, and the HUD prints that hull's own excuse. The balance rule is
delivered as ship characterisation — physics and finance, tongue firmly in cheek:

| Hull | Limit | Interlock message |
|---|---|---|
| **Tug** (flyable) | 100 u/s | `TOW WARRANTY VOID ABOVE 100 u/s — INSURER INTERLOCK ENGAGED.` |
| Interceptor | 140 u/s | `LATERAL VANES SHEAR AT 140 u/s — REPLACEMENT COST: ONE (1) SPONSOR.` |
| Brick | 80 u/s | `MASS ACTUATOR SATURATION AT 80 u/s — PHYSICS HAS FILED A COMPLAINT.` |
| Oddity | 160 u/s | `RCS GEOMETRY NON-EUCLIDEAN ABOVE 160 u/s — DO NOT OBSERVE THRUSTERS.` |

A red `RCS` line on the speed tape marks the limit; the AI adds *"Interlock.
The insurer says no."* This also makes the interlock a **hull identity dial**:
the Brick is a knife-fighter by necessity, the Oddity jinks at cruise.

**Turn authority curve** (the signature mechanic):
- at rest: 0.55 · at corner speed: **1.0** · at max speed: 0.45 · boosting: 0.2
- Verified: corner speed out-turns max speed ~2.2× (47° vs 21° in 0.75s).
- Yaw = 0.8× pitch rate; roll is speed-independent (1.15× rate).

**The three verbs:** BOOST (extend past the target) · CRUISE (merge) ·
CUT+BRAKE (knife-turn). The dance: blow past, hold Space, pitch 180°,
release, catch them drifting through their own turn.

**The finesse layer (M0.5): lateral RCS.** Q/E slide you sideways without
moving your nose — dodge bolt bursts while keeping guns on target, jink
during the clamp channel, precision-approach a drifting capture. Diegetic:
a repo tug has docking thrusters. Constraint that protects the joust
identity: **authority fades with speed** (full ≤40 u/s, zero at 130 —
nothing at boost, so extending stays a commitment). Strafe rides the drift
dial: velocity chases *nose + lateral command*, so release decays the slide
at the assist rate. Slider to 0 for the pure baseline A/B. Not a travel
mode; never equal-power 6DOF.

**Controls:** mouse = virtual joystick (reticle is a turn *command*, ship
chases it, springs to center; deadzone 0.05, expo 1.5) · W/S throttle ·
Space brake · Shift boost · A/D roll · **Q/E lateral RCS** ·
**LMB/F fire · TAB cycle target · G swap gun** · T tune panel ·
H help · M mute · R reset.

**HUD telltales:** nose marker (white) vs **prograde marker** (green
circle-with-wings = velocity vector). When they split, you're drifting —
or strafing. Amber chevron lights on the active RCS side. Cyan bracket on
the speed tape marks corner speed.

## 4. Combat (M1 — implemented)

- **Projectiles as glowing line segments** — dodgeable, readable. Player
  bolts inherit ship velocity; enemy bolts run 320 u/s so you can weave them.
- **Lead pip** (green X): quadratic intercept solved in the shooter's frame,
  using *relative* velocity, so it stays correct while you drift or strafe.
- **Two guns, one real choice** (pre-jump loadout, `G` to swap in flight):

| Gun | Speed | Hull/hit | Engine/hit (direct) | Glancing | Role |
|---|---|---|---|---|---|
| **BOLTS** | 700 u/s | 14 | 3 | 1 | hull killer — ~5 hits to kill |
| **ION** | 560 u/s | 2 | 22 | 8 | engine killer — 2 tail hits to disable |

- **Subsystems are geometric.** Engines are a separate hit sphere at the
  tail (`enginePos`), tested independently of the hull sphere. Aiming at the
  tail is what makes ion work; spraying centre mass gives glancing damage.
- **Heat**: sustained fire overheats (~3.7s bolts, ~5.4s ion), locks the gun
  until it cools to 30%. Trigger discipline is a skill.
- **DART**: 60 hull / 40 engines, 70°/s turn, orange, thin dart silhouette,
  live thruster tick that goes dark when disabled.
- **Enemy AI: attack runs** — `approach` (95 u/s, spawns facing you) →
  `attack` (4-round bursts inside 540m, needs 12° alignment) → `break`
  (118 u/s away, 2s) → `reposition` (orbit 620m) → approach. Rock avoidance
  blended into steering. Never pure pursuit.
- **DISABLED**: engines at zero → the dart drifts, tumbles, and stops
  shooting. Counted separately from kills. In M1 the hulk lingers 22s as a
  practice approach target, then is "logged for deferred recovery"; M2
  replaces that timer with the real clamp channel.
- **Disabled hulks don't hold a population slot** — disabling with ion
  brings in a fresh threat rather than dead-ending the pocket.
- Death juice: **wireframe shatter** — the mesh's own edge list becomes
  tumbling line segments with blast velocity, fading over ~2s.
- **Energy pips** (guns/shields/engines) still to come in M2.

### M1 balance probe (aim-bot, 30s runs)

| Pilot | Gun | Darts | First kill | Kills | Disables | Hull left |
|---|---|---|---|---|---|---|
| Sharp (90°/s, no error) | bolts | 1 | 3.3s | 5 | 0 | 100 |
| Sloppy (35°/s, ±26 aim error) | bolts | 1 | 6.9s | 3 | 0 | 75 |
| Sloppy | bolts | 3 | 7.8s | 2 | 0 | 61 |
| Sloppy | **ion** | 2 | 7.9s | **0** | **4** | 48 |

Reads exactly as designed: mastery is rewarded with untouched hull; ion
trades kills for disables and leaves you under more pressure. The capture
tool costs you — which is the point.

## 5. The capture economy

Three contract types on the board:

| Type | Rules | Purpose |
|---|---|---|
| **DEAD ONLY** | drones/ferals, no pilot; pure dogfight | keeps kill-builds valid |
| **DEAD OR ALIVE** (common) | alive pays ~2×, but costs precision + time + handling | the core decision |
| **WANTED ALIVE** (rare HVT) | kill = scrap value only; capture = **their signature module** | loot-table moments |

**Why capture is a different fight:**
1. **Precision** — engines are a small subsystem; overkill damage bleeds
   into hull. A missile into a wounded target halves your payday.
2. **Clamp channel** — ~4s lock at close range, while ignored escorts
   still shoot. Clear the pocket first, or strafe-jink around the target
   and tank the clamp.
3. **The tow** — a captured ship on the clamp wrecks your corner speed.
   The jump out gets spicy if anything is still alive.

**Loadout consequence (v1):** two gun choices pre-jump —
- **Bolts:** hull damage, the kill tool.
- **Ion:** shreds subsystems, barely scratches hull. The capture tool,
  near-useless in dead-only fights.
Contract → loadout → different fight. The 4-ship roster later widens this.

**HVT generation:** procedural ace (callsign, unique silhouette, one
behavior gimmick: kiter / drifter / flicker-cloak / escort commander) +
randomized escorts bought from a **threat budget** (risk tier = points;
darts cheap, gunships mid, ring platforms premium). Signature module
drops with rolled quality if captured alive; generic salvage if dead.
Random loot tables live on derelicts/crates, not on aces — aces feel
authored, not slot-machine.

## 5b. M2 balance probe

`node tools/probe-contracts.mjs` — an aim-bot flies generated contracts at each
risk tier. Kill lines fire bolts at the lead pip; capture lines disable escorts
with ion first, then close proportionally to a 30m station, brake to match, and
hold the clamp.

| Tier | Contract | Line | Outcome | Payout | Hull min |
|---|---|---|---|---|---|
| 1 | DEAD OR ALIVE | bolts / kill | killed | 450 | 100 |
| 1 | DEAD OR ALIVE | ion / capture | **captured** | **900** | 72 |
| 1 | WANTED ALIVE | bolts / kill | killed | **113** | 100 |
| 1 | WANTED ALIVE | ion / capture | **captured** | **1170** | 100 |
| 2 | DEAD OR ALIVE | bolts / kill | killed | 800 | 100 |
| 2 | DEAD OR ALIVE | ion / capture | **captured** | **1980** | 58 |
| 2 | WANTED ALIVE | bolts / kill | killed | **248** | 100 |
| 2 | WANTED ALIVE | ion / capture | **captured** | **2080** | 65 |
| 3 | DEAD OR ALIVE | bolts / kill | killed | 1290 | 79 |
| 3 | DEAD OR ALIVE | ion / capture | **captured** | **2000** | 58 |
| 3 | WANTED ALIVE | bolts / kill | killed | **250** | 100 |
| 3 | WANTED ALIVE | ion / capture | **captured** | **2600** | 58 |

**Reads as designed.** Capture pays ~2× and costs hull the kill line never
loses; WANTED ALIVE punished with bolts pays a quarter of the capture fee.
First kill lands in 2.5–3.3s, so the kill line stays fast and clean.

Two real bugs surfaced while building this probe:

1. **The disabled bounty despawned.** M1's 22s deferred-recovery timer deleted
   drifting hulks to keep the practice pocket flowing. Applied to a contract
   bounty it silently made the run unresolvable. Bounties are now exempt;
   practice hulks still recover. Locked by a regression test.
2. **The ring platform chased its anchor.** A 26 u/s turret cannot shadow a
   100 u/s bounty. Area denial now holds a *point* — the bubble you must enter
   to clamp and can leave if you'd rather not.

## 6. Core loop

1. **Contract board** — 2–3 offers: target, payout, risk tier, modifier
   ("escorted", "flees at 30% hull", "minefield").
2. **Pre-jump loadout** — bolts vs ion (v1); modules later.
3. **Jump in** — dust stretches to lines; arrive in a pocket: asteroids,
   a derelict, planet limb.
4. **The hunt** — bounty has unique silhouette + name tag among lesser
   hostiles; wounded targets **try to run** (chase-down through rocks).
5. **Salvage** — glowing pickups, tractor in range.
6. **Jump out / upgrade** — spend salvage. Hull zero = **eject: lose the
   cargo haul, keep upgrades.** Stakes without permadeath rage.

## 7. Enemy roster (color = class system)

| Silhouette | Color | Role |
|---|---|---|
| Thin dart | orange | interceptor — fast, fragile, hunts in pairs |
| Boxy brick | magenta | gunship — slow, heavy bolts, soaks damage |
| Spinning ring | yellow | turret platform — area denial around the bounty |
| Unique + name tag | white core, class trim | bounty ace, one gimmick each |

Setpiece (M3+): **capital-ship contract** — fly the length of a huge
wireframe hull popping turrets. The trench-run moment, earned by the
free-flight engine rather than scripted.

## 8. Ships & pilots (4×4 — design the seam now, build later)

The diegetic sensor display means **each ship renders the world
differently**: phosphor color, HUD frame, glitch personality. Ship
selection is partly aesthetic selection.

| Hull | Fantasy | Axis | Display personality |
|---|---|---|---|
| **Tug** (v1 starter) | clamp boat, weak guns, strong tow | capture | scavenged mil-surplus cyan, flickery |
| **Interceptor** | racing hull, fast, paper hull | kill | minimal HUD, huge FOV |
| **Brick** | gunship, tanky, slow turns | kill / capital work | chunky amber, miner-conversion |
| **Oddity** | alien-tech salvage, **loose flight assist** | expert drift | weird geometry, strange phosphor |

The **drift dial becomes a ship trait** (Oddity = the Newtonian expert
mode), not a global toggle. Pilots: one passive trait + wireframe
portrait (drawn in lines, flickering) + bark voice.
**Seam:** ships as plain data objects from day one; pilot traits as
modifier hooks; HUD theme as palette/frame config. Additive later.

## 9. Aesthetic & audio

- **Colored vectors:** white/cyan HUD, enemy classes in distinct colors.
- **Occlusion:** black-filled faces + edge strokes for ships/rocks
  (Battlezone-solid, readable in furballs); see-through for HUD/holograms.
- **Glow:** two-pass stroke (thick low-alpha + thin bright), `lighter`
  compositing. No shadowBlur on lines (slow); text glow only.
- **Phosphor persistence:** fade frame instead of clearing — decaying
  motion trails like a real vector monitor. (Scanlines are raster-CRT;
  vector CRTs = glow + persistence + slight line wobble.)
- **All-synth WebAudio:** detuned-oscillator engine hum pitched to
  throttle with a scavenger misfire rattle >75%, bandpass-noise boost
  whoosh, square-blip lasers, filtered-noise + sine-drop impacts,
  detuned boot chime. Zero assets.

## 9b. HUD readability pass (built, 326/326 tests)

Implemented alongside the M2 playtest; brief values were treated as
suggestions and tuned against the actual background.

- **Resolution scaling.** `VIEW.scale = clamp(innerHeight/900, 0.75, 2.2)`,
  synced to CSS `--ui-scale` on resize. Canvas text/reticle/margins scale
  via `VIEW.u = DPR × scale`; `hudSeg()` scales HUD stroke widths
  (`max(1, w×scale)`) while world strokes stay DPR-only. DOM overlays are
  all `rem` on `html{font-size:calc(16px × var(--ui-scale))}` — canvas and
  DOM scale identically. Scale comes from CSS height, **not** `VIEW.H`
  (device pixels would double-scale on retina).
- **Phosphor contrast hierarchy** vs `#050709`, all ratios measured and
  asserted in tests: primary `#e6f4f8` (17.9:1), secondary `#94aab5`
  (8.3:1), sublabel `#8ba3b0` (7.7:1), hint `#6e8694` (5.3:1), **muted
  floor `#6b8290` (5.0:1)** — the brief's `#647a87` measured 4.49:1
  against the real background (it was AA only vs pure black) and was
  rejected. Structural `#1e3a4a` is for lines/tracks only, never text.
  Threat `#ff4d4d` / impact `#ff9e2c`.
- **Directional damage indicators** (`src/damage.js`). Attacker vector
  walked back along shot velocity, projected into the **body frame**
  (basis r/u/f), screen angle `atan2(-ly, lx)`; hits from behind draw at
  1.10× radius with an inner tick instead of flipping ambiguously.
  Curved chevron on the reticle ring at `110 × VIEW.u`; kinetic
  crimson/amber, ion cyan/violet pulsing at 34 rad/s, crashes crimson.
  0.65s linear fade; hits within 15° merge (+0.35 strength, cap 2.5);
  max 12 arcs. Zero-distance hits ignored.
- **CONTACTS roster** — upper-left under KILLS/DISABLED/CAPTURED.
  `[INDEX] CALLSIGN · DIST · STATE` rows; selected row gets `▶`, primary
  text and a `rgba(56,189,248,0.14)` fill; badges: cyan DISABLED, muted
  DEAD ONLY, crimson when firing on you, plus BOUNTY/TOWED tags.
  **Row order is TAB traversal order** (same sort), so the number you
  read is the number of TABs away.
- **Targeted polish.** Splash decluttered — secondary binds (pips, J,
  B, T, R/M/H) live in the `[H]` overlay. Unallocated power pips are
  filled `#263844` with `#4e6e82` stroke (visible, not holes). Weapon
  title bold ~1.15rem, sublabel `#8ba3b0`, heat track `#385060` visible
  at 0%. Hotkey reminder ≥ `11px × scale` in `#6e8694`.

## 9c. Career persistence (built)

`src/save.js`, key `deadweight.career.v1`, version 1. Persists BANK
(salvage/lifetime/lost/ejects/runs), owned upgrades, lien state and
prefs — **never `WALLET.haul`**: an unextracted haul dies with the run,
closing the browser can't launder it. Written on every buy/bank/eject.
All loaded numbers are clamped (`num()`: NaN→0, negatives→0, upgrade
levels→max); corrupt/version-mismatched/blocked storage degrades to a
fresh career with a status line on the board (CAREER RESTORED / SAVED /
STORAGE UNAVAILABLE). The board shows the lien holder, balance and
delinquency tier so the debt is always visible.

## 9d. The lien arc — Meridian Acceptance Corporation

**MERIDIAN ACCEPTANCE CORPORATION** — "Your future, secured." — financed
the starter tug at 12,000cr principal, ACCT DW-0001. The lender is an
institution, not a villain: four divisions own the account as it
escalates. The letterhead changes; the tone never does.

| Tier | Division | Cockpit stamp |
|---|---|---|
| CURRENT | Meridian Acceptance Corp (origination) | LIEN RECORDED |
| LATE | Meridian Accounts Division | NOTICE ISSUED |
| DELINQUENT | Meridian Asset Recovery | RECOVERY PENDING |
| RECOVERY | Meridian Asset Recovery (escalated) | RECOVERY AUTHORIZED |
| REPOSSESSION | Meridian Special Assets | SPECIAL ASSETS REFERRAL |

**Built now:** the rename, the tier table with division/stamp/voice
strings, the diegetic cockpit stamp (a riveted plate on the dash, dim
at CURRENT, louder each tier, red under Special Assets, green TITLE
CLEAR on payoff), the division line on the contract board, and a
tier-aware Meridian comms bark on boot when the account is not current.
Tests assert the division escalation and the comms style rules.

### Communications style (binding for every Meridian string)

1. **Never angry, never emotional.** Threats are stated as procedures
   that will occur, never as intent. No exclamation points — Pell is
   the sole exception.
2. **Passive voice for harm, active voice for benefits.** "Your balance
   has been adjusted" vs. "We are pleased to credit your account."
3. **Euphemism dictionary:** repossession → "asset return"; repo squad →
   "field specialist"; taking your haul → "recovering company property";
   penalty → "adjustment"; hunting you → "visiting your operating area."
4. **Everything carries a reference number.** ACCT DW-0001 recurs like
   a collections caller ID.
5. **Gratitude scales with hostility.** The worse the news, the warmer
   the sign-off. "Thank you for your continued partnership" appears
   after they take your haul.

### The three agents (M3, shares machinery with bounty aces)

- **Pell — Asset Recovery.** Cheerful, relentlessly polite; treats
  repossession as customer service. The only exclamation points in the
  corporate corpus. *"Hi there! Pell, Meridian Asset Recovery. Lovely
  flying today. I'll need the hull, the haul, and — if it's not too much
  trouble — your cooperation. Two of those are optional."* Standard
  repo-squad lead; flies a tug like yours — you're being repo'd by your
  own ship.
- **Voss — Special Assets.** Cold, procedural. Uses your account number,
  never your name. Reads clause numbers aloud mid-combat. *"Account
  four-four-seven-one. Clause nine permits recovery at any coordinate.
  You were notified. This concludes the notification."* The
  repossession-tier ace: faster hull, ion-platform escort.
- **Ketter — Asset Recovery, veteran.** The only one who talks like a
  person. Twenty-two years of this; respects clean flying, quietly bends
  rules. *"You fly clean, I write 'asset surrendered voluntarily.' You
  run, I write the other word. Your call, kid."* Handler for the
  Associate program and the natural first named recovery encounter —
  dangerous, but leaves you an out, teaching the fairness rules
  in-fiction.

### Repo squads (design, not yet built)

May intervene in *normal contracts* when the player's haul is worth more
to them than the contract pays — the debt follows you into work.

- **Ion = charge, not health.** `ION` charge 0→1; SHD pips bleed it;
  full charge stalls the thrusters (momentum kept, RCS obeys the
  existing per-hull interlock), ENG pips shorten the reboot. **Stun-lock
  is the failure mode to design against:** post-reboot immunity window,
  diminishing charge on repeat hits, cap on simultaneous ion platforms.
- Repo tug ~105 u/s: clean (120) escapes, stock tow (84) gets caught,
  max-winch (102) barely loses, clean + 4 ENG (142) is comfortable.
- Fairness: never spawn on top of the player, guaranteed sensor warning,
  never dispatch while the player is dead-stick, always leave an out.
- **Repossession ≠ death:** lose the haul *and one financed upgrade*.
  Needs a death-spiral floor so a stripped player can still earn back.

### Associate Recovery Program (design, not yet built)

Meridian has been watching your capture stats — you've been disabling
ships and towing them home, so you're already doing their job. At
Delinquent tier or worse, a rare formulaic offer appears on the board
(`p ≈ 0.06×(tier−1) + 0.02×captures`, capped ~25%, cooldown after
decline/failure). Presented as recruitment, not charity:

> "Based on your demonstrated recovery aptitude, you have been
> pre-selected for the Meridian Associate Recovery Program. Meridian
> will advance a substantial payment against your lien. In exchange,
> you will perform a small number of recoveries on our behalf. This is
> an opportunity, not an obligation. Declining will not affect your
> standing.*  *Declining has been noted in your file."

- **The advance:** ~15% of remaining principal credited immediately,
  tracked separately so it can be clawed back.
- **The quota:** 3 recoveries. Targets are **delinquent debtors, not
  criminals** — pilots exactly like you, account numbers instead of
  bounties, some two payments from clear. Board renders these on
  Meridian letterhead; debtor barks should make the mirror land.
- **Collateral rule (decided):** the target hull is Meridian's
  collateral. **Destroying it bills you for the asset** — a steep
  adjustment and a failed recovery. These contracts are
  capture-mandatory in practice; the strongest push toward the
  capture-alive north star.
- **Protection:** repo squads stand down while Associate status is
  active ("your account is flagged: partner").
- **Increased hostility:** debtors know a repo man is coming — flee at
  higher hull thresholds, bring escorts, pockets skew hostile. You're
  the threat now.
- **Failure:** advance reversed + processing adjustment (~5% of
  principal), tier worsens. **Abandonment:** protection ends
  immediately, advance clawed back, early-termination fee.
  **Success:** advance becomes permanent *plus* additional forgiveness
  (~10%) — genuinely the fastest debt paydown, at the cost of doing
  Meridian's work. The protection you earn is the same protection
  denied to the people you're recovering.

### Payoff → trade-in

Clearing the lien flips the cockpit stamp to **TITLE CLEAR** for one
flight, then unlocks a trade-in offer on a new hull — written as
dental-clinic-meets-shady-used-car-dealer copy. This is the progression
route into the 4-hull roster (M4) as stakes intensify. The emotional
beat: the used-car pitch lands on the high of finally owning your ship.

## 10. Technical architecture

### Source layout (modularised after M1)

The M1 monolith (~67KB, 1,500 lines) was split into ES modules — now
**18** after M2 + the HUD/save pass — so a change costs one small file
read instead of the whole game. See `README.md` for the full workflow.

```
math → config → state → world → audio → barks → power → economy → save
     → contracts → combat → clamp → damage → render → hud → ui → board → main
```

- `src/*.js` — sources. One intentional cycle: `save ↔ economy`, safe
  because neither touches the other at module top level (function-body
  calls only). `main.js` owns all DOM/event wiring so
  `ui` never imports `main` (avoids ES-module TDZ traps).
- Shared mutable scalars live in exported containers — `S` (sim), `VIEW`
  (camera), `C` (combat), `I` (input) — because ES imports are read-only
  bindings. Objects (`ship`, `params`, `enemies`, …) export directly.
- `dev.html` loads real modules for development.
- `build.mjs` re-inlines everything into a single **`index.html`**, because
  the in-app file viewer is sandboxed with no network access. `index.html`
  is generated — never hand-edit it.
- `smoke.mjs` runs **both** paths: the bundle (what ships) and the real
  module graph (`MODULES=1`, catches bad imports/cycles). RNG is seeded, so
  the suite is deterministic; verified across 4 seeds.

### Rendering / simulation

- Canvas 2D, zero runtime dependencies.
- Quaternion orientation, body-frame angular velocity, exponential
  smoothing; velocity-chase flight law; dt clamped to 1/30.
- Manual 3D pipeline: camera-basis dot products, **near-plane line
  clipping**, perspective projection, backface culling + painter sort
  for solid meshes.
- **Line bucket batching:** segments grouped by color/width/alpha,
  one path per bucket, two strokes (glow + core). ~1500 segs/frame is easy.
- Speed cues: rotation-only starfield (orientation) + recycled near-field
  dust with velocity-proportional streaks (speed) + asteroids/wreck
  (scale) + wireframe planet limb (grounding).
- Damage glitch: self-drawImage slice displacement + ghost double-image
  + projection jitter. Cockpit struts lag the turn (loose mounting).
- Elite-style oval radar with vertical stems; wreck blip clamped to edge.
- Soft sector boundary (spring + warning). Hull regen after 5s.
- `window.__dw` debug hooks; headless smoke suite (`smoke.mjs`, **96 checks**):
  boot flow, flight law, corner-speed advantage, boost/brake, strafe
  authority/fade/decay, per-hull interlock limits, collisions, boundary,
  drift dial, loadout selection, heat/overheat, swept-sphere hit math,
  lead solver, bolt kill vs ion disable, shatter lifecycle, AI state cycle,
  population flow, panel wiring, aim-bot winnability, 30s combat soak.
- **M1 bugs caught by the suite** (worth remembering):
  1. Ion precision was dead — hit point was closest approach to the hull
     *centre*, so tail shots always read as glancing. Fixed by testing the
     engine sphere independently.
  2. Engine death registered a frame late (checked at next AI update) —
     moved to the damage application itself.
  3. Darts spawned facing away, wasting 2.6s turning around — now spawn
     oriented on the player.
  4. Disabled hulks held a population slot, so ion play dead-ended the
     pocket — slot now counts active darts only.

## 11. Milestones

- **M0 — flight toy ✅ (built, 41/41 tests)**
  Cockpit, dust, asteroids, wreck, buoys, planet, corner-speed law,
  boost/brake, lateral RCS, radar, glitch damage, synth audio, live
  tuning panel.
  *Acceptance: flying empty space feels good; the 180° knife-turn lands.*
- **M1 — first kill ✅ (built, 96/96 tests)**
  DART with attack-run AI, bolts/ion pre-jump loadout, geometric engine
  subsystem, lead pip, target box with hull/engine bars, off-screen target
  arrow, heat/overheat, wireframe shatter, DISABLED state, per-hull RCS
  interlock with its own excuse, DARTS 0–3 practice slider.
  *Acceptance: the first merge feels like a dogfight, not target practice.*
  **Awaiting pilot playtest.**
- **M2 — the loop ✅ (built, 234/234 tests, playtest-approved).**
  - **✅ Clamp + tow (built, 120/120 tests).** Hold `C` for 4s on a DISABLED
    hulk within 48m with relative speed <26 u/s. Channel collapses if you
    drift out, overspeed, or light the burner. Success → hulk towed 30m
    behind (velocity-feedforward station-keeping), salvage credited,
    **-40% turn / -30% top speed / afterburner inhibited**. `X` releases.
    Towed hulks are immune to your own fire and don't hold a population
    slot, so the pocket keeps flowing while you haul.
  - **✅ Contracts + economy (built, 234/234 tests).** Branch `m2-contracts`.
    - **Contract board** on boot: three offers spanning risk tiers, each with
      callsign, pocket, modifier, escort count, and **both payouts shown**
      (kill vs capture) so the loadout choice is informed.
    - **Three types:** DEAD ONLY (no pilot, capture impossible), DEAD OR
      ALIVE (capture 2×), WANTED ALIVE (kill pays **25% scrap**, capture 2.6×).
    - **Two pools:** HAUL (earned this run, at risk) vs BANK (extracted,
      spendable). Nothing is money until you fly home.
    - **Extraction:** once the bounty resolves, return within 260m of a nav
      buoy and press `J`. The tow home is the last fight.
    - **Eject:** hull zero under contract loses the entire haul, keeps bank
      and upgrades. Practice mode keeps the forgiving M1 reboot.
    - **Upgrades:** clamp servo, tow winch, hull plating, gun coolant, boost
      cell — 3 levels each, rising cost, permanent. The winch *eases* tow
      penalties but never removes them.
    - **Reactor pips:** 6 pips across guns/shields/engines, max 4 each.
      Adding always takes from another system. Baseline 2/2/2 is identity,
      so M0/M1 flight law is untouched until you move them.
    - **Full roster:** gunship (magenta, slow, heavy, stands off at 760m)
      and ring platform (yellow, area denial anchored to a *point*, not a
      ship — a 26 u/s turret cannot shadow a 100 u/s bounty).
    - **RUNNER** modifier: bounty flees below 35% hull.
  - **Pilot playtest: approved.** "Capture mechanic feels good, and the turn
    rate suffers accordingly when clamped"; contract system approved and
    generative of further ideas.
- **M2.5 — HUD readability + persistence ✅ (built, 326/326 tests).**
  Resolution scaling, measured WCAG contrast hierarchy, directional
  damage arcs, CONTACTS roster in TAB order, splash declutter, career
  save/restore with lien display on the board. See §9b–9d.
- **M3 — the world.** *Next.*
  - **Aces.** Procedural HVT: callsign, unique silhouette, one behaviour
    gimmick (kiter / drifter / flicker-cloak / escort commander). Currently
    every bounty is a tougher dart with a name — authored feel is missing.
  - **Threat budgets.** Risk tier = points spent on a mix (darts cheap,
    gunships mid, rings premium) instead of today's `escorts` counter.
  - **Signature modules.** WANTED ALIVE captured alive drops the ace's own
    module with rolled quality; killed pays generic scrap. This is the
    loot-table payoff the contract type already promises but doesn't deliver.
  - **Derelict/crate loot.** Random tables on scenery, not on aces, so aces
    stay authored rather than slot-machine.
  - Capture-alive polish, audio/juice pass.
  - **Meridian mechanics (§9d).** Repo squads (ion-charge stalls,
    fairness rules, repossession ≠ death), the Associate Recovery
    Program (advance + quota + collateral penalty + protection), and
    the three named agents — Pell, Voss, Ketter — built on the ace
    machinery above. Fiction, style guide, and cockpit stamp are
    already shipped; this is the engine that makes them bite.
  - (stretch) capital-ship contract setpiece.
- **M4 — the roster.** 4 ships / 4 pilots. The per-hull RCS interlock
  reasons are already written and data-driven; hulls need real stat
  differences and their own cockpits.
- **Later:** station pockets, vertical RCS. (The lien progression arc
  is now scoped under M3 — see §9d.)

## 12. Open questions

- Mouse sensitivity default (currently ×1.0, expo 1.5) — tune by feel.
- Clamp UX: hold-key channel vs fire-and-forget? (Leaning hold-key with
  a progress ring — interrupts if you boost away.)
- Tow handling penalty size — needs M2 playtest; should hurt, not cripple.
- Difficulty: escort counts per tier, bounty flee thresholds.
- Does the Oddity's loose assist need its own HUD drift readout? (Probably.)
- Vertical RCS (R/F or similar) later? Lateral-only for now; vertical
  doubles the dodge surface and may belong to a specific hull instead.

## 13. Tuning log

- 2026-11-17: M0 defaults set to joust preset (drift 3.5, corner 50%,
  turn 90°/s). Corner-vs-max turn advantage measured 2.2×. Boost turn
  authority 0.2 makes extending past a target safe but committed.
  Brake preserves throttle setting — hold through the turn, release to
  rebuild speed. All live-adjustable via the T panel.
- 2026-11-17 (M0.5): pilot feedback "good baseline, easy to control" →
  added Q/E lateral RCS as a finesse layer. Power 40 u/s (slider 0–60,
  0 = baseline A/B), authority full ≤40 u/s fading to zero at 130.
  Verified: nose stays fixed under strafe (f.z=1.000), prograde splits
  (vel.x≈39), release decays via drift dial, zero authority at boost.
  RCS hiss (2.4kHz bandpass noise), amber chevron on active side,
  cockpit lag sway, one-time AI bark. 41/41 checks.
- 2026-11-17 (M1): pilot approved strafe and asked for **per-hull lockout
  with tongue-in-cheek physics/financial reasons** → hull manifest with
  four distinct limits + messages; tug interlocks at 100 u/s (insurer).
  Combat tuned: DART 60/40, bolts 14 hull, ion 22 engine (direct) / 8
  (glancing), enemy bolts 7 damage, spawn 550–850m facing the player,
  attack runs at 430m, 4-round bursts. Respawn 3.5s, hulk recovery 22s.
  Default DARTS=1 for the first kill; slider to 3 for furball readability
  testing. 96/96 checks.
- 2026-11-29 (M2): pilot approved clamp + tow ("turn rate suffers accordingly
  when clamped") and then the contract economy. Balance probe confirms
  capture pays ~2x and costs hull the kill line never loses (tier 2:
  800 cr / hull 100 with bolts vs 1980 cr / hull 58 with ion). WANTED ALIVE
  killed with bolts pays 248 vs 2080 captured — the punishment reads.
  Two bugs found by the probe, not by the tests: the disabled bounty was
  despawning on M1's 22s recovery timer (making runs unresolvable), and the
  ring platform was chasing an anchor it could never catch. Added
  tools/check-imports.mjs to CI because the flat bundle scope hides missing
  sibling imports that only fail in the real ES module graph. 234/234.
