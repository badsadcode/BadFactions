/**
 * POPIÓŁ: boot, screens and the realtime loop. Everything you can click is built here from the
 * `Game` state; the map (mapview.ts) and battles (battle3d.ts) are their own views.
 */
import './style.css';
import { PACKS } from '../packs';
import { ago, historyAt, standing, tracesAt, initEngine } from '../engine';
import type { SettlementState } from '../engine';
import { Skirmish } from '../tactics/realtime';
import { deployment, generateBattleMap } from '../tactics/mapgen';
import { Rng } from '../engine/rng';
import { Game, SAVE_KEY, type Encounter, type GameSave, type Notice } from './world';
import { parseGeo, type Geo } from './warsaw';
import { MapView, type Hit } from './mapview';
import { BattleView } from './battle3d';
import { ITEMS, RECIPES } from './items';
import { portrait } from './portrait';
import { CityTiles } from './tiles';
import { streetBattleMap, tilesAround, type TileJson } from './streetbattle';
import type { BattleMap } from '../tactics/rules';
import { StreetRouter } from './streets';
import { badBuilding } from './badbuilding';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const ico = (id: string, cls = 'i') => `<img class="${cls}" src="assets/icons/${id}.png" alt="">`;

let geo: Geo;
let game: Game;
let view: MapView;
let speed = 1;
const SPEEDS = [0, 6, 15, 40]; // game minutes per real second
let modal: string | null = null;
/** on phones the info panel can be folded down to one line so you can see the map */
let sideFolded = false;
let battleOpen = false;

async function boot() {
  // the BadFactions engine (C#, as WebAssembly) and the map load side by side
  const [res] = await Promise.all([fetch('data/warsaw.geo.json'), initEngine()]);
  geo = parseGeo(await res.json());
  showTitle();
}

// ───────────────────────────────────────────────────────── title

function loadSave(): GameSave | undefined {
  try { const t = localStorage.getItem(SAVE_KEY); return t ? JSON.parse(t) : undefined; } catch { return undefined; }
}

function showTitle() {
  const save = loadSave();
  $('#app').innerHTML = `
    <div class="title-screen">
      <div class="ash"></div>
      <img class="logo" src="assets/ui/title.png" alt="POPIÓŁ: Warszawa po końcu">
      <p class="tag">Three years after the end, Warsaw is still arguing with itself.<br>Nine factions. Eighteen districts. One of you.</p>
      <div class="menu">
        ${save ? `<button class="btn big" id="continue">Continue (day ${Math.floor(save.sim.hour / 24) + 1})</button>` : ''}
        <button class="btn big" id="new">New game</button>
        <a class="btn" href="devlog.html">Devlog</a>
        <a class="btn" href="lab.html">Faction lab</a>
      </div>
      <p class="credits">A Bad Ideas Works production · built on BadFactions · map © OpenStreetMap contributors</p>
    </div>`;
  $('#new').addEventListener('click', () => newGame());
  if (save) $('#continue').addEventListener('click', () => start(new Game(PACKS.postapoc, geo, save)));
}

function newGame() {
  $('#app').innerHTML = `
    <div class="title-screen">
      <div class="ash"></div>
      <div class="panel intro">
        <h2>Who are you?</h2>
        <p>You lived through the first winter in a cellar on Wola. The second in a tram depot. This spring, the cellar flooded and the depot burned. You have a pistol, a knife, two cans of beans and a name.</p>
        <label>Your name <input id="pname" maxlength="18" value="${esc(['Jola', 'Krzysiek', 'Halina', 'Mirek', 'Danka', 'Zbyszek'][Math.floor(Math.random() * 6)])}"></label>
        <ul>
          <li>Click the map to walk. Time passes as you move and act.</li>
          <li>Eat, drink, sleep. The city does not care if you starve.</li>
          <li>Scavenge ruins, trade at settlements, take jobs, hire company.</li>
          <li>Factions remember what you do. So do their friends, and their enemies.</li>
        </ul>
        <button class="btn big" id="go">Leave the cellar</button>
      </div>
    </div>`;
  $('#go').addEventListener('click', () => {
    const g = new Game(PACKS.postapoc, geo);
    g.player.name = ($('#pname') as HTMLInputElement).value.trim() || 'Survivor';
    g.say(`Day 1. ${g.player.name} climbs out near the Uprising Museum. The air smells of ash and rain.`, 'info');
    g.say('Tip: the Citadel Guard (north, Żoliborz) and the Bazaar (across the river, Praga) both trade. The Palace of Culture... does not.', 'info');
    start(g);
  });
}

// ───────────────────────────────────────────────────────── game screen

