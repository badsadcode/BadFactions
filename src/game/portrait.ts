/**
 * Procedural pixel-art portraits (32×32, drawn on a canvas, scaled up crisp). Seed + faction in,
 * a face out: skin, hair, headgear, beard, scars, gas masks; infected and dogs get their own.
 * Cached as data URLs so the UI can use them in <img> tags.
 */
import { Rng } from '../engine/rng';

const SKIN = ['#f1c9a5', '#e0ac85', '#c98e66', '#a86f4c', '#7d4f33', '#5a3a26'];
const HAIR = ['#2a1a10', '#4a2f1b', '#7a4a22', '#b08040', '#d8c080', '#8c8c8c', '#e8e8e8', '#8a2a1a', '#1a1a1a'];
const cache = new Map<string, string>();

export type PortraitKind = 'human' | 'infected' | 'dog';

export function portrait(seed: number, opts: { kind?: PortraitKind; color?: string; size?: number } = {}): string {
  const kind = opts.kind ?? 'human';
  const key = `${seed}:${kind}:${opts.color}:${opts.size}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const size = opts.size ?? 96;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const r = new Rng(seed);
  const px = (x: number, y: number, w: number, h: number, col: string) => { g.fillStyle = col; g.fillRect(x, y, w, h); };

  // background: faction colour, darkened, with a vignette
  const bg = opts.color ?? '#3a3a34';
  px(0, 0, 32, 32, shade(bg, -0.55));
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (r.chance(0.08)) px(x, y, 1, 1, shade(bg, -0.45 + r.next() * 0.15));
  px(0, 26, 32, 6, shade(bg, -0.35));

  if (kind === 'dog') drawDog(g, r, px);
  else drawHuman(g, r, px, kind === 'infected');

  // frame
  g.strokeStyle = 'rgba(0,0,0,0.7)'; g.lineWidth = 1; g.strokeRect(0.5, 0.5, 31, 31);
  const out = document.createElement('canvas');
  out.width = out.height = size;
  const o = out.getContext('2d')!;
  o.imageSmoothingEnabled = false;
  o.drawImage(c, 0, 0, size, size);
  const url = out.toDataURL();
  cache.set(key, url);
  return url;
}

type Px = (x: number, y: number, w: number, h: number, col: string) => void;

function drawHuman(_g: CanvasRenderingContext2D, r: Rng, px: Px, infected: boolean) {
  const skin = infected ? r.pick(['#8aa070', '#7a9060', '#9aa888']) : r.pick(SKIN);
  const hair = r.pick(HAIR);
  const shirt = r.pick(['#4e5a34', '#5a4a3a', '#3a4a5a', '#6a3a2a', '#4a4a4a', '#7a6a4a', '#2a3a2a']);
  const wide = r.int(0, 1);
  // shoulders & clothes
  px(5, 25, 22, 7, shirt);
  px(4, 27, 24, 5, shade(shirt, -0.15));
  px(13, 24, 6, 3, shade(skin, -0.1)); // neck
  if (r.chance(0.4)) px(10, 25, 12, 2, shade(shirt, 0.2)); // collar / scarf
  // head
  px(10 - wide, 9, 12 + wide * 2, 15, skin);
  px(9 - wide, 12, 1, 8, skin); px(22 + wide, 12, 1, 8, skin);
  px(10 - wide, 21, 12 + wide * 2, 3, shade(skin, -0.12)); // jaw shadow
  px(8 - wide, 14, 1, 3, shade(skin, -0.1)); px(23 + wide, 14, 1, 3, shade(skin, -0.1)); // ears
  // eyes
  const eyeY = r.int(14, 15);
  if (infected) {
    px(12, eyeY, 3, 2, '#d8e0a0'); px(17, eyeY, 3, 2, '#d8e0a0');
    px(13, eyeY, 1, 1, '#600'); px(18, eyeY, 1, 1, '#600');
    px(12, 20, 8, 2, '#3a1a1a'); px(13, 20, 1, 1, '#ddd'); px(17, 21, 1, 1, '#ddd');
    for (let i = 0; i < 6; i++) px(r.int(10, 21), r.int(10, 23), 1, 1, '#5a2020');
  } else {
    px(12, eyeY, 3, 2, '#f0f0e8'); px(17, eyeY, 3, 2, '#f0f0e8');
    const iris = r.pick(['#2a3a5a', '#3a2a1a', '#2a4a2a', '#4a4a4a']);
    px(13, eyeY, 2, 2, iris); px(18, eyeY, 2, 2, iris);
    px(12, eyeY - 2, 3, 1, shade(hair, -0.1)); px(17, eyeY - 2, 3, 1, shade(hair, -0.1)); // brows
    px(15, eyeY + 2, 2, 3, shade(skin, -0.15)); // nose
    px(13, 21, 6, 1, r.chance(0.3) ? '#6a2a2a' : shade(skin, -0.35)); // mouth
  }
  // beard
  if (!infected && r.chance(0.35)) { px(10 - wide, 19, 12 + wide * 2, 5, hair); px(13, 21, 6, 1, shade(skin, -0.35)); }
  // scar
  if (r.chance(0.25)) { const sx = r.int(11, 19); for (let i = 0; i < 4; i++) px(sx + (i % 2), 11 + i * 2, 1, 2, '#a04a3a'); }
  // headgear / hair
  const top = r.pick(['short', 'long', 'bald', 'beanie', 'helmet', 'hood', 'cap', 'mohawk', 'bandana', 'short']);
  if (top === 'short') { px(10 - wide, 7, 12 + wide * 2, 4, hair); px(9 - wide, 9, 1, 4, hair); px(22 + wide, 9, 1, 4, hair); }
  if (top === 'long') { px(9 - wide, 7, 14 + wide * 2, 4, hair); px(8 - wide, 9, 2, 14, hair); px(22 + wide, 9, 2, 14, hair); }
  if (top === 'mohawk') { px(14, 4, 4, 7, hair); }
  if (top === 'beanie') { const c = r.pick(['#8a2a2a', '#2a4a6a', '#4a4a4a', '#6a6a2a']); px(9 - wide, 5, 14 + wide * 2, 6, c); px(9 - wide, 10, 14 + wide * 2, 2, shade(c, -0.2)); }
  if (top === 'helmet') { const c = '#4e5a34'; px(8 - wide, 5, 16 + wide * 2, 6, c); px(7 - wide, 10, 18 + wide * 2, 2, shade(c, -0.25)); }
  if (top === 'hood') { const c = shade(r.pick(['#3a3a3a', '#4a3a2a', '#2a3a3a']), 0); px(8 - wide, 5, 16 + wide * 2, 5, c); px(7 - wide, 9, 3, 16, c); px(22 + wide, 9, 3, 16, c); }
  if (top === 'cap') { const c = r.pick(['#2a2a4a', '#4a2a2a', '#3a4a2a']); px(10 - wide, 6, 12 + wide * 2, 4, c); px(9, 9, 10, 1, shade(c, -0.3)); }
  if (top === 'bandana') { const c = r.pick(['#8a2a2a', '#2a2a6a', '#5a5a2a']); px(10 - wide, 8, 12 + wide * 2, 3, c); px(22 + wide, 10, 2, 3, c); }
  // gas mask or face cloth
  if (!infected && r.chance(0.18)) {
    px(11, 17, 10, 6, '#3a3a3a'); px(14, 20, 4, 4, '#5a5a5a'); px(15, 22, 2, 2, '#222');
    px(11, eyeY - 1, 4, 4, '#2a2a2a'); px(17, eyeY - 1, 4, 4, '#2a2a2a');
    px(12, eyeY, 2, 2, '#7aa0a0'); px(18, eyeY, 2, 2, '#7aa0a0');
  } else if (!infected && r.chance(0.15)) px(10, 18, 12, 5, r.pick(['#6a5a3a', '#3a3a3a', '#7a2a2a']));
}

function drawDog(_g: CanvasRenderingContext2D, r: Rng, px: Px) {
  const fur = r.pick(['#6a4a2a', '#3a2a1a', '#8a7a5a', '#2a2a2a', '#9a6a3a']);
  const dark = shade(fur, -0.3);
  px(8, 10, 16, 14, fur);           // head
  px(6, 6, 5, 8, dark); px(21, 6, 5, 8, dark); // ears
  px(11, 18, 10, 8, shade(fur, 0.15)); // muzzle
  px(14, 18, 4, 3, '#111');          // nose
  px(12, 14, 3, 2, '#e8d040'); px(17, 14, 3, 2, '#e8d040'); // eyes
  px(13, 14, 1, 2, '#111'); px(18, 14, 1, 2, '#111');
  px(12, 24, 8, 2, '#5a1a1a'); px(13, 24, 1, 2, '#eee'); px(18, 24, 1, 2, '#eee'); // snarl
  px(6, 26, 20, 6, dark);
}

export function shade(hex: string, f: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f)));
  const rr = ch((n >> 16) & 255), gg = ch((n >> 8) & 255), bb = ch(n & 255);
  return `#${((1 << 24) | (rr << 16) | (gg << 8) | bb).toString(16).slice(1)}`;
}
