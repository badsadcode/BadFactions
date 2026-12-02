/**
 * The 3D encounter view (three.js). Shows a tactics `Battle` and turns clicks into commands.
 * The rules live in src/tactics; this file only draws and animates what they log.
 *
 * Controls: click a squad member to select, click a tile to move, click an enemy to shoot.
 * Q/E rotate, mouse wheel zooms, WASD or right-drag pans. Space ends the turn.
 */
import * as THREE from 'three';
import { Battle, type BattleLog, type Unit } from '../tactics/rules';
import { runEnemyTurn } from '../tactics/ai';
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
  private selected?: Unit;
  private hoverTile?: [number, number];
  private queue: BattleLog[] = [];
  private playing = false;
  private busy = false;
  private camYaw = Math.PI * 0.25;
  private camDist = 15;
  private camTarget = new THREE.Vector3();
  private keys = new Set<string>();
  private raf = 0;
  private ended = false;
  private ammoUsed = 0;
  private killed = 0;
  private fled = false;
  private last = performance.now();

  constructor(container: HTMLElement, private battle: Battle, private opts: BattleViewOptions) {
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
    battle.onLog = (e) => { this.queue.push(e); };
    this.selected = battle.alive('player')[0];
    this.renderHud();
    this.drawMarkers();
    this.bind();
    this.loop();
    this.toast(opts.title);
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

    for (const u of this.battle.units) {
      const o = this.makeUnit(u);
      o.position.set(u.x + 0.5, 0, u.y + 0.5);
      o.rotation.y = u.team === 'player' ? Math.PI / 2 : -Math.PI / 2;
      this.unitObj.set(u.id, o);
      s.add(o);
    }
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
    // hp bar
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 12;
    const tex = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    sprite.scale.set(0.9, 0.17, 1); sprite.position.y = isDog ? 0.65 : 1.25;
    grp.add(sprite);
    this.hpBars.set(u.id, { sprite, canvas, tex, last: '' });
    return grp;
  }

  private updateHpBar(u: Unit) {
    const b = this.hpBars.get(u.id);
    if (!b) return;
    const key = `${u.hp}/${u.maxHp}/${u.ap}/${u.overwatch}`;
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
    if (u.overwatch) { g.fillStyle = '#5ac8ff'; g.fillRect(0, 0, 64, 2); }
    b.tex.needsUpdate = true;
    b.sprite.visible = u.hp > 0;
  }

  // ───────────────────────────────────────────── input

  private onKey = (e: KeyboardEvent) => {
    this.keys.add(e.key.toLowerCase());
    if (e.key === ' ') { e.preventDefault(); this.endTurn(); }
    if (e.key === 'Tab') { e.preventDefault(); this.cycle(); }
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
    // mouse: left click acts, right-drag pans. touch: one finger pans, two pinch-zoom, a tap previews,
    // a second tap on the same tile confirms (no hover on phones, so you see the odds before you shoot)
    const pts = new Map<number, [number, number]>();
    let drag: { x: number; y: number; moved: boolean; button: number } | undefined;
    let pinch: { d: number; dist: number } | undefined;
    const ndc = (e: PointerEvent): [number, number] => { const r = el.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1]; };
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 1) drag = { x: e.clientX, y: e.clientY, moved: false, button: e.button };
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), dist: this.camDist }; if (drag) drag.moved = true; }
    });
    el.addEventListener('pointermove', (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        this.camDist = Math.max(5, Math.min(32, pinch.dist * pinch.d / Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]))));
        return;
      }
      const panning = drag && (drag.button === 2 || e.pointerType === 'touch');
      if (drag && panning) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (drag.moved || Math.hypot(dx, dy) > 10) {
          drag.moved = true;
          this.pan(-dx * 0.03, -dy * 0.03);
          drag.x = e.clientX; drag.y = e.clientY;
        }
      }
      if (e.pointerType !== 'touch') this.pick(...ndc(e));
    });
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = undefined;
      if (pts.size > 0) return;
      const d = drag; drag = undefined;
      if (!d || d.moved || e.type !== 'pointerup' || d.button === 2) return;
      if (e.pointerType === 'touch') {
        const before = this.hoverTile ? [...this.hoverTile] : undefined;
        this.pick(...ndc(e));
        const same = before && this.hoverTile && before[0] === this.hoverTile[0] && before[1] === this.hoverTile[1];
        const t = this.hoverTile ? this.battle.unitAt(this.hoverTile[0], this.hoverTile[1]) : undefined;
        // selecting your own people needs no confirmation; moves and shots do
        if (same || t?.team === 'player') this.click();
        else this.toast(t ? 'Tap again to attack' : 'Tap again to move here');
        return;
      }
      this.click();
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    this.resize();
  }

  /** buildings between the camera and your people (or the point you're looking at) go see-through */
  private fadeOccluders() {
    if (!this.buildings.length) return;
    const hide = new Set<THREE.Object3D>();
    const targets = [this.camTarget.clone().setY(0.5), ...this.battle.alive('player').map((u) => new THREE.Vector3(u.x + 0.5, 0.6, u.y + 0.5))];
    if (this.hoverTile) targets.push(new THREE.Vector3(this.hoverTile[0] + 0.5, 0.5, this.hoverTile[1] + 0.5));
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

  private pick(nx: number, ny: number) {
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const hit = this.raycaster.intersectObject(this.ground)[0];
    const t: [number, number] | undefined = hit ? [Math.floor(hit.point.x), Math.floor(hit.point.z)] : undefined;
    if (t?.[0] !== this.hoverTile?.[0] || t?.[1] !== this.hoverTile?.[1]) { this.hoverTile = t; this.drawMarkers(); }
  }

  private click() {
    if (this.busy || this.battle.turn !== 'player' || this.ended || !this.hoverTile) return;
    const [x, y] = this.hoverTile;
    const u = this.battle.unitAt(x, y);
    if (u?.team === 'player') { this.selected = u; this.drawMarkers(); this.renderHud(); return; }
    const me = this.selected;
    if (!me || me.hp <= 0) return;
    if (u && u.team === 'enemy') {
      if (this.battle.shoot(me, u)) { if (!me.weapon.melee && me.id === 'player') this.ammoUsed++; void this.afterAction(); }
      else this.toast(me.weapon.melee ? 'Too far: get next to them first.' : me.ammo <= 0 ? 'Out of ammo: reload.' : 'No line of sight.');
      return;
    }
    if (this.battle.move(me, x, y)) void this.afterAction();
  }

  private cycle() {
    const squad = this.battle.alive('player').filter((u) => u.ap > 0);
    if (!squad.length) return;
    const i = this.selected ? squad.indexOf(this.selected) : -1;
    this.selected = squad[(i + 1) % squad.length];
    this.focus(this.selected);
    this.drawMarkers(); this.renderHud();
  }

  private focus(u: Unit) { this.camTarget.set(u.x + 0.5, 0, u.y + 0.5); }

  /** after any player command: animate what happened, then decide what's next */
  private async afterAction() {
    this.busy = true;
    this.markers.clear();
    await this.drain();
    this.busy = false;
    this.drawMarkers(); this.renderHud();
    const w = this.battle.winner();
    if (w) { void this.drain().then(() => this.finish(w === 'player')); return; }
    if (this.selected && this.selected.ap <= 0) {
      const next = this.battle.alive('player').find((u) => u.ap > 0);
      if (next) { this.selected = next; }
    }
    this.drawMarkers(); this.renderHud();
    if (!this.battle.alive('player').some((u) => u.ap > 0)) setTimeout(() => void this.endTurn(), 400);
  }

  private async endTurn() {
    if (this.busy || this.ended || this.battle.turn !== 'player') return;
    this.busy = true;
    this.markers.clear();
    await this.drain();
    let w = this.battle.endTurn();
    if (!w) {
      runEnemyTurn(this.battle, this.opts.aggression);
      await this.drain();
      w = this.battle.winner() ?? this.battle.endTurn();
      await this.drain();
    }
    this.busy = false;
    if (w) { this.finish(w === 'player'); return; }
    this.selected = this.battle.alive('player').find((u) => u.ap > 0);
    if (this.selected) this.focus(this.selected);
    this.drawMarkers(); this.renderHud();
  }

  private retreat() {
    if (!this.battle.retreatPossible() || this.busy) { this.toast('Get someone to the map edge first.'); return; }
    this.fled = true;
    this.finish(false);
  }

  private finish(won: boolean) {
    if (this.ended) return;
    this.ended = true;
    this.killed = this.battle.units.filter((u) => u.team === 'enemy' && u.hp <= 0).length;
    const panel = document.createElement('div');
    panel.className = 'battle-end panel';
    const lost = this.battle.units.filter((u) => u.team === 'player' && u.hp <= 0);
    panel.innerHTML = `<h2>${won ? 'The street is yours.' : this.fled ? 'You slip away.' : 'Defeat.'}</h2>
      <p>${this.killed} enemies down. ${lost.length ? `Lost: ${lost.map((u) => u.name).join(', ')}.` : 'Everyone made it.'}</p>
      <button class="btn">Continue</button>`;
    panel.querySelector('button')!.addEventListener('click', () => {
      this.opts.onEnd({ won, fled: this.fled, killed: this.killed, units: this.battle.units, ammoUsed: this.ammoUsed });
      this.dispose();
    });
    this.hud.appendChild(panel);
  }

  // ───────────────────────────────────────────── markers & HUD

  private drawMarkers() {
    this.markers.clear();
    const me = this.selected;
    if (!me || me.hp <= 0 || this.battle.turn !== 'player' || this.busy) return;
    const sel = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 24), new THREE.MeshBasicMaterial({ color: 0xffe080 }));
    sel.rotation.x = -Math.PI / 2; sel.position.set(me.x + 0.5, 0.04, me.y + 0.5);
    this.markers.add(sel);
    const reach = this.battle.reachable(me);
    const tileMat = new THREE.MeshBasicMaterial({ color: 0x5ac8ff, transparent: true, opacity: 0.16, depthWrite: false });
    const geo = new THREE.PlaneGeometry(0.92, 0.92);
    for (const k of reach.keys()) {
      const [x, y] = k.split(',').map(Number);
      const m = new THREE.Mesh(geo, tileMat); m.rotation.x = -Math.PI / 2; m.position.set(x + 0.5, 0.03, y + 0.5);
      this.markers.add(m);
    }
    const h = this.hoverTile;
    if (!h) { this.setTip(''); return; }
    const target = this.battle.unitAt(h[0], h[1]);
    if (target?.team === 'enemy') {
      const can = this.battle.canShoot(me, target);
      const p = this.battle.preview(me, target);
      this.line(me.x + 0.5, me.y + 0.5, target.x + 0.5, target.y + 0.5, can ? 0xff6040 : 0x666666);
      this.setTip(can ? `<b>${p.chance}%</b> to hit ${target.name}${p.flanked ? ' · <span class="flank">FLANKED</span>' : p.cover === 40 ? ' · full cover' : p.cover === 20 ? ' · half cover' : ''} · ${me.weapon.damage[0]}–${me.weapon.damage[1]} dmg`
        : me.weapon.melee ? `Too far to hit ${target.name}` : me.ammo <= 0 ? 'Out of ammo' : `No line of sight to ${target.name}`);
      return;
    }
    const path = reach.get(`${h[0]},${h[1]}`);
    if (path) {
      const pts = [[me.x, me.y], ...path].map(([x, y]) => new THREE.Vector3(x + 0.5, 0.08, y + 0.5));
      this.markers.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffe080 })));
      // show cover shields at the destination
      const covers: string[] = [];
      for (const e of this.battle.enemiesOf(me)) {
        const c = this.battle.coverAgainst({ x: h[0], y: h[1] }, e.x, e.y);
        if (this.battle.los(e.x, e.y, h[0], h[1])) covers.push(c === 40 ? '⛨' : c === 20 ? '◐' : '○');
      }
      this.setTip(covers.length ? `Cover vs. enemies in sight: ${covers.join(' ')}` : 'Out of enemy sight');
    } else this.setTip('');
  }

  private line(x0: number, z0: number, x1: number, z1: number, color: number) {
    this.markers.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x0, 1, z0), new THREE.Vector3(x1, 1, z1)]), new THREE.LineDashedMaterial({ color, dashSize: 0.3, gapSize: 0.2 })).computeLineDistances());
  }

  private tipEl?: HTMLElement;
  private setTip(html: string) {
    if (!this.tipEl) { this.tipEl = document.createElement('div'); this.tipEl.className = 'battle-tip'; this.hud.appendChild(this.tipEl); }
    this.tipEl.innerHTML = html;
    this.tipEl.style.display = html ? 'block' : 'none';
  }

  private renderHud() {
    const b = this.battle;
    const me = this.selected;
    const card = (u: Unit) => `<div class="ucard ${u === me ? 'sel' : ''} ${u.hp <= 0 ? 'dead' : ''}" data-id="${u.id}">
        <img src="${portrait((u.meta?.seed as number) ?? 1, { color: u.team === 'player' ? '#8a7a4a' : this.opts.enemyColor, size: 64, kind: u.team === 'enemy' ? this.opts.enemyKind : 'human' })}">
        <div><b>${u.name}</b><br><span class="hp">${'■'.repeat(u.hp)}<i>${'■'.repeat(Math.max(0, u.maxHp - u.hp))}</i></span><br>
        <small>${u.weapon.name}${u.weapon.melee ? '' : ` · ${u.ammo}/${u.weapon.clip}`} · AP ${'●'.repeat(u.ap)}${'○'.repeat(Math.max(0, 2 - u.ap))}${u.overwatch ? ' · 👁' : ''}</small></div></div>`;
    const keep = this.hud.querySelector('.battle-end');
    const tip = this.tipEl;
    this.hud.innerHTML = `
      <div class="battle-top"><span>${this.opts.title}</span><span class="turn ${b.turn}">${b.turn === 'player' ? `ROUND ${b.round} · YOUR MOVE` : 'ENEMY TURN'}</span></div>
      <div class="squad">${b.units.filter((u) => u.team === 'player').map(card).join('')}</div>
      <div class="foes">${b.units.filter((u) => u.team === 'enemy').map(card).join('')}</div>
      <div class="actions">
        <button class="btn icon" data-a="overwatch" title="Overwatch: shoot the first enemy that moves in sight"><img src="assets/icons/act_overwatch.png">Overwatch</button>
        <button class="btn icon" data-a="reload" title="Reload (1 AP)"><img src="assets/icons/act_reload.png">Reload</button>
        <button class="btn icon" data-a="heal" title="Use a medkit (1 AP)"><img src="assets/icons/act_heal.png">Heal (${me?.medkits ?? 0})</button>
        <button class="btn icon" data-a="wait" title="Done with this one"><img src="assets/icons/act_wait.png">Hold</button>
        <button class="btn icon" data-a="retreat" title="Escape: someone must stand on the map edge"><img src="assets/icons/act_travel.png">Retreat</button>
        <button class="btn icon primary" data-a="end" title="End turn (Space)"><img src="assets/icons/stat_time.png">End turn</button>
      </div>
      <div class="blog">${b.log.slice(-6).map((e) => `<div class="${e.kind}">${e.text}</div>`).join('')}</div>
      <div class="cam">
        <button class="btn sm" data-cam="left" title="Rotate (Q)">⟲</button><button class="btn sm" data-cam="right" title="Rotate (E)">⟳</button>
        <button class="btn sm" data-cam="in" title="Zoom in">+</button><button class="btn sm" data-cam="out" title="Zoom out">−</button>
      </div>
      <div class="help">Click a tile to move · click an enemy to attack · Tab next · Q/E rotate · wheel zoom · right-drag pan</div>`;
    if (tip) this.hud.appendChild(tip);
    if (keep) this.hud.appendChild(keep);
    this.hud.querySelectorAll<HTMLElement>('.ucard').forEach((el) => el.addEventListener('click', () => {
      const u = b.units.find((x) => x.id === el.dataset.id);
      if (u?.team === 'player' && u.hp > 0) { this.selected = u; this.focus(u); this.drawMarkers(); this.renderHud(); }
      else if (u) this.focus(u);
    }));
    this.hud.querySelectorAll<HTMLElement>('[data-cam]').forEach((el) => el.addEventListener('click', () => {
      const c = el.dataset.cam;
      if (c === 'left') this.camYaw += Math.PI / 4;
      if (c === 'right') this.camYaw -= Math.PI / 4;
      if (c === 'in') this.zoom(0.8);
      if (c === 'out') this.zoom(1.25);
    }));
    this.hud.querySelectorAll<HTMLElement>('[data-a]').forEach((el) => el.addEventListener('click', () => {
      if (this.busy || this.ended) return;
      const a = el.dataset.a, u = this.selected;
      if (a === 'end') return void this.endTurn();
      if (a === 'retreat') return this.retreat();
      if (!u || u.hp <= 0) return;
      const ok = a === 'overwatch' ? b.overwatch(u) : a === 'reload' ? b.reload(u) : a === 'heal' ? b.heal(u) : (b.wait(u), true);
      if (!ok) this.toast(a === 'heal' ? 'Nothing to heal with, or not hurt.' : a === 'reload' ? 'Already loaded, or no AP.' : 'Not possible now.');
      void this.afterAction();
    }));
  }

  private toast(text: string) {
    const t = document.createElement('div');
    t.className = 'battle-toast'; t.textContent = text;
    this.root.appendChild(t);
    setTimeout(() => t.remove(), 2200);
  }

  // ───────────────────────────────────────────── animation

  /** play every queued log entry, in order */
  private async drain() {
    if (this.playing) { while (this.playing) await wait(30); }
    this.playing = true;
    while (this.queue.length) {
      const e = this.queue.shift()!;
      await this.play(e);
      this.renderHud();
    }
    this.playing = false;
  }

  private async play(e: BattleLog) {
    const unit = e.unit ? this.battle.units.find((u) => u.id === e.unit) : undefined;
    const obj = e.unit ? this.unitObj.get(e.unit) : undefined;
    if (e.kind === 'move' && obj && e.path) {
      for (const [x, y] of e.path) {
        const from = obj.position.clone(), to = new THREE.Vector3(x + 0.5, 0, y + 0.5);
        obj.rotation.y = Math.atan2(-(to.z - from.z), to.x - from.x);
        await this.tween(140, (t) => { obj.position.lerpVectors(from, to, t); obj.position.y = Math.abs(Math.sin(t * Math.PI)) * 0.08; });
      }
      return;
    }
    if ((e.kind === 'hit' || e.kind === 'miss') && obj && e.target) {
      const tObj = this.unitObj.get(e.target)!;
      const tu = this.battle.units.find((u) => u.id === e.target)!;
      obj.rotation.y = Math.atan2(-(tObj.position.z - obj.position.z), tObj.position.x - obj.position.x);
      const melee = unit?.weapon.melee;
      if (melee) {
        const home = obj.position.clone(), lunge = home.clone().lerp(tObj.position, 0.45);
        await this.tween(120, (t) => obj.position.lerpVectors(home, lunge, t));
        await this.tween(120, (t) => obj.position.lerpVectors(lunge, home, t));
      } else {
        const gun = 1.0 * FIGHTER_SCALE;
        const a = obj.position.clone().setY(gun), b = tObj.position.clone().setY(gun);
        if (e.kind === 'miss') b.add(new THREE.Vector3((Math.random() - 0.5) * 1.2, (Math.random() - 0.3) * 0.8, (Math.random() - 0.5) * 1.2));
        const tracer = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0xffd080, transparent: true }));
        const flash = new THREE.PointLight(0xffa040, 6, 4); flash.position.copy(a);
        this.fx.add(tracer, flash);
        await this.tween(160, (t) => { (tracer.material as THREE.LineBasicMaterial).opacity = 1 - t; flash.intensity = 6 * (1 - t); });
        this.fx.remove(tracer, flash);
      }
      if (e.kind === 'hit') {
        const body = tObj.getObjectByName('body')!;
        await this.tween(160, (t) => { body.rotation.z = Math.sin(t * Math.PI) * 0.25; });
        this.floatText(tObj.position, e.text.match(/for (\d+)/)?.[1] ?? '', e.text.includes('critical') ? '#ff5030' : '#ffd080');
      } else this.floatText(tObj.position, 'miss', '#aaa');
      this.updateHpBar(tu);
      return;
    }
    if (e.kind === 'kill' && e.target) {
      const tObj = this.unitObj.get(e.target)!;
      const body = tObj.getObjectByName('body')!;
      const ring = tObj.getObjectByName('ring');
      if (ring) ring.visible = false;
      await this.tween(400, (t) => { body.rotation.z = (Math.PI / 2) * easeOut(t); body.position.y = -0.1 * t; });
      return;
    }
    if (e.kind === 'turn') { this.toast(e.text); await wait(350); return; }
    if (e.kind === 'info' && unit) { this.floatText(this.unitObj.get(unit.id)!.position, e.text.includes('overwatch') ? 'OVERWATCH' : e.text.includes('reload') ? 'RELOAD' : '+HP', '#5ac8ff'); await wait(250); }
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
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.keys.has('q')) this.camYaw += dt * 1.5;
    if (this.keys.has('e')) this.camYaw -= dt * 1.5;
    const sp = dt * 10;
    if (this.keys.has('w')) this.pan(0, -sp);
    if (this.keys.has('s')) this.pan(0, sp);
    if (this.keys.has('a')) this.pan(-sp, 0);
    if (this.keys.has('d')) this.pan(sp, 0);
    const pitch = 0.95;
    this.camera.position.set(
      this.camTarget.x + Math.sin(this.camYaw) * Math.cos(pitch) * this.camDist,
      Math.sin(pitch) * this.camDist,
      this.camTarget.z + Math.cos(this.camYaw) * Math.cos(pitch) * this.camDist,
    );
    this.camera.lookAt(this.camTarget);
    this.fadeOccluders();
    for (const u of this.battle.units) {
      this.updateHpBar(u);
      const o = this.unitObj.get(u.id);
      if (o && u.hp > 0 && !this.playing) { const body = o.getObjectByName('body')!; body.position.y = Math.sin(now / 400 + u.x) * 0.015; }
    }
    this.renderer.render(this.scene, this.camera);
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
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