function start(g: Game) {
  game = g;
  $('#app').innerHTML = `
    <div class="game">
      <canvas id="map"></canvas>
      <div class="topbar panel">
        <div class="clock"><span id="clock"></span><span id="district"></span></div>
        <div class="speed">
          <button class="btn sm" data-speed="0" title="Pause (P)">❚❚</button>
          <button class="btn sm" data-speed="1" title="Walk (1)">▶</button>
          <button class="btn sm" data-speed="2" title="Faster (2)">▶▶</button>
          <button class="btn sm" data-speed="3" title="Fastest (3)">▶▶▶</button>
        </div>
        <div class="needs" id="needs"></div>
      </div>
      <div class="side panel" id="side"></div>
      <div class="log panel" id="log"></div>
      <div class="toolbar">
        <button class="btn icon" data-open="inv" title="Inventory (I)">${ico('backpack')}Pack</button>
        <button class="btn icon" data-open="craft" title="Craft (C)">${ico('act_craft')}Craft</button>
        <button class="btn icon" data-open="factions" title="Factions (F)">${ico('emb_eye')}Factions</button>
        <button class="btn icon" data-open="jobs" title="Jobs (J)">${ico('map_scrap')}Jobs</button>
        <button class="btn icon" data-act="rest" title="Rest 1 hour (R)">${ico('act_rest')}Rest</button>
        <button class="btn icon" data-act="sleep" title="Sleep 8 hours">${ico('stat_fatigue')}Sleep</button>
        <button class="btn icon" data-act="center" title="Center on you (Space)">${ico('act_move')}Me</button>
        <button class="btn icon" data-act="look" title="Zoom in and watch the people around you (L)">${ico('act_talk')}Look</button>
        <button class="btn icon" data-act="save" title="Save">${ico('act_wait')}Save</button>
      </div>
      <div id="modal"></div>
      <div id="battle"></div>
    </div>`;
  view = new MapView($('#map') as HTMLCanvasElement, game);
  // the detailed city loads in the background; until then the simple district map shows
  const tiles = new CityTiles();
  void tiles.load().then((ok) => { if (ok) view.tiles = tiles; });
  void StreetRouter.load().then((r) => { if (r) { g.router = r; } });
  // warm up BadBuilding in the background so the first fight already has real buildings
  setTimeout(() => void badBuilding(), 4000);
  view.onClick = onMapClick;
  game.onNotice = (n) => pushLog(n);
  $('#log').addEventListener('click', () => $('#log').classList.toggle('open'));
  for (const n of game.notices.slice(-12)) pushLog(n);
  document.querySelectorAll<HTMLElement>('[data-speed]').forEach((b) => b.addEventListener('click', () => setSpeed(Number(b.dataset.speed))));
  document.querySelectorAll<HTMLElement>('[data-open]').forEach((b) => b.addEventListener('click', () => openModal(b.dataset.open!)));
  document.querySelectorAll<HTMLElement>('[data-act]').forEach((b) => b.addEventListener('click', () => act(b.dataset.act!)));
  window.onkeydown = (e) => {
    if (battleOpen || (e.target as HTMLElement).tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k === 'escape') closeModal();
    else if (k === 'p') setSpeed(speed ? 0 : 1);
    else if (['1', '2', '3'].includes(k)) setSpeed(Number(k));
    else if (k === 'i') toggleModal('inv');
    else if (k === 'c') toggleModal('craft');
    else if (k === 'f') toggleModal('factions');
    else if (k === 'j') toggleModal('jobs');
    else if (k === 'r') act('rest');
    else if (k === 'l') act('look');
    else if (k === ' ') { e.preventDefault(); view.centerOnPlayer(); }
  };
  setSpeed(1);
  renderSide();
  // ?debug exposes the game for testing from the console (and for screenshot scripts)
  if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { popiol: { game, startBattle, showEncounter, renderSide, view }, __setScale: (s: number) => { view.scale = s; } });
  let last = performance.now();
  let sideTimer = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!battleOpen && !modal && !game.pending && !game.dead && speed > 0) {
      // the world never waits: walking or standing still, time flows (slower when you idle)
      if (game.player.route.length) game.walk(dt * SPEEDS[speed]);
      else game.passMinutes((dt * SPEEDS[speed]) / 3, 'idle');
      sideTimer += dt;
      if (sideTimer > (game.player.route.length ? 0.5 : 1.5)) { sideTimer = 0; renderSide(); }
      if (game.pending) { renderSide(); showEncounter(game.pending); }
    }
    if (game.dead && !$('#modal').innerHTML.includes('death')) showDeath();
    updateTop();
    if (!battleOpen) view.draw();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  setInterval(() => { if (!game.dead) saveGame(true); }, 60000);
}

function setSpeed(s: number) {
  speed = s;
  document.querySelectorAll<HTMLElement>('[data-speed]').forEach((b) => b.classList.toggle('on', Number(b.dataset.speed) === s));
}

function saveGame(quiet = false) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(game.save())); if (!quiet) game.say('Game saved.', 'good'); }
  catch { if (!quiet) game.say('Could not save (browser storage unavailable).', 'bad'); }
}

function pushLog(n: Notice) {
  const el = $('#log');
  if (!el) return;
  const c = game.clock();
  const d = document.createElement('div');
  d.className = `n ${n.kind}`;
  d.innerHTML = `<span class="t">D${c.day} ${String(c.h).padStart(2, '0')}:${String(c.m).padStart(2, '0')}</span> ${n.kind === 'radio' ? '📻 ' : ''}${esc(n.text)}`;
  el.appendChild(d);
  while (el.children.length > 60) el.firstChild!.remove();
  el.scrollTop = el.scrollHeight;
}

