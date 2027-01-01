/* Card Vault: photo binder, set checklists, phone capture queue and review.
   Loaded after the main script in index.html and uses its helpers (state, api, render, openEdit...). */
(() => {
const LS = (k, d = '') => { try { return localStorage.getItem('cv_' + k) ?? d; } catch { return d; } };
const LSS = (k, v) => { try { localStorage.setItem('cv_' + k, v); } catch {} };
const PRIORITY = ['2026|topps chrome football', '2025|topps chrome football', '2025|panini prizm football'];
const V = {
  grade: {},
  set: LS('set', PRIORITY[0]), bset: LS('bset', PRIORITY[0]), bq: '', cols3: LS('cols3') === '1',
  sf: {filter: 'all', mode: 'any', finish: '', team: '', rookie: false, q: ''},
  scan: {auto: LS('autoset', '1') === '1', intent: LS('intent', 'add'), mode: LS('mode', 'page'), binder: LS('binder', 'Binder'), fillPage: '', paused: false},
  batches: [], queue: [], order: [], scroll: {}, own: {}, timing: JSON.parse(LS('timing', '[]')),
};
const el = () => $('#v2');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/* ---------- one matching function: which cards fill which checklist slots ---------- */
const nameKey = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’.]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(t => !['jr', 'sr', 'ii', 'iii', 'iv', 'v'].includes(t)).join('');
const isVar = c => /variation/i.test(`${c.variation || ''} ${c.pattern || ''} ${c.color || ''}`);
const isRegular = c => ['Base', 'Rookie'].includes(c.card_type) && !isVar(c);
function finishOf(c) {   // the exact version, without the serial number
  if (c.finish_state === 'unknown') return 'Finish not confirmed';
  if (isVar(c)) return c.variation || c.pattern || 'Variation';
  const p = c.pattern && c.pattern !== 'Base' ? c.pattern : '', col = c.color === 'Silver' && p ? '' : (c.color || '');
  return [col, p].filter(Boolean).join(' ') || 'Base';
}
const isTrueBase = c => finishOf(c) === 'Base';
const numSort = (a, b) => compare(a, b, 1);
function ownership(key) {
  if (V.own[key]) return V.own[key];
  const items = state.checklist.filter(x => setKey(x) === key).sort((a, b) => numSort(a.card_number, b.card_number));
  const byNum = new Map(items.map(x => [normNum(x.card_number), {x, copies: [], versions: new Map()}]));
  const byName = new Map(); for (const x of items) byName.set(nameKey(x.player), x);
  const o = {key, slots: [...byNum.values()], other: [], review: [], extras: [], unknown: [], cards: [], hasList: items.length > 0};
  for (const c of state.cards) {
    if (setKey(c) !== key || !live(c)) continue;
    o.cards.push(c);
    if (!isRegular(c) || !o.hasList) { o.other.push(c); continue; }
    const s = byNum.get(normNum(c.card_number));
    if (!s) { o.review.push({c, why: `#${c.card_number || '—'} is not on the regular checklist for this set`}); continue; }
    if (nameKey(c.player) !== nameKey(s.x.player)) {
      const at = byName.get(nameKey(c.player));
      o.review.push({c, why: `Logged as ${c.player} #${c.card_number}, but the checklist has ${s.x.player} at #${s.x.card_number}` +
        (at ? ` and ${at.player} at #${at.card_number}` : '') + '. Check the card itself.'});
      continue;
    }
    s.copies.push(c);
    const f = finishOf(c); if (!s.versions.has(f)) s.versions.set(f, []); s.versions.get(f).push(c);
    if (c.finish_state === 'unknown') o.unknown.push(c);
  }
  for (const s of o.slots) {
    s.any = s.copies.length > 0; s.base = s.copies.some(isTrueBase);
    for (const list of s.versions.values()) o.extras.push(...list.slice(1));
  }
  o.total = o.slots.length; o.any = o.slots.filter(s => s.any).length; o.base = o.slots.filter(s => s.base).length;
  o.physical = o.slots.reduce((t, s) => t + s.copies.length, 0); o.versions = o.slots.reduce((t, s) => t + s.versions.size, 0);
  return V.own[key] = o;
}
/* Insert, autograph and variation checklists. A card fills one of these only when its number AND player match a
   row; when the same number and player sit in two insert sets, the insert's name in the card's notes decides. */
const KIND_NAME = {insert: 'Inserts', auto: 'Autographs', relic: 'Relics', variation: 'Variations'};
function insertOwnership(key) {
  if (V.own['i|' + key]) return V.own['i|' + key];
  const rows = (state.inserts || []).filter(x => setKey(x) === key), subs = new Map(), idx = new Map();
  for (const x of rows) {
    const k = x.kind + '|' + x.subset; if (!subs.has(k)) subs.set(k, {kind: x.kind, name: x.subset, slots: []});
    const slot = {x, copies: []}; subs.get(k).slots.push(slot);
    const ik = normNum(x.card_number) + '|' + (x.kind === 'variation' ? 'v' : 'i'); if (!idx.has(ik)) idx.set(ik, []); idx.get(ik).push(slot);
  }
  const out = {subs: [...subs.values()], loose: [], hasList: rows.length > 0};
  const names = x => String(x.player).split(' / ').map(nameKey);
  for (const c of ownership(key).other) {
    let m = (idx.get(normNum(c.card_number) + '|' + (isVar(c) ? 'v' : 'i')) || []).filter(sl => names(sl.x).includes(nameKey(c.player)));
    if (m.length > 1) {   // what the card's own finish field says outranks the free-text notes
      const ws = sl => String(sl.x.subset).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      const pickBy = txt => { const sc = sl => ws(sl).filter(w => !['base', 'cards', 'rookie', 'rookies', 'chrome', 'variation'].includes(w) && txt.includes(w)).length;
        const best = Math.max(...m.map(sc)), n = m.filter(sl => sc(sl) === best); return best > 0 && n.length === 1 ? n : null; };
      m = pickBy(`${c.variation} ${c.pattern}`.toLowerCase()) || pickBy(String(c.notes).toLowerCase()) || []; }
    if (!m.length && !isVar(c)) {   // relics often print a code (RGR-OHN) where the checklist uses a plain number: go by player plus the set's name in the notes
      const txt = nameKey(c.notes), words = sl => nameKey(sl.x.subset).split(/[^a-z0-9]+/).filter(Boolean);
      const cand = out.subs.filter(sb => sb.kind !== 'variation').flatMap(sb => sb.slots).filter(sl => names(sl.x).includes(nameKey(c.player)) && words(sl).every(w => txt.includes(w)));
      const top = Math.max(0, ...cand.map(sl => words(sl).length)), best = cand.filter(sl => words(sl).length === top);
      if (best.length === 1 && /[a-z]/i.test(c.card_number || 'x')) m = best;
    }
    if (m.length === 1) m[0].copies.push(c); else out.loose.push(c);
  }
  for (const sb of out.subs) { sb.slots.sort((a, b) => numSort(a.x.card_number, b.x.card_number)); sb.have = sb.slots.filter(sl => sl.copies.length).length; }
  out.subs.sort((a, b) => (b.have > 0) - (a.have > 0) || Object.keys(KIND_NAME).indexOf(a.kind) - Object.keys(KIND_NAME).indexOf(b.kind) || a.name.localeCompare(b.name));
  return V.own['i|' + key] = out;
}
function insertSheet(i) {
  const sb = insertOwnership(V.set).subs[i]; if (!sb) return;
  V.order = sb.slots.flatMap(sl => sl.copies.map(c => c.id));
  $('#sheetTitle').textContent = sb.name;
  $('#sheetBody').innerHTML = `<p class="note" style="margin-top:0">${KIND_NAME[sb.kind]} · you have ${sb.have} of ${sb.slots.length}. Any finish counts.</p><div class="bgrid c3">${sb.slots.map(sl => sl.copies.length
    ? tile(sl.copies.find(c => imgSrc(c.front_image_path)) || sl.copies[0], {qty: sl.copies.length})
    : `<span class="bt"><span class="bt-img miss"><span class="bt-ph miss"><span class="n">#${esc(sl.x.card_number)}</span><b>${esc(sl.x.player)}</b><span>${esc(sl.x.team)}</span></span></span><span class="bt-cap"><b>#${esc(sl.x.card_number)} ${esc(sl.x.player)}</b><span>Missing</span></span></span>`).join('')}</div>`;
  $('#sheetDlg').showModal();
}
const slotHas = (s, f) => f.mode === 'base' ? s.base : f.mode === 'finish' ? s.versions.has(f.finish) : s.any;
// the Overview's "By set" row and the old checklist use the same counts
setProgress = key => { const o = ownership(key); return o.hasList ? [o.any, o.total] : null; };

/* ---------- finishes ---------- */
const RUNS = {teal: 299, yellow: 275, pink: 250, aqua: 199, blue: 150, green: 99, purple: 75, gold: 50, white: 30, orange: 25, black: 10, red: 5};
// Finishes whose print run does not follow the colour rule above (0 = not numbered).
const ODD_RUNS = {'Blue Logofractor': 0, 'Topps Logofractor': 0, 'Topps Refractor': 0, 'Red/White/Blue Refractor': 0, 'Tie Dye Geometric': 2, 'FrozenFractor': 5,
  'First Day Issue': 6, 'Superfractor': 1, 'Molten Mercury': 0};
// Panini sets: every base parallel with its print run (0 = not numbered). Looked up 2026-12-31 from Checklist Insider and
// ChecklistCenter, which agree except: Mosaic Tessellation is /15 or /25. Left out as unconfirmed: a plain "Green" Prizm,
// Mosaic "Cookies" and "Red and White Stripe".
const SET_RUNS = {
  // 2026 Topps Football (flagship paper): read 2027-01-01 from the Topps odds sheet plus Checklist Insider, Checklist Center
  // and Cardsmiths. Unsettled: Pink Holo Foil may be numbered /1200; the Walmart "& Blue" set has no published print runs.
  // Left out (on the sheet with no odds): Yellow/Purple/Blue Rainbow and Holo Foil, Green Diamante.
  '2026|topps football': {"Rainbow Foil": 0, "Holo Foil": 0, "Aqua Holo Foil": 0, "Pink Holo Foil": 0, "Aqua Rainbow Foil": 0, "Sandglitter": 0, "Diamante Foil": 0, "Pink Diamante Foil": 0, "Football": 0, "Topps Foilboard": 0, "Silver Crackle": 0, "White & Blue": 0, "Purple & Blue": 0, "Blue & Yellow": 0, "Green & Blue": 0, "Gold & Blue": 0, "Orange & Blue": 0, "Black & Blue": 0, "Union Jack Rainbow Foil": 0, "Union Jack Blue Rainbow Foil": 0, "Gold": 2026, "Independence Day": 76, "Black": 70, "Canvas": 50, "Camo": 25, "Green Holo Foil": 99, "Gold Holo Foil": 50, "Orange Holo Foil": 25, "Black Holo Foil": 10, "Red Holo Foil": 5, "Rose Gold Holo Foil": 1, "Green Rainbow Foil": 99, "Gold Rainbow Foil": 50, "Orange Rainbow Foil": 25, "Black Rainbow Foil": 10, "Red Rainbow Foil": 5, "FoilFractor": 1, "Gold Sandglitter": 50, "Orange Sandglitter": 25, "Black Sandglitter": 10, "Red Sandglitter": 5, "Gold Diamante Foil": 50, "Orange Diamante Foil": 25, "Black Diamante Foil": 10, "Red Diamante Foil": 5, "Green Football": 99, "Gold Football": 50, "Orange Football": 25, "Black Football": 10, "Red Football": 5, "Rose Gold Football": 1, "Big Ben": 59, "Tudor Rose": 5, "Crown Jewels": 1, "Printing Plate": 1},
  // 2025 Panini Select and Donruss Optic: read 2027-01-01 from Checklist Insider, cross-checked on Checklist Center (Select)
  // and Grading on the Curve (Optic). -1 = numbered, but the print run depends on the Select tier (see SELECT_TIER_RUNS).
  // Unsettled: Select Club Level Light Blue /99 (one source only); Optic Rated Rookie Neon Green /199 or /169.
  // Optic: the unnumbered list from Blue Glitter on is Rated Rookies only.
  '2025|panini select football': {"Silver Prizm": 0, "Silver Prizm Shock": 0, "Cosmic": 0, "Disco Prizm": 0, "Tiger Prizm": 0, "Zebra Prizm": 0, "Zebra Prizm Shock": 0, "White Sparkle": 0, "Black & Blue Prizm Shock": 0, "Black & Gold Prizm Shock": 0, "Black & Green Prizm Shock": 0, "Black & Orange Prizm Shock": 0, "Black & Red Prizm Shock": 0, "Green & Red Prizm Shock": 0, "Green & Yellow Prizm Shock": 0, "Pink Prizm Shock": 0, "Red & Blue Prizm Shock": 0, "Orange Prizm Shock": -1, "Tri-Color Prizm": -1, "Blue Prizm": -1, "Pink Prizm": -1, "Maroon Prizm": -1, "Red Prizm": -1, "Purple Prizm": -1, "Orange Prizm": -1, "Light Blue Prizm": -1, "Neon Green Prizm": -1, "Copper Prizm Shock": 899, "White Prizm Shock": 799, "Neon Green Prizm Shock": 699, "Purple Prizm Shock": 699, "Red Prizm Shock": 249, "Dragon Scale Prizm": 50, "Red Disco Prizm": 49, "Blue & Orange Prizm Shock": 35, "White Prizm": 35, "Blue Disco Prizm": 25, "Tie-Dye Prizm": 25, "Tie-Dye Prizm Shock": 25, "Pink Glitter Prizm": 15, "Gold Disco Prizm": 10, "Gold Dragon Scale Prizm": 10, "Gold Prizm": 10, "Gold Prizm Shock": 10, "Lucky Envelope": 8, "Neon Orange Pulsar Prizm": 7, "Green Disco Prizm": 5, "Green Prizm": 5, "Green Prizm Shock": 5, "Green & Black Snakeskin Prizm": 2, "Black Disco Prizm": 1, "Black Dragon Scale Prizm": 1, "Black Prizm": 1, "Black Prizm Shock": 1},
  '2025|panini donruss optic football': {"Holo": 0, "Fire": 0, "Freedom": 0, "Jazz": 0, "One Hundred": 0, "Red Stars": 0, "Rocket": 0, "Stars": 0, "White Sparkle": 0, "Blue Glitter": 0, "Blue Hyper": 0, "Blue Scope": 0, "Green Hyper": 0, "Green Velocity": 0, "Pink": 0, "Purple Scope": 0, "Purple Shock": 0, "Red Hyper": 0, "Red Mojo": 0, "Red Scope": 0, "Teal Velocity": 0, "Neon Blue": 399, "Aqua": 349, "Wave": 300, "Orange": 299, "Blue": 249, "Flex": 199, "Neon Green": 199, "Red": 149, "Pink Velocity": 99, "Orange Scope": 79, "Electricity": 75, "Purple": 60, "Blue Mojo": 55, "Lime Green": 50, "Team Logo": 32, "Black Pandora": 25, "Dragon": 24, "Footballs": 16, "Ice": 15, "Neon Yellow": 15, "Purple Stars": 15, "Gold": 10, "Green": 5, "Black": 1, "Gold Vinyl": 1, "Nebula": 1},
  // 2025 Panini Rookies & Stars base parallels, read 2027-01-01 from Checklist Insider, Checklist Center and Cardsmiths
  // (all three agree). Retail-only parallels may be missing: TCDb lists a "Rookie Exclusive Purple" the others do not.
  '2025|panini rookies & stars football': {"Green": 0, "Preferred": 0, "Red": 0, "Purple": 999, "Orange": 249, "True Blue": 149, "Preferred Red": 100, "Red and Blue": 49, "Preferred Gold": 25, "Ice FOTL": 22, "Gold": 10, "Black and Blue": 5, "Platinum": 1, "Preferred Black": 1},
  '2025|panini prizm football': {"Silver": 0, "Blue": 0, "Red": 0, "Pink": 0, "Press Proof": 0, "Snakeskin": 0, "Red White & Blue": 0, "Orange Ice": 0, "Green Ice": 0, "Green Wave": 0, "Pink Wave": 0, "Red Flash": 0, "Green Flash": 0, "Red Sparkle": 0, "White Sparkle": 0, "Black & Blue Checker": 0, "Black & Red Checker": 0, "Black & White Checker": 0, "Lazer": 0, "Neon Green Pulsar": 0, "Purple Pulsar": 0, "White Disco": 0, "No Huddle": 0, "Choice Tiger Stripe": 0, "Choice Blue Yellow & Green": 0, "Pandora": 400, "Orange": 249, "Blue Wave": 230, "Purple Ice": 225, "Hyper": 200, "Pigskin": 180, "Red Wave": 149, "Purple": 125, "Blue Ice": 99, "Purple Wave": 99, "Blue Sparkle": 96, "Green Scope": 75, "Orange Wave": 65, "Kangaroo": 61, "Super Bowl LX": 60, "Purple Power": 49, "Red Shimmer": 49, "Red & Yellow": 44, "Blue Shimmer": 35, "White": 35, "Navy Camo": 25, "Gold Sparkle": 24, "Panini Logo": 20, "Lotus Flower": 18, "Forest Camo": 15, "Purple Shimmer": 15, "Gold": 10, "Gold Shimmer": 10, "Gold Wave": 10, "Green Sparkle": 8, "Plum Blossom": 8, "Gold Vinyl": 5, "Green Shimmer": 5, "White Knight": 3, "Black Finite": 1, "Black Shimmer": 1, "Black Stars": 1, "No Huddle Blue": 125, "No Huddle Red": 99, "No Huddle Purple": 75, "No Huddle Pink": 25, "No Huddle Neon Green": 10, "Choice Red": 20, "Choice Cherry Blossom": 15, "Choice Blue": 14, "Choice Gold": 10, "Choice Nebula": 1},
  '2025|panini mosaic football': {"Mosaic": 0, "Silver": 0, "Green Mosaic": 0, "Red Mosaic": 0, "Genesis Mosaic": 0, "Honeycomb": 0, "Blue Scope": 0, "Purple Scope": 0, "Red Scope": 0, "Red Sparkle": 0, "White Sparkle": 0, "Camo Pink Mosaic": 0, "Camo Red Mosaic": 0, "Reactive Blue Mosaic": 0, "Reactive Purple Mosaic": 0, "Reactive Yellow Mosaic": 0, "No Huddle Silver Mosaic": 0, "Choice Peacock Mosaic": 0, "Choice Red & Green Mosaic": 0, "Cookies Mosaic": 0, "Red White Stripe": 0, "Orange": 199, "Silver Knight": 149, "Blue": 99, "Blue Sparkle": 96, "Purple": 49, "Red Wave": 27, "Orange Fluorescent": 25, "White": 25, "Gold Sparkle": 24, "Blue Fluorescent": 15, "Tessellation": 15, "Green Spectris": 13, "Pink Spectris": 13, "Gold": 10, "Gold Wave": 10, "Green Fluorescent": 10, "Pink Fluorescent": 10, "Green Sparkle": 8, "Gold Glitter": 5, "Black": 1, "No Huddle Blue": 99, "No Huddle Purple": 50, "No Huddle Pink": 20, "No Huddle Gold": 10, "No Huddle Black": 1, "Choice Fusion Red & Yellow": 89, "Choice Cherry Blossom": 20, "Choice Black Gold": 8, "Choice Nebula": 1},
};
const SELECT_TIER_RUNS = {"Orange Prizm Shock": "Concourse /499, Premier /399, Club /399", "Tri-Color Prizm": "Concourse /399, Premier /299, Club /249, Suite /199, Field /99", "Blue Prizm": "Concourse /249, Premier /175, Club /99, Suite /99, Field /75", "Pink Prizm": "Concourse /10, Premier /8, Club /6, Suite /4, Field 1/1", "Maroon Prizm": "Concourse only, /149", "Red Prizm": "Concourse /99, Club /49, Suite /49", "Purple Prizm": "Concourse /75, Premier /75", "Orange Prizm": "Concourse only, /49", "Light Blue Prizm": "Premier /99", "Neon Green Prizm": "Premier only, /49"};
// Select tiers by card number: Concourse 1-100, Premier Level 101-200, Club Level 201-300, Suite Level 301-400, Field Level 401-500.
const runOf = (l, key) => SET_RUNS[key] ? (SET_RUNS[key][l] || 0) : l in ODD_RUNS ? ODD_RUNS[l] : (RUNS[l.split(' ')[0].toLowerCase()] || 0);
const PATS = ['Red/White/Blue Refractor', 'Prism Refractor', 'Topps Refractor', 'Neon Pulse', 'Neon Burst', 'Logofractor', 'FrozenFractor', 'Superfractor', 'Molten Mercury', 'First Day Issue', 'Football Leather', 'X-Fractor', 'Refractor', 'RayWave', 'Pulsar', 'Geometric', 'Wave', 'Lava', 'Prism', 'Foil', 'Flash'];
const title = s => s.replace(/\b[a-z]/g, m => m.toUpperCase()).replace('X-fractor', 'X-Fractor').replace('Raywave', 'RayWave');
// Finishes that exist but are not on the retail odds sheet loaded above (hobby, jumbo, Breaker's Delight, Fanatics).
// Looked up 2026-12-31 from Checklist Insider, ChecklistCenter, Cardsmiths and the Topps odds sheet. "Other…" is always offered.
// Not settled by the sources: 2025 Neon Pulse may be numbered /400; 2026 Molten Mercury is /6 or /11.
const MORE_FINISHES = {
  '2025|topps chrome football': ["Prism Refractor", "Neon Pulse", "Geometric", "Topps Refractor", "Teal Refractor", "Aqua Refractor", "White Refractor", "Orange Refractor", "Black Refractor", "Red Refractor", "Pink Wave", "Aqua Wave", "Blue Wave", "Green Wave", "Purple Wave", "Gold Wave", "Orange Wave", "Black Wave", "Red Wave", "Teal Wave", "Yellow Wave", "Green Lava", "Purple Lava", "Gold Lava", "Orange Lava", "Black Lava", "Red Lava", "Green Football Leather", "Purple Football Leather", "Gold Football Leather", "Orange Football Leather", "Black Football Leather", "Red Football Leather", "Blue Geometric", "Green Geometric", "Purple Geometric", "Gold Geometric", "Orange Geometric", "Black Geometric", "Red Geometric", "Tie Dye Geometric", "FrozenFractor", "First Day Issue", "Superfractor", "Pink Refractor", "Blue Refractor", "Green Refractor", "Purple Refractor", "Gold Refractor", "Hot Pink X-Fractor", "Lime Green X-Fractor", "Pulsar", "RayWave", "Red/White/Blue Refractor", "Football Leather", "Blue Football Leather"],
  '2026|topps chrome football': ["Prism Refractor", "Neon Burst", "Neon Pulse", "Wave", "Geometric", "Topps Logofractor", "Blue Logofractor", "Yellow Refractor", "Aqua Refractor", "White Refractor", "Orange Refractor", "Black Refractor", "Red Refractor", "Aqua Lava", "Blue Lava", "Green Lava", "Purple Lava", "Gold Lava", "White Lava", "Orange Lava", "Black Lava", "Red Lava", "Blue Wave", "Green Wave", "Purple Wave", "Gold Wave", "White Wave", "Orange Wave", "Black Wave", "Red Wave", "White RayWave", "Orange RayWave", "Black RayWave", "Red RayWave", "Green Pulsar", "Purple Pulsar", "Gold Pulsar", "White Pulsar", "Orange Pulsar", "Purple Geometric", "Gold Geometric", "White Geometric", "Orange Geometric", "Black Geometric", "Red Geometric", "Tie Dye Geometric", "Molten Mercury", "FrozenFractor", "Superfractor", "Pink Refractor", "Blue Refractor", "Green Refractor", "Purple Refractor", "Gold Refractor", "RayWave", "Blue RayWave", "Green RayWave", "Purple RayWave", "Gold RayWave", "Pulsar", "Blue X-Fractor", "Green X-Fractor", "Purple X-Fractor", "Gold X-Fractor", "White X-Fractor", "Orange X-Fractor", "Black X-Fractor", "Red X-Fractor", "Football Leather", "Blue Football Leather", "Green Football Leather", "Purple Football Leather", "Gold Football Leather", "White Football Leather", "Orange Football Leather", "Black Football Leather", "Red Football Leather", "Red/White/Blue Refractor"],
};
function finishChoices(key) {   // from the Topps odds sheet where there is one, plus whatever is already in the collection
  const out = new Set(['Base', ...(MORE_FINISHES[key] || []), ...Object.keys(SET_RUNS[key] || {})]);
  const set = ODDS[key];
  if (set) for (const k of [...Object.keys(set.vet || {}), ...Object.keys(set.rookie || {})]) out.add(title(k));
  for (const c of state.cards) if (setKey(c) === key && c.finish_state !== 'unknown' && !isVar(c)) out.add(finishOf(c));
  return [...out];
}
function finishFields(label) {
  if (label === 'Base') return {color: '', pattern: 'Base'};
  const pat = PATS.find(p => label.toLowerCase().endsWith(p.toLowerCase()));
  if (!pat) return {color: '', pattern: label};
  if (pat === 'Red/White/Blue Refractor') return {color: 'Red/White/Blue', pattern: 'Refractor'};
  const col = label.slice(0, label.length - pat.length).trim();
  return {color: col || (['Refractor', 'X-Fractor', 'RayWave', 'Prism'].includes(pat) ? 'Silver' : pat === 'Football Leather' ? 'Brown' : ''), pattern: pat};
}
/* ---------- finish identification: ranked suggestions with the reasons, never a silent decision ---------- */
V.fin = {}; V.finAsked = new Set(); V.finAcc = {};
function finChoices(key) {
  const chrome = /topps chrome/.test(key);
  return finishChoices(key).filter(l => l !== 'Finish not confirmed').map(l => { const f = finishFields(l);
    const own = state.cards.find(c => setKey(c) === key && c.print_run && c.finish_state !== 'unknown' && finishOf(c) === l);
    return {label: l, color: f.color, pattern: f.pattern, run: own ? Number(own.print_run) : (chrome || SET_RUNS[key]) && f.pattern !== 'Base' ? runOf(l, key) : 0}; });
}
async function askFinish(targets) {   // targets: [{item_id, key} | {card_id, key}]
  const fresh = targets.filter(t => !V.finAsked.has(t.item_id ? 'i' + t.item_id : 'c' + t.card_id)).slice(0, 40);
  if (!fresh.length || RO) return false;
  const sets = {}; for (const t of fresh) { V.finAsked.add(t.item_id ? 'i' + t.item_id : 'c' + t.card_id); sets[t.key] ||= finChoices(t.key); }
  try { const r = await api('/api/finish/suggest', sendJSON('POST', {sets, targets: fresh})); Object.assign(V.fin, r.results); for (const t of fresh) { const id = t.item_id ? 'i' + t.item_id : 'c' + t.card_id; if (V.fin[id]) V.fin[id].key = t.key; } V.finAcc = r.accuracy || {}; await askQuote(Object.keys(r.results)); return true; } catch { return false; }
}
/* ---------- likely price: raw, PSA 8, 9, 10 ---------- */
V.prices = null; V.quote = {};
async function loadPrices() { if (RO) return; try { V.prices = (await api('/api/prices')).cards; } catch {} }
async function askQuote(tids) {   // what the card would be worth in each finish still in the running
  const items = [];
  for (const tid of tids) {
    const f = V.fin[tid]; if (!f || !f.ranked.length) continue;
    const src = tid[0] === 'c' ? state.cards.find(c => c.id === Number(tid.slice(1))) : (V.batches.flatMap(b => b.items).find(i => i.id === Number(tid.slice(1))) || {}).pick;
    if (!src || !src.card_number) continue;
    items.push({id: tid, year: Number(src.year), brand_set: src.brand_set, card_number: src.card_number, player: src.player,
      labels: f.ranked.slice(0, 4).map(r => ({label: r.label, ...finishFields(r.label)}))});
  }
  if (!items.length) return;
  try { Object.assign(V.quote, (await api('/api/prices/quote', sendJSON('POST', {items}))).items); } catch {}
}
const BASIS = {sold: (x) => `${x.n} sale${x.n === 1 ? '' : 's'}`, logged: () => 'logged', typical: x => `typical of your ${x.n} cards in this finish, any player`, model: () => 'rough guess'};
function ladderHTML(l, c) {
  if (!l || l.raw.value == null && l['10'].value == null) return '';
  const cell = (k, name) => { const x = l[k]; const soft = x.basis === 'model' || x.basis === 'typical' || (c && x.basis === 'logged' && (k === 'raw' ? isEst(c) : psaEst(c)));
    return `<div class="lad ${x.basis}"><small>${name}</small><b>${x.value == null ? '—' : (soft ? '~' : '') + money(x.value)}</b><i>${x.value == null ? 'no data' : BASIS[x.basis](x) + (soft && x.basis === 'logged' ? ', estimate' : '')}</i></div>`; };
  return `<div class="ladder">${cell('raw', 'Raw')}${cell('8', 'PSA 8')}${cell('9', 'PSA 9')}${cell('10', 'PSA 10')}</div>`;
}
const ladderNote = l => !l ? '' : Object.values(l).some(x => x.basis === 'model') ? '<p class="note" style="margin:4px 0 0">"Rough guess" is a rule of thumb from the raw price, not sales. Import sold listings in Market &amp; deals to replace it with real numbers.</p>' : '';
function quoteLine(tid, label) {
  const l = (V.quote[tid] || {})[label]; if (!l || l.raw.value == null) return '';
  const v = k => l[k].value == null ? '—' : (l[k].basis === 'sold' || l[k].basis === 'logged' ? '' : '~') + money(l[k].value);
  return `<small class="finpx">If so: raw ${v('raw')} · PSA 8 ${v('8')} · 9 ${v('9')} · 10 ${v('10')} <span>(${BASIS[l.raw.basis](l.raw)})</span></small>`;
}
// The picture cheat sheet. A finish's sample is one of the owner's own cards they confirmed as that finish: from this set
// if there is one, otherwise the same finish from the same product line in another year (and it says so).
const GUIDES = {
  '2026|topps chrome football': ['HobbyMonitor\'s picture guide to this set', 'https://www.hobbymonitor.com/insights/2026-topps-chrome-football-parallels-and-variations-how-to-spot-every-one-with-odds-and-checklists'],
  '2025|topps chrome football': ['Cardlines\' guide to Topps refractor patterns', 'https://cardlines.com/topps-refractors-guide/'],
  '2026|topps football': ['HobbyMonitor\'s guide to the same foils in the basketball set', 'https://www.hobbymonitor.com/insights/2026-27-topps-flagship-basketball-parallels-and-variations-how-to-spot-every-one-with-odds'],
};
function sampleOf(label, key) {
  const line = k => String(k).split('|')[1] || '', ok = c => c.finish_state === 'confirmed' && !c.deleted_at && c.front_image_path && finishOf(c).replace(/^Brown (?=Football Leather)/, '') === label;
  const mine = state.cards.filter(ok), c = mine.find(c => setKey(c) === key) || (label === 'Base' ? null : mine.find(c => line(setKey(c)) === line(key)));
  if (!c) return '';
  const src = imgSrc(c.front_image_path), other = setKey(c) !== key;
  return `<span class="fsamp" title="Your ${esc(c.player)} ${esc(c.card_number)}${other ? ' from ' + esc(setName(setKey(c))) : ''}. Tap to enlarge."><img src="${src}" alt="" loading="lazy" data-zoom><img class="near" src="${src}" alt="" loading="lazy" data-zoom>${other ? `<small>from ${esc(String(c.year))}</small>` : ''}</span>`;
}
// Where HobbyMonitor's 2026 Topps Chrome Football guide shows a real photo of each family (sections read 2027-01-01).
// The same families exist in 2025 Chrome, so that set points here too and says it is the 2026 guide.
const HM = 'https://www.hobbymonitor.com/insights/2026-topps-chrome-football-parallels-and-variations-how-to-spot-every-one-with-odds-and-checklists#';
const HM_AT = [['lava', 'lava-refractors-every-format'], ['frozen', 'frozenfractor-and-superfractor'], ['superfractor', 'frozenfractor-and-superfractor'],
  ['geometric', 'breaker-delight-exclusives-geometric'], ['pulsar', 'hanger-exclusives-pulsar'], ['logofractor', 'fanatics-exclusives-logofractor'],
  ['x-fractor', 'mega-and-value-exclusives'], ['raywave', 'mega-and-value-exclusives'], ['football leather', 'mega-and-value-exclusives'], ['red/white/blue', 'mega-and-value-exclusives'],
  ['prism', 'hobby-and-jumbo-exclusives'], ['neon', 'hobby-and-jumbo-exclusives'], ['wave', 'hobby-and-jumbo-exclusives'], ['molten', 'hobby-and-jumbo-exclusives'],
  ['refractor', 'refractors-every-format'], ['base', 'the-base-parallels']];
function guidePic(label, key) {
  if (!/topps chrome football/.test(key)) return '';
  const at = HM_AT.find(([w]) => label.toLowerCase().includes(w)); if (!at) return '';
  return `<a class="fweb" href="${HM}${at[1]}" target="_blank" rel="noopener">photo in the ${key.startsWith('2026') ? '' : '2026 '}guide</a>${label === 'Base' ? '' : ' · '}`;
}
const webPics = (label, key) => label === 'Base' ? '' : `<a class="fweb" href="https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${setName(key)} ${label}`)}" target="_blank" rel="noopener">more pictures</a>`;
function guideBody(ls, key) { return `<dl class="fdesc">${ls.map(l => `<dt>${esc(l)}</dt><dd>${sampleOf(l, key)}${esc(describeFinish(l, key))} ${guidePic(l, key)}${webPics(l, key)}</dd>`).join('')}</dl><p class="sub">Pictures are your own cards that you confirmed. The words are the usual traits of each kind of finish, not checked card by card against this set. The serial number and the word on the back are the firm tests.${GUIDES[key] ? ` <a href="${GUIDES[key][1]}" target="_blank" rel="noopener">${esc(GUIDES[key][0])}</a>` : ''}</p>`; }
document.addEventListener('toggle', e => { const d = e.target; if (d.open && d.dataset && d.dataset.guide && !d.querySelector('dl')) d.insertAdjacentHTML('beforeend', guideBody(JSON.parse(d.dataset.ls), d.dataset.guide)); }, true);
function finBlock(tid, current) {
  const f = V.fin[tid]; if (!f || !f.ranked.length) return '';
  const top = f.ranked.filter((r, n) => n === 0 || r.score > 0).slice(0, 3).filter(r => r.label !== f.guess);
  const mine = f.guess ? `<button type="button" class="finopt" data-finish="${esc(f.guess)}" aria-pressed="${f.guess === current}"><b>${esc(f.guess)} <span class="muted" style="font-weight:400">· the app's pick, tap if right</span></b><small>${esc(f.why || '')}</small>${quoteLine(tid, f.guess)}</button>` : f.why ? `<p class="note" style="margin:6px 0"><b style="display:inline">Why it is asking:</b> ${esc(f.why)}</p>` : '';
  return `<div class="finsug">${mine}<span class="sub">Likeliest, with the reason${f.only ? ` · the serial /${f.run} fits only ${esc(f.only)}` : ''}</span>${top.map(r =>
    `<button type="button" class="finopt" data-finish="${esc(r.label)}" aria-pressed="${r.label === current}"><b>${esc(r.label)}</b><small>${esc(r.why.join(' · ') || 'nothing rules it out')}</small>${quoteLine(tid, r.label)}</button>`).join('')}
    ${lookFor([...(f.guess ? [f.guess] : []), ...top.map(r => r.label)], f.run, f.stamp, f.back_read, f.key)}<span class="sub">${f.known ? `Compared with ${f.known} of your photographed cards from this set.` : 'No photographed cards with a known finish in this set yet, so this rests on the serial, the back stamp and border colour only.'}</span></div>`;
}
/* ---------- what to look for on the card itself, when the app cannot settle the finish ---------- */
const TELLS = {   // general Topps Chrome traits, not checked against this year's cards one by one
  'Preferred': 'The word "Preferred" repeats in the background of the design (per Checklist Insider, for Panini Rookies & Stars).',
  'Base': 'Plain mirror-silver chrome. Tilt it under a light: the shine stays silver, with no rainbow and no repeating pattern.',
  'Refractor': 'Tilt it under a light: a smooth rainbow sweeps across the whole card, with no repeating shapes in it.',
  'X-Fractor': 'A grid of small squares, like a checkerboard, across the whole card. Easiest to see in the background behind the player.',
  'Prism': 'A pattern of small triangles that breaks the light into a rainbow.',
  'RayWave': 'Rippling bands of light across the background. Easy to mix up with Lava in a photo.',
  'Wave': 'A tight rippled texture over the whole card, like the surface of water.',
  'Lava': 'Glowing, wavy blobs of colour behind the player, like a lava lamp.',
  'Pulsar': 'A dotted sparkle across the card, like a field of small lights.',
  'Geometric': 'A mosaic of small triangles and diamonds.',
  'Shimmer': 'Fine glitter-like sparkle that twinkles as you tilt it, with no clear shapes.',
  'Speckle': 'Scattered small flecks or dots.',
  'Mini-Diamond': 'A tight pattern of tiny diamonds.',
  'Negative': 'The photo looks like a film negative, with light and dark swapped.',
  'Football Leather': 'A pebbled border that looks like the grain of a football. Some listings call it Pigskin.',
  'Flash': 'Bright streaks or bursts of light in the background.',
  'Foil': 'A flat foil shine rather than a rainbow.',
  'Superfractor': 'A gold swirl finish, numbered 1/1.',
};
// What a finish looks like, by the words in its name. Longest name first, so "Football Leather" wins over "Leather".
// These are the usual traits of each kind of finish, written from the names and the makers' usual designs; they have
// not been checked card by card against this year's sets.
const LOOKS = [
  ['red white & blue', 'Three colours together: red, white and blue.'], ['red/white/blue', 'A border split red and blue around the frame.'],
  ['white knight', 'The Panini logo is added to the frame of the design (per Checklist Insider).'],
  ['press proof', 'Said to have a matte finish rather than a shine (one thin source, so treat as a hint).'],
  ['rainbow foil', 'A smooth sheen that shifts through the rainbow as you tilt the card.'], ['holo foil', 'Small jagged flakes of foil, like cracked ice, all over the photo.'],
  ['sandglitter', 'Fine glitter over the whole card.'], ['diamante', 'A pattern of shattered-glass triangles.'], ['foilfractor', 'Gold foil across the whole card.'],
  ['foilboard', 'The Topps logo repeated in the foil.'], ['crackle', 'A cracked, crazed surface.'], ['union jack', 'The British flag in the design.'],
  ['tie-dye', 'Several colours swirled together, like tie-dye.'], ['zebra', 'Zebra stripes.'], ['tiger', 'Tiger stripes.'], ['dragon scale', 'Overlapping scales.'],
  ['football leather', TELLS['Football Leather']], ['pigskin', 'A pebbled texture like the surface of a football.'],
  ['first day issue', 'Carries a "First Day Issue" stamp.'], ['molten mercury', 'Splashes of shiny metallic colour, like spilled mercury.'],
  ['mini-diamond', TELLS['Mini-Diamond']], ['logofractor', 'Small maker logos repeated across the background.'], ['panini logo', 'Small Panini logos repeated across the background.'],
  ['frozenfractor', 'A frosted, icy crackle across the background in blue and silver. Its serial counts down, written like -5/0.'], ['superfractor', TELLS.Superfractor], ['x-fractor', TELLS['X-Fractor']],
  ['prism', TELLS.Prism], ['refractor', TELLS.Refractor], ['raywave', TELLS.RayWave], ['wave', TELLS.Wave], ['lava', TELLS.Lava],
  ['pulsar', TELLS.Pulsar], ['geometric', TELLS.Geometric], ['shimmer', TELLS.Shimmer], ['speckle', TELLS.Speckle],
  ['negative', TELLS.Negative], ['flash', TELLS.Flash], ['foil', TELLS.Foil], ['tie dye', 'Several colours swirled together, like tie-dye.'],
  ['neon', 'Streaks of colour bursting out from behind the player.'], ['fluorescent', 'Very bright, glowing colour.'],
  ['checker', 'A checkerboard of the two colours named.'], ['snakeskin', 'A scaly texture like snakeskin.'], ['tiger stripe', 'Tiger stripes across the card.'],
  ['camo', 'Camouflage blotches.'], ['honeycomb', 'A pattern of six-sided cells, like honeycomb.'], ['sparkle', 'Packed with tiny glittering dots.'],
  ['glitter', 'Packed with tiny glittering dots.'], ['disco', 'Small round dots all over, like a disco ball.'], ['lazer', 'Thin straight lines of light crossing the card. Said to come only from blaster boxes.'],
  ['scope', 'Rings of small dots spreading out from the middle.'], ['ice', 'Jagged shards, like cracked ice.'], ['cherry blossom', 'Blossom flowers in the background.'],
  ['plum blossom', 'Blossom flowers in the background.'], ['lotus flower', 'Lotus flowers in the background.'], ['stars', 'Small stars in the background.'],
  ['genesis', 'A burst of many colours.'], ['nebula', 'Many colours swirled like a galaxy.'], ['pandora', 'Many colours blended together.'],
  ['reactive', 'A blotchy ripple pattern in the colour named.'], ['tessellation', 'Interlocking repeated shapes.'], ['spectris', 'Fine lines that split the light into colours.'],
  ['preferred', TELLS.Preferred], ['no huddle', 'Comes only from No Huddle boxes.'], ['choice', 'Comes only from Choice boxes.'], ['fotl', 'First Off The Line: from online-only boxes.'],
  ['mosaic', 'Small angular tiles across the whole card, like a mosaic.'],
];
const COLOUR_WORDS = ['red', 'blue', 'green', 'purple', 'gold', 'orange', 'pink', 'white', 'black', 'teal', 'aqua', 'yellow', 'silver', 'navy', 'platinum'];
function describeFinish(label, key) {
  const shiny = /chrome|prizm|mosaic|select|optic|finest/.test(key || ''), low = label.toLowerCase(), parts = [];
  if (label === 'Base') return shiny ? TELLS.Base : 'The plain version: no added colour, no pattern, no serial number.';
  if (low === 'holo') return 'The plain rainbow-shine version with no added colour: Optic\'s name for what Prizm calls Silver. Not numbered.';
  if (low === 'football' || / football$/.test(low) && !low.includes('leather')) return `${low === 'football' ? '' : label.split(' ').slice(0, -1).join(' ') + ' colouring. '}A football pattern; sources say no more than that. From Value Blaster boxes. ${runOf(label, key) ? 'Numbered: stamped with a serial out of ' + runOf(label, key) + '.' : 'Not numbered.'}`;
  if (low === 'silver') return (/prizm/.test(key || '') ? 'The rainbow-shine version with no added colour. The back says PRIZM.' : 'Smooth rainbow shine with no added colour and no tile pattern.') + ' Not numbered.';
  const cols = COLOUR_WORDS.filter(c => new RegExp('\\b' + c + '\\b').test(low));
  if (cols.length && !/red.white.*blue/.test(low)) parts.push(`${cols.map(c => c[0].toUpperCase() + c.slice(1)).join(' and ')} colouring${cols.length === 1 ? ', most visible in the border' : ''}.`);
  const seen = new Set();
  for (const [w, t] of LOOKS) if (low.includes(w) && ![...seen].some(x => x.includes(w)) && !(w === 'refractor' && seen.size)) { seen.add(w); parts.push(t); }
  if (!parts.length) parts.push('No description yet for this one.');
  const run = runOf(label, key);
  parts.push(run < 0 ? `Numbered; the print run depends on the tier: ${SELECT_TIER_RUNS[label] || 'varies'}.` : run === 1 ? 'One of one: stamped 1/1.' : run ? `Numbered: stamped with a serial out of ${run}.` : 'Not numbered.');
  return parts.join(' ');
}
const tellFor = pat => TELLS[pat] || TELLS[Object.keys(TELLS).find(k => k !== 'Base' && pat.toLowerCase().includes(k.toLowerCase())) || ''] || '';
function lookFor(labels, run, stamp, backSeen, key) {
  const c = [...new Set(labels)].map(l => { const f = finishFields(l); return {label: l, color: f.color, pattern: f.pattern, run: l === 'Base' ? 0 : key ? runOf(l, key) : RUNS[l.split(' ')[0].toLowerCase()] || 0}; });
  if (c.length < 2) return '';
  const steps = [], hasBase = c.some(x => x.label === 'Base'), numbered = c.filter(x => x.run);
  if (!run && numbered.length) steps.push(`<b>Look for a stamped serial number</b> (like 12/50), on the back first, then the front. ${numbered.map(x => `/${x.run} means ${esc(key && SET_RUNS[key] ? x.label : x.label.split(' ')[0])}`).join('; ')}. ${c.some(x => !x.run) ? `No number at all points to ${esc(c.filter(x => !x.run).map(x => x.label).join(' or '))}.` : ''} <span class="muted">These print runs are the usual Topps Chrome ones; I have not checked each against this year's odds sheet.</span>`);
  if (hasBase && !stamp) steps.push(`<b>Read the small print on the back</b>, near the card number${backSeen ? ' (I could not find it in your photo)' : ''}. If it says REFRACTOR or names a parallel, it is not base. Base has no such word.`);
  if (hasBase) steps.push(`<b>Tilt it under a light.</b> ${TELLS.Base} Any rainbow or pattern means a parallel.`);
  const pats = [...new Set(c.filter(x => x.label !== 'Base').map(x => x.pattern))];
  for (const p of pats) { const t = tellFor(p); if (t) steps.push(`<b>${esc(p)}:</b> ${t}`); }
  const cols = [...new Set(c.filter(x => x.color && !['Silver', 'Brown'].includes(x.color)).map(x => x.color))];
  if (cols.length > 1) steps.push(`<b>Check the border colour in daylight</b>, not under a warm lamp: ${cols.map(esc).join(' or ')}. Gold and orange, or blue and purple, are the pairs that get mixed up; the serial number settles it.`);
  if (!steps.length) return '';
  return `<details class="look" open><summary>What to look for on the card</summary><ol>${steps.map(x => `<li>${x}</li>`).join('')}</ol><p class="sub">If it is still not clear, leave it as "not confirmed". A close-up of the card tilted under a light, front and back, is the best thing to send me.</p></details>`;
}
const backPic = c => imgSrc(c.back_image_path) ? `<div class="fcback"><span class="sub">Back of the card (tap to enlarge)</span><img loading="lazy" src="${esc(imgSrc(c.back_image_path))}" alt="Back of the card" data-zoom></div>` : '<span class="sub">No back picture for this card.</span>';
function accLine() {
  const rows = Object.entries(V.finAcc).filter(([, a]) => a.tested >= 10);
  if (!rows.length) return '<p class="note">How often the finish suggestions are right has not been measured yet: that needs at least 10 photographed cards with a known finish in a set.</p>';
  return `<p class="note">Measured on your own photographed cards (each one hidden and guessed from the others, by look alone): ${rows.map(([k, a]) => `${esc(setName(k))} right first time ${a.top1} of ${a.tested}, in the top three ${a.top3} of ${a.tested}`).join('; ')}.</p>`;
}
function finishPicker(key, serial, stamp, current) {
  const run = Number((String(serial || '').match(/\/\s*(\d+)/) || [])[1]) || 0;
  let list = finishChoices(key);
  if (run) list = list.filter(l => runOf(l, key) === run).concat(list.filter(l => runOf(l, key) !== run && l !== 'Base'));
  const hint = [run ? `Serial /${run} narrows it to the first ${list.filter(l => runOf(l, key) === run).length || 0} choices; colour and serial alone do not decide the pattern.` : '',
    stamp ? `The back reads ${stamp}.` : ''].filter(Boolean).join(' ');
  const chip = l => `<button type="button" class="chipb" data-finish="${esc(l)}" title="${esc(describeFinish(l, key))}" aria-pressed="${l === current}">${esc(l)}</button>`;
  // built only when opened: with sample pictures for every finish of every card on the Review screen the page was
  // thousands of elements and froze (2027-01-01)
  const guide = ls => `<details class="look" data-guide="${esc(key)}" data-ls="${esc(JSON.stringify(ls))}"><summary>What each of these looks like (${ls.length})</summary></details>`;
  // With no serial read, the everyday finishes come first and the numbered ones fold away: a numbered card shows its stamp.
  const rare = run ? [] : list.filter(l => runOf(l, key) !== 0 && l !== current), main = list.filter(l => !rare.includes(l));
  return `<div class="chips" style="flex-wrap:wrap;overflow:visible">${main.map(chip).join('')}
    <button type="button" class="chipb" data-finish="__other">Other…</button></div>
    ${guide(main)}
    ${rare.length ? `<details class="look"><summary>Numbered finishes (${rare.length}): only if the card has a serial stamp like 23/99</summary><div class="chips" style="flex-wrap:wrap;overflow:visible">${rare.map(chip).join('')}</div>${guide(rare)}</details>` : ''}${hint ? `<p class="note">${esc(hint)}</p>` : ''}`;
}

