/**
 * Faction Lab: run any theme pack's world with no game on top and watch what happens.
 * Generate a world (or load Warsaw), press play, and read the news. Exports the scenario and the
 * live state as JSON so other projects (Godot, Unity, Dead Recon…) can test against them.
 */
import '../game/style.css';
import './lab.css';
import { generateScenario, initEngine, Simulation, type Scenario, type SimEvent } from '../engine';
import { PACKS } from '../packs';
import { buildWarsaw, parseGeo } from '../game/warsaw';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

let sim: Simulation;
let scenario: Scenario;
let playing = true;
let daysPerSec = 4;
let acc = 0;
let history: { day: number; pop: Record<string, number> }[] = [];
const feed: SimEvent[] = [];
const quiet = new Set(['caravan.depart', 'caravan.arrive', 'famine']);

$('#lab').innerHTML = `
  <header class="lab-head">
    <h1>Faction Lab <small>BadFactions sandbox</small></h1>
    <div class="ctrl">
      <label>Theme <select id="pack">${Object.values(PACKS).map((p) => `<option value="${p.id}">${p.name}</option>`).join('')}<option value="warsaw">POPIÓŁ: Warsaw</option></select></label>
      <label>Seed <input id="seed" value="1" size="6"></label>
      <label>Places <input id="places" type="number" value="30" min="8" max="120"></label>
      <label>Factions <input id="facs" type="number" value="5" min="2" max="12"></label>
      <button class="btn" id="gen">Generate</button>
      <button class="btn" id="play">❚❚</button>
      <label>Speed <select id="spd"><option value="1">1 day/s</option><option value="4" selected>4 days/s</option><option value="15">15 days/s</option><option value="60">60 days/s</option></select></label>
      <button class="btn sm" id="exp-sc" title="Download the starting scenario as JSON">Scenario ⬇</button>
      <button class="btn sm" id="exp-st" title="Download the live state (a save) as JSON">State ⬇</button>
      <a class="btn sm" href="index.html">Play POPIÓŁ</a>
    </div>
  </header>
  <main class="lab-main">
    <section class="panel mapbox"><canvas id="world"></canvas><div id="day" class="day"></div></section>
    <section class="panel"><h3>Factions</h3><div id="facs-list"></div><canvas id="chart" height="140"></canvas></section>
    <section class="panel"><h3>Who stands where</h3><div id="matrix"></div><p class="legend">♥ allies · ⇄ trading · · neutral · ✕ hostile · ⚔ war</p></section>
    <section class="panel feedbox"><h3>News</h3><div id="feed"></div></section>
  </main>`;

async function generate() {
  const packId = ($('#pack') as HTMLSelectElement).value;
  const seed = ($('#seed') as HTMLInputElement).value || '1';
  if (packId === 'warsaw') {
    const geo = parseGeo(await (await fetch('data/warsaw.geo.json')).json());
    scenario = buildWarsaw(geo, seed).scenario;
    sim?.dispose();
    sim = Simulation.create(PACKS.postapoc, scenario);
  } else {
    const pack = PACKS[packId];
    scenario = generateScenario(pack, { seed, places: Number(($('#places') as HTMLInputElement).value), factions: Number(($('#facs') as HTMLInputElement).value) });
    sim?.dispose();
    sim = Simulation.create(pack, scenario);
  }
  history = []; feed.length = 0; acc = 0;
  sim.on('*', (e) => { if (!quiet.has(e.type)) { feed.push(e); if (feed.length > 200) feed.shift(); } });
  record();
  render();
}

function record() {
  const pop: Record<string, number> = {};
  for (const f of sim.state.factions) pop[f.id] = sim.settlementsOf(f.id).reduce((a, s) => a + s.population, 0);
  history.push({ day: sim.day, pop });
}

function render() {
  drawWorld();
  const fs = sim.state.factions;
  $('#day').textContent = `Day ${sim.day}`;
  $('#facs-list').innerHTML = fs.map((f) => {
    const ss = sim.settlementsOf(f.id);
    const pop = ss.reduce((a, s) => a + s.population, 0);
    const b = sim.behaviour(f);
    return `<div class="lf ${f.alive ? '' : 'gone'}"><img class="emb" src="assets/icons/${f.emblem ?? 'emb_shield'}.png" style="background:${f.color}">
      <div><b style="color:${f.color}">${esc(f.name)}</b> ${f.alive ? '' : '✝'}<br><small>${f.traits.map((t) => sim.traits.get(t)?.name ?? t).join(', ')} · ${ss.length} ${sim.pack.terms.settlement.toLowerCase()}s · ${pop} people · ⚔${b.aggression.toFixed(1)} ⇄${b.trade.toFixed(1)} ⬈${b.expansion.toFixed(1)}</small></div></div>`;
  }).join('');
  const live = fs.filter((f) => f.alive);
  const sym = { war: '⚔', hostile: '✕', neutral: '·', trade: '⇄', alliance: '♥' } as const;
  $('#matrix').innerHTML = `<table class="matrix"><tr><th></th>${live.map((f) => `<th><span class="dot" style="background:${f.color}"></span></th>`).join('')}</tr>${live.map((a) => `<tr><th style="color:${a.color}">${esc(a.name)}</th>${live.map((b) => a === b ? '<td class="self"></td>' : `<td class="st-${sim.stance(a.id, b.id)}" title="${Math.round(sim.relation(a.id, b.id))}">${sym[sim.stance(a.id, b.id)]}</td>`).join('')}</tr>`).join('')}</table>`;
  $('#feed').innerHTML = feed.slice(-40).reverse().map((e) => `<div class="ev ${e.type.replace('.', '-')}"><span>D${Math.floor(e.hour / 24)}</span> ${esc(e.text)}</div>`).join('');
  drawChart();
}