function bar(id: string, v: number, label: string, warn = 25) {
  return `<div class="need ${v < warn ? 'low' : ''}" title="${label}: ${Math.round(v)}">${ico(id)}<div class="b"><i style="width:${v}%"></i></div></div>`;
}

function updateTop() {
  const c = game.clock();
  const p = game.player;
  $('#clock').textContent = `Day ${c.day} · ${String(c.h).padStart(2, '0')}:${String(c.m).padStart(2, '0')}${c.night ? ' · night' : ''}`;
  $('#district').textContent = game.district()?.name ?? 'Outskirts';
  $('#needs').innerHTML = bar('stat_health', p.health, 'Health') + bar('stat_hunger', p.food, 'Food') + bar('stat_thirst', p.water, 'Water') + bar('stat_fatigue', p.energy, 'Energy') +
    (p.sick > 10 ? bar('stat_radiation', 100 - p.sick, 'Sickness (lower is worse)', 50) : '') +
    `<div class="money">${ico('coins')}${p.inv.talony ?? 0}</div><div class="weight ${game.carried() > game.capacity() ? 'low' : ''}">${game.carried().toFixed(1)}/${game.capacity()} kg</div>`;
}

// ───────────────────────────────────────────────────────── map clicks & side panel

function onMapClick(x: number, y: number, hit?: Hit) {
  if (game.pending || game.dead) return;
  if (hit) sideFolded = false;
  if (hit) { x = hit.x; y = hit.y; }
  game.travelTo(x, y);
  if (speed === 0) setSpeed(1);
  renderSide();
}

function renderSide() {
  const s = game.nearbySettlement();
  const pl = game.nearbyPlace();
  const p = game.player;
  const danger = game.dangerHere();
  const dLabel = danger > 0.6 ? 'deadly' : danger > 0.4 ? 'dangerous' : danger > 0.25 ? 'risky' : 'quiet';
  let html = `<div class="here"><b>${esc(game.district()?.name ?? 'Outskirts')}${s ? ` · ${esc(s.name)}` : pl ? ` · ${esc(pl.name)}` : ''}</b> <span class="danger d${Math.min(3, Math.floor(danger * 5))}">${dLabel}</span><button class="btn sm fold" id="fold" title="Show / hide">${sideFolded ? '▴' : '▾'}</button></div>`;
  if (p.route.length) {
    const [tx, ty] = p.route[p.route.length - 1];
    const km = [[p.x, p.y], ...p.route].reduce((a, pt, i, arr) => i ? a + Math.hypot(pt[0] - arr[i - 1][0], pt[1] - arr[i - 1][1]) : 0, 0);
    html += `<p class="walking">Walking… ${km.toFixed(1)} km, about ${Math.round((km / game.speedKmh()) * 60)} min${p.route.length > 1 ? ' (via bridge)' : ''}. <button class="btn sm" id="stop">Stop</button></p>`;
    void tx; void ty;
  }
  if (s) html += settlementPanel(s);
  else if (pl) {
    html += `<div class="place"><h3>${esc(pl.name)}</h3>${pl.blurb ? `<p class="blurb">${esc(pl.blurb)}</p>` : ''}
      ${livingPanel(pl.id)}
      <p>Picked over: <b>${pl.loot > 0.7 ? 'barely' : pl.loot > 0.4 ? 'partly' : pl.loot > 0.15 ? 'mostly' : 'completely'}</b> · Danger: <b>${pl.danger > 0.6 ? 'high' : pl.danger > 0.35 ? 'medium' : 'low'}</b></p>
      <button class="btn icon" id="scav">${ico('act_scavenge')}Scavenge (${p.inv.crowbar ? '1.5' : '2'} h)</button></div>`;
  } else if (!p.route.length) html += `<p class="hint">Click anywhere on the map to walk there. Click a place or settlement to go to it.</p>`;
  if (p.squad.length) html += `<div class="squadlist"><h4>Company</h4>${p.squad.map((c) => `<div class="mate"><img src="${portrait(c.seed, { color: game.sim.faction(c.faction)?.color, size: 40 })}"><span>${esc(c.name)}<br><small>${ITEMS[c.weapon ?? '']?.name ?? 'Fists'} · ${Math.round(c.health)}%</small></span></div>`).join('')}</div>`;
  $('#side').innerHTML = html;
  $('#side').classList.toggle('folded', sideFolded);
  $('#fold')?.addEventListener('click', () => { sideFolded = !sideFolded; renderSide(); });
  $('#stop')?.addEventListener('click', () => { p.route = []; renderSide(); });
  $('#scav')?.addEventListener('click', () => { game.scavenge(); renderSide(); if (game.pending) showEncounter(game.pending); });
  bindSettlement(s);
}

