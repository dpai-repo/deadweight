/* Tuning defaults, hull manifest, weapons, AI bark text. Pure data. */

export const DEFAULTS={drift:3.5, cornerPct:50, turnRate:90, sens:1.0, strafe:40, pers:0.35, solid:true, darts:1};

export const HULLS={
  tug:{name:'TUG · DEADWEIGHT', rcsLimit:100,
    reason:'TOW WARRANTY VOID ABOVE 100 u/s — INSURER INTERLOCK ENGAGED.',
    note:'The clamp is collateral. The insurer watches the telemetry.'},
  interceptor:{name:'INTERCEPTOR · SPARROW', rcsLimit:140,
    reason:'LATERAL VANES SHEAR AT 140 u/s — REPLACEMENT COST: ONE (1) SPONSOR.',
    note:'Racing hull. The vanes are borrowed and the sponsor is watching.'},
  brick:{name:'BRICK · HAULER-9', rcsLimit:80,
    reason:'MASS ACTUATOR SATURATION AT 80 u/s — PHYSICS HAS FILED A COMPLAINT.',
    note:'Too much hull, not enough actuator. Newton sends invoices.'},
  oddity:{name:'ODDITY · UNNAMED', rcsLimit:160,
    reason:'RCS GEOMETRY NON-EUCLIDEAN ABOVE 160 u/s — DO NOT OBSERVE THRUSTERS.',
    note:'Salvaged from somewhere else. The manual is a warning label.'},
};

export const WEAPONS={
  bolts:{name:'BOLTS', color:'#ff5a5a', speed:700, cool:0.14, heat:0.085,
         hull:14, eng:3, engGlance:1, desc:'hull killer'},
  ion:{name:'ION', color:'#7ab8ff', speed:560, cool:0.20, heat:0.105,
       hull:2, eng:22, engGlance:8, desc:'engine killer · capture tool'},
};

export const MAXSPD=120, BOOSTSPD=220, ACCEL=42, DECEL=60, BRAKE=150, BOOST_ACCEL=160;

/* Phosphor contrast hierarchy. Tuned to the existing CRT palette rather than
   the raw brief values: the game renders additively ('lighter') over black,
   so perceived brightness runs hotter than a normal DOM swatch. Ratios are
   against the #050709 panel background.

   primary   ~16:1  active targets, headers, primary metrics
   secondary ~8:1   keybind text, contract summaries, inactive labels
   muted     ~5.0:1 flavour/subtext — WCAG AA floor, never below this
                    (#647a87 from the brief measures 4.49:1 vs #050709, just
                     under AA; nudged to #6b8290 so the floor actually holds)
   structure        wireframe, borders, dividers (not text)
   threat/ion       damage arcs, warnings */
export const UI={
  primary:'#e6f4f8',
  secondary:'#94aab5',
  muted:'#6b8290',
  hint:'#6e8694',
  sublabel:'#8ba3b0',
  structure:'#1e3a4a',
  pipOff:'#263844',
  pipEdge:'#4e6e82',
  track:'#385060',
  threat:'#ff4d4d',
  impact:'#ff9e2c',
  ion:'#38bdf8',
  ionPulse:'#a855f7',
  rowFill:'rgba(56,189,248,0.14)',
  // legacy accents kept — class colours are a game language, not chrome
  cyan:'#59e6ff', dim:'#1e5f6e', amber:'#ffb347', green:'#7dffa8', red:'#ff5a5a',
};

export const BARKS={
  boot:'Hardlight array at 61 percent. Within tolerance. Mine, not yours.',
  boost:'Afterburner lit. Do not tell the insurer.',
  strafe:'Lateral thrusters online. Docking equipment, repurposed.',
  kill:['Target reduced to component parts. Salvage rights pending.',
        'Confirmed. Logging the hull as "loose inventory".',
        'He is no longer a scheduling problem.'],
  disabled:'Engines dead. He is drifting. Clamp is offline — warranty.',
  deferred:'Hulk logged for deferred recovery. We will be back. Probably.',
  clampStart:'Clamp extending. Hold station. Try not to be shot.',
  clampDone:'Clamp locked. He is ours. Handling will suffer. Payment will not.',
  clampBreak:'Clamp withdrawn. Match speed and stay close.',
  towRelease:'Tow released. He is drifting again. So is our fee.',
  towHint:'Tow active. Afterburner inhibited — we are dragging a ship.',
  overheat:'Gun core overheat. The warranty does not cover enthusiasm.',
  cooled:'Gun core nominal. Resume hostilities.',
  takingFire:'We are being shot at. Filing that under "expected".',
  lockout:'Interlock. The insurer says no.',
  hit:['Regrettable. Rock: one. Hull: zero.','That asteroid came out of nowhere. Logged.',
       'Impact absorbed. Mostly by us.','The rock won that exchange.'],
  bountyFlees:'Bounty is running. He has decided the fee is not worth it.',
  contractCaptured:'Alive and aboard. The client will be pleased. We will be slower.',
  contractKilled:'Bounty closed. Fee logged. Extract when ready.',
  contractScrapped:'You killed a WANTED ALIVE. The client pays for breathing. Enjoy the scrap.',
  extracted:'Haul banked. Money is now real. Spend it before the next mistake.',
  eject:'Ejecting. Hold contents lost. Upgrades retained. Priorities intact.',
  extractPrompt:'Bounty resolved. Return to a nav buoy and hold [J] to extract.',
  needExtract:'Unbanked haul in the hold. Dying now would be expensive.',
  powerMove:'Power redistributed. Something is always worse now.',
  wreck:'Derelict on scope. Previous owner unresponsive.',
  hull:'Hull integrity poor. Salvage secured — priorities intact.',
  boundary:'Sensor range limit. The void out there is unbillable.',
  reboot:'Rebooting. Let us pretend that did not happen.',
  reset:'Reset. The lien survives everything.',
  idle:['Lien payment due in… never mind.','Clamp readiness: nominal. Ambition: pending.',
        'Sensor ghost at three o\'clock. Probably dust. Probably.',
        'Previous pilot left a note: "turn slower than you think."'],
};