function drawWorld() {
  const c = $('#world') as HTMLCanvasElement;
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth, H = c.clientHeight;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#14120e'; g.fillRect(0, 0, W, H);
  const ns = scenario.nodes;
  const [x0, x1] = [Math.min(...ns.map((n) => n.x)), Math.max(...ns.map((n) => n.x))];
  const [y0, y1] = [Math.min(...ns.map((n) => n.y)), Math.max(...ns.map((n) => n.y))];
  const sc = Math.min((W - 60) / (x1 - x0 || 1), (H - 60) / (y1 - y0 || 1));
  const P = (x: number, y: number): [number, number] => [30 + (x - x0) * sc + (W - 60 - (x1 - x0) * sc) / 2, 30 + (y - y0) * sc + (H - 60 - (y1 - y0) * sc) / 2];
  g.strokeStyle = 'rgba(200,180,140,0.12)'; g.lineWidth = 1;
  for (const e of scenario.edges) { const a = sim.graph.nodes.get(e.a)!, b = sim.graph.nodes.get(e.b)!; g.beginPath(); g.moveTo(...P(a.x, a.y)); g.lineTo(...P(b.x, b.y)); g.stroke(); }
  for (const n of ns) { const [x, y] = P(n.x, n.y); g.fillStyle = `rgba(200,180,140,${0.15 + (n.danger ?? 0) * 0.3})`; g.fillRect(x - 2, y - 2, 4, 4); }
  for (const s of sim.state.settlements) {
    const n = sim.graph.nodes.get(s.node)!; const f = sim.faction(s.faction)!;
    const [x, y] = P(n.x, n.y); const r = 4 + Math.sqrt(s.population) * 0.9;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = f.color + 'cc'; g.fill();
    if (Object.values(s.shortage).some((d) => d > 0)) { g.strokeStyle = '#ff5030'; g.lineWidth = 2; g.stroke(); }
    if (sim.hour - s.lastRaided < 48) { g.fillStyle = '#ff8040'; g.font = '14px sans-serif'; g.fillText('🔥', x + r - 2, y - r + 2); }
    g.fillStyle = '#e6dcc4'; g.font = '11px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.fillText(`${n.name} (${s.population})`, x, y + r + 12);
  }
  for (const gr of sim.state.groups) {
    const a = sim.graph.nodes.get(gr.path[gr.leg])!, b = sim.graph.nodes.get(gr.path[Math.min(gr.leg + 1, gr.path.length - 1)])!;
    const [x, y] = P(a.x + (b.x - a.x) * gr.progress, a.y + (b.y - a.y) * gr.progress);
    g.fillStyle = sim.faction(gr.faction)?.color ?? '#fff'; g.strokeStyle = '#000';
    g.beginPath();
    if (gr.kind === 'raid') { g.moveTo(x, y - 6); g.lineTo(x + 5, y + 4); g.lineTo(x - 5, y + 4); } else g.rect(x - 4, y - 3, 8, 6);
    g.fill(); g.stroke();
  }
}

function drawChart() {
  const c = $('#chart') as HTMLCanvasElement;
  const W = c.clientWidth, H = 140, dpr = window.devicePixelRatio || 1;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  if (history.length < 2) return;
  const max = Math.max(10, ...history.flatMap((h) => Object.values(h.pop)));
  for (const f of sim.state.factions) {
    g.beginPath(); g.strokeStyle = f.color; g.lineWidth = 2;
    history.forEach((h, i) => { const x = (i / (history.length - 1)) * (W - 4) + 2, y = H - 4 - ((h.pop[f.id] ?? 0) / max) * (H - 8); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.stroke();
  }
  g.fillStyle = '#6e6656'; g.font = '11px sans-serif'; g.fillText(`people over ${sim.day} days`, 4, 12);
}

function download(name: string, data: unknown) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

$('#gen').addEventListener('click', () => void generate());
$('#play').addEventListener('click', () => { playing = !playing; $('#play').textContent = playing ? '❚❚' : '▶'; });
$('#spd').addEventListener('change', () => { daysPerSec = Number(($('#spd') as HTMLSelectElement).value); });
$('#exp-sc').addEventListener('click', () => download(`${scenario.id}.scenario.json`, scenario));
$('#exp-st').addEventListener('click', () => download(`${scenario.id}.day${sim.day}.state.json`, sim.save()));
window.addEventListener('resize', () => render());

let last = performance.now();
let renderAcc = 0;
function frame(now: number) {
  const dt = Math.min(0.25, (now - last) / 1000); last = now;
  if (sim && playing) {
    acc += dt * daysPerSec * 24;
    // the engine runs ~1 game hour per millisecond here; at the top speeds we simply go as fast as it can
    const hours = Math.min(Math.floor(acc), 36);
    if (acc > 72) acc = hours;
    if (hours > 0) {
      acc -= hours;
      const before = sim.day;
      sim.advance(hours);
      if (sim.day !== before) record();
    }
    renderAcc += dt;
    if (renderAcc > 0.1) { renderAcc = 0; render(); }
  }
  requestAnimationFrame(frame);
}
void initEngine().then(generate).then(() => requestAnimationFrame(frame));