function settlementPanel(s: SettlementState) {
  const f = game.sim.faction(s.faction)!;
  const kind = game.sim.kinds.get(s.kind)?.name ?? s.kind;
  const lm = game.world.landmarks.find((l) => `s_${l.id}` === s.id);
  if (f.monstrous) {
    return `<div class="settle hostile"><h3>${ico(f.emblem ?? 'emb_skull', 'emb')}${esc(s.name)}</h3><p class="blurb">${esc(lm?.blurb ?? '')}</p>
      <p>A nest of <b>${esc(f.name)}</b>. Roughly ${s.population} of them.</p>${livingPanel(s.node)}
      <button class="btn icon danger" id="assault">${ico('act_attack')}Burn it out</button></div>`;
  }
  const st = standing(f.playerRep);
  const open = f.playerRep > -25;
  const jobs = open ? game.jobsAt(s) : [];
  const mine = game.player.jobs.filter((j) => (j.giver === s.id) || (j.kind === 'courier' && j.target === s.id));
  return `<div class="settle"><h3>${ico(f.emblem ?? 'emb_shield', 'emb')}${esc(s.name)}</h3>
    <p class="fac" style="color:${f.color}">${esc(f.name)} · ${kind} · ${s.population} people</p>
    ${lm ? `<p class="blurb">${esc(lm.blurb)}</p>` : ''}
    <p>They consider you <b class="st ${st}">${st}</b>. Morale ${s.morale > 60 ? 'good' : s.morale > 35 ? 'tense' : 'desperate'}.</p>
    ${livingPanel(s.node, s)}
    ${open ? `<div class="acts">
      <button class="btn icon" id="trade">${ico('act_trade')}Trade</button>
      <button class="btn icon" id="inn">${ico('act_rest')}Pay for a bed</button>
      <button class="btn icon" id="talk">${ico('act_talk')}Talk</button>
      ${mine.length ? `<button class="btn icon primary" id="turnin">${ico('rep_up')}Hand in jobs</button>` : ''}
    </div>
    ${jobs.length ? `<h4>Work</h4>${jobs.map((j, i) => `<div class="job"><span>${esc(j.text)} <small>${j.reward} talony</small></span><button class="btn sm" data-job="${i}">Take</button></div>`).join('')}` : ''}
    ${game.recruits(s).length ? `<h4>For hire</h4>${game.recruits(s).map((c, i) => `<div class="job"><img src="${portrait(c.seed, { color: f.color, size: 40 })}"><span>${esc(c.name)}<small> · aim ${c.aim} · ${ITEMS[c.weapon!].name}</small></span><button class="btn sm" data-hire="${i}">${game.hireCost(c)} t.</button></div>`).join('')}` : f.playerRep < 15 ? '<p class="hint">Nobody here will follow a stranger. Earn their trust.</p>' : ''}`
    : `<p class="bad">The gate stays shut. Someone racks a shotgun.</p><button class="btn icon danger" id="assault">${ico('act_attack')}Attack</button>`}
  </div>`;
}

/** what you see and hear when you arrive: signs of recent events, who runs the place, its story */
function livingPanel(node: string, s?: SettlementState) {
  const signs = tracesAt(game.sim, node);
  const hist = historyAt(game.sim, node, 24 * 21).slice(-5).reverse();
  const people = (s?.people ?? []).filter((p) => p.alive);
  const graves = (s?.people ?? []).filter((p) => !p.alive);
  const mood = (v: number) => v > 30 ? 'likes you' : v > 5 ? 'nods at you' : v > -10 ? 'eyes you' : v > -40 ? 'scowls' : 'spits';
  const local = game.locals.get(node);
  const busy = local ? summarize(local.npcs.filter((n) => n.role !== 'visitor' && n.role !== 'raider').map((n) => n.activity)) : '';
  return `${signs.length ? `<div class="signs">${signs.map((t) => `<p>${traceIcon(t.kind)} ${esc(t.text)}</p>`).join('')}</div>` : ''}
    ${busy ? `<p class="busy">Around you: ${esc(busy)}.</p>` : ''}
    ${people.length ? `<h4>People</h4><div class="people">${people.map((p) => `<div class="person"><img src="${portrait(p.seed, { color: game.sim.faction(p.faction)?.color, size: 40 })}"><span><b>${esc(p.name)}</b><br><small>${esc(p.title)} · ${mood(p.likesPlayer)}</small></span></div>`).join('')}</div>` : ''}
    ${graves.length ? `<p class="hint">Remembered: ${graves.map((p) => `${esc(p.name)} (${esc(p.title.toLowerCase())}), ${esc(p.fate ?? 'gone')}`).join('; ')}.</p>` : ''}
    ${hist.length ? `<h4>Lately</h4><div class="hist">${hist.map((h) => `<p><small>${ago(game.hour, h.hour)}</small> ${esc(h.text)}</p>`).join('')}</div>` : ''}`;
}

function traceIcon(k: string) {
  return ({ smoke: '🔥', bodies: '☠', graves: '✝', barricades: '🛡', abandoned: '🕸', banners: '⚑', festive: '🎉', wreckage: '⚙' } as Record<string, string>)[k] ?? '•';
}

