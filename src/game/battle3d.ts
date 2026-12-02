/**
 * The 3D fight view (three.js). Shows a real-time `Skirmish` and turns clicks into squad orders,
 * Kenshi style. The rules live in src/tactics; this file only draws what happens and sends orders.
 *
 * Controls: click (or drag a box around) your people to select them, click the ground to send them
 * there, click an enemy to go after it. Right-click also gives orders. Space pauses (orders still
 * work while paused), 1/2/3 set the speed. Q/E rotate, wheel zooms, WASD or right-drag pans.
 * Phones: tap your people to select, tap anywhere to send them, one finger pans, two zoom.
 */
import * as THREE from 'three';
import type { Unit } from '../tactics/rules';
import type { Skirmish, FightEvent, Fighter } from '../tactics/realtime';
import { portrait } from './portrait';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { badBuilding, type BuildingRequest } from './badbuilding';
import { CELL } from './streetbattle';

export interface BattleViewOptions {
  title: string;
  enemyColor: string;
  enemyKind: 'human' | 'infected' | 'dog';
  aggression: number;
  onEnd: (r: { won: boolean; fled: boolean; killed: number; units: Unit[]; ammoUsed: number }) => void;
}

const TILE = 1;
/** fighters are modelled ~1.7 units tall; this brings them to human size on 2 m tiles */
const FIGHTER_SCALE = 0.55;
/** ground colours for maps cut from the real city (src/game/streetbattle.ts) */
const GROUND: Record<string, [number, number, number]> = {
  road: [50, 50, 48], sidewalk: [84, 80, 72], yard: [70, 64, 50], path: [86, 78, 60], park: [56, 72, 44], forest: [44, 60, 36],
  cem: [58, 64, 50], allot: [64, 76, 44], field: [72, 72, 46], ind: [70, 66, 60], water: [36, 56, 62], bld: [58, 53, 48], ruin: [74, 66, 56], breach: [80, 70, 56],
};
const COLORS = { ground: 0x3a362e, wall: 0x7a7468, low: 0x6a5a3a, player: 0xd8b050, enemy: 0xa03a2a };
const SPEEDS = [1, 2, 3];