/* ---------- tiles ---------- */
function tileBg(c) {
  const k = String(c.color || '').trim().toLowerCase(), col = SW[k];
  return k.startsWith('red/white/blue') ? 'linear-gradient(160deg,#b0353a 0 34%,#c9ced4 34% 66%,#2e63c2 66%)'
    : col ? `linear-gradient(160deg,${col},color-mix(in srgb,${col} 35%,#000))` : finishOf(c) === 'Base' ? 'linear-gradient(160deg,#2b3644,#161d27)' : 'linear-gradient(160deg,#8c96a3,#3c444f)';
}
function tile(c, opt = {}) {
  const src = imgSrc(c.front_image_path), n = opt.qty || 1, dark = ['white', 'yellow', 'silver', 'lime green'].includes(String(c.color || '').toLowerCase());
  const body = src ? `<img loading="lazy" decoding="async" src="${esc(src)}" alt="" referrerpolicy="no-referrer">`
    : `<span class="bt-ph" style="background:${tileBg(c)};color:${dark ? '#111' : '#fff'}"><span class="n">#${esc(c.card_number || '—')}</span><b>${esc(c.player)}</b><em>No photo yet</em></span>`;
  return `<button class="bt" data-id="${c.id}"><span class="bt-img">${body}${n > 1 ? `<span class="bt-q">×${n}</span>` : ''}${opt.flag ? `<span class="bt-flag">${esc(opt.flag)}</span>` : ''}</span>
    <span class="bt-cap"><b>#${esc(c.card_number || '—')} ${esc(c.player)}</b><span>${c.raw_comp != null ? `<i class="cv${isEst(c) ? ' est' : ''}">${isEst(c) ? '~' : ''}${money(c.raw_comp)}${n > 1 ? ' ea' : ''} </i>` : ''}${esc(opt.cap || finishOf(c) + (c.serial_num ? ' · ' + c.serial_num : ''))}</span></span></button>`;
}
const missTile = x => `<button class="bt" data-miss="${esc(x.card_number)}"><span class="bt-img miss"><span class="bt-ph miss"><span class="n">#${esc(x.card_number)}</span><b>${esc(x.player)}</b><span>${esc(x.team)}</span></span></span>
  <span class="bt-cap"><b>#${esc(x.card_number)} ${esc(x.player)}</b><span>Missing</span></span></button>`;