/** "6 tending the plots, 3 on watch, 2 eating" */
function summarize(acts: string[]) {
  const m = new Map<string, number>();
  for (const a of acts) m.set(a, (m.get(a) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([a, n]) => `${n} ${a}`).join(', ');
}

function bindSettlement(s?: SettlementState) {
  if (!s) return;
  $('#trade')?.addEventListener('click', () => openModal('trade'));
  $('#inn')?.addEventListener('click', () => { game.innRest(); renderSide(); });
  $('#talk')?.addEventListener('click', () => talk(s));
  $('#turnin')?.addEventListener('click', () => { if (!game.turnIn(s).length) game.say('Nothing ready to hand in yet.', 'info'); renderSide(); });
  $('#assault')?.addEventListener('click', () => { game.assault(s); showEncounter(game.pending!); });
  document.querySelectorAll<HTMLElement>('[data-job]').forEach((b) => b.addEventListener('click', () => { game.takeJob(game.jobsAt(s)[Number(b.dataset.job)]); renderSide(); }));
  document.querySelectorAll<HTMLElement>('[data-hire]').forEach((b) => b.addEventListener('click', () => { if (!game.hire(game.recruits(s)[Number(b.dataset.hire)])) game.say('You cannot afford them, or your company is full (3).', 'bad'); renderSide(); }));
}

function talk(s: SettlementState) {
  const f = game.sim.faction(s.faction)!;
  const rng = new Rng(`${s.id}:${game.hour}`);
  const friends = game.sim.state.factions.filter((o) => o.id !== f.id && o.alive && game.sim.stance(f.id, o.id) === 'alliance').map((o) => o.name);
  const foes = game.sim.state.factions.filter((o) => o.id !== f.id && o.alive && !o.monstrous && game.sim.atWar(f.id, o.id)).map((o) => o.name);
  const short = Object.entries(s.shortage).filter(([, d]) => d > 0).map(([r]) => game.sim.resources.get(r)?.name.toLowerCase());
  const news = game.sim.log().filter((e) => e.type !== 'caravan.depart' && e.type !== 'caravan.arrive' && e.type !== 'famine').slice(-8);
  const rumour = news.length ? rng.pick(news).text : 'Quiet week. Too quiet.';
  const lines = [
    `"${esc(f.description ?? '')}"`,
    friends.length ? `"We stand with ${friends.join(' and ')}."` : `"We trust nobody. Nothing personal."`,
    foes.length ? `"${foes.join(', ')}? Shoot them on sight. We'll pay for it."` : '',
    short.length ? `"We're short on ${short.join(' and ')}. Bring some, you'll be paid."` : `"Stores are fine. For now."`,
    `"Heard on the radio: ${esc(rumour)}"`,
  ].filter(Boolean);
  const leader = s.people.find((p) => p.alive && p.role === 0) ?? s.people.find((p) => p.alive);
  if (leader?.memory.length) lines.splice(1, 0, `"I still think about ${esc(leader.memory[leader.memory.length - 1].replace(/\.$/, ''))}."`);
  if (leader && leader.likesPlayer > 30) lines.push(`"You're all right, you know. For a stranger."`);
  if (leader && leader.likesPlayer < -20) lines.push(`"Say your piece and go. I haven't forgotten."`);
  showModal(`<div class="panel dialog"><div class="who"><img src="${portrait(leader?.seed ?? rng.int(1, 1e9), { color: f.color })}"><div><h3>${esc(leader?.name ?? s.name)}</h3><p style="color:${f.color}">${esc(leader ? `${leader.title}, ${s.name}` : f.name)}</p></div></div>
    ${lines.map((l) => `<p>${l}</p>`).join('')}<button class="btn" data-close>Leave</button></div>`, 'talk');
  game.passMinutes(15);
}

function act(a: string) {
  if (game.pending || game.dead) return;
  if (a === 'rest') game.rest(1);
  if (a === 'sleep') game.rest(8);
  if (a === 'center') view.centerOnPlayer();
  if (a === 'look') { view.centerOnPlayer(); view.scale = view.scale > 300 ? 60 : 1300; }
  if (a === 'save') saveGame();
  if (game.pending) showEncounter(game.pending);
  renderSide();
}

// ───────────────────────────────────────────────────────── modals

function showModal(html: string, name: string) {
  modal = name;
  $('#modal').innerHTML = `<div class="veil">${html}</div>`;
  $('#modal').querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeModal));
  $('#modal .veil').addEventListener('click', (e) => { if (e.target === e.currentTarget && name !== 'encounter' && name !== 'death') closeModal(); });
}
function closeModal() { if (modal === 'encounter' || modal === 'death') return; modal = null; $('#modal').innerHTML = ''; renderSide(); }
function toggleModal(name: string) { if (modal === name) closeModal(); else openModal(name); }

function openModal(name: string) {
  if (game.pending) return;
  if (name === 'inv') return showInventory();
  if (name === 'craft') return showCraft();
  if (name === 'factions') return showFactions();
  if (name === 'jobs') return showJobs();
  if (name === 'trade') return showTrade();
}