export class BattleView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private root: HTMLElement;
  private hud: HTMLElement;
  private raycaster = new THREE.Raycaster();
  private ground!: THREE.Mesh;
  private markers = new THREE.Group();
  private fx = new THREE.Group();
  private unitObj = new Map<string, THREE.Group>();
  /** real buildings (extruded outlines); they turn see-through when they block the view */
  private buildings: { root: THREE.Object3D; mats: THREE.MeshStandardMaterial[] }[] = [];
  /** the plain extruded shell standing in for each real building until BadBuilding has made it */
  private shells = new Map<number, { root: THREE.Object3D; mats: THREE.MeshStandardMaterial[] }>();
  private hpBars = new Map<string, { sprite: THREE.Sprite; canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; last: string }>();
  /** ids of the people you are giving orders to */
  private selected = new Set<string>();
  private hoverPoint?: [number, number];
  private hoverUnit?: Fighter;
  private paused = false;
  private speedIx = 0;
  private camYaw = Math.PI * 0.25;
  private camDist = 15;
  private camTarget = new THREE.Vector3();
  private keys = new Set<string>();
  private raf = 0;
  private ended = false;
  private last = performance.now();
  private log: FightEvent[] = [];
  private hudTimer = 0;
  private markTimer = 0;
  private boxEl?: HTMLElement;

  constructor(container: HTMLElement, private battle: Skirmish, private opts: BattleViewOptions) {
    this.root = document.createElement('div');
    this.root.className = 'battle';
    container.appendChild(this.root);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.root.appendChild(this.renderer.domElement);
    this.hud = document.createElement('div');
    this.hud.className = 'battle-hud';
    this.root.appendChild(this.hud);

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    // start looking at the squad, a little toward the enemy
    const squad = battle.alive('player');
    this.camTarget.set(squad.reduce((a, u) => a + u.x, 0) / Math.max(1, squad.length) + 4, 0, battle.map.h / 2);
    this.buildScene();
    battle.onEvent = (e) => this.onEvent(e);
    for (const u of squad) this.selected.add(u.id);
    this.buildHud();
    this.bind();
    // a breath before it starts: see where everyone is, give the first orders
    this.paused = true;
    this.toast(`${opts.title} · paused: give orders, then Space (or ▶)`);
    this.loop();
    void this.upgradeBuildings();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.onResize);
    this.renderer.dispose();
    this.root.remove();
  }

  // ───────────────────────────────────────────── scene

  private buildScene() {
    const { map } = this.battle;
    const s = this.scene;
    s.background = new THREE.Color(0x1a1814);
    s.fog = new THREE.Fog(0x1a1814, 30, 70);
    s.add(new THREE.HemisphereLight(0xc8c0b0, 0x302820, 0.9));
    const sun = new THREE.DirectionalLight(0xffe0b0, 1.6);
    sun.position.set(map.w * 0.2, 25, -map.h * 0.3);
    sun.target.position.set(map.w / 2, 0, map.h / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -20; sc.right = 20; sc.top = 20; sc.bottom = -20; sc.far = 80;
    s.add(sun, sun.target);

    // ground: painted canvas (asphalt, cracks, rubble tints, a faint tile grid)
    const cv = document.createElement('canvas');
    const px = 32;
    cv.width = map.w * px; cv.height = map.h * px;
    const g = cv.getContext('2d')!;
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      const t = map.tiles[y * map.w + x];
      const n = ((x * 73856093) ^ (y * 19349663)) % 17;
      const kind = map.ground?.[y * map.w + x];
      const base = kind ? GROUND[kind] ?? GROUND.yard : undefined;
      g.fillStyle = t === 'rubble' ? `rgb(${88 + n},${80 + n},${66 + n})` : base ? `rgb(${base[0] + n},${base[1] + n},${base[2] + n})` : `rgb(${54 + n},${51 + n},${45 + n})`;
      g.fillRect(x * px, y * px, px, px);
      // a faded centre line where a roadway continues left-right
      if (kind === 'road' && map.ground?.[y * map.w + x - 1] === 'road' && map.ground?.[(y - 1) * map.w + x] === 'road' && map.ground?.[(y + 1) * map.w + x] === 'road' && x % 2 === 0) {
        g.fillStyle = 'rgba(200,190,150,0.25)'; g.fillRect(x * px + 4, y * px + px / 2 - 1, px - 8, 2);
      }
      if (kind === 'sidewalk') { g.strokeStyle = 'rgba(0,0,0,0.18)'; g.strokeRect(x * px + 8.5, y * px + 8.5, px - 17, px - 17); }
      if (kind === 'water') { g.fillStyle = 'rgba(120,160,170,0.12)'; g.fillRect(x * px + ((n * 5) % 20), y * px + 10, 10, 2); }
      if (t === 'rubble') for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(${120 + n * 3},${110 + n * 2},90,0.8)`; g.fillRect(x * px + ((n * 7 + i * 11) % 28), y * px + ((n * 5 + i * 13) % 28), 3 + (i % 3), 3); }
      g.strokeStyle = 'rgba(0,0,0,0.25)'; g.strokeRect(x * px + 0.5, y * px + 0.5, px - 1, px - 1);
    }
    for (let i = 0; i < 40; i++) { // cracks
      g.strokeStyle = 'rgba(20,18,14,0.6)'; g.lineWidth = 1.5; g.beginPath();
      let x = (i * 997) % cv.width, y = (i * 571) % cv.height; g.moveTo(x, y);
      for (let k = 0; k < 6; k++) { x += ((i * k * 31) % 41) - 20; y += ((i * k * 17) % 41) - 20; g.lineTo(x, y); }
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(map.w, map.h), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.set(map.w / 2, 0, map.h / 2);
    this.ground.receiveShadow = true;
    s.add(this.ground);
    // dark surroundings so the map doesn't float
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x24211b, roughness: 1 }));
    outer.rotation.x = -Math.PI / 2; outer.position.set(map.w / 2, -0.02, map.h / 2);
    s.add(outer);

    // walls: ruined, uneven heights, grouped per building so each building has its own height
    const heightAt = new Map<string, number>();
    const brickAt = new Set<string>();
    for (const p of map.props) if (p.kind === 'block' || p.kind === 'tenement' || p.kind === 'hall') {
      for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) {
        heightAt.set(`${x},${y}`, (p.height ?? 2) * 1.2);
        if (p.kind === 'tenement') brickAt.add(`${x},${y}`); // pre-war kamienice are brick, PRL blocks are concrete
      }
    }
    const wallMat = new THREE.MeshStandardMaterial({ color: COLORS.wall, roughness: 0.95 });
    const brickMat = new THREE.MeshStandardMaterial({ color: 0x8a5a44, roughness: 0.95 });
    const sandMat = new THREE.MeshStandardMaterial({ color: COLORS.low, roughness: 1 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x2e2a25, roughness: 1 });
    const facadeConcrete = new THREE.MeshStandardMaterial({ map: facadeTexture('#77706a', '#1b1916'), roughness: 0.95 });
    const facadeBrick = new THREE.MeshStandardMaterial({ map: facadeTexture('#8a5a44', '#1c1410'), roughness: 0.95 });
    // water: a flat dark sheet slightly below the ground
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) if (map.tiles[y * map.w + x] === 'water') {
      const wtr = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0x1e3238, roughness: 0.2, metalness: 0.3 }));
      wtr.rotation.x = -Math.PI / 2; wtr.position.set(x + 0.5, 0.01, y + 0.5); s.add(wtr);
    }
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      const t = map.tiles[y * map.w + x];
      const n = ((x * 92821) ^ (y * 68917)) % 100 / 100;
      if (t === 'wall' && map.ground?.[y * map.w + x] === 'bld') continue; // drawn as a real building below
      if (t === 'water') continue;
      if (t === 'wall') {
        const base = heightAt.get(`${x},${y}`) ?? (map.ground ? 1.6 : 2.4);
        // one height per building; now and then a section has collapsed
        const h = n > 0.86 ? Math.max(0.7, base * 0.35) : base * (0.92 + n * 0.08);
        const m = new THREE.Mesh(new THREE.BoxGeometry(TILE, h, TILE), brickAt.has(`${x},${y}`) ? brickMat : wallMat);
        m.position.set(x + 0.5, h / 2, y + 0.5);
        m.castShadow = m.receiveShadow = true;
        s.add(m);
        // window holes hint: a dark band
        if (h > 2.2) { const w = new THREE.Mesh(new THREE.BoxGeometry(TILE * 1.01, 0.35, TILE * 1.01), new THREE.MeshStandardMaterial({ color: 0x15130f })); w.position.set(x + 0.5, 1.6, y + 0.5); s.add(w); }
      } else if (t === 'low') {
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.9), sandMat);
        m.position.set(x + 0.5, 0.275, y + 0.5); m.castShadow = m.receiveShadow = true;
        s.add(m);
      }
    }
    // real buildings: their actual outlines, clipped to the map and raised a few storeys
    for (const [bi, sh] of (map.shapes ?? []).entries()) {
      const pts = clipRect(sh.points, 0, 0, map.w, map.h);
      if (pts.length < 3) continue;
      const shape = new THREE.Shape(pts.map(([px2, py2]) => new THREE.Vector2(px2, -py2)));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: sh.height, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      const brick = bi % 3 === 1;
      // own materials per building so it can fade on its own when it hides your people
      const m = new THREE.Mesh(geo, [roofMat.clone(), (brick ? facadeBrick : facadeConcrete).clone()]);
      m.userData.building = true;
      for (const mt of m.material as THREE.MeshStandardMaterial[]) mt.transparent = true;
      m.castShadow = m.receiveShadow = true;
      const entry = { root: m as THREE.Object3D, mats: m.material as THREE.MeshStandardMaterial[] };
      this.buildings.push(entry);
      this.shells.set(bi, entry);
      s.add(m);
    }

    // high cover props: cars and trees (and anything else as a concrete block)
    const covered = new Set<string>();
    for (const p of map.props) {
      if (p.kind === 'car') {
        const car = this.car(p.w > p.h, (p.x * 31 + p.y * 17) % 5);
        car.position.set(p.x + p.w / 2, 0, p.y + p.h / 2);
        s.add(car);
        for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) covered.add(`${x},${y}`);
      } else if (p.kind === 'tree') {
        const tree = this.tree(); tree.position.set(p.x + 0.5, 0, p.y + 0.5); s.add(tree); covered.add(`${p.x},${p.y}`);
      }
    }
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      if (map.tiles[y * map.w + x] !== 'high' || covered.has(`${x},${y}`)) continue;
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.3, 0.95), wallMat);
      m.position.set(x + 0.5, 0.65, y + 0.5); m.castShadow = true; s.add(m);
    }

    for (const u of this.battle.units) this.addUnit(u);
    s.add(this.markers, this.fx);
  }

  private car(horizontal: boolean, variant: number) {
    const grp = new THREE.Group();
    const colors = [0x6a2a22, 0x2a3a5a, 0x5a5a4a, 0x7a6a3a, 0x3a4a3a];
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.7, 0.95), new THREE.MeshStandardMaterial({ color: colors[variant], roughness: 0.7, metalness: 0.3 }));
    body.position.y = 0.55;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.5, 0.85), new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.4 }));
    cab.position.set(-0.1, 1.1, 0);
    for (const [dx, dz] of [[-0.6, 0.45], [0.6, 0.45], [-0.6, -0.45], [0.6, -0.45]]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.15, 8), new THREE.MeshStandardMaterial({ color: 0x111111 }));
      w.rotation.x = Math.PI / 2; w.position.set(dx, 0.22, dz); grp.add(w);
    }
    grp.add(body, cab);
    grp.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
    if (!horizontal) grp.rotation.y = Math.PI / 2;
    grp.rotation.y += (variant - 2) * 0.08;
    return grp;
  }

  private tree() {
    const grp = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 1.2, 6), new THREE.MeshStandardMaterial({ color: 0x4a3a2a }));
    trunk.position.y = 0.6;
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 0), new THREE.MeshStandardMaterial({ color: 0x3a4a2a, flatShading: true }));
    crown.position.y = 1.7;
    grp.add(trunk, crown);
    grp.traverse((o) => { o.castShadow = true; });
    return grp;
  }

  /** a little low-poly fighter (or a dog). Faction colour on the jacket. */
  private makeUnit(u: Unit) {
    const grp = new THREE.Group();
    const isDog = u.team === 'enemy' && this.opts.enemyKind === 'dog';
    const infected = u.team === 'enemy' && this.opts.enemyKind === 'infected';
    const jacket = u.team === 'player' ? (u.id === 'player' ? COLORS.player : 0x8a8a5a) : new THREE.Color(this.opts.enemyColor).getHex();
    const skin = infected ? 0x7a9060 : 0xd8a880;
    const mat = (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, flatShading: true });
    const body = new THREE.Group();
    body.name = 'body';
    if (isDog) {
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.3, 0.28), mat(0x5a4a3a)); torso.position.y = 0.42;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.25, 0.24), mat(0x4a3a2a)); head.position.set(0.45, 0.58, 0);
      body.add(torso, head);
      for (const [dx, dz] of [[-0.25, 0.1], [0.25, 0.1], [-0.25, -0.1], [0.25, -0.1]]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.3, 0.08), mat(0x3a2a1a)); l.position.set(dx, 0.15, dz); body.add(l); }
    } else {
      const legs = mat(0x3a3a34);
      for (const dz of [-0.11, 0.11]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.7, 0.16), legs); l.position.set(0, 0.35, dz); body.add(l); }
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.6, 0.46), mat(jacket)); torso.position.y = 1.0;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.28, 0.26), mat(skin)); head.position.y = 1.47;
      body.add(torso, head);
      for (const dz of [-0.3, 0.3]) { const a = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.55, 0.13), mat(jacket)); a.position.set(infected ? 0.2 : 0.05, 1.02, dz); if (infected) a.rotation.z = -1.2; body.add(a); }
      if (!u.weapon.melee) { const gun = new THREE.Mesh(new THREE.BoxGeometry(u.weapon.range > 8 ? 0.8 : 0.45, 0.08, 0.08), mat(0x222222)); gun.position.set(0.3, 1.0, 0.2); body.add(gun); }
      else if (!infected) { const club = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.06), mat(0x6a6a6a)); club.position.set(0.2, 1.0, 0.3); club.rotation.z = 0.5; body.add(club); }
      if (u.team === 'player' && u.id === 'player') { const hat = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.1, 0.32), mat(0x2a2a24)); hat.position.y = 1.65; body.add(hat); }
    }
    body.traverse((o) => { o.castShadow = true; });
    // fighters at human size: about 1.8 m against 2 m tiles and 3 m storeys
    body.scale.setScalar(FIGHTER_SCALE);
    grp.add(body);
    // team ring
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.44, 24), new THREE.MeshBasicMaterial({ color: u.team === 'player' ? COLORS.player : COLORS.enemy, transparent: true, opacity: 0.8 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; ring.name = 'ring';
    grp.add(ring);
    // selection: a brighter, wider ring, only on your people you're commanding
    const sel = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.56, 24), new THREE.MeshBasicMaterial({ color: 0xffe080, transparent: true, opacity: 0.95, depthWrite: false }));
    sel.rotation.x = -Math.PI / 2; sel.position.y = 0.03; sel.name = 'sel'; sel.visible = false;
    grp.add(sel);
    // hp bar
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 12;
    const tex = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    sprite.scale.set(0.9, 0.17, 1); sprite.position.y = isDog ? 0.65 : 1.25;
    grp.add(sprite);
    this.hpBars.set(u.id, { sprite, canvas, tex, last: '' });
    return grp;
  }

  private addUnit(u: Fighter) {
    const o = this.makeUnit(u);
    o.position.set(u.x, 0, u.y);
    o.rotation.y = -u.facing;
    o.userData.uid = u.id;
    this.unitObj.set(u.id, o);
    this.scene.add(o);
    return o;
  }

  private updateHpBar(u: Fighter) {
    const b = this.hpBars.get(u.id);
    if (!b) return;
    const busy = u.state === 'reloading' ? 1 - u.busy / (u.weapon.reload ?? 2.5) : u.state === 'healing' ? 1 - u.busy / 3 : -1;
    const key = `${u.hp}/${u.maxHp}/${busy < 0 ? '' : Math.round(busy * 10)}`;
    if (key === b.last) return;
    b.last = key;
    const g = b.canvas.getContext('2d')!;
    g.clearRect(0, 0, 64, 12);
    g.fillStyle = '#000'; g.fillRect(0, 0, 64, 12);
    const segs = u.maxHp;
    for (let i = 0; i < segs; i++) {
      g.fillStyle = i < u.hp ? (u.team === 'player' ? '#d8b050' : '#c8402a') : '#3a3a3a';
      g.fillRect(2 + i * (60 / segs), 2, 60 / segs - 1, 8);
    }
    // reloading / patching up: a blue progress line along the top
    if (busy >= 0) { g.fillStyle = '#5ac8ff'; g.fillRect(0, 0, 64 * busy, 2); }
    b.tex.needsUpdate = true;
    b.sprite.visible = u.hp > 0;
  }

  // ───────────────────────────────────────────── input

  private onKey = (e: KeyboardEvent) => {
    if (this.ended) return;
    const k = e.key.toLowerCase();
    this.keys.add(k);
    if (e.key === ' ') { e.preventDefault(); this.togglePause(); }
    else if (e.key === 'Tab') { e.preventDefault(); this.cycle(); }
    else if (k === 'a' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.selectAll(); }
    else if (k === '1' || k === '2' || k === '3') { this.speedIx = Number(k) - 1; this.updateHud(true); }
    else if (k === 'r') this.command('reload');
    else if (k === 'h') this.command('heal');
    else if (k === 'x') this.command('stop');
  };
  private onKeyUp = (e: KeyboardEvent) => { this.keys.delete(e.key.toLowerCase()); };
  private onResize = () => this.resize();

  private bind() {
    const el = this.renderer.domElement;
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.onResize);
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.001)); }, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // mouse: left click selects / orders, left-drag draws a selection box, right click orders,
    // right-drag pans. touch: a tap selects your people or sends them, one finger pans, two pinch-zoom.
    const pts = new Map<number, [number, number]>();
    let drag: { x0: number; y0: number; x: number; y: number; moved: boolean; button: number; touch: boolean; shift: boolean } | undefined;
    let pinch: { d: number; dist: number } | undefined;
    const ndc = (cx: number, cy: number): [number, number] => { const r = el.getBoundingClientRect(); return [((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1]; };
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 1) drag = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, button: e.button, touch: e.pointerType === 'touch', shift: e.shiftKey };
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), dist: this.camDist }; if (drag) drag.moved = true; }
    });
    el.addEventListener('pointermove', (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        this.camDist = Math.max(5, Math.min(32, pinch.dist * pinch.d / Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]))));
        return;
      }
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 10) drag.moved = true;
        if (drag.moved) {
          if (drag.button === 2 || drag.touch) { this.pan(-dx * 0.03, -dy * 0.03); }
          else this.drawBox(drag.x0, drag.y0, e.clientX, e.clientY);
          drag.x = e.clientX; drag.y = e.clientY;
        }
      }
      if (e.pointerType !== 'touch') this.pick(...ndc(e.clientX, e.clientY));
    });
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = undefined;
      if (pts.size > 0) return;
      const d = drag; drag = undefined;
      if (!d || e.type !== 'pointerup' || this.ended) { this.drawBox(); return; }
      if (d.moved) {
        // finished a selection box (left mouse only)
        if (!d.touch && d.button === 0) this.boxSelect(d.x0, d.y0, e.clientX, e.clientY, d.shift || e.shiftKey);
        this.drawBox();
        return;
      }
      this.pick(...ndc(e.clientX, e.clientY));
      if (d.button === 2) { this.order(); return; }
      this.click(e.shiftKey);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    this.resize();
  }

  private drawBox(x0?: number, y0?: number, x1?: number, y1?: number) {
    if (x0 === undefined) { this.boxEl?.remove(); this.boxEl = undefined; return; }
    if (!this.boxEl) { this.boxEl = document.createElement('div'); this.boxEl.className = 'battle-box'; this.root.appendChild(this.boxEl); }
    const r = this.root.getBoundingClientRect();
    Object.assign(this.boxEl.style, { left: `${Math.min(x0, x1!) - r.left}px`, top: `${Math.min(y0!, y1!) - r.top}px`, width: `${Math.abs(x1! - x0)}px`, height: `${Math.abs(y1! - y0!)}px` });
  }

  private boxSelect(x0: number, y0: number, x1: number, y1: number, add: boolean) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3();
    const inside = this.battle.alive('player').filter((u) => {
      v.set(u.x, 0.5, u.y).project(this.camera);
      const sx = r.left + ((v.x + 1) / 2) * r.width, sy = r.top + ((1 - v.y) / 2) * r.height;
      return sx >= Math.min(x0, x1) && sx <= Math.max(x0, x1) && sy >= Math.min(y0, y1) && sy <= Math.max(y0, y1);
    });
    if (!inside.length) return;
    if (!add) this.selected.clear();
    for (const u of inside) this.selected.add(u.id);
    this.updateHud(true);
  }

  /** buildings between the camera and your people (or the point you're looking at) go see-through */
  private fadeOccluders() {
    if (!this.buildings.length) return;
    const hide = new Set<THREE.Object3D>();
    const targets = [this.camTarget.clone().setY(0.5), ...this.battle.alive('player').map((u) => new THREE.Vector3(u.x, 0.6, u.y))];
    if (this.hoverPoint) targets.push(new THREE.Vector3(this.hoverPoint[0], 0.5, this.hoverPoint[1]));
    for (const t of targets) {
      const dir = t.clone().sub(this.camera.position);
      const dist = dir.length();
      _ray.set(this.camera.position, dir.normalize());
      _ray.far = dist - 0.3;
      for (const hit of _ray.intersectObjects(this.buildings.map((b) => b.root), true)) {
        let o: THREE.Object3D | null = hit.object;
        while (o && !o.userData.building) o = o.parent;
        hide.add(o ?? hit.object);
      }
    }
    for (const b of this.buildings) {
      const hidden = hide.has(b.root);
      const want = hidden ? 0.22 : 1;
      for (const mt of b.mats) {
        mt.opacity += (want - mt.opacity) * 0.2;
        mt.depthWrite = mt.opacity > 0.95;
      }
      b.root.traverse((o) => { o.castShadow = !hidden; });
    }
  }

  /**
   * Replace the plain shells with real buildings from BadBuilding, nearest first, one per frame so
   * the fight stays playable while the street "builds itself". Without BadBuilding nothing changes.
   */
  private async upgradeBuildings() {
    const shapes = this.battle.map.shapes ?? [];
    if (!shapes.some((s) => s.request)) return;
    const bb = await badBuilding();
    if (!bb || this.ended) return;
    const loader = new GLTFLoader();
    const cx = this.battle.map.w / 2, cy = this.battle.map.h / 2;
    const order = shapes.map((s, i) => ({ s, i, d: Math.min(...s.points.map(([x, y]) => Math.hypot(x - cx, y - cy))) })).filter((o) => o.s.request).sort((a, b) => a.d - b.d);
    for (const { s, i } of order) {
      await new Promise((r) => requestAnimationFrame(r));
      if (this.ended) return;
      let glb: Uint8Array;
      try { glb = bb.generate(s.request as BuildingRequest); } catch (e) { console.warn('BadBuilding failed on a building', e); continue; }
      const pivot = bb.info().pivot;
      const gltf = await new Promise<{ scene: THREE.Group } | undefined>((res) => loader.parse(glb.slice().buffer, '', (g) => res(g), () => res(undefined)));
      if (!gltf || this.ended) continue;
      const root = gltf.scene;
      root.userData.building = true;
      root.scale.setScalar(1 / CELL);
      root.position.set(pivot[0] / CELL, pivot[1] / CELL, pivot[2] / CELL);
      const mats: THREE.MeshStandardMaterial[] = [];
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = mesh.receiveShadow = true;
        const list = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => {
          const mt = (m as THREE.MeshStandardMaterial).clone();
          // three years after the end: dirtier, duller, no shiny glass
          if (mt.color) mt.color.lerp(new THREE.Color(0x5a5246), 0.25).multiplyScalar(0.78);
          mt.roughness = Math.max(mt.roughness ?? 1, 0.75);
          mt.metalness = Math.min(mt.metalness ?? 0, 0.2);
          mt.transparent = true;
          mats.push(mt);
          return mt;
        });
        mesh.material = Array.isArray(mesh.material) ? list : list[0];
      });
      // swap: drop the stand-in shell, show the real building
      const shell = this.shells.get(i);
      if (shell) { this.scene.remove(shell.root); this.buildings = this.buildings.filter((b) => b !== shell); }
      this.scene.add(root);
      this.buildings.push({ root, mats });
    }
  }

  private zoom(f: number) { this.camDist = Math.max(5, Math.min(32, this.camDist * f)); }

  private pan(dx: number, dy: number) {
    const fwd = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const right = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
    this.camTarget.addScaledVector(right, dx).addScaledVector(fwd, -dy);
    this.camTarget.x = Math.max(0, Math.min(this.battle.map.w, this.camTarget.x));
    this.camTarget.z = Math.max(0, Math.min(this.battle.map.h, this.camTarget.z));
  }

  private resize() {
    const w = this.root.clientWidth, h = this.root.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /** what's under the pointer: one of the fighters (their body or the ground at their feet) and the ground point */
  private pick(nx: number, ny: number) {
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const hit = this.raycaster.intersectObject(this.ground)[0];
    this.hoverPoint = hit ? [hit.point.x, hit.point.z] : undefined;
    let found: Fighter | undefined;
    const bodies = [...this.unitObj.values()].filter((o) => o.visible);
    for (const h of this.raycaster.intersectObjects(bodies, true)) {
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData.uid) o = o.parent;
      const u = o ? this.battle.unit(o.userData.uid) : undefined;
      if (u && u.state !== 'dead' && u.state !== 'fled' && h.object.name !== 'sel') { found = u; break; }
    }
    if (!found && this.hoverPoint) {
      // little people are hard to hit with a finger: anyone standing close to the spot counts
      let bd = 0.8;
      for (const u of this.battle.alive()) { const d = Math.hypot(u.x - this.hoverPoint[0], u.y - this.hoverPoint[1]); if (d < bd) { bd = d; found = u; } }
    }
    this.hoverUnit = found;
  }

  /** a plain click: pick your own people, or tell the chosen ones what to do */
  private click(shift = false) {
    const u = this.hoverUnit;
    if (u?.team === 'player') {
      if (shift) { if (this.selected.has(u.id)) this.selected.delete(u.id); else this.selected.add(u.id); }
      else { this.selected.clear(); this.selected.add(u.id); }
      this.updateHud(true);
      return;
    }
    this.order();
  }

  private chosen() { return [...this.selected].filter((id) => { const u = this.battle.unit(id); return u && u.state !== 'dead' && u.state !== 'fled'; }); }

  /** send the selected people: at an enemy to fight it, anywhere else to walk there */
  private order() {
    if (this.ended) return;
    const ids = this.chosen();
    if (!ids.length) { this.toast('Pick someone first: click one of your people (or All).'); return; }
    const t = this.hoverUnit;
    if (t && t.team !== 'player') {
      this.battle.attack(ids, t.id);
      this.ping(t.x, t.y, 0xff6040);
      return;
    }
    if (!this.hoverPoint) return;
    const [x, y] = this.hoverPoint;
    if (!this.battle.field.passable(Math.floor(x), Math.floor(y))) { this.toast("Can't go there."); return; }
    this.battle.move(ids, x, y);
    this.ping(Math.floor(x) + 0.5, Math.floor(y) + 0.5, 0xffe080);
  }

  /** a ring that flashes where an order was given */
  private ping(x: number, z: number, color: number) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.32, 24), new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.05, z);
    this.fx.add(m);
    void this.tween(500, (t) => { m.scale.setScalar(1 + t * 1.5); m.material.opacity = 1 - t; }).then(() => { this.fx.remove(m); m.geometry.dispose(); });
  }

  private command(a: string) {
    if (this.ended) return;
    const ids = this.chosen();
    if (a === 'pause') return this.togglePause();
    if (a === 'speed') { this.speedIx = (this.speedIx + 1) % SPEEDS.length; return this.updateHud(true); }
    if (a === 'all') return this.selectAll();
    if (a === 'retreat') {
      this.battle.fallBack();
      if (this.paused) this.togglePause();
      this.toast('Everyone back! Get off the left edge of the map.');
      return;
    }
    if (!ids.length) { this.toast('Pick someone first.'); return; }
    if (a === 'stop') this.battle.stop(ids);
    if (a === 'reload') { const ok = ids.map((id) => this.battle.reload(id)).some(Boolean); if (!ok) this.toast('Nothing to reload.'); }
    if (a === 'heal') {
      // the most hurt of the chosen ones patches up (one medkit at a time)
      const hurt = ids.map((id) => this.battle.unit(id)!).filter((u) => u.hp < u.maxHp && u.medkits > 0).sort((p, q) => p.hp / p.maxHp - q.hp / q.maxHp)[0];
      if (!hurt || !this.battle.heal(hurt.id)) this.toast('Nothing to heal with, or nobody hurt.');
      else this.floatText(new THREE.Vector3(hurt.x, 0, hurt.y), 'PATCHING UP', '#7ad070');
    }
    this.updateHud(true);
  }

  private togglePause() {
    if (this.ended) return;
    this.paused = !this.paused;
    this.root.classList.toggle('paused', this.paused);
    this.updateHud(true);
  }

  private selectAll() {
    this.selected = new Set(this.battle.alive('player').map((u) => u.id));
    this.updateHud(true);
  }

  private cycle() {
    const squad = this.battle.alive('player');
    if (!squad.length) return;
    const cur = this.selected.size === 1 ? squad.findIndex((u) => this.selected.has(u.id)) : -1;
    const next = squad[(cur + 1) % squad.length];
    this.selected = new Set([next.id]);
    this.focus(next);
    this.updateHud(true);
  }

  private focus(u: { x: number; y: number }) { this.camTarget.set(u.x, 0, u.y); }

  private finish(w: 'player' | 'enemy' | 'fled') {
    if (this.ended) return;
    this.ended = true;
    const won = w === 'player', fled = w === 'fled';
    const units = this.battle.units;
    const killed = units.filter((u) => u.team === 'enemy' && u.state === 'dead').length;
    const ammoUsed = this.battle.unit('player')?.shots ?? 0;
    const lost = units.filter((u) => u.team === 'player' && u.state === 'dead');
    const late = units.filter((u) => u.id.startsWith('late')).length;
    this.updateHud(true);
    const panel = document.createElement('div');
    panel.className = 'battle-end panel';
    const mins = Math.floor(this.battle.time / 60), secs = Math.round(this.battle.time % 60);
    panel.innerHTML = `<h2>${won ? 'The street is yours.' : fled ? 'You slip away.' : 'Defeat.'}</h2>
      <p>${killed} enemies down in ${mins ? `${mins} min ` : ''}${secs} s.${late ? ` The noise brought ${late} more.` : ''} ${lost.length ? `Lost: ${lost.map((u) => u.name).join(', ')}.` : 'Everyone made it.'}</p>
      <button class="btn">Continue</button>`;
    panel.querySelector('button')!.addEventListener('click', () => {
      this.opts.onEnd({ won, fled, killed, units, ammoUsed });
      this.dispose();
    });
    this.hud.appendChild(panel);
  }

  // ───────────────────────────────────────────── markers & HUD

  /** paths and targets of the chosen ones, and the odds against whoever is under the pointer */
  private drawMarkers() {
    this.markers.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); });
    this.markers.clear();
    if (this.ended) { this.setTip(''); return; }
    const ids = this.chosen();
    for (const id of ids) {
      const u = this.battle.unit(id)!;
      if (u.path.length) {
        const pts = [[u.x, u.y], ...u.path].map(([x, y]) => new THREE.Vector3(x, 0.08, y));
        this.markers.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffe080, transparent: true, opacity: 0.7 })));
      }
      const t = u.target ? this.battle.unit(u.target) : undefined;
      if (t && t.state !== 'dead' && t.state !== 'fled') this.line(u.x, u.y, t.x, t.y, u.ordered ? 0xff6040 : 0x996050);
    }
    const h = this.hoverUnit;
    const me = ids.map((id) => this.battle.unit(id)!).find((u) => u);
    if (h && h.team !== 'player' && me) {
      const p = this.battle.chance(me, h);
      const see = this.battle.canSee(me, h);
      const d = Math.hypot(h.x - me.x, h.y - me.y);
      const odds = me.weapon.melee ? (d <= 1.6 ? `${p.chance}% to hit` : 'will close in') : see ? `<b>${p.chance}%</b> to hit from here` : 'no line of sight: will move up';
      this.setTip(`${h.name} ${'■'.repeat(h.hp)} · ${me.name}: ${odds}${p.flanked ? ' · <span class="flank">FLANKED</span>' : p.cover === 40 ? ' · full cover' : p.cover === 20 ? ' · half cover' : ''}`);
    } else if (h?.team === 'player') this.setTip(`${h.name} · ${h.weapon.name}${h.weapon.melee ? '' : ` ${h.ammo}/${h.weapon.clip}`}`);
    else this.setTip('');
  }

  private line(x0: number, z0: number, x1: number, z1: number, color: number) {
    this.markers.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x0, 0.6, z0), new THREE.Vector3(x1, 0.6, z1)]), new THREE.LineDashedMaterial({ color, dashSize: 0.3, gapSize: 0.2 })).computeLineDistances());
  }

  private tipEl?: HTMLElement;
  private setTip(html: string) {
    if (!this.tipEl) { this.tipEl = document.createElement('div'); this.tipEl.className = 'battle-tip'; this.hud.appendChild(this.tipEl); }
    if (this.tipEl.innerHTML !== html) this.tipEl.innerHTML = html;
    this.tipEl.style.display = html ? 'block' : 'none';
  }

  /** the HUD's frame, built once; buttons and cards are handled by delegation so redraws never eat a click */
  private buildHud() {
    this.hud.innerHTML = `
      <div class="battle-top"><span>${this.opts.title}</span><span class="turn"></span></div>
      <div class="squad"></div>
      <div class="foes"></div>
      <div class="actions">
        <button class="btn icon primary" data-a="pause" title="Pause / resume (Space)"><img src="assets/icons/stat_time.png"><span>Pause</span></button>
        <button class="btn icon" data-a="speed" title="Speed (1, 2, 3)"><span>1×</span></button>
        <button class="btn icon" data-a="all" title="Select everyone (Ctrl+A)"><img src="assets/icons/act_wait.png">All</button>
        <button class="btn icon" data-a="reload" title="Reload (R)"><img src="assets/icons/act_reload.png">Reload</button>
        <button class="btn icon" data-a="heal" title="Use a medkit (H)"><img src="assets/icons/act_heal.png"><span>Heal</span></button>
        <button class="btn icon" data-a="stop" title="Stop walking (X)"><img src="assets/icons/act_overwatch.png">Stop</button>
        <button class="btn icon" data-a="retreat" title="Everyone runs for the left edge"><img src="assets/icons/act_travel.png">Retreat</button>
      </div>
      <div class="blog"></div>
      <div class="cam">
        <button class="btn sm" data-cam="left" title="Rotate (Q)">⟲</button><button class="btn sm" data-cam="right" title="Rotate (E)">⟳</button>
        <button class="btn sm" data-cam="in" title="Zoom in">+</button><button class="btn sm" data-cam="out" title="Zoom out">−</button>
      </div>
      <div class="help">Click / box-select your people · click street: move · click enemy: attack · Space pause · Q/E rotate · right-drag pan</div>`;
    this.hud.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-cam],.ucard');
      if (!el) return;
      if (el.dataset.a) return this.command(el.dataset.a);
      const c = el.dataset.cam;
      if (c === 'left') this.camYaw += Math.PI / 4;
      if (c === 'right') this.camYaw -= Math.PI / 4;
      if (c === 'in') this.zoom(0.8);
      if (c === 'out') this.zoom(1.25);
      if (el.dataset.id) {
        const u = this.battle.unit(el.dataset.id);
        if (!u) return;
        if (u.team === 'player' && u.state !== 'dead' && u.state !== 'fled') {
          const me = e as MouseEvent;
          if (me.shiftKey) { if (this.selected.has(u.id)) this.selected.delete(u.id); else this.selected.add(u.id); }
          else if (this.selected.size === 1 && this.selected.has(u.id)) this.focus(u);
          else this.selected = new Set([u.id]);
          this.updateHud(true);
        } else this.focus(u);
      }
    });
    this.updateHud(true);
  }

  private cardCache = new Map<string, string>();
  private setPart(sel: string, html: string) {
    if (this.cardCache.get(sel) === html) return;
    this.cardCache.set(sel, html);
    const el = this.hud.querySelector(sel);
    if (el) el.innerHTML = html;
  }

  /** refresh the changing parts (a few times a second, or right away after an order) */
  private updateHud(now = false) {
    if (!now && this.hudTimer > 0) return;
    this.hudTimer = 0.25;
    const b = this.battle;
    const state = (u: Fighter) => u.state === 'dead' ? '✝' : u.state === 'fled' ? 'gone' : u.state === 'reloading' ? 'reloading…' : u.state === 'healing' ? 'patching up…' : u.state === 'moving' ? 'moving' : u.target ? 'fighting' : 'ready';
    const card = (u: Fighter) => `<div class="ucard ${this.selected.has(u.id) ? 'sel' : ''} ${u.state === 'dead' ? 'dead' : ''}" data-id="${u.id}">
        <img src="${portrait((u.meta?.seed as number) ?? 1, { color: u.team === 'player' ? '#8a7a4a' : this.opts.enemyColor, size: 64, kind: u.team === 'enemy' ? this.opts.enemyKind : 'human' })}">
        <div><b>${u.name}</b><br><span class="hp">${'■'.repeat(u.hp)}<i>${'■'.repeat(Math.max(0, u.maxHp - u.hp))}</i></span><br>
        <small>${u.weapon.name}${u.weapon.melee ? '' : ` · ${u.ammo}/${u.weapon.clip}`}${u.team === 'player' ? ` · ${state(u)}` : ''}${u.medkits && u.team === 'player' ? ` · ✚${u.medkits}` : ''}</small></div></div>`;
    this.setPart('.squad', b.units.filter((u) => u.team === 'player').map(card).join(''));
    this.setPart('.foes', b.units.filter((u) => u.team === 'enemy' && u.state !== 'dead').map(card).join(''));
    this.setPart('.blog', this.log.slice(-6).map((e) => `<div class="${e.kind}">${e.text}</div>`).join(''));
    const t = Math.floor(b.time);
    const noise = b.noise > 0.5 ? ` · noise ${'▮'.repeat(Math.min(6, Math.ceil(b.noise / 3)))}` : '';
    this.setPart('.battle-top .turn', this.ended ? 'OVER' : this.paused ? `PAUSED · ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}${noise}`);
    this.hud.querySelector('.battle-top .turn')?.classList.toggle('paused', this.paused);
    this.setPart('[data-a="pause"] span', this.paused ? 'Resume' : 'Pause');
    this.setPart('[data-a="speed"] span', `${SPEEDS[this.speedIx]}×`);
    const healable = this.chosen().reduce((a, id) => a + (this.battle.unit(id)?.medkits ?? 0), 0);
    this.setPart('[data-a="heal"] span', `Heal (${healable})`);
  }

  private toast(text: string) {
    const t = document.createElement('div');
    t.className = 'battle-toast'; t.textContent = text;
    this.root.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }

  // ───────────────────────────────────────────── what happens

  /** draw one moment of the fight: shots, hits, falls */
  private onEvent(e: FightEvent) {
    if (e.text) { this.log.push(e); if (this.log.length > 30) this.log.shift(); }
    const obj = e.unit ? this.unitObj.get(e.unit) : undefined;
    const tObj = e.target ? this.unitObj.get(e.target) : undefined;
    const tu = e.target ? this.battle.unit(e.target) : undefined;
    if ((e.kind === 'hit' || e.kind === 'miss') && obj && tObj && e.from && e.to) {
      if (e.melee) {
        // a lunge: the body leans in and back
        const body = obj.getObjectByName('body')!;
        void this.tween(220, (t) => { body.position.x = Math.sin(t * Math.PI) * 0.35; });
      } else {
        const gun = 1.0 * FIGHTER_SCALE;
        const a = new THREE.Vector3(e.from[0], gun, e.from[1]), b = new THREE.Vector3(e.to[0], gun, e.to[1]);
        if (e.kind === 'miss') b.add(new THREE.Vector3((Math.random() - 0.5) * 1.2, (Math.random() - 0.3) * 0.8, (Math.random() - 0.5) * 1.2));
        const tracer = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0xffd080, transparent: true }));
        const flash = new THREE.PointLight(0xffa040, 6, 4); flash.position.copy(a);
        this.fx.add(tracer, flash);
        void this.tween(140, (t) => { (tracer.material as THREE.LineBasicMaterial).opacity = 1 - t; flash.intensity = 6 * (1 - t); }).then(() => { this.fx.remove(tracer, flash); tracer.geometry.dispose(); });
      }
      if (e.kind === 'hit') {
        if (tu && tu.hp > 0) { const body = tObj.getObjectByName('body')!; void this.tween(160, (t) => { body.rotation.z = Math.sin(t * Math.PI) * 0.25; }); }
        this.floatText(tObj.position, String(e.damage ?? ''), e.crit ? '#ff5030' : '#ffd080');
      } else if (!e.melee) this.floatText(tObj.position, 'miss', '#999');
      return;
    }
    if (e.kind === 'kill' && tObj) {
      const body = tObj.getObjectByName('body')!;
      const ring = tObj.getObjectByName('ring'); if (ring) ring.visible = false;
      const sel = tObj.getObjectByName('sel'); if (sel) sel.visible = false;
      void this.tween(400, (t) => { body.rotation.z = (Math.PI / 2) * easeOut(t); body.position.y = -0.1 * t; });
      if (tu?.team === 'player') this.toast(`${tu.name} is down!`);
      this.updateHud(true);
      return;
    }
    if (e.kind === 'reload' && obj) this.floatText(obj.position, 'RELOAD', '#5ac8ff');
    if (e.kind === 'heal' && obj) this.floatText(obj.position, e.text.match(/\+\d+/)?.[0] ?? '+HP', '#7ad070');
    if (e.kind === 'info' && e.text) { this.toast(e.text); if (e.unit && !this.unitObj.has(e.unit)) { const u = this.battle.unit(e.unit); if (u) this.addUnit(u); } }
  }

  private floatText(pos: THREE.Vector3, text: string, color: string) {
    if (!text) return;
    const c = document.createElement('canvas'); c.width = 128; c.height = 40;
    const g = c.getContext('2d')!;
    g.font = 'bold 28px monospace'; g.textAlign = 'center'; g.lineWidth = 5; g.strokeStyle = '#000'; g.strokeText(text, 64, 30); g.fillStyle = color; g.fillText(text, 64, 30);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
    s.scale.set(1.4, 0.44, 1); s.position.copy(pos).setY(1.5);
    this.fx.add(s);
    void this.tween(900, (t) => { s.position.y = 1.5 + t * 0.8; s.material.opacity = 1 - t * t; }).then(() => this.fx.remove(s));
  }

  private tween(ms: number, f: (t: number) => void) {
    return new Promise<void>((res) => {
      const t0 = performance.now();
      const step = () => { const t = Math.min(1, (performance.now() - t0) / ms); f(t); if (t < 1) requestAnimationFrame(step); else res(); };
      step();
    });
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.keys.has('q')) this.camYaw += dt * 1.5;
    if (this.keys.has('e')) this.camYaw -= dt * 1.5;
    const sp = dt * 10;
    if (!this.keys.has('control') && !this.keys.has('meta')) {
      if (this.keys.has('w')) this.pan(0, -sp);
      if (this.keys.has('s')) this.pan(0, sp);
      if (this.keys.has('a')) this.pan(-sp, 0);
      if (this.keys.has('d')) this.pan(sp, 0);
    }
    // the fight itself: real time, unless paused
    if (!this.paused && !this.ended) this.battle.step(dt * SPEEDS[this.speedIx]);
    const pitch = 0.95;
    this.camera.position.set(
      this.camTarget.x + Math.sin(this.camYaw) * Math.cos(pitch) * this.camDist,
      Math.sin(pitch) * this.camDist,
      this.camTarget.z + Math.cos(this.camYaw) * Math.cos(pitch) * this.camDist,
    );
    this.camera.lookAt(this.camTarget);
    this.fadeOccluders();
    for (const u of this.battle.units) {
      const o = this.unitObj.get(u.id) ?? this.addUnit(u);
      this.updateHpBar(u);
      if (u.state === 'fled') { o.visible = false; continue; }
      o.position.x = u.x; o.position.z = u.y;
      const sel = o.getObjectByName('sel');
      if (sel) sel.visible = u.state !== 'dead' && this.selected.has(u.id);
      if (u.state === 'dead') continue;
      // turn smoothly toward where they face
      let d = -u.facing - o.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      o.rotation.y += d * Math.min(1, dt * 12);
      const body = o.getObjectByName('body')!;
      body.position.y = u.state === 'moving' ? Math.abs(Math.sin(now / 90 + u.x)) * 0.06 : Math.sin(now / 400 + u.x) * 0.015;
    }
    this.hudTimer -= dt; this.markTimer -= dt;
    if (this.markTimer <= 0) { this.markTimer = 0.1; this.drawMarkers(); }
    const w = this.battle.winner();
    if (w && !this.ended) this.finish(w);
    this.updateHud();
    this.renderer.render(this.scene, this.camera);
  };
}

const _ray = new THREE.Raycaster();


/** a façade: wall colour with rows of dark, sometimes broken windows (tiles every storey) */
function facadeTexture(wall: string, glass: string) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = wall; g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, 58, 64, 6);
  for (const wx of [8, 36]) { g.fillStyle = glass; g.fillRect(wx, 18, 18, 26); g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(wx + 2, 20, 6, 10); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.9, 1.05); // roughly one window pair per metre-ish of cell, one row per storey
  return t;
}

/** clip a polygon to a rectangle (Sutherland–Hodgman) */
function clipRect(pts: [number, number][], x0: number, y0: number, x1: number, y1: number): [number, number][] {
  let out = pts;
  const edges: [(p: [number, number]) => boolean, (a: [number, number], b: [number, number]) => [number, number]][] = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= y0, (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0]],
    [(p) => p[1] <= y1, (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1]],
  ];
  for (const [inside, cut] of edges) {
    const src = out; out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[i], b = src[(i + 1) % src.length];
      if (inside(b)) { if (!inside(a)) out.push(cut(a, b)); out.push(b); } else if (inside(a)) out.push(cut(a, b));
    }
    if (!out.length) break;
  }
  return out;
}
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