const setName = key => (allSets().find(([k]) => k === key) || [key, key.replace('|', ' ')])[1];
const setChips = (cur, withAll, attr) => `<div class="chips">${withAll ? `<button class="chipb" ${attr}="" aria-pressed="${!cur}">All sets</button>` : ''}${
  [...allSets()].sort((a, b) => (PRIORITY.indexOf(a[0]) + 99) % 99 - (PRIORITY.indexOf(b[0]) + 99) % 99)
    .map(([k, l]) => `<button class="chipb" ${attr}="${esc(k)}" aria-pressed="${k === cur}">${esc(l.replace(' Football', ''))}</button>`).join('')}</div>`;

/* ---------- My Cards: the binder ---------- */
function binderList() {
  const q = V.bq.trim().toLowerCase(), groups = new Map();
  for (const c of state.cards) {
    if (!live(c) || (V.bset && setKey(c) !== V.bset)) continue;
    if (V.nophoto && imgSrc(c.front_image_path)) continue;
    if (q && ![c.year, c.brand_set, c.player, c.team, c.card_number, c.color, c.pattern, c.serial_num, c.binder_location, c.page_or_slot, c.card_type].join(' ').toLowerCase().includes(q)) continue;
    const k = [setKey(c), isRegular(c) ? 0 : 1, c.card_number, nameKey(c.player), finishOf(c)].join('|');
    if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c);
  }
  const gs = [...groups.values()];
  if (V.bsort) return gs.sort((a, b) => (b[0].raw_comp || 0) - (a[0].raw_comp || 0));
  return gs.sort((a, b) => setKey(b[0]).localeCompare(setKey(a[0])) || isRegular(b[0]) - isRegular(a[0]) || numSort(a[0].card_number, b[0].card_number) || finishOf(a[0]).localeCompare(finishOf(b[0])));
}
function batchSummary(b) {
  const live = b.items.filter(i => i.state !== 'empty'), s = {newSet: 0, more: 0, photos: 0, review: 0, saved: 0, skipped: 0};
  const seen = new Set();
  for (const i of live) {
    if (i.state === 'review') s.review++;
    else if (i.state === 'skipped') s.skipped++;
    else if (i.action === 'link' || i.action === 'photo') s.photos++;
    else if (i.action === 'add') {
      const key = `${i.pick.year}|${String(i.pick.brand_set || '').toLowerCase()}`, o = ownership(key), slot = o.slots.find(x => normNum(x.x.card_number) === normNum(i.pick.card_number));
      const had = slot && slot.copies.some(c => c.id !== i.card_id), k = key + '|' + i.pick.card_number;
      if (!slot || had || seen.has(k)) s.more++; else s.newSet++;
      seen.add(k);
    }
    if (i.state === 'saved') s.saved++;
  }
  s.clear = live.filter(i => i.state === 'clear').length;
  return s;
}
function summaryChips(b) {
  const s = batchSummary(b), part = (n, label, f) => n ? `<button data-bf="${f}" data-batch="${b.id}"><b>${n}</b>${label}</button>` : '';
  return `<div class="sumchips">${part(s.newSet, 'new to set', 'new')}${part(s.more, 'more of cards you have', 'more')}${part(s.photos, s.photos === 1 ? 'photo for a card you had' : 'photos for cards you had', 'photo')}${part(s.review, s.review === 1 ? 'needs review' : 'need review', 'review')}${part(s.skipped, 'skipped', 'skip')}</div>`;
}
function renderBinder() {
  const o = V.bset ? ownership(V.bset) : null, groups = binderList();
  V.order = groups.map(g => g[0].id);
  const recent = [...state.cards].filter(c => live(c)).sort((a, b) => b.id - a.id).slice(0, 10);
  const last = V.batches.find(b => !b.undone_at && b.items.some(i => ['clear', 'review'].includes(i.state)));
  const photos = state.cards.filter(c => live(c) && imgSrc(c.front_image_path)).length;
  let h = setChips(V.bset, true, 'data-bset');
  if (!V.bq) {
    const mine = state.cards.filter(c => live(c) && (!V.bset || setKey(c) === V.bset)), tot = f => mine.filter(f).reduce((t, c) => t + (c.raw_comp || 0), 0);
    const vReal = tot(c => !isEst(c)), vEst = tot(isEst), none = mine.filter(c => c.raw_comp == null).length, nEst = mine.filter(isEst).length;
    h += `<div class="card2 worth"><span class="sub">${V.bset ? esc(setName(V.bset)) : 'My collection'} · ${plural(mine.length, 'card')}</span>
      <div class="worth-n">${money(Math.round(vReal + vEst))}<small>raw value</small></div>
      <div class="bar2 two"><i style="width:${vReal + vEst ? vReal / (vReal + vEst) * 100 : 0}%"></i></div>
      <span class="sub"><b>${money(Math.round(vReal))}</b> from sold prices · <b>${money(Math.round(vEst))}</b> estimated (${nEst} cards)${none ? ` · ${none} with no value yet` : ''}</span>
      <div class="rowbtns"><button class="btn small" data-bsort aria-pressed="${!!V.bsort}">${V.bsort ? 'Back to card order' : 'Most valuable first'}</button><button class="btn small" data-worth>Value details</button></div></div>`;
    if (o && o.hasList) h += `<div class="card2"><h3>${esc(setName(V.bset))}</h3><span class="sub">${o.physical} cards in the regular set · ${o.other.length} inserts and others</span>
      <div class="prog"><div><b>${o.any}</b> of ${o.total}<small>Any finish</small><div class="bar2"><i style="width:${o.any / o.total * 100}%"></i></div></div>
        <div><b>${o.base}</b> of ${o.total}<small>True base</small><div class="bar2 g"><i style="width:${o.base / o.total * 100}%"></i></div></div></div>
      <div class="rowbtns"><button class="btn small" data-goset="missing">See what I'm missing</button>${o.review.length + o.unknown.length ? `<button class="btn small" data-goset="review">${o.review.length + o.unknown.length} to check</button>` : ''}</div></div>`;
    if (last && !RO) h += `<div class="card2"><h3>Last batch</h3><span class="sub">${esc(last.intent === 'fill' ? 'Photos for ' + last.page : (last.brand_set || 'Scan'))} · ${plural(last.captures.length, 'photo')}</span>${summaryChips(last)}
      <div class="rowbtns"><button class="btn primary small" data-go="scan">Resume</button></div></div>`;
    const owned = state.cards.filter(live), aside = state.cards.filter(c => c.status === 'Not found').length, left = owned.length - photos;
    if (!RO && (photos || aside)) h += `<div class="card2"><h3>Rescan</h3><span class="sub">${photos} of ${owned.length} cards photographed · ${left} still without a photo${aside ? ` · ${aside} set aside as not found` : ''}</span>
      <div class="bar2"><i style="width:${owned.length ? photos / owned.length * 100 : 0}%"></i></div>
      <div class="rowbtns">${left ? `<button class="btn small" data-nophoto aria-pressed="${!!V.nophoto}">${V.nophoto ? 'Show all cards' : 'Show the ' + left + ' without a photo'}</button><button class="btn small" data-aside="${left}">I'm done scanning</button>` : ''}${aside ? '<button class="btn small" data-putback>Put the set-aside cards back</button>' : ''}</div></div>`;
    h += `<div class="sec">Recently added<span>${photos} of ${state.cards.length} cards have a photo</span></div><div class="strip">${recent.map(c => tile(c)).join('')}</div>`;
  }
  h += `<div class="sec">${V.bq ? 'Matches' : V.bsort ? 'Most valuable first' : V.bset ? 'In order' : 'All my cards'}<span>${plural(groups.length, 'version')} · ${plural(groups.reduce((t, g) => t + g.length, 0), 'card')}</span>
      <button class="btn small" data-cols style="float:right;margin-top:-4px">${V.cols3 ? '2 across' : '3 across'}</button></div>
    <div class="bgrid ${V.cols3 ? 'c3' : ''}">${groups.map(g => tile(g.find(c => imgSrc(c.front_image_path)) || g[0], {qty: g.length, flag: g[0].finish_state === 'unknown' ? 'finish?' : ''})).join('') || '<div class="empty" style="grid-column:1/-1">No cards match.</div>'}</div>
    <div class="findbar dock"><input id="bq" type="search" placeholder="Search my cards" value="${esc(V.bq)}" aria-label="Search my cards"></div>`;
  el().innerHTML = h;
}