function showInventory() {
  const p = game.player;
  const items = Object.entries(p.inv).filter(([id]) => id !== 'talony').sort((a, b) => ITEMS[a[0]].name.localeCompare(ITEMS[b[0]].name));
  showModal(`<div class="panel window"><h2>${ico('backpack')} Your pack <small>${game.carried().toFixed(1)} / ${game.capacity()} kg</small></h2>
    <div class="me"><img src="${portrait(p.seed, { color: '#8a7a4a' })}"><div><b>${esc(p.name)}</b><br>Day ${p.daysSurvived + 1} · ${p.kills} kills<br>Weapon: <b>${p.weapon ? ITEMS[p.weapon].name : 'fists'}</b></div></div>
    <div class="grid">${items.map(([id, n]) => {
      const d = ITEMS[id];
      return `<div class="item" title="${esc(d.description)}">${ico(d.icon)}<span class="n">${n}</span><b>${esc(d.name)}</b>
        ${d.use ? `<button class="btn sm" data-use="${id}">Use</button>` : ''}${d.weapon ? `<button class="btn sm ${p.weapon === id ? 'on' : ''}" data-eq="${id}">${p.weapon === id ? 'Equipped' : 'Equip'}</button>` : ''}
        <button class="btn sm ghost" data-drop="${id}" title="Drop one">✕</button></div>`;
    }).join('') || '<p>Empty. That is a problem.</p>'}</div>
    <button class="btn" data-close>Close</button></div>`, 'inv');
  document.querySelectorAll<HTMLElement>('[data-use]').forEach((b) => b.addEventListener('click', () => { game.use(b.dataset.use!); showInventory(); }));
  document.querySelectorAll<HTMLElement>('[data-eq]').forEach((b) => b.addEventListener('click', () => { game.equip(p.weapon === b.dataset.eq ? null : b.dataset.eq!); showInventory(); }));
  document.querySelectorAll<HTMLElement>('[data-drop]').forEach((b) => b.addEventListener('click', () => { game.take(b.dataset.drop!, 1); showInventory(); }));
}

function showCraft() {
  showModal(`<div class="panel window"><h2>${ico('act_craft')} Crafting</h2><div class="recipes">${RECIPES.map((r) => {
    const ok = game.canCraft(r);
    const needs = Object.entries(r.needs).map(([id, n]) => `<span class="${(game.player.inv[id] ?? 0) >= n ? 'have' : 'miss'}">${ico(ITEMS[id].icon)}${n}× ${ITEMS[id].name}</span>`).join(' ');
    return `<div class="recipe ${ok ? '' : 'no'}">${ico(ITEMS[r.out].icon, 'big')}<div><b>${esc(r.text)}</b> → ${r.n}× ${ITEMS[r.out].name} <small>(${r.hours} h)</small><br>${needs}${r.tool ? ` <span class="${game.player.inv[r.tool] ? 'have' : 'miss'}">tool: ${ITEMS[r.tool].name}</span>` : ''}</div>
      <button class="btn sm" data-craft="${r.id}" ${ok ? '' : 'disabled'}>Make</button></div>`;
  }).join('')}</div><button class="btn" data-close>Close</button></div>`, 'craft');
  document.querySelectorAll<HTMLElement>('[data-craft]').forEach((b) => b.addEventListener('click', () => { game.craft(b.dataset.craft!); showCraft(); }));
}

function showFactions() {
  const fs = game.sim.state.factions;
  const live = fs.filter((f) => f.alive);
  const cell = (a: string, b: string) => {
    if (a === b) return '<td class="self"></td>';
    const s = game.sim.stance(a, b);
    return `<td class="st-${s}" title="${game.sim.faction(a)!.name} ↔ ${game.sim.faction(b)!.name}: ${s} (${Math.round(game.sim.relation(a, b))})">${{ war: '⚔', hostile: '✕', neutral: '·', trade: '⇄', alliance: '♥' }[s]}</td>`;
  };
  showModal(`<div class="panel window wide"><h2>${ico('emb_eye')} Factions of Warsaw</h2>
    <div class="facs">${fs.map((f) => {
      const ss = game.sim.settlementsOf(f.id);
      const pop = ss.reduce((a, s) => a + s.population, 0);
      const st = f.monstrous ? 'hated' : standing(f.playerRep);
      return `<div class="fac ${f.alive ? '' : 'gone'}" style="border-color:${f.color}">${ico(f.emblem ?? 'emb_shield', 'emb')}
        <div><b style="color:${f.color}">${esc(f.name)}</b> ${f.alive ? '' : '<i>(gone)</i>'}<br><small>${f.traits.map((t) => game.sim.traits.get(t)?.name ?? t).join(', ')} · ${ss.length} places · ${pop} people</small>
        <p>${esc(f.description ?? '')}</p>
        ${f.monstrous ? '' : `<div class="rep"><span>You: <b class="st ${st}">${st}</b></span><div class="repbar"><i style="left:${(f.playerRep + 100) / 2}%"></i></div></div>`}</div></div>`;
    }).join('')}</div>
    <h3>Who stands where</h3>
    <table class="matrix"><tr><th></th>${live.map((f) => `<th title="${esc(f.name)}">${ico(f.emblem ?? 'emb_shield', 'emb')}</th>`).join('')}</tr>
    ${live.map((a) => `<tr><th style="color:${a.color}">${esc(a.name)}</th>${live.map((b) => cell(a.id, b.id)).join('')}</tr>`).join('')}</table>
    <p class="legend">♥ allies · ⇄ trading · · neutral · ✕ hostile · ⚔ at war</p>
    <button class="btn" data-close>Close</button></div>`, 'factions');
}

function showJobs() {
  const jobs = game.player.jobs;
  showModal(`<div class="panel window"><h2>${ico('map_scrap')} Jobs</h2>
    ${jobs.length ? jobs.map((j) => {
      const giver = game.sim.settlement(j.giver);
      const left = Math.max(0, Math.round((j.expires - game.hour) / 24 * 10) / 10);
      const prog = j.kind === 'bounty' ? ` (${j.progress ?? 0}/${j.count})` : j.kind === 'supply' ? ` (have ${game.player.inv[j.item!] ?? 0}/${j.count})` : '';
      return `<div class="job"><span><b>${esc(j.text)}</b>${prog}<br><small>For ${esc(game.sim.faction(j.faction)?.name ?? '')} at ${esc(giver?.name ?? '?')} · ${j.reward} talony · ${left} days left</small></span>
        <button class="btn sm" data-goto="${j.kind === 'courier' ? j.target : j.giver}">Go</button></div>`;
    }).join('') : '<p>No work. Settlements post jobs based on what they actually need.</p>'}
    <button class="btn" data-close>Close</button></div>`, 'jobs');
  document.querySelectorAll<HTMLElement>('[data-goto]').forEach((b) => b.addEventListener('click', () => {
    const s = game.sim.settlement(b.dataset.goto!);
    if (s) { const n = game.sim.graph.nodes.get(s.node)!; game.travelTo(n.x, n.y); closeModal(); }
  }));
}

function showTrade() {
  const s = game.nearbySettlement();
  if (!s) return;
  const f = game.sim.faction(s.faction)!;
  const rows = game.market(s);
  const p = game.player;
  const sellable = rows.filter((r) => (p.inv[r.item] ?? 0) > 0);
  const buyable = rows.filter((r) => r.stock > 0);
  showModal(`<div class="panel window wide"><h2>${ico('act_trade')} Trade at ${esc(s.name)} <small style="color:${f.color}">${esc(f.name)}</small></h2>
    <p class="hint">Prices follow their stores: what they lack costs more and sells better. Friends get better deals. You have ${ico('coins')}<b>${p.inv.talony ?? 0}</b> talony · they have ${Math.floor(s.stock.talony ?? 0)}.</p>
    <div class="trade"><div><h3>They sell</h3>${buyable.map((r) => `<div class="row">${ico(ITEMS[r.item].icon)}<span>${ITEMS[r.item].name} <small>×${r.stock}</small></span><b>${r.buy}</b><button class="btn sm" data-buy="${r.item}">Buy</button><button class="btn sm" data-buy5="${r.item}">×5</button></div>`).join('')}</div>
    <div><h3>You sell</h3>${sellable.map((r) => `<div class="row">${ico(ITEMS[r.item].icon)}<span>${ITEMS[r.item].name} <small>×${p.inv[r.item]}</small></span><b>${r.sell}</b><button class="btn sm" data-sell="${r.item}">Sell</button><button class="btn sm" data-sell5="${r.item}">×5</button></div>`).join('') || '<p>Nothing they want.</p>'}</div></div>
    <button class="btn" data-close>Done</button></div>`, 'trade');
  const again = () => { game.passMinutes(2); showTrade(); };
  document.querySelectorAll<HTMLElement>('[data-buy]').forEach((b) => b.addEventListener('click', () => { game.buy(s, b.dataset.buy!, 1); again(); }));
  document.querySelectorAll<HTMLElement>('[data-buy5]').forEach((b) => b.addEventListener('click', () => { game.buy(s, b.dataset.buy5!, 5); again(); }));
  document.querySelectorAll<HTMLElement>('[data-sell]').forEach((b) => b.addEventListener('click', () => { game.sell(s, b.dataset.sell!, 1); again(); }));
  document.querySelectorAll<HTMLElement>('[data-sell5]').forEach((b) => b.addEventListener('click', () => { game.sell(s, b.dataset.sell5!, Math.min(5, p.inv[b.dataset.sell5!] ?? 0)); again(); }));
}

// ───────────────────────────────────────────────────────── encounters & battles

function showEncounter(e: Encounter) {
  const f = e.faction ? game.sim.faction(e.faction) : undefined;
  const kind = !e.faction ? 'dog' : f?.monstrous ? 'infected' : 'human';
  const talony = game.player.inv.talony ?? 0;
  showModal(`<div class="panel dialog encounter">
    <div class="who"><img src="${portrait(e.enemies[0]?.seed ?? 7, { color: f?.color ?? '#5a4a3a', kind })}"><div><h3>${esc(e.title)}</h3>${f ? `<p style="color:${f.color}">${esc(f.name)}</p>` : ''}</div></div>
    <p>${esc(e.text)}</p>
    ${e.allies?.length ? `<p class="enc-foes">On your side: ${e.allies.map((x) => `<span>${esc(x.name)}</span>`).join('')}</p>` : ''}
    ${e.enemies.length ? `<p class="enc-foes">${e.enemies.map((x) => `<span>${esc(x.name)} <small>(${x.weapon.name})</small></span>`).join('')}</p>` : ''}
    <div class="acts">
      ${e.enemies.length ? `<button class="btn icon ${e.hostile ? 'primary' : 'danger'}" id="fight">${ico('act_attack')}${e.raid ? 'Defend them' : e.hostile ? 'Fight' : 'Attack them'}</button>` : ''}
      ${e.canBribe ? `<button class="btn icon" id="bribe" ${talony < e.canBribe ? 'disabled' : ''}>${ico('coins')}Pay ${e.canBribe} talony</button>` : ''}
      ${e.fleeChance > 0 || !e.hostile ? `<button class="btn icon" id="flee">${ico('act_travel')}${e.raid ? 'Stay out of it' : e.hostile ? `Run (${Math.round(e.fleeChance * 100)}%)` : 'Move on'}</button>` : ''}
    </div></div>`, 'encounter');
  setSpeed(0);
  $('#fight')?.addEventListener('click', () => { if (!e.hostile) game.provoke(); void startBattle(e); });
  $('#bribe')?.addEventListener('click', () => { if (game.bribe()) { modal = null; closeModal(); } });
  $('#flee')?.addEventListener('click', () => {
    if (game.flee()) { modal = null; closeModal(); }
    else showEncounter(e);
  });
}