/* ---------- Sets: the visual checklist ---------- */
function setsView() {
  const o = ownership(V.set), f = V.sf, q = f.q.trim().toLowerCase();
  const match = (x) => (!q || `${x.card_number} ${x.player} ${x.team}`.toLowerCase().includes(q)) && (!f.team || x.team === f.team) && (!f.rookie || /rook/i.test(x.subset) || Number(x.card_number) > 300);
  const slots = o.slots.filter(s => match(s.x));
  return {o, f, slots, owned: slots.filter(s => slotHas(s, f)), missing: slots.filter(s => !slotHas(s, f)),
    extras: o.extras.filter(c => match({card_number: c.card_number, player: c.player, team: c.team, subset: c.card_type})),
    review: [...o.review, ...o.unknown.map(c => ({c, why: 'Finish not confirmed yet'}))]};
}
function wantList(csv) {
  const v = setsView(), label = `${setName(V.set)} · ${v.f.mode === 'base' ? 'True base' : v.f.mode === 'finish' ? v.f.finish : 'Any finish'}`;
  if (csv) return 'set,need,card_number,player,team\n' + v.missing.map(s => [setName(V.set), label.split(' · ')[1], s.x.card_number, s.x.player, s.x.team].map(t => `"${String(t).replace(/"/g, '""')}"`).join(',')).join('\n');
  return `${label} — need ${v.missing.length} of ${v.slots.length}\n` + v.missing.map(s => `#${s.x.card_number} ${s.x.player} (${s.x.team})`).join('\n');
}
function renderSets() {
  const v = setsView(), {o, f} = v, n = v.owned.length, t = v.slots.length || 1;
  const teams = [...new Set(o.slots.map(s => s.x.team).filter(Boolean))].sort();
  const fins = [...new Set(o.slots.flatMap(s => [...s.versions.keys()]))].filter(x => x !== 'Finish not confirmed').sort();
  let h = setChips(V.set, false, 'data-set');
  if (!o.hasList) h += `<div class="card2"><h3>${esc(setName(V.set))}</h3><span class="sub">No checklist is loaded for this set, so nothing can be counted as missing. Your ${plural(o.cards.length, 'card')} in it are below.</span></div>`;
  else {
    h += `<div class="card2"><h3>${esc(setName(V.set))}</h3>
      <div class="seg" style="margin-top:8px"><button data-mode="any" aria-pressed="${f.mode === 'any'}">Any finish</button><button data-mode="base" aria-pressed="${f.mode === 'base'}">True base</button><button data-mode="finish" aria-pressed="${f.mode === 'finish'}">One finish</button></div>
      ${f.mode === 'finish' ? `<div class="findbar"><select id="sfFinish">${fins.map(x => `<option ${x === f.finish ? 'selected' : ''}>${esc(x)}</option>`).join('') || '<option>None owned yet</option>'}</select></div>` : ''}
      <div class="prog"><div><b>${n}</b> of ${t}<small>${f.mode === 'base' ? 'have the standard non-parallel card' : f.mode === 'finish' ? 'have it in ' + esc(f.finish || '—') : 'have at least one version'} · ${Math.round(n / t * 100)}%</small><div class="bar2"><i style="width:${n / t * 100}%"></i></div></div></div>
      <p class="note">Regular numbered set only (${o.total} cards on the loaded checklist). ${o.physical} physical cards, ${o.versions} distinct versions, ${o.extras.length} extra copies. Inserts, autographs and variations are listed separately below and never fill these slots.</p>
      <div class="rowbtns"><button class="btn small" data-want="share">Share want list (${v.missing.length})</button><button class="btn small" data-want="csv">Download CSV</button></div></div>
    <div class="chips">${[['all', 'All', v.slots.length], ['owned', 'Owned', v.owned.length], ['missing', 'Missing', v.missing.length], ['extras', 'Extras', v.extras.length], ['review', 'Needs review', v.review.length]]
      .map(([k, l, c]) => `<button class="chipb" data-sf="${k}" aria-pressed="${f.filter === k}">${l}<i>${c}</i></button>`).join('')}</div>
    <div class="findbar"><select id="sfTeam"><option value="">All teams</option>${teams.map(x => `<option ${x === f.team ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
      <button class="chipb" data-rookie aria-pressed="${f.rookie}">Rookies</button></div>`;
    const slotTile = s => { if (!slotHas(s, f)) return missTile(s.x);
      const list = f.mode === 'finish' ? s.versions.get(f.finish) : f.mode === 'base' ? s.copies.filter(isTrueBase) : s.copies;
      const c = list.find(x => imgSrc(x.front_image_path)) || list[0], names = [...s.versions.keys()];
      return tile(c, {qty: s.copies.length, cap: names.length > 1 ? names.join(', ') : names[0]}).replace('data-id=', `data-slot="${esc(s.x.card_number)}" data-id=`); };
    const body = f.filter === 'extras' ? v.extras.map(c => tile(c, {cap: 'Extra copy · ' + finishOf(c)})).join('')
      : f.filter === 'review' ? v.review.map(r => `<div class="rv" style="grid-column:1/-1"><div class="rv-top"><div class="rv-img" style="max-width:110px">${tile(r.c)}</div><div><div class="rv-why">${esc(r.why)}</div>
          <span class="sub">${esc(r.c.gemini_ref || '')} ${esc(r.c.page_or_slot || '')}</span><div class="rv-acts"><button class="btn small" data-id="${r.c.id}">Open card</button></div></div></div></div>`).join('')
      : (f.filter === 'owned' ? v.owned : f.filter === 'missing' ? v.missing : v.slots).map(slotTile).join('');
    h += `<div class="bgrid c3">${body || '<div class="empty" style="grid-column:1/-1">Nothing here.</div>'}</div>`;
  }
  const io = insertOwnership(V.set);
  if (io.hasList && ['all', 'owned', 'missing'].includes(f.filter)) {
    const row = (sb, n) => `<button class="insrow" data-ins="${n}"><span><b>${esc(sb.name)}</b><small>${KIND_NAME[sb.kind]}</small></span><span class="insn"><b>${sb.have}</b> of ${sb.slots.length}</span></button>`;
    const mine = io.subs.map((sb, n) => [sb, n]).filter(([sb]) => sb.have), rest = io.subs.map((sb, n) => [sb, n]).filter(([sb]) => !sb.have);
    h += `<div class="sec">Inserts and autographs<span>${plural(io.subs.length, 'checklist')} · tap one to see what you have and what is missing</span></div>
      <div class="inslist">${mine.map(([sb, n]) => row(sb, n)).join('') || '<p class="note">You have none of these yet.</p>'}</div>
      ${rest.length ? `<details class="insmore"><summary>${rest.length} more you have nothing from</summary><div class="inslist">${rest.map(([sb, n]) => row(sb, n)).join('')}</div></details>` : ''}`;
  }
  const loose = io.hasList ? io.loose : o.other;
  if (loose.length && ['all', 'owned'].includes(f.filter)) {
    const groups = {}; for (const c of loose) (groups[isVar(c) ? 'Variations' : c.card_type === 'Auto' ? 'Autographs' : c.card_type === 'Insert' ? 'Inserts' : 'Cards'] ||= []).push(c);
    for (const [name, list] of Object.entries(groups)) h += `<div class="sec">${name}<span>${list.length} · ${io.hasList ? 'not matched to a checklist card' : 'no checklist loaded, so no missing list'}</span></div><div class="bgrid c3">${list.sort((a, b) => numSort(a.card_number, b.card_number)).map(c => tile(c)).join('')}</div>`;
  }
  h += `<div class="findbar dock"><input id="sfq" type="search" placeholder="Find a player or number in this set" value="${esc(f.q)}" aria-label="Search this set"></div>`;
  el().innerHTML = h;
}
function versionsSheet(num) {
  const s = ownership(V.set).slots.find(x => x.x.card_number === num); if (!s) return;
  V.order = s.copies.map(c => c.id);
  $('#sheetTitle').textContent = `#${s.x.card_number} ${s.x.player}`;
  $('#sheetBody').innerHTML = `<p class="note" style="margin-top:0">${plural(s.copies.length, 'card')} · ${plural(s.versions.size, 'version')}</p><div class="side">${s.copies.map(c => tile(c, {cap: finishOf(c) + (c.serial_num ? ' · ' + c.serial_num : '') + ' · ' + (c.binder_location || 'no location')})).join('')}</div>`;
  $('#sheetDlg').showModal();
}

/* ---------- capture queue kept on the phone (IndexedDB) ---------- */
let dbp;
const idb = () => dbp ||= new Promise((res, rej) => { const r = indexedDB.open('cardvault', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('captures', {keyPath: 'cid'}); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const tx = async (mode, fn) => { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('captures', mode), q = fn(t.objectStore('captures'));
  t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); };
async function loadQueue() { try { V.queue = (await tx('readonly', s => s.getAll())) || []; } catch { V.queue = []; } }
function curBatch(fresh) {
  let b = null; try { b = JSON.parse(LS('batch', 'null')); } catch {}
  const s = V.scan, want = s.intent === 'fill' ? {intent: 'fill', page: s.fillPage, binder: ''} : {intent: 'add', set: s.auto ? 'auto' : V.set, binder: s.binder};
  if (fresh || !b || b.intent !== want.intent || (want.intent === 'fill' ? b.page !== want.page : b.set !== want.set || b.binder !== want.binder)) {
    const [year, brand] = s.auto ? ['0', ''] : V.set.split('|'), label = s.auto ? '' : (allSets().find(([k]) => k === V.set) || ['', ''])[1].replace(/^\d+ /, '');
    const nums = state.cards.map(c => Number((String(c.page_or_slot).match(/^Batch(\d+)-/i) || [])[1]) || 0);
    b = want.intent === 'fill' ? {client_id: 'b' + uid(), intent: 'fill', page: want.page, binder: '', n: 0}
      : {client_id: 'b' + uid(), intent: 'add', set: want.set, year: Number(year), brand_set: label || brand, binder: s.binder, tag: 'Batch' + (Math.max(0, ...nums, Number(LS('lastTag', '0'))) + 1), n: 0};
    if (b.tag) LSS('lastTag', b.tag.replace('Batch', ''));
    LSS('batch', JSON.stringify(b));
  }
  return b;
}
const pairedMode = kind => V.scan.intent === 'add' && (kind || V.scan.mode) === 'page';
const nextSide = () => { const b = curBatch(); return pairedMode() && b.expect === 'back' && b.lastFront ? 'back' : 'front'; };
function setExpect(side) { const b = curBatch(); b.expect = side; LSS('batch', JSON.stringify(b)); }
const nextLabel = () => { const b = curBatch(); return nextSide() === 'back' ? `BACK of ${b.lastPage} (flip the page over)` : `FRONT of ${b.tag}-P${b.n + 1}`; };
async function enqueue(blob, extra = {}) {   // durable on the phone first; the upload happens behind
  const t0 = performance.now(), b = curBatch(), s = V.scan, paired = pairedMode(extra.kind);
  // pages always come as front, then back: the order of the photos says which side each one is
  const back = paired ? b.expect === 'back' && !!b.lastFront : extra.side === 'back';
  if (!back) { b.n++; }
  const page = b.intent === 'fill' ? b.page : s.mode === 'page' ? `${b.tag}-P${b.n}` : b.tag;
  const rec = {cid: 'c' + uid(), batch: b, blob, kind: extra.kind || s.mode, side: back ? 'back' : 'front', pair: back ? b.lastFront : '', page: back ? b.lastPage : page,
    trim: extra.trim ?? 0.02, src: extra.src || '', state: 'local', tries: 0, at: Date.now()};
  if (!back) { b.lastFront = rec.cid; b.lastPage = page; }
  if (paired) b.expect = back ? 'front' : 'back';
  LSS('batch', JSON.stringify(b));
  await tx('readwrite', st => st.put(rec));
  V.queue.push(rec);
  const ms = Math.round(performance.now() - t0);
  pump();
  return {rec, ms};
}
let pumping = false;
async function pump() {
  if (pumping || V.scan.paused) return; pumping = true;
  try {
    for (const rec of [...V.queue].sort((a, b) => a.at - b.at)) {
      if (V.scan.paused) break;
      if (rec.state === 'failed' && rec.tries >= 3 && !rec.retry) continue;
      try {
        rec.state = 'sending'; rec.retry = false; draw();
        const b = rec.batch;
        await api('/api/scan/batches', sendJSON('POST', {client_id: b.client_id, intent: b.intent, year: b.year, brand_set: b.brand_set, binder: b.binder, page: b.intent === 'fill' ? b.page : ''}));
        const q = new URLSearchParams({batch: b.client_id, cid: rec.cid, kind: rec.kind, side: rec.side, page: rec.page, pair: rec.pair || '', trim: rec.trim, src: rec.src || ''});
        const r = await fetch('/api/scan/captures?' + q, {method: 'POST', headers: {'Content-Type': 'image/jpeg'}, body: rec.blob});
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
        const out = await r.json();
        await tx('readwrite', st => st.delete(rec.cid));
        V.queue = V.queue.filter(x => x !== rec);
        if (out.duplicate) toast('That exact photo was already scanned, so nothing was added');
      } catch (e) {
        rec.tries++; rec.state = navigator.onLine === false || /fetch|network|load/i.test(e.message) ? 'local' : 'failed'; rec.error = e.message;
        await tx('readwrite', st => st.put({...rec, state: rec.state === 'failed' ? 'failed' : 'local'})).catch(() => {});
        if (rec.state === 'local') break;   // computer not reachable: keep everything on the phone and try again shortly
      }
    }
  } finally { pumping = false; refreshBatches(); }
}
let pollT;
async function refreshBatches() {
  if (RO) return;
  try { V.batches = await api('/api/scan/batches'); } catch { draw(); return; }
  try { const b = JSON.parse(LS('batch', 'null')); if (b && b.n && !V.queue.length && !V.batches.some(x => x.client_id === b.client_id)) curBatch(true); } catch {}
  draw(); updateBadge();
  clearTimeout(pollT);
  const busy = V.batches.some(b => b.captures.some(c => ['queued', 'processing'].includes(c.state))) || V.queue.length;
  if (busy) pollT = setTimeout(() => { pump(); refreshBatches(); }, 2000);
  else if (V.wasReading) chime([523]);
  V.wasReading = !!busy;
}
const draw = () => { if (['scan', 'review'].includes(state.tab) && !$('dialog[open]') && document.activeElement?.tagName !== 'INPUT') { V.own = {}; V2[state.tab](); } };
function reviewCount() {
  return V.batches.filter(b => !b.undone_at).reduce((t, b) => t + b.items.filter(i => i.state === 'review').length, 0) + state.cards.filter(c => c.finish_state === 'unknown' && live(c)).length + allSets().reduce((t, [k]) => t + ownership(k).review.length, 0);
}
function updateBadge() { const t = $('.tab[data-tab=review]'); if (!t) return; t.querySelector('em')?.remove(); const n = RO ? 0 : reviewCount(); if (n) t.insertAdjacentHTML('beforeend', `<em>${n}</em>`); }

/* ---------- Scan ---------- */
// The flatbed on this computer's printer: one press scans the glass and queues the picture like a photo.
const FB = {info: null, asked: false, busy: false, t0: 0, dpi: LS('fbdpi', '300') === '600' ? 600 : 300};
async function flatbedInfo() { if (FB.asked || RO) return; FB.asked = true; try { FB.info = await api('/api/scan/flatbed'); } catch { FB.info = null; } if (FB.info?.available) { draw(); flatbedResume(); } }
// A scan started before this page was refreshed (or in another tab) is still running or waiting on the computer: show
// the scanner as busy until it ends, then collect the picture, so a scan is never lost or done twice.
// A short, soft chime so the owner can walk away from the scanner: two rising notes when a scan has come in (time to flip
// or change the page), one low note when the cards on it have been read. Browsers only allow sound after a click, so
// the sound is set up on the Scan button press.
let chimeCtx = null;
function chimeReady() { try { chimeCtx ||= new (window.AudioContext || window.webkitAudioContext)(); if (chimeCtx.state === 'suspended') chimeCtx.resume(); } catch {} }
function say(words) {   // a spoken word carries across a room better than a tone
  try { if (!window.speechSynthesis) return; const u = new SpeechSynthesisUtterance(words); u.rate = 0.95; u.volume = 1; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch {}
}
function chime(notes, words) {
  if (words) setTimeout(() => say(words), notes.length * 440 + 250);
  if (!chimeCtx) chimeReady();
  if (!chimeCtx) return;
  try {
    if (chimeCtx.state === 'suspended') chimeCtx.resume();
    [...notes, ...notes].forEach((hz, n) => { const o = chimeCtx.createOscillator(), g = chimeCtx.createGain(), t = chimeCtx.currentTime + n * 0.22;
      o.type = 'square'; o.frequency.value = hz; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(1.0, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      o.connect(g); g.connect(chimeCtx.destination); o.start(t); o.stop(t + 0.95); });
  } catch {}
}
async function flatbedCollect() {
  const r = await fetch('/api/scan/flatbed/last'); if (!r.ok) return false;
  const id = r.headers.get('X-Scan-Id') || '', side = nextSide();
  await enqueue(await r.blob(), {src: 'flatbed', side});
  await fetch('/api/scan/flatbed/claim?id=' + encodeURIComponent(id), {method: 'POST'}).catch(() => {});
  chime([660, 880, 1100], side === 'back' ? 'Next page' : 'Flip it over');
  toast(side === 'back' ? 'Collected the back that was scanned. Put the next page on the glass.' : 'Collected the scan that was waiting.');
  return true;
}
async function flatbedResume() {
  if (FB.busy || FB.resuming) return;
  let st = FB.info; if (!st?.busy && !st?.waiting) return;
  FB.resuming = true; FB.busy = true; draw();
  try {
    for (let n = 0; st?.busy && n < 120; n++) { await new Promise(r => setTimeout(r, 3000)); st = await api('/api/scan/flatbed').catch(() => st); }
    if (st?.waiting) await flatbedCollect();
  } catch (e) { toast(e.message || 'Could not collect the scan', true); }
  finally { FB.busy = false; FB.resuming = false; draw(); }
}
async function flatbedScan() {
  if (FB.busy) return;
  if (V.scan.intent === 'fill' && !V.scan.fillPage) return toast('Pick a page first', true);
  FB.busy = true; FB.t0 = Date.now(); chimeReady(); draw();
  try {
    const r = await fetch('/api/scan/flatbed?dpi=' + FB.dpi, {method: 'POST'});
    if (r.status === 409) { FB.busy = false; FB.info = await api('/api/scan/flatbed'); return flatbedResume(); }
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
    const side = nextSide(), scanId = r.headers.get('X-Scan-Id') || '';
    await enqueue(await r.blob(), {src: 'flatbed', side});
    if (scanId) fetch('/api/scan/flatbed/claim?id=' + encodeURIComponent(scanId), {method: 'POST'}).catch(() => {});
    chime([660, 880, 1100], !pairedMode() ? 'Scan done' : side === 'back' ? 'Next page' : 'Flip it over');
    toast(pairedMode() ? (side === 'back' ? 'Back scanned. Put the next page on the glass.' : 'Front scanned. Now flip the page over and scan again.') : 'Scanned');
  } catch (e) { chime([330, 247], 'Scan failed'); toast(e.message || 'Scan failed', true); }
  finally { FB.busy = false; draw(); }
}
function pagesToFill() {
  const pages = {};
  for (const c of state.cards) { const s = slotOf(c); if (!s || !live(c)) continue; const p = (pages[s.page] ||= {page: s.page, binder: c.binder_location, cards: {}, need: 0}); p.cards[s.slot] = c; if (!imgSrc(c.front_image_path)) p.need++; }
  return Object.values(pages).sort((a, b) => numSort(a.page, b.page));
}
function renderScan() {
  const s = V.scan, b = V.batches.find(x => { try { return x.client_id === JSON.parse(LS('batch', 'null'))?.client_id; } catch { return false; } }) || null;
  const pages = s.intent === 'fill' ? pagesToFill() : [];
  if (s.intent === 'fill' && !pages.some(p => p.page === s.fillPage)) s.fillPage = (pages.find(p => p.need) || pages[0] || {}).page || '';
  const fp = pages.find(p => p.page === s.fillPage);
  const local = V.queue.filter(q => q.state !== 'failed').length, failedLocal = V.queue.filter(q => q.state === 'failed').length;
  const caps = b ? b.captures : [], working = caps.filter(c => ['queued', 'processing'].includes(c.state)).length, failed = caps.filter(c => c.state === 'failed');
  const sum = b ? batchSummary(b) : null, avg = V.timing.length ? Math.round(V.timing.reduce((a, x) => a + x, 0) / V.timing.length) : null;
  const secure = window.isSecureContext && navigator.mediaDevices?.getUserMedia;
  let h = `<div class="seg"><button data-intent="add" aria-pressed="${s.intent === 'add'}">Add cards</button><button data-intent="fill" aria-pressed="${s.intent === 'fill'}">Fill missing photos</button></div>`;
  if (s.intent === 'add') h += `<div class="seg"><button data-autoset="1" aria-pressed="${s.auto}">Work out the set for me</button><button data-autoset="0" aria-pressed="${!s.auto}">I'll pick the set</button></div>${s.auto ? '' : setChips(V.set, false, 'data-set')}
    <div class="seg"><button data-mode="page" aria-pressed="${s.mode === 'page'}">Binder page</button><button data-mode="single" aria-pressed="${s.mode === 'single'}">One card</button><button data-mode="loose" aria-pressed="${s.mode === 'loose'}">Loose cards</button></div>
    <div class="findbar"><input id="scBinder" type="text" value="${esc(s.binder)}" placeholder="Where these cards live (Binder 1, Box…)" aria-label="Location"></div>
    <p class="note">${s.auto ? 'Any mix of sets on a page is fine: the front gives the player and the back settles the set and number, so always scan the back too.' : esc(setName(V.set)) + ' is used as a hint; cards from another set go to Review.'} ${s.mode === 'page' ? 'Get the whole page in view, any way up. Always front first, then the back of the same page, then the next page: the order tells me which side each photo is. Photos wait in a queue and are read in order, and questions collect in Review for when you are done.' : s.mode === 'loose' ? 'Lay 2 to 9 cards apart on a plain, darker surface.' : 'One card, filling the frame.'}</p>${pairedMode() ? `<p class="nextside">Next photo: <b>${esc(nextLabel())}</b>${nextSide() === 'back' ? ' <button class="btn small" data-noback>No back: next page</button>' : ''}</p>` : ''}`;
  else h += `<div class="findbar"><select id="scPage">${pages.map(p => `<option value="${esc(p.page)}" ${p.page === s.fillPage ? 'selected' : ''}>${esc(p.page)} · ${p.need ? p.need + ' without a photo' : 'all have photos'}</option>`).join('') || '<option>No pages logged</option>'}</select></div>
    ${fp ? `<div class="igrid">${[...Array(9)].map((_, i) => { const c = fp.cards[i + 1]; return `<div class="ig ${c ? (imgSrc(c.front_image_path) ? 'saved' : 'review') : 'empty'}"><u>${i + 1}</u>${c && imgSrc(c.front_image_path) ? `<img src="${esc(imgSrc(c.front_image_path))}" alt="">` : ''}<span>${c ? esc(c.player) : 'nothing logged'}</span></div>`; }).join('')}</div>
    <p class="note">The photo is attached to the cards already logged in these slots. No new copies are added. The label ${esc(fp.page)} records where Gemini saw them, so a card that has moved is flagged for you.</p>` : ''}`;
  const lastCap = (() => { const b = curBatch(), sb = (V.batches || []).find(x => x.client_id === b.client_id); return sb && sb.captures.length ? sb.captures[sb.captures.length - 1] : null; })();
  flatbedInfo();
  if (FB.info?.available) h += `<button class="bigbtn" data-flatbed ${FB.busy ? 'disabled' : ''} style="width:100%;margin-bottom:8px">${FB.busy ? (FB.dpi === 600 ? 'Scanning in fine detail… about a minute and a half' : 'Scanning… about 30 seconds') : pairedMode() ? 'Scan the ' + (nextSide() === 'back' ? 'BACK' : 'FRONT') + ' on the printer' : 'Scan on the printer'}</button>
    <p class="note" style="margin:0 0 10px">${esc(FB.info.name)}. ${s.mode === 'page' || s.intent === 'fill' ? 'Lay the whole binder page face down on the glass, cards and all, and close the lid. Scan it, flip the page over, scan again.' : 'Lay the cards face down on the glass with a gap between them and a dark sheet of paper on top.'} The whole glass is scanned, so take anything else off it.</p>
    <div class="seg" style="margin-bottom:10px"><button data-fbdpi="300" aria-pressed="${FB.dpi === 300}">Standard (300 dpi, faster)</button><button data-fbdpi="600" aria-pressed="${FB.dpi === 600}">Fine detail (600 dpi)</button></div>`;
  h += `<label class="bigbtn" style="display:flex;align-items:center;justify-content:center;cursor:pointer">Take photo<input type="file" id="scShot" accept="image/*" capture="environment" hidden></label>
    <p class="note" style="margin:6px 0 0">Uses your phone's own camera at full quality, which reads the small card numbers best. Fill the frame with the page.</p>
    <div class="rowbtns" style="margin-top:0"><label class="btn" style="color:var(--text);display:inline-flex;align-items:center">From gallery<input type="file" id="scFiles" accept="image/*" multiple hidden></label>
      ${secure ? '<button class="btn" data-cam>Quick camera (less sharp)</button>' : ''}${lastCap && !V.queue.length ? `<button class="btn" data-rmcap="${lastCap.id}" data-rmside="${lastCap.side}">Remove the last photo (${lastCap.side === 'back' ? 'back' : 'front'} of ${esc(lastCap.page)})</button>` : ''}
      ${b && b.captures.length ? '<button class="btn" data-newbatch>Start a new batch</button>' : ''}</div>
    ${secure ? '' : `<p class="warn">The live camera needs the secure address. On your phone open <b>https://${esc(location.hostname)}:${Number(location.port || 80) + 1}</b> and accept the one-time warning. Until then, Take photo uses the phone's own camera app, one shot at a time.</p>`}
    <div class="qline">${local ? `<span class="q l">${local} saved on this phone, waiting to send</span>` : ''}${failedLocal ? `<span class="q bad">${failedLocal} could not send</span>` : ''}
      ${working ? `<span class="q w">${working} being read</span>` : ''}${failed.length ? `<span class="q bad">${failed.length} photo${failed.length === 1 ? '' : 's'} failed</span>` : ''}
      ${b && !working && !local && caps.length ? `<span class="q ok">${plural(caps.length, 'photo')} synced to the computer</span>` : ''}
      ${avg != null ? `<span class="q">ready for the next shot in ${avg} ms (average of ${V.timing.length})</span>` : ''}</div>
    ${local || failedLocal || working ? `<div class="rowbtns"><button class="btn small" data-pause>${s.paused ? 'Resume sending' : 'Pause sending'}</button>${failedLocal || failed.length ? '<button class="btn small" data-retry>Retry failures</button>' : ''}</div>` : ''}`;
  // Earlier batches that still hold cards nobody saved (a new batch was started, or the page was opened in another
  // browser): show them here so nothing read from a scan is ever stranded out of sight.
  for (const ob of (V.batches || []).filter(x => x !== b && !x.undone_at)) {
    const os = batchSummary(ob); if (!os.clear && !os.review) continue;
    const pages = [...new Set(ob.captures.filter(c => c.side === 'front').map(c => c.page).filter(Boolean))].join(', ');
    h += `<div class="card2" style="margin-top:12px"><h3>Earlier scans not saved yet</h3><span class="sub">${esc(pages || 'Batch ' + ob.id)}</span>${summaryChips(ob)}
      <div class="rowbtns">${os.clear ? `<button class="btn primary" data-saveall="${ob.id}">Add these ${os.clear} to my collection</button>` : ''}${os.review ? `<button class="btn" data-go="review">Review ${os.review}</button>` : ''}</div>
      <div class="igrid">${ob.items.filter(i => i.state === 'clear' || i.state === 'review').map(i => `<div class="ig ${i.state === 'clear' ? 'saved' : 'review'}">${i.thumb ? `<img src="/scans/${esc(i.thumb)}" alt="">` : ''}${i.back_crop ? `<img loading="lazy" src="/scans/${esc(i.back_crop)}" alt="back" style="position:absolute;right:3px;top:3px;width:34%;height:auto;border:1px solid #000;border-radius:3px;box-shadow:0 1px 4px #000">` : ''}<span>${esc((i.pick || {}).player || 'Needs a look')}</span></div>`).join('')}</div></div>`;
  }
  if (b && b.items.length) {
    h += `<div class="card2" style="margin-top:12px"><h3>This batch</h3><span class="sub">${plural(caps.filter(c => c.side === 'front').length, 'photo')}${b.undone_at ? ' · undone' : ''}</span>${summaryChips(b)}
      <div class="rowbtns">${sum.clear ? `<button class="btn primary" data-saveall="${b.id}">Add these ${sum.clear} to my collection</button>` : ''}${sum.review ? `<button class="btn" data-go="review">Review ${sum.review}</button>` : ''}
        ${sum.saved ? `<button class="btn danger" data-undo="${b.id}">Undo this batch</button>` : ''}${caps.some(c => c.side === 'front' && c.kind === 'page') && s.intent === 'add' ? '<button class="btn" data-back>Add the back of the last page</button>' : ''}</div>
      ${caps.filter(c => c.side === 'front').map(c => `<div class="sec" style="padding-top:12px">${esc(c.page || 'Photo')}<span>${c.state === 'done' ? '' : c.state === 'failed' ? 'failed: ' + esc(c.error) : 'reading…'}</span>${[c, ...caps.filter(x => x.pair_id === c.id)].flatMap(x => (JSON.parse(x.layout || '{}').warn || []).map(w => `<p class="warnq">⚠ ${x.side === 'back' ? 'Back: ' : 'Front: '}${esc(w)}</p>`)).join('')}
        ${c.state === 'done' && c.kind === 'page' ? `<button class="btn small" data-regrid="${c.id}" style="float:right;margin-top:-4px">Fix the grid</button>` : ''}</div>
        <div class="igrid">${b.items.filter(i => i.capture_id === c.id).map(i => `<button class="ig ${i.state}" data-item="${i.id}"><u>${i.slot}</u>${i.thumb ? `<img loading="lazy" src="/scans/${esc(i.thumb)}?${i.box.rot || 0}" alt="">` : ''}${i.back_crop ? `<img loading="lazy" src="/scans/${esc(i.back_crop)}" alt="back" title="Back" style="position:absolute;right:3px;top:3px;width:34%;height:auto;border:1px solid #000;border-radius:3px;box-shadow:0 1px 4px #000">` : ''}
          <span>${i.state === 'empty' ? 'empty' : i.state === 'saved' ? '✓ saved' : i.state === 'skipped' ? 'skipped' : i.state === 'review' ? 'review' : esc(i.pick.player || '')}</span></button>`).join('')}</div>`).join('')}</div>`;
  }
  el().innerHTML = h;
}

/* ---------- camera ---------- */
const cam = {stream: null, side: 'front'};
async function openCam(side = 'front') {
  if (!(window.isSecureContext && navigator.mediaDevices?.getUserMedia)) return $('#camFallback').click();
  if (V.scan.intent === 'fill' && !V.scan.fillPage) return toast('Pick a page first', true);
  if (pairedMode()) { if (side === 'back' && curBatch().lastFront) setExpect('back'); side = nextSide(); }
  cam.side = side;
  try {
    cam.stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 3840}, height: {ideal: 2160}}});
  } catch (e) { toast('Camera not available: ' + e.message, true); return $('#camFallback').click(); }
  const v = $('#camVideo'); v.srcObject = cam.stream; await v.play().catch(() => {});
  $('#cam').style.display = 'block'; layoutGuide(); camLabel();
}
function closeCam() { cam.stream?.getTracks().forEach(t => t.stop()); cam.stream = null; $('#cam').style.display = 'none'; refreshBatches(); }
function guideRect() {   // gold frame in video pixels and in screen pixels
  const v = $('#camVideo'), box = $('#cam').getBoundingClientRect(), vw = v.videoWidth || 1280, vh = v.videoHeight || 720;
  const k = Math.min(box.width / vw, box.height / vh), dw = vw * k, dh = vh * k, ox = (box.width - dw) / 2, oy = (box.height - dh) / 2;
  const whole = true, ar = 5 / 7;   // the whole view is kept: cards are found by their own edges, any way up
  let gw = dw * 0.94, gh = whole ? dh * 0.94 : gw / ar; if (gh > dh * 0.94) { gh = dh * 0.94; gw = whole ? gw : gh * ar; }
  const gx = ox + (dw - gw) / 2, gy = oy + (dh - gh) / 2;
  return {screen: {x: gx, y: gy, w: gw, h: gh}, video: {x: (gx - ox) / k, y: (gy - oy) / k, w: gw / k, h: gh / k}};
}
function layoutGuide() {
  const g = $('#camGuide'), r = guideRect().screen, grid = false;
  Object.assign(g.style, {left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', gridTemplateColumns: grid ? 'repeat(3,1fr)' : '1fr'});
  const order = cam.side === 'back' ? [3, 2, 1, 6, 5, 4, 9, 8, 7] : [1, 2, 3, 4, 5, 6, 7, 8, 9];
  g.innerHTML = grid ? order.map(n => `<b>${n}</b>`).join('') : '';
}
function camLabel() {
  const b = curBatch(), s = V.scan;
  $('#camInfo').textContent = pairedMode() ? 'Now: ' + nextLabel() : cam.side === 'back' ? `Back of ${b.lastPage || 'the last page'} (flip the page over)` : s.intent === 'fill' ? `Photos for ${s.fillPage}` : s.mode === 'page' ? `Whole page in view, any way up · next: ${b.tag}-P${b.n + 1}` : `${b.tag} · ${b.n} taken`;
  $('#camBack').hidden = !(pairedMode() && cam.side === 'back');
  $('#camBack').textContent = 'No back: next page';
}
async function shoot() {
  const t0 = performance.now(), btn = $('#shutter'), v = $('#camVideo'), r = guideRect().video;
  btn.disabled = true;
  const cv = document.createElement('canvas'); cv.width = Math.round(r.w); cv.height = Math.round(r.h);
  cv.getContext('2d').drawImage(v, r.x, r.y, r.w, r.h, 0, 0, cv.width, cv.height);
  $('#camFlash').style.opacity = .8; setTimeout(() => $('#camFlash').style.opacity = 0, 60);
  navigator.vibrate?.(15);
  const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.93));
  await enqueue(blob, {side: cam.side, trim: 0});   // already cropped to the frame
  const ms = Math.round(performance.now() - t0);
  V.timing = [...V.timing, ms].slice(-50); LSS('timing', JSON.stringify(V.timing));
  if (pairedMode()) { cam.side = nextSide(); layoutGuide(); }
  else if (cam.side === 'back' || V.scan.intent === 'fill') { cam.side = 'front'; layoutGuide(); if (V.scan.intent === 'fill') { closeCam(); toast('Photo saved to the queue'); } }
  camLabel(); $('#camCount').textContent = `${ms} ms`;
  btn.disabled = false;
}
async function addFiles(files, extra = {}) {
  for (const f of files) {   // phone photos are huge; 4000px keeps the small card numbers readable
    let blob = f;
    try { const bmp = await createImageBitmap(f, {imageOrientation: 'from-image'}), k = Math.min(1, 4000 / Math.max(bmp.width, bmp.height));   // card numbers are tiny: keep the detail
      const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height); blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.92)); } catch {}
    await enqueue(blob, extra);
  }
  toast(`${plural(files.length, 'photo')} added to the queue`); draw();
}

/* ---------- Review ---------- */
const WHY = {
  unreadable: 'Could not read a name on this card', unsure_name: 'The name is only a rough match', close_call: 'Two players fit what was read',
  several_cards: 'This player has more than one card in the set', other_brand: 'This looks like a different brand from the set you chose', other_set: 'This player is not in the set you chose', needs_back: 'Waiting for the back of this card: it settles which set and number this is',
  looks_insert: 'This looks like an insert, not the regular card', repeat_in_batch: 'The same card appears twice in this batch: a second copy, or the same card photographed twice?',
  finish_differs: 'The card is right, but the finish logged for it does not match what I read on the card.', already_have: 'You already have this card with a photo: a second copy, or the same one?', which_copy: 'You have this card logged in more than one finish. Which one is this? See what to look for below.', front_only: 'The name matches, but this player is in more than one set and I have no back photo to tell which. Please check the set.', many_names: 'This card names several players (a leaders or team card). Search for it by its card number.', check_set: 'The number and name fit this card, but I could not read the year or the set name to be sure. Please check.', back_unconfirmed: 'The front looks like this card, but I could not confirm it from the back. Please check the set and number.', back_differs: 'The front looks like this card, but the back shows a different year. Please check.', number_differs: 'You have this player in this set logged under a different number. Is this that card?',
  photo_differs: 'The photo does not look like the card logged in this slot', no_record_here: 'No card is logged in this slot', record_but_empty: 'A card is logged here but the pocket looks empty',
  two_records_here: 'Two cards are logged in this slot', cards_not_found: 'Could not find separate cards in this photo', not_on_checklist: 'Not on a loaded checklist. This is what could be read off the card', number_not_read: 'Name and year fit this card, but the number on the back was not read', several_sets: 'The name and year fit more than one set', name_not_read: '',
};
function findCards(q, hint) {   // plain words in any order: "troy aikman fleer ultra 138", "aikman 138", "138"
  const STOP = new Set(['from', 'card', 'cards', 'number', 'no', 'the', 'of', 'a', 'an', 'series', 'set', 'and', 'is', 'this', 'football']);
  const words = q.toLowerCase().replace(/[^a-z0-9' -]/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w));
  if (!words.length || words.join('').length < 2) return [];
  const score = x => { const num = String(x.card_number).toLowerCase(), name = String(x.player).toLowerCase(), rest = `${x.year} ${x.brand_set} ${x.subset || ''}`.toLowerCase();
    let s = 0, nameHit = false, numHit = false;
    for (const w of words) { if (w === num || w === '#' + num) { s += 3; numHit = true; } else if (name.split(/\s+/).some(n => n.startsWith(w)) ) { s += 2; nameHit = true; } else if (rest.includes(w)) s += 1; else s -= 1; }
    return nameHit || numHit ? s + (setKey(x) === hint ? 0.5 : 0) : 0; };
  return [...state.checklist, ...(state.inserts || [])].map(x => [score(x), x]).filter(([s]) => s >= 2).sort((a, b) => b[0] - a[0]).slice(0, 8).map(([, x]) => x);
}
const candBtn = (x, on, extra = '') => `<button type="button" class="cand" aria-pressed="${on}" data-cand='${esc(JSON.stringify({year: x.year, brand_set: x.brand_set, card_number: x.card_number, player: x.player, team: x.team, subset: x.subset, kind: x.kind}))}'>
  <span><b>#${esc(x.card_number)} ${esc(x.player)}</b><small>${esc(x.year)} ${esc(String(x.brand_set).replace(' Football', ''))} · ${esc(x.kind && x.kind !== 'set' ? x.subset : x.team)}${extra}</small></span></button>`;
function reviewItem(i, b) {
  const cap = b.captures.find(c => c.id === i.capture_id) || {}, p = i.pick, key = p.year ? `${p.year}|${String(p.brand_set || '').toLowerCase()}` : V.set;
  const lay = JSON.parse(cap.layout || '{}'), rows = lay.rows || 3, cols = lay.cols || 3, r = Math.floor((i.slot - 1) / cols), c = (i.slot - 1) % cols;
  const copies = p.card_number ? state.cards.filter(x => setKey(x) === key && normNum(x.card_number) === normNum(p.card_number) && nameKey(x.player) === nameKey(p.player) && live(x)) : [];
  const fill = b.intent === 'fill', rec = state.cards.find(x => x.id === i.link_id);
  if (!fill && rec && !copies.includes(rec)) copies.push(rec);
  const q = i.box.quad, xs = q && q.map(z => z[0]), ys = q && q.map(z => z[1]);
  const spot = q && cap.w ? `left:${Math.max(0, Math.min(...xs) / cap.w * 100)}%;top:${Math.max(0, Math.min(...ys) / cap.h * 100)}%;width:${(Math.max(...xs) - Math.min(...xs)) / cap.w * 100}%;height:${(Math.max(...ys) - Math.min(...ys)) / cap.h * 100}%` : `left:${c / cols * 100}%;top:${r / rows * 100}%;width:${100 / cols}%;height:${100 / rows}%`;
  const pics = `<div class="rv-img"><img src="/scans/${esc(i.crop)}?${i.box.rot || 0}" alt="" data-zoom>${i.back_crop ? `<img src="/scans/${esc(i.back_crop)}" alt="" data-zoom style="margin-top:6px">` : ''}
      ${cap.kind === 'page' ? `<div class="rv-page"><img src="/scans/${esc(cap.file)}" alt="" loading="lazy"><i style="${spot}"></i></div>` : ''}</div>`;
  const where = `<span class="sub">${esc(cap.page || b.page || '')} · slot ${i.slot}</span>`;
  const tools = `<button class="btn small" data-act="skip">Skip this pocket</button><button class="btn small" data-act="rot">Rotate photo</button><label class="btn small" style="color:var(--text);display:inline-flex;align-items:center">Retake<input type="file" accept="image/*" capture="environment" data-retake hidden></label>`;
  if (fill) return `<div class="rv" data-rv="${i.id}"><div class="rv-top">${pics}<div style="flex:1;min-width:0"><div class="rv-why">${esc(WHY[i.reason] || 'Needs a look')}</div>${where}
      ${rec ? `<p class="note">Logged here: <b style="color:var(--text)">#${esc(rec.card_number)} ${esc(rec.player)}</b> (${esc(rec.gemini_ref || 'id ' + rec.id)}).</p>` : ''}</div></div>
    <div class="rv-acts">${rec ? `<button class="btn primary" data-act="photo">Attach to ${esc(rec.player)} anyway</button>` : ''}<button class="btn" data-act="tonew">Add as a new card</button></div><div class="rv-tools">${tools}</div></div>`;
  // one clear answer per card: Confirm files it and takes it off the list
  const claimed = new Set(b.items.filter(y => y.id !== i.id && y.link_id && y.state === 'clear').map(y => y.link_id));   // copies other pockets of this batch settled on
  const known = !!(p.card_number || p.player), noPhoto = copies.filter(x => !imgSrc(x.front_image_path) && !claimed.has(x.id));
  const copyName = x => `${normNum(x.card_number) !== normNum(p.card_number) ? '#' + esc(x.card_number) + ' ' : ''}${esc(finishOf(x))}${x.serial_num ? ' ' + esc(x.serial_num) : ''} (${esc(x.gemini_ref || 'id ' + x.id)})`;
  const mixed = new Set(noPhoto.map(finishOf)).size > 1;
  const target = mixed && i.reason === 'which_copy' ? null : rec && noPhoto.includes(rec) ? rec : noPhoto.length === 1 ? noPhoto[0] : null;
  let main, others = '';
  if (!known) main = '<p class="note" style="margin:8px 0 0">Choose the card below, then confirm.</p>';
  else if (target) { main = `<button class="btn primary rv-go" data-act="link" data-link="${target.id}">✓ Confirm and save<small>Adds this photo to the card you already have logged: ${copyName(target)}</small></button>`;
    others = noPhoto.filter(x => x !== target).map(x => `<button class="btn small" data-act="link" data-link="${x.id}">It is my other copy: ${copyName(x)}</button>`).join('') + '<button class="btn small" data-act="add">It is an extra copy, add it</button>'; }
  else if (noPhoto.length > 1) main = `<p class="note" style="margin:8px 0 4px">You have ${noPhoto.length} of this card logged. Which one is this?</p>${noPhoto.map(x => `<button class="btn primary rv-go" data-act="link" data-link="${x.id}">✓ This is my ${copyName(x)}</button>`).join('')}${lookFor(noPhoto.map(finishOf), 0, p.back_stamp, !!i.back_crop)}<button class="btn small" data-act="add" style="margin-top:6px">None of these, add it as another copy</button>`;
  else main = `<button class="btn primary rv-go" data-act="add">✓ Confirm and save<small>${copies.length ? 'Adds it as another copy (the one you have already has a photo)' : 'Adds this card to your collection'}</small></button>`;
  const finOpen = i.reason === 'finish_differs' || p.serial_num || p.back_stamp;
  const fset = ['confirmed', 'auto'].includes(p.finish_state);
  const will = `<p class="rv-will">${known ? `Saving as <b>#${esc(p.card_number || '?')} ${esc(p.player || '')}</b>, ${esc(p.year || '')} ${esc(String(p.brand_set || '').replace(' Football', ''))} · finish: <b>${p.finish_state === 'confirmed' ? esc(finishOf(p)) : target ? esc(finishOf(target)) + ' (as logged)' : 'not confirmed'}</b>` : ''}</p>`;
  return `<div class="rv" data-rv="${i.id}"><div class="rv-top">${pics}
    <div style="flex:1;min-width:0">
      <div class="rv-name">${known ? `<b>#${esc(p.card_number || '?')} ${esc(p.player || 'Unknown player')}</b><small>${esc(p.year || '')} ${esc(String(p.brand_set || '').replace(' Football', ''))}${p.team ? ' · ' + esc(p.team) : ''}</small>` : '<b>Which card is this?</b>'}</div>
      <div class="rv-why">${esc(p.finish_note || WHY[i.reason] || 'Needs a look')}</div>${where}
    </div></div>
    <details class="rv-more" ${known && !['several_sets', 'several_cards', 'close_call'].includes(i.reason) ? '' : 'open'}><summary>${known ? 'Not this card? Change it' : 'Choose the card'}</summary>
      <div data-cands>${i.candidates.slice(0, 4).map(x => candBtn(x, x.card_number === p.card_number && x.player === p.player && String(x.brand_set) === String(p.brand_set), x.back ? ' · confirmed by the back' : x.score >= 0.99 ? ' · name matches' : ' · close match')).join('')}</div>
      <input type="search" data-find placeholder="Search: player, set, number (aikman ultra 138)"><div data-found></div>
      ${others ? `<div class="rv-tools">${others}</div>` : ''}</details>
    <details class="fin rv-more" ${finOpen ? 'open' : ''}><summary>Finish: ${fset ? esc(finishOf(p)) : target ? esc(finishOf(target)) : 'not sure'} <span class="muted">${p.finish_state === 'confirmed' ? '' : p.finish_state === 'auto' ? '(picked by the app; open to change it)' : target ? '(as logged; open to change it)' : '(pick it here, or later)'}</span></summary>${p.finish_why ? `<p class="note" style="margin:6px 0">${esc(p.finish_why)}</p>` : ''}${finBlock('i' + i.id, fset ? finishOf(p) : '')}${finishPicker(key, p.serial_num, p.back_stamp, fset ? finishOf(p) : '')}
      <input type="text" data-serial placeholder="Serial stamp, e.g. 23/30" value="${esc(p.serial_num || '')}"></details>
    <div class="rv-save">${will}${main}</div>
    <div class="rv-tools">${tools}</div></div>`;
}
// The Review screen is redrawn whenever a scan finishes reading. Redraw it without moving the owner: nothing happens if
// nothing changed; otherwise the card they were looking at stays where it was on screen, the panels they had opened stay
// open, and anything typed but not yet saved is put back.
function putKeepingPlace(h) {
  const root = el(), here = !!root.querySelector(':scope > [data-review-mark]');   // is the Review screen what is showing now?
  h = '<i hidden data-review-mark></i>' + h;
  if (here && V.reviewHtml === h) return;
  const key = n => n.dataset.rv ? 'rv' + n.dataset.rv : n.dataset.fc ? 'fc' + n.dataset.fc : '';
  const cards = [...root.querySelectorAll('.rv')].filter(key);
  const anchor = here ? cards.find(n => n.getBoundingClientRect().bottom > 80) : null;
  const at = anchor ? [key(anchor), anchor.getBoundingClientRect().top] : null;
  const opened = new Set(), typed = {};
  for (const n of cards) {
    n.querySelectorAll('details').forEach((d, j) => { if (d.open !== d.hasAttribute('data-open0')) opened.add(`${key(n)}|${j}|${d.open}`); });
    n.querySelectorAll('input,textarea,select').forEach((f, j) => { if (f.value !== f.defaultValue) typed[`${key(n)}|${j}`] = f.value; });
  }
  root.innerHTML = h; V.reviewHtml = h;
  for (const n of root.querySelectorAll('.rv')) {
    const k = key(n); if (!k) continue;
    n.querySelectorAll('details').forEach((d, j) => { if (d.open) d.setAttribute('data-open0', ''); if (opened.has(`${k}|${j}|true`)) d.open = true; if (opened.has(`${k}|${j}|false`)) d.open = false; });
    n.querySelectorAll('input,textarea,select').forEach((f, j) => { if (`${k}|${j}` in typed) f.value = typed[`${k}|${j}`]; });
  }
  if (at) {
    const again = [...root.querySelectorAll('.rv')].find(n => key(n) === at[0]);
    if (again) { const d = again.getBoundingClientRect().top - at[1]; if (Math.abs(d) > 1) { let sc = again.parentElement; while (sc && sc !== document.body && !(sc.scrollHeight > sc.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement; (sc && sc !== document.body ? sc : window).scrollBy(0, d); } }
  }
}
function renderReview() {
  const open = V.batches.filter(b => !b.undone_at).flatMap(b => b.items.filter(i => i.state === 'review').map(i => [i, b]));
  const unknown = state.cards.filter(c => c.finish_state === 'unknown' && live(c));
  const flags = allSets().flatMap(([k]) => ownership(k).review);
  let h = `<div class="sec" style="padding-top:4px">From your scans<span>${open.length}</span></div>${open.length ? `<p class="note" style="margin-top:0">${open.length} to check. Check the photo, change anything that is wrong, then tap Confirm and save at the bottom of the card. That saves it and takes it off this list.</p>` : ''}` + (open.map(([i, b]) => reviewItem(i, b)).join('') || '<p class="note">Nothing waiting. Cards the scanner is sure about never come here.</p>');
  h += `<div class="sec">Finish to confirm<span>${unknown.length}</span></div>` + (unknown.length ? `<p class="note">The app picks the finish itself when the back and the front agree. These are the ones it was not sure about. They count toward Any finish, and as True base only once you confirm what they are.</p>${accLine()}${unknown.map(c => `<div class="rv" data-fc="${c.id}"><div class="rv-top"><div class="rv-img fcimg">${tile(c, {flag: 'finish?'})}</div><div style="flex:1;min-width:0">${finBlock('c' + c.id, '') || '<span class="sub">' + (imgSrc(c.front_image_path) ? 'Working out the likeliest finishes…' : 'No photo, so nothing to go on. Open the card to choose.') + '</span>'}${backPic(c)}<details class="rv-more"><summary>All possible finishes for this set</summary>${finishPicker(setKey(c), c.serial_num, '', '')}</details><div class="rv-acts"><button class="btn small" data-id="${c.id}">Open card</button></div></div></div></div>`).join('')}` : '<p class="note">None.</p>');
  h += `<div class="sec">Records to check<span>${flags.length}</span></div>` + (flags.map(r => `<div class="rv"><div class="rv-why">${esc(r.why)}</div><span class="sub">${esc(setName(setKey(r.c)))} · ${esc(r.c.gemini_ref || 'id ' + r.c.id)} · ${esc(r.c.page_or_slot || 'no slot')}</span>
    <p class="note">Nothing has been changed. This card fills no checklist slot until you look at it and correct the number or the player.</p><div class="rv-acts"><button class="btn" data-id="${r.c.id}">Open card</button></div></div>`).join('') || '<p class="note">None.</p>');
  putKeepingPlace(h);
  askFinish([...open.filter(([i, b]) => i.crop && b.intent !== 'fill' && i.pick.year).map(([i]) => ({item_id: i.id, key: `${i.pick.year}|${String(i.pick.brand_set || '').toLowerCase()}`})),
    ...unknown.filter(c => imgSrc(c.front_image_path)).map(c => ({card_id: c.id, key: setKey(c)}))]).then(got => { if (got) draw(); });
}
async function resolveItem(id, act, node, link) {
  const [i, b] = V.batches.flatMap(x => x.items.map(y => [y, x])).find(([y]) => y.id === id) || []; if (!i) return;
  try {
    if (act === 'rot') { await api(`/api/scan/items/${id}`, sendJSON('PUT', {rot: 90})); return refreshBatches(); }
    const pick = {...i.pick}, serial = node.querySelector('[data-serial]'); if (serial) pick.serial_num = serial.value.trim();
    let action = act, link_id = i.link_id;
    if (act === 'link') link_id = Number(link);
    if (act === 'tonew') { toast('Scan this card with Add cards to add it as a new card'); action = 'skip'; }
    if (act === 'add' && !pick.card_number && !pick.player) return toast('Choose the card first, or search for it', true);
    await api(`/api/scan/items/${id}`, sendJSON('PUT', {pick, action, link_id, state: 'clear'}));
    await api(`/api/scan/batches/${b.id}/save`, sendJSON('POST', {ids: [id]}));
    const left = V.batches.filter(x => !x.undone_at).reduce((t, x) => t + x.items.filter(y => y.state === 'review' && y.id !== id).length, 0);
    toast((action === 'skip' ? 'Skipped' : action === 'add' ? 'Confirmed and added' : 'Confirmed, photo attached') + (left ? ` · ${left} left` : ' · all done'));
    await reload(); await refreshBatches();
  } catch (e) { fail(e); }
}

/* ---------- card dialog: browse, zoom, versions, confirm a finish ---------- */
const openCard = openEdit;
openEdit = async id => {
  await openCard(id);
  const c = state.cards.find(x => x.id === id); if (!c) return;
  const at = V.order.indexOf(id), sibs = state.cards.filter(x => x.id !== id && live(x) && setKey(x) === setKey(c) && normNum(x.card_number) === normNum(c.card_number) && nameKey(x.player) === nameKey(c.player));
  const more = state.cards.filter(x => live(x) && nameKey(x.player) === nameKey(c.player)).length;
  let h = at >= 0 && V.order.length > 1 ? `<div class="navrow"><button type="button" class="btn small" data-step="-1" ${at ? '' : 'disabled'}>‹ Prev</button><span>${at + 1} of ${V.order.length} · swipe to browse</span><button type="button" class="btn small" data-step="1" ${at < V.order.length - 1 ? '' : 'disabled'}>Next ›</button></div>` : '';
  if (!RO && V.prices && V.prices[c.id]) h += `<div class="sec" style="padding:10px 2px 6px">Likely price${c.finish_state === 'unknown' ? ' <span class="muted" style="font-weight:400">(for the finish as logged; not confirmed)</span>' : ''}</div>${ladderHTML(V.prices[c.id], c)}${ladderNote(V.prices[c.id])}`;
  else if (!RO && !V.prices) loadPrices().then(() => { if (V.prices && state.editing === c.id) openEdit(c.id); });
  if (c.finish_state === 'unknown' && !RO) h += `<div class="fin"><b>Which finish is this card?</b>${backPic(c)}${finBlock('c' + c.id, '')}${finishPicker(setKey(c), c.serial_num, '', '')}</div>`;
  else if (!RO) h += `<details class="fin"><summary>Finish: <b style="display:inline">${esc(finishOf(c))}</b> <span class="muted">${c.finish_state === 'auto' ? '(picked by the app)' : ''} · tap if it is something different</span></summary>${backPic(c)}${finBlock('c' + c.id, finishOf(c))}${finishPicker(setKey(c), c.serial_num, '', finishOf(c))}</details>`;
  if (!RO && imgSrc(c.front_image_path) && !V.fin['c' + c.id] && !V.finAsked.has('c' + c.id)) askFinish([{card_id: c.id, key: setKey(c)}]).then(got => { if (got && state.editing === c.id) openEdit(c.id); });
  if (sibs.length || more > 1) h += `<div class="vers">${sibs.map(x => `<button type="button" class="chipb" data-open="${x.id}">${esc(finishOf(x))}${x.serial_num ? ' ' + esc(x.serial_num) : ''}</button>`).join('')}
    ${more > 1 ? `<button type="button" class="chipb" data-player="${esc(c.player)}">All my ${esc(c.player)} (${more})</button>` : ''}</div>`;
  if (!RO) { const g = V.grade[c.id]; h += `<div class="condrow ${g ? g.state : ''}"><span><b>Condition check</b><small>${g ? esc(g.text) : 'Centering and corners, before you pay to grade it'}</small></span><button type="button" class="btn small" data-cond="${c.id}">${g ? 'Open' : 'Check'}</button></div>`; }
  $('#sumBox').insertAdjacentHTML('afterbegin', h);
  if (!RO) $('#looks').insertAdjacentHTML('afterbegin', `<button type="button" data-photo="front">${imgSrc(c.front_image_path) ? 'Replace front photo' : 'Add photo'}</button><button type="button" data-photo="back">${imgSrc(c.back_image_path) ? 'Replace back' : 'Add back'}</button>`);
};
function step(d) { const at = V.order.indexOf(state.editing), id = V.order[at + d]; if (at >= 0 && id) openEdit(id); }

/* ---------- wiring ---------- */
function shell() {
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="sheetDlg" class="sheet"><div class="dhead"><h2 id="sheetTitle"></h2><button class="btn small" data-close>✕</button></div><div class="dbody" id="sheetBody"></div></dialog>
    <dialog id="moreDlg" class="sheet"><div class="dhead"><h2>More</h2><button class="btn small" data-close>✕</button></div><div class="dbody morelist">
      <button data-more="home"><span><b>Value overview</b><small>What the collection is worth, rarest cards, by set</small></span></button>
      <button data-more="all"><span><b>Card list</b><small>Every card with filters and sorting</small></span></button>
      <button data-more="grade"><span><b>Grading</b><small>Which cards are worth sending to PSA</small></span></button>
      <button data-more="buyback"><span><b>MVP buyback</b><small>Topps store credit if a player wins MVP</small></span></button>
      <button data-more="checklist"><span><b>Checklist tools</b><small>Load a checklist, the old list view and the page-photo cropper</small></span></button>
      <button data-more="io" class="rw"><span><b>Import / Export</b><small>CSV in and out</small></span></button>
      <button data-more="set" class="rw"><span><b>Settings</b><small>Grading costs and the Gemini sheet</small></span></button></div></dialog>
    <dialog id="condDlg" class="sheet"><div class="dhead"><h2 id="condTitle"></h2><button class="btn small" data-close>✕</button></div><div class="dbody" id="condBody"></div></dialog>
    <div id="zoom"><button class="btn" id="zoomX">Close</button><img alt=""></div>
    <div id="cam"><video id="camVideo" playsinline muted></video><div id="camGuide"></div><div id="camFlash"></div>
      <div id="camTop"><span id="camInfo"></span><b id="camCount"></b></div>
      <div id="camBot"><button class="cbtn" id="camClose">Done</button><button id="shutter" aria-label="Take photo"></button><button class="cbtn" id="camBack" hidden>Back of this page</button></div></div>
    <input type="file" id="camFallback" accept="image/*" capture="environment" hidden>`);
  $('#v2').addEventListener('click', onClick); $('#v2').addEventListener('input', onInput); $('#v2').addEventListener('change', onChange);
  $('#sheetBody').onclick = e => { const t = e.target.closest('[data-id]'); if (t) { $('#sheetDlg').close(); openEdit(Number(t.dataset.id)); } };
  $('#moreDlg').onclick = e => { const t = e.target.closest('[data-more]'); if (!t) return; $('#moreDlg').close(); const m = t.dataset.more; m === 'io' ? $('#btnIO').click() : m === 'set' ? $('#btnSet').click() : setTab(m, m === 'all' ? 'raw' : undefined); };
  $('#shutter').onclick = shoot; $('#camClose').onclick = closeCam; $('#camBack').onclick = () => { setExpect('front'); cam.side = 'front'; layoutGuide(); camLabel(); };
  $('#camFallback').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addFiles(f, pairedMode() ? {} : {side: cam.side}); cam.side = 'front'; };
  addEventListener('resize', () => cam.stream && layoutGuide());
  $('#zoomX').onclick = () => $('#zoom').style.display = 'none';
  const bq = $('#btnQuit');
  if (bq) { if (RO || !['localhost', '127.0.0.1'].includes(location.hostname)) bq.style.display = 'none';
    bq.onclick = async () => { if (!confirm('Close Card Vault? Your cards and scans are kept. Reopen it from the desktop shortcut.')) return;
      try { await fetch('/api/quit', {method: 'POST'}); } catch {}
      document.body.innerHTML = '<div style="padding:48px 24px;text-align:center;font-size:18px">Card Vault is closed.<br><br>You can close this tab. Reopen it from the desktop shortcut.</div>'; }; }
  $('#zoom img').onclick = () => $('#zoom').classList.toggle('big');
  document.addEventListener('click', e => {
    const z = e.target.closest('[data-zoom]'); if (z) { $('#zoom img').src = z.src; $('#zoom').classList.remove('big'); $('#zoom').style.display = 'block'; }
  });
  const dlg = $('#cardDlg');
  for (const id of ['#imgFront', '#imgBack']) $(id).addEventListener('click', e => { e.stopImmediatePropagation(); $('#zoom img').src = e.target.src; $('#zoom').classList.remove('big'); $('#zoom').style.display = 'block'; }, true);
  dlg.addEventListener('click', async e => {
    const t = e.target.closest('[data-step],[data-open],[data-player],[data-photo],[data-finish],[data-cond]'); if (!t) return;
    const d = t.dataset;
    if (d.cond) return openCond(Number(d.cond));
    if (d.step) return step(Number(d.step));
    if (d.open) return openEdit(Number(d.open));
    if (d.player) { dlg.close(); V.bq = d.player; V.bset = ''; return setTab('binder'); }
    if (d.photo) return dlg.querySelector(`input[data-side=${d.photo}]`).click();
    if (d.finish && t.closest('#sumBox')) {
      let label = d.finish; if (label === '__other') { label = prompt('Type the finish exactly as you want it shown'); if (!label) return; }
      try { replaceCard(await api(`/api/cards/${state.editing}`, sendJSON('PUT', {...finishFields(label), finish_state: 'confirmed'}))); toast('Finish confirmed: ' + label); render(); openEdit(state.editing); } catch (err) { fail(err); }
    }
  });
  let sx = null, sy = 0;
  dlg.addEventListener('touchstart', e => { sx = e.touches.length === 1 ? e.touches[0].clientX : null; sy = e.touches[0].clientY; }, {passive: true});
  dlg.addEventListener('touchend', e => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2 && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) step(dx < 0 ? 1 : -1); sx = null; }, {passive: true});
  addEventListener('online', pump);
  setInterval(() => { if (!document.hidden && V.queue.length) pump(); }, 8000);
}
function onInput(e) {
  const t = e.target;
  if (t.id === 'bq') { V.bq = t.value; clearTimeout(onInput.t); onInput.t = setTimeout(() => { renderBinder(); const i = $('#bq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 180); }
  if (t.id === 'sfq') { V.sf.q = t.value; clearTimeout(onInput.t); onInput.t = setTimeout(() => { renderSets(); const i = $('#sfq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 180); }
  if (t.matches('[data-find]')) { const box = t.closest('.rv').querySelector('[data-found]'); const got = findCards(t.value, V.set); box.innerHTML = got.map(x => candBtn(x, false)).join('') || (t.value.trim().length > 2 ? '<p class="note">No card found. Try just the last name and the card number, like "aikman 138".</p>' : ''); }
}
function onChange(e) {
  const t = e.target;
  if (t.id === 'sfTeam') { V.sf.team = t.value; renderSets(); }
  if (t.id === 'sfFinish') { V.sf.finish = t.value; renderSets(); }
  if (t.id === 'scBinder') { V.scan.binder = t.value.trim(); LSS('binder', V.scan.binder); }
  if (t.id === 'scPage') { V.scan.fillPage = t.value; renderScan(); }
  if (t.id === 'scFiles' || t.id === 'scShot') { const f = [...t.files]; t.value = ''; if (f.length) addFiles(f); }
  if (t.matches('[data-retake]') && t.files[0]) { const id = Number(t.closest('[data-rv]').dataset.rv);
    fetch(`/api/scan/items/${id}/retake`, {method: 'POST', headers: {'Content-Type': 'image/jpeg'}, body: t.files[0]}).then(r => r.ok ? refreshBatches() : toast('Retake failed', true)); }
}
async function onClick(e) {
  const t = e.target.closest('button,[data-id]'); if (!t) return;
  const d = t.dataset, rv = t.closest('[data-rv]');
  if (rv && d.cand) { const id = Number(rv.dataset.rv), x = JSON.parse(d.cand), i = V.batches.flatMap(b => b.items).find(y => y.id === id);
    Object.assign(i.pick, {year: x.year, brand_set: x.brand_set, card_number: x.card_number, player: x.player, team: x.team, card_type: {auto: 'Auto', insert: 'Insert', relic: 'Insert'}[x.kind] || (/rook/i.test(x.subset || '') ? 'Rookie' : 'Base')});
    i.link_id = null; i.reason = i.reason || 'chosen'; draw(); return; }   // redraw so the name and the Confirm button show the card just chosen
  if (rv && d.finish) { const id = Number(rv.dataset.rv), i = V.batches.flatMap(b => b.items).find(y => y.id === id);
    let label = d.finish; if (label === '__other') { label = prompt('Type the finish exactly as you want it shown'); if (!label) return; }
    Object.assign(i.pick, finishFields(label), {finish_state: 'confirmed'}); rv.querySelectorAll('[data-finish]').forEach(b => b.setAttribute('aria-pressed', b === t)); return; }
  const fc = t.closest('[data-fc]');
  if (fc && d.finish) { let label = d.finish; if (label === '__other') { label = prompt('Type the finish exactly as you want it shown'); if (!label) return; }
    try { replaceCard(await api(`/api/cards/${fc.dataset.fc}`, sendJSON('PUT', {...finishFields(label), finish_state: 'confirmed'}))); toast('Finish confirmed: ' + label); render(); } catch (err) { fail(err); } return; }
  if (rv && d.act) return resolveItem(Number(rv.dataset.rv), d.act, rv, d.link);
  if (d.bset !== undefined) { V.bset = d.bset; LSS('bset', V.bset); if (V.bset) { V.set = V.bset; LSS('set', V.set); } scrollTo(0, 0); return renderBinder(); }
  if (d.set !== undefined) { V.set = d.set; LSS('set', V.set); V.sf.team = ''; V.sf.finish = ''; return V2[state.tab](); }
  if (d.cols !== undefined) { V.cols3 = !V.cols3; LSS('cols3', V.cols3 ? '1' : '0'); return renderBinder(); }
  if (d.bsort !== undefined) { V.bsort = !V.bsort; return renderBinder(); }
  if (d.worth !== undefined) return setTab('home');
  if (d.nophoto !== undefined) { V.nophoto = !V.nophoto; return renderBinder(); }
  if (d.aside !== undefined) {
    if (!confirm(`Finished scanning everything?\n\n${d.aside} cards have no photo. They will be marked "Not found" and leave your collection, counts and values. Nothing is deleted: a backup is made first, you can put them back, and scanning one later brings it back by itself.`)) return;
    try { const r = await api('/api/scan/set-aside', sendJSON('POST', {})); V.nophoto = false; await reload(); toast(`${r.count} cards set aside`); } catch (e) { fail(e); }
    return;
  }
  if (d.putback !== undefined) { try { const r = await api('/api/scan/put-back', sendJSON('POST', {})); await reload(); toast(`${r.count} cards put back`); } catch (e) { fail(e); } return; }
  if (d.ins !== undefined) return insertSheet(Number(d.ins));
  if (d.goset) { V.set = V.bset; V.sf.filter = d.goset; return setTab('sets'); }
  if (d.go) return setTab(d.go);
  if (d.bf) { if (d.bf === 'review') return setTab('review'); return setTab('scan'); }
  if (d.sf) { V.sf.filter = d.sf; return renderSets(); }
  if (d.mode && state.tab === 'sets') { V.sf.mode = d.mode; if (d.mode === 'finish' && !V.sf.finish) V.sf.finish = [...new Set(ownership(V.set).slots.flatMap(s => [...s.versions.keys()]))].filter(x => x !== 'Finish not confirmed').sort()[0] || ''; return renderSets(); }
  if (d.rookie !== undefined) { V.sf.rookie = !V.sf.rookie; return renderSets(); }
  if (d.want) { const text = wantList(d.want === 'csv');
    if (d.want === 'csv') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type: 'text/csv'})); a.download = `want-list-${V.set.replace(/\W+/g, '-')}.csv`; a.click(); return; }
    try { if (navigator.share) await navigator.share({text}); else { await navigator.clipboard.writeText(text); toast('Want list copied'); } } catch { $('#sheetTitle').textContent = 'Want list'; $('#sheetBody').innerHTML = `<textarea class="csv" style="min-height:50vh">${esc(text)}</textarea>`; $('#sheetDlg').showModal(); }
    return; }
  if (d.miss !== undefined) { const x = state.checklist.find(y => setKey(y) === V.set && y.card_number === d.miss); if (x) window.open(imageSearch({year: x.year, brand_set: x.brand_set, player: x.player, card_number: x.card_number}), '_blank', 'noopener'); return; }
  if (d.slot !== undefined) { const s = ownership(V.set).slots.find(x => x.x.card_number === d.slot); if (s && s.copies.length > 1) return versionsSheet(d.slot); }
  if (d.intent) { V.scan.intent = d.intent; LSS('intent', d.intent); return renderScan(); }
  if (d.mode) { V.scan.mode = d.mode; LSS('mode', d.mode); return renderScan(); }
  if (d.noback !== undefined) { setExpect('front'); return draw(); }
  if (d.rmcap) {
    if (!confirm('Remove that photo so you can take it again? Cards already saved are not affected.')) return;
    try { const r = await api('/api/scan/captures/' + d.rmcap, {method: 'DELETE'}); const b = curBatch();
      if (r.side === 'back') b.expect = 'back'; else { b.expect = 'front'; b.n = Math.max(0, b.n - 1); b.lastFront = ''; }
      LSS('batch', JSON.stringify(b)); await refreshBatches(); toast('Photo removed. Next: ' + nextLabel()); } catch (e) { fail(e); }
    return;
  }
  if (d.flatbed !== undefined) return flatbedScan();
  if (d.autoset !== undefined) { V.scan.auto = d.autoset === '1'; LSS('autoset', V.scan.auto ? '1' : '0'); return renderScan(); }
  if (d.fbdpi) { FB.dpi = d.fbdpi === '600' ? 600 : 300; LSS('fbdpi', String(FB.dpi)); return renderScan(); }
  if (d.cam !== undefined) return openCam('front');
  if (d.back !== undefined) return openCam('back');
  if (d.newbatch !== undefined) { curBatch(true); toast('New batch started'); return renderScan(); }
  if (d.pause !== undefined) { V.scan.paused = !V.scan.paused; if (!V.scan.paused) pump(); return renderScan(); }
  if (d.retry !== undefined) { V.queue.forEach(q => { q.retry = true; q.state = 'local'; }); pump();
    for (const b of V.batches) for (const c of b.captures) if (c.state === 'failed') await api(`/api/scan/captures/${c.id}/redo`, sendJSON('POST', {})).catch(() => {});
    return refreshBatches(); }
  if (d.regrid) { const trim = prompt('How much of each edge to trim, in percent (0 to 15)? Use more if the photo shows a lot around the page.', '4'); if (trim == null) return;
    await api(`/api/scan/captures/${d.regrid}/redo`, sendJSON('POST', {trim: Math.min(15, Math.max(0, Number(trim) || 0)) / 100})).catch(fail); return refreshBatches(); }
  if (d.saveall) { try { const r = await api(`/api/scan/batches/${d.saveall}/save`, sendJSON('POST', {})); toast(`Saved ${r.result.saved}`); await reload(); await refreshBatches(); } catch (err) { fail(err); } return; }
  if (d.undo) { if (!confirm('Undo this batch? Cards it added are removed and photos it attached are taken off. Everything that was there before stays.')) return;
    try { const r = await api(`/api/scan/batches/${d.undo}/undo`, {method: 'POST'}); toast(`Undone: ${r.undone} changes reversed`); await reload(); await refreshBatches(); } catch (err) { fail(err); } return; }
  if (d.item) { const i = V.batches.flatMap(b => b.items).find(y => y.id === Number(d.item)); if (!i) return;
    if (i.state === 'saved' && i.card_id) return openEdit(i.card_id); if (i.state === 'review') return setTab('review');
    if (i.state === 'empty') { if (confirm('Treat this slot as a card and send it to review?')) { await api(`/api/scan/items/${i.id}`, sendJSON('PUT', {state: 'review', action: ''})).catch(fail); refreshBatches(); } return; }
    if (i.state === 'clear') { if (confirm(`${i.pick.player || 'This card'} looks right to the scanner. Send it to review instead?`)) { await api(`/api/scan/items/${i.id}`, sendJSON('PUT', {state: 'review'})).catch(fail); refreshBatches(); } }
    return; }
  if (d.id) { if (state.tab === 'binder' && !t.closest('.strip')) V.order = binderList().map(g => g[0].id); else if (state.tab !== 'binder') V.order = [...el().querySelectorAll('[data-id]')].map(x => Number(x.dataset.id)); return openEdit(Number(d.id)); }
}

/* ---------- condition check: centering (measured) and corners (flagged), before paying to grade ---------- */
const G = {id: 0, side: 'front', data: null, lines: null, busy: ''};
const SIDES = [['l', 'Left edge'], ['r', 'Right edge'], ['t', 'Top edge'], ['b', 'Bottom edge']], LIM = {front: [55, 60, 65], back: [75, 90]};
function split(lines, side) {
  const [l, t, r, b] = lines.outer, [il, it, ir, ib] = lines.inner, L = il - l, R = r - ir, T = it - t, B = b - ib;
  if (Math.min(L, R, T, B) <= 0) return null;
  const lr = [100 * L / (L + R), 100 * R / (L + R)], tb = [100 * T / (T + B), 100 * B / (T + B)], worst = Math.max(...lr, ...tb), lim = LIM[side];
  return {lr, tb, worst, cap: worst <= lim[0] + .5 ? '10' : worst <= lim[1] + .5 ? '9' : side === 'front' && worst <= lim[2] + .5 ? '8' : side === 'front' ? 'below 8' : '8'};
}
const pair = p => `${Math.round(p[0])}/${Math.round(p[1])}`;
function readout() {
  const s = split(G.lines, G.side), lim = LIM[G.side];
  if (!s) return '<b class="neg">A frame line is outside its card edge. Drag it back in.</b>';
  const msg = s.cap === '10' ? `Within the PSA 10 limit (${lim[0]}/${100 - lim[0]})` : s.cap === '9' ? `Past the PSA 10 limit (${lim[0]}/${100 - lim[0]}), within the PSA 9 limit (${lim[1]}/${100 - lim[1]})` : `Past the PSA 9 limit (${lim[1]}/${100 - lim[1]})`;
  return `<div class="gnum"><span><small>Left / right</small><b>${pair(s.lr)}</b></span><span><small>Top / bottom</small><b>${pair(s.tb)}</b></span></div>
    <div class="gmsg ${s.cap === '10' ? 'ten' : s.cap === '9' ? 'nine' : 'no'}">${G.side === 'front' ? 'Front' : 'Back'} centering: ${msg}</div>`;
}
function overLines() {
  const k = G.data[G.side], [l, t, r, b] = G.lines.outer, [il, it, ir, ib] = G.lines.inner, pc = (v, n) => (100 * v / n).toFixed(2) + '%';
  return `<i class="go" style="left:${pc(l, k.w)};top:${pc(t, k.h)};width:${pc(r - l, k.w)};height:${pc(b - t, k.h)}"></i><i class="gi" style="left:${pc(il, k.w)};top:${pc(it, k.h)};width:${pc(ir - il, k.w)};height:${pc(ib - it, k.h)}"></i>`;
}
function stripGeo(sd, k, W) {   // which part of the photo a zoomed edge strip shows, and at what scale
  const [l, t, r, b] = G.lines.outer, cw = r - l, i = 'ltrb'.indexOf(sd), o = G.lines.outer[i], n = G.lines.inner[i];
  const band = Math.max(cw * .13, Math.abs(n - o) * 1.7), m = cw * .035, vert = sd === 'l' || sd === 'r', sc = W / (band + m), H = vert ? 150 : Math.round(W * .62);
  let x0, y0;
  if (vert) { x0 = sd === 'l' ? o - m : o - band; y0 = (t + b) / 2 - H / sc / 2; } else { y0 = sd === 't' ? o - m : o - band + (band + m - H / sc); x0 = (l + r) / 2 - W / sc / 2; }
  return {x0, y0, sc, H, vert, i};
}
function stripHTML(sd, label, k, W) {
  const g = stripGeo(sd, k, W), o = G.lines.outer[g.i], n = G.lines.inner[g.i], pos = v => ((v - (g.vert ? g.x0 : g.y0)) * g.sc).toFixed(1), unsure = k.auto.sure[g.i] < .5 && !k.confirmed;
  return `<div class="glab"><b>${label}</b>${unsure ? '<span class="warn">the app was not sure of the frame here</span>' : ''}</div>
    <div class="gstrip" data-strip="${sd}" style="width:${W}px;height:${g.H}px;background-image:url('/${k.image}');background-size:${(k.w * g.sc).toFixed(1)}px ${(k.h * g.sc).toFixed(1)}px;background-position:${(-g.x0 * g.sc).toFixed(1)}px ${(-g.y0 * g.sc).toFixed(1)}px">
      <div class="gline ${g.vert ? 'v' : 'h'} o" data-line="outer" style="${g.vert ? 'left' : 'top'}:${pos(o)}px"><b>card edge</b></div>
      <div class="gline ${g.vert ? 'v' : 'h'} n" data-line="inner" style="${g.vert ? 'left' : 'top'}:${pos(n)}px"><b>frame</b></div></div>`;
}
function cornerHTML(k, W) {
  const cs = k.corners || {}, [l, t, r, b] = G.lines.outer, cw = r - l, box = cw * .11, size = Math.floor((W - 8) / 2), sc = size / box;
  const at = [[l, t], [r, t], [r, b], [l, b]], order = [0, 1, 3, 2], names = ['top left', 'top right', 'bottom right', 'bottom left'];
  const said = k.user_corners;
  return `<div class="sec" style="margin-top:14px">Corners</div>
    <p class="note">${cs.judged ? 'Zoomed in. A red outline means the app saw something worth a look. It is a hint, not a grade.' : esc(cs.why || '') + ' Look at them yourself below.'}${cs.judged && cs.why ? ' ' + esc(cs.why) : ''}</p>
    <div class="gcorners">${order.map(i => { const [cx, cy] = at[i], f = cs.judged ? (cs.list[i] || {}).flag : '';
      return `<div class="gcorner ${f ? 'flag' : ''}" style="height:${size}px;background-image:url('/${k.image}');background-size:${(k.w * sc).toFixed(1)}px ${(k.h * sc).toFixed(1)}px;background-position:${(-(cx - box / 2) * sc).toFixed(1)}px ${(-(cy - box / 2) * sc).toFixed(1)}px"><span>${names[i]}${f ? ': ' + esc(f) : ''}</span></div>`; }).join('')}</div>
    <div class="grow"><button type="button" class="btn small ${said === 'sharp' ? 'on' : ''}" data-gc="sharp">All four look sharp</button><button type="button" class="btn small ${said === 'soft' ? 'on' : ''}" data-gc="soft">One is soft or white</button></div>`;
}
function renderCond() {
  const c = state.cards.find(x => x.id === G.id), body = $('#condBody'); if (!c) return;
  $('#condTitle').textContent = 'Condition check · ' + c.player;
  const k = G.data && G.data[G.side], pad = getComputedStyle(body), W = Math.max(240, Math.min((body.clientWidth || 340) - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight), 520)), saved = imgSrc(c[G.side + '_image_path']), sum = G.data && G.data.summary;
  let h = `<div class="grow">${['front', 'back'].map(s => `<button type="button" class="btn small ${G.side === s ? 'on' : ''}" data-gside="${s}">${s === 'front' ? 'Front' : 'Back'}${G.data && G.data[s] && G.data[s].confirmed ? ' ✓' : ''}</button>`).join('')}</div>`;
  if (sum && sum.state !== 'open') h += `<div class="gmsg ${sum.state}"><b>${esc(sum.text)}</b>${sum.detail ? '<br><small>' + esc(sum.detail) + '</small>' : ''}<br><small>Surface scratches, print lines and edges are not checked. Look at those under a bright light before you send it.</small></div>`;
  if (G.busy) h += `<p class="note">${esc(G.busy)}</p>`;
  else if (!k) h += `<p class="note">${G.side === 'back' ? 'The back matters less: PSA allows 75/25 for a 10 and 90/10 for a 9. Check it only if it looks off.' : 'Take the card out of the binder and lay it on a plain surface that contrasts with its border (dark for most cards). Fill most of the frame, hold the phone flat above it and avoid glare.'}</p>
      <div class="grow"><label class="btn gold">Take a close-up<input type="file" accept="image/*" capture="environment" data-gfile hidden></label>
      ${saved ? '<button type="button" class="btn" data-gsaved>Measure the photo I already have</button>' : ''}</div>
      ${saved ? '<p class="note">The saved photo is fine for a rough centering number. Corners need the close-up.</p>' : ''}`;
  else {
    h += `<div class="gtop"><div class="gover"><img src="/${esc(k.image)}" alt="">${overLines()}</div><div class="gread" id="gRead">${readout()}</div></div>
      <p class="note">${k.auto.edges === 'assumed' ? 'The app could not see where the card ends in this photo, so the gold lines start at the photo\'s own edges. ' : ''}Drag the gold line onto the card's edge and the blue line onto the edge of the printed frame, on each of the four strips. Borderless designs have no frame to measure; use a design line that should sit square to the edge, or skip centering for that card.</p>
      ${SIDES.map(([sd, label]) => stripHTML(sd, label, k, W)).join('')}
      <div class="grow"><button type="button" class="btn gold" data-gsave>${k.confirmed ? 'Save changes' : 'These lines are right'}</button>
        <label class="btn">Retake<input type="file" accept="image/*" capture="environment" data-gfile hidden></label></div>
      ${cornerHTML(k, W)}`;
  }
  if (sum && ['ten', 'nine'].includes(sum.state) && !c.pregrade_pass) h += `<div class="grow"><button type="button" class="btn" data-gpass>Tick "Passes pre-grade review" on this card</button></div>`;
  if (G.data && (G.data.front || G.data.back)) h += `<div class="grow"><button type="button" class="btn small" data-gclear>Clear this card's checks</button></div>`;
  body.innerHTML = h;
}
function takeLines() { const k = G.data && G.data[G.side]; G.lines = k ? {outer: [...k.outer], inner: [...k.inner]} : null; }
function gotCheck(d) { G.data = d; V.grade[G.id] = d.summary; if (d.summary.state === 'open' && !d.front && !d.back) delete V.grade[G.id]; takeLines(); G.busy = ''; renderCond(); }
async function openCond(id) {
  G.id = id; G.side = 'front'; G.data = null; G.lines = null; G.busy = 'Loading…';
  if (!$('#condDlg').open) $('#condDlg').showModal(); renderCond();
  try { gotCheck(await api('/api/grade/checks/' + id)); } catch (err) { G.busy = ''; fail(err); }
}
async function condPhoto(file) {
  G.busy = 'Measuring the photo…'; renderCond();
  try {
    const r = await fetch(`/api/grade/checks?card_id=${G.id}&side=${G.side}${file ? '' : '&existing=1'}`, {method: 'POST', headers: {'Content-Type': 'image/jpeg'}, body: file || ''});
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || 'The photo could not be measured');
    gotCheck(await r.json());
  } catch (err) { G.busy = ''; renderCond(); fail(err); }
}
async function condSave(extra) {
  const k = G.data[G.side]; if (!k) return;
  try { gotCheck(await api('/api/grade/checks/' + k.id, sendJSON('PUT', {outer: G.lines.outer, inner: G.lines.inner, ...extra}))); return true; } catch (err) { fail(err); }
}
function condWire() {
  const dlg = $('#condDlg'), body = $('#condBody');
  let drag = null;
  body.addEventListener('pointerdown', e => {
    const ln = e.target.closest('.gline'); if (!ln) return;
    const st = ln.closest('.gstrip'), W = st.clientWidth, g = stripGeo(st.dataset.strip, G.data[G.side], W);
    drag = {ln, g, which: ln.dataset.line, start: g.vert ? e.clientX : e.clientY, from: G.lines[ln.dataset.line][g.i]}; ln.setPointerCapture(e.pointerId); e.preventDefault();
  });
  body.addEventListener('pointermove', e => {
    if (!drag) return;
    const k = G.data[G.side], g = drag.g, max = g.vert ? k.w : k.h;
    const v = Math.max(0, Math.min(max, drag.from + ((g.vert ? e.clientX : e.clientY) - drag.start) / g.sc));
    G.lines[drag.which][g.i] = Math.round(v * 2) / 2;
    drag.ln.style[g.vert ? 'left' : 'top'] = ((v - (g.vert ? g.x0 : g.y0)) * g.sc).toFixed(1) + 'px';
    $('#gRead').innerHTML = readout(); body.querySelectorAll('.gover i').forEach(x => x.remove()); body.querySelector('.gover').insertAdjacentHTML('beforeend', overLines());
  });
  const end = () => { drag = null; };
  body.addEventListener('pointerup', end); body.addEventListener('pointercancel', end);
  body.addEventListener('change', e => { if (e.target.matches('[data-gfile]') && e.target.files[0]) condPhoto(e.target.files[0]); });
  body.addEventListener('click', async e => {
    const t = e.target.closest('[data-gside],[data-gsaved],[data-gsave],[data-gc],[data-gpass],[data-gclear]'); if (!t) return;
    const d = t.dataset;
    if (d.gside) { G.side = d.gside; takeLines(); return renderCond(); }
    if ('gsaved' in d) return condPhoto(null);
    if ('gsave' in d) { if (await condSave({confirmed: true})) toast('Centering saved'); return; }
    if (d.gc) { const k = G.data[G.side]; return condSave({user_corners: k.user_corners === d.gc ? '' : d.gc}); }
    if ('gpass' in d) { try { replaceCard(await api(`/api/cards/${G.id}`, sendJSON('PUT', {pregrade_pass: true}))); toast('Ticked: passes pre-grade review'); render(); renderCond(); } catch (err) { fail(err); } return; }
    if ('gclear' in d) { if (!confirm('Remove the condition checks and their close-up photos for this card?')) return;
      try { await api('/api/grade/checks/' + G.id, {method: 'DELETE'}); delete V.grade[G.id]; gotCheck({front: null, back: null, summary: {state: 'open'}}); delete V.grade[G.id]; } catch (err) { fail(err); } }
  });
  dlg.addEventListener('close', () => { if (state.editing === G.id && $('#cardDlg').open) openEdit(G.id); else render(); });
}
window.gradeNote = c => V.grade[c.id];

window.V2 = {
  V, ownership, finishOf, isTrueBase, batchSummary, enqueue, refreshBatches, wantList, pump, lookFor,
  binder: renderBinder, sets: renderSets, scan: renderScan, review: renderReview,
  before() { V.own = {}; }, badge: updateBadge,
  async init() { shell(); await loadQueue(); if (!RO) { condWire(); loadPrices(); api('/api/grade/checks').then(g => { V.grade = g; render(); }).catch(() => {}); await refreshBatches(); if (V.queue.length) pump(); } },
};
})();