/** where a fight happens: the defended settlement, or wherever the survivor is standing */
function battleSpot(e: Encounter): [number, number] {
  const s = e.defend ? game.sim.settlement(e.defend) : e.title.startsWith('Assault on ') ? game.nearbySettlement() : undefined;
  if (s) { const n = game.sim.graph.nodes.get(s.node)!; return [n.x, n.y]; }
  return [game.player.x, game.player.y];
}

/** cut the battlefield out of the real street (or undefined if the map isn't available) */
async function realStreetMap(x: number, y: number, seed: string): Promise<BattleMap | undefined> {
  const tiles = view.tiles;
  if (!tiles) return undefined;
  const keys = tilesAround(x * 1000, y * 1000);
  const timeout = new Promise<undefined>((r) => setTimeout(() => r(undefined), 4000));
  const loaded = await Promise.race([Promise.all(keys.map((k) => tiles.raw(k))), timeout]);
  if (!loaded) return undefined;
  const m = new Map<string, TileJson>();
  keys.forEach((k, i) => { if (loaded[i]) m.set(k, loaded[i] as TileJson); });
  try { return streetBattleMap(m, x * 1000, y * 1000, seed); } catch { return undefined; }
}

async function startBattle(e: Encounter) {
  modal = null; $('#modal').innerHTML = '';
  battleOpen = true;
  const seed = `${e.id}:${game.hour}:${game.player.seed}`;
  const [bx, by] = battleSpot(e);
  const map = (await realStreetMap(bx, by, seed)) ?? generateBattleMap(seed, e.setting);
  const rng = new Rng(seed);
  const { player, enemies } = game.battleUnits(e);
  // deployment hands out tiles; fighters stand in the middle of theirs
  deployment(map, 'left', player.length, rng).forEach(([x, y], i) => { player[i].x = x + 0.5; player[i].y = y + 0.5; });
  const spots = deployment(map, 'right', enemies.length, rng);
  enemies.forEach((u, i) => { const [x, y] = spots[i] ?? spots[0]; u.x = x + 0.5; u.y = y + 0.5; });
  const f = e.faction ? game.sim.faction(e.faction) : undefined;
  const battle = new Skirmish(map, [...player, ...enemies.slice(0, spots.length)], seed, {
    aggression: f ? game.sim.behaviour(f).aggression : 0.8,
    reinforcement: game.reinforcements(e),
  });
  const settlement = e.title.startsWith('Assault on ') ? game.nearbySettlement() : undefined;
  new BattleView($('#battle'), battle, {
    title: map.place ? `${e.title} · ${map.place}` : e.title,
    enemyColor: f?.color ?? '#6a5a4a',
    enemyKind: !e.faction ? 'dog' : f?.monstrous ? 'infected' : 'human',
    aggression: f ? game.sim.behaviour(f).aggression : 0.8,
    onEnd: (r) => {
      battleOpen = false;
      game.finishBattle(e, {
        won: r.won, fled: r.fled, killed: r.killed, ammoUsed: r.ammoUsed,
        playerHp: r.units.find((u) => u.id === 'player')!.hp, playerMaxHp: r.units.find((u) => u.id === 'player')!.maxHp,
        squad: r.units.filter((u) => u.team === 'player').map((u) => ({ id: u.id, hp: u.hp, maxHp: u.maxHp })),
      });
      if (settlement && r.won) game.applyAssault(settlement, r.killed);
      renderSide();
    },
  });
}

function showDeath() {
  const p = game.player;
  try { localStorage.removeItem(SAVE_KEY); } catch { /* fine */ }
  showModal(`<div class="panel dialog death"><h2>Here lies ${esc(p.name)}</h2>
    <img src="${portrait(p.seed, { color: '#3a3a34' })}" class="grave">
    <p>Survived ${p.daysSurvived} day${p.daysSurvived === 1 ? '' : 's'} in the ruins of Warsaw. ${p.kills} enemies sent ahead.</p>
    <p class="hint">The factions will go on without you. They always do.</p>
    <button class="btn big" id="again">Try again</button></div>`, 'death');
  $('#again').addEventListener('click', () => { modal = null; showTitle(); });
}

boot().catch((err) => { $('#app').innerHTML = `<pre class="err">Failed to start: ${esc(String(err))}</pre>`; });
