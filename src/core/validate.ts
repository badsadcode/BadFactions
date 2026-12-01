/**
 * Check that a scenario only uses what its pack defines. Errors stop the simulation from starting;
 * warnings are things that work but are probably mistakes.
 */
import type { Scenario, ThemePack } from './types';

export function validateScenario(pack: ThemePack, sc: Scenario): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (sc.pack !== pack.id) warnings.push(`scenario was made for pack "${sc.pack}", running with "${pack.id}"`);
  const nodes = new Set(sc.nodes.map((n) => n.id));
  const factions = new Set(sc.factions.map((f) => f.id));
  const kinds = new Set(pack.settlementKinds.map((k) => k.id));
  const res = new Set(pack.resources.map((r) => r.id));
  const traits = new Set(pack.traits.map((t) => t.id));
  const dup = (ids: string[], what: string) => {
    const seen = new Set<string>();
    for (const id of ids) { if (seen.has(id)) errors.push(`duplicate ${what} id "${id}"`); seen.add(id); }
  };
  dup(sc.nodes.map((n) => n.id), 'node');
  dup(sc.factions.map((f) => f.id), 'faction');
  dup(sc.settlements.map((s) => s.id), 'settlement');
  if (!res.has(pack.currency)) errors.push(`pack currency "${pack.currency}" is not a resource`);
  for (const e of sc.edges) {
    if (!nodes.has(e.a) || !nodes.has(e.b)) errors.push(`edge ${e.a}–${e.b} uses an unknown node`);
    if (!(e.hours > 0)) errors.push(`edge ${e.a}–${e.b} needs hours > 0`);
  }
  for (const f of sc.factions) for (const t of f.traits) if (!traits.has(t)) warnings.push(`faction ${f.id}: unknown trait "${t}" (ignored)`);
  for (const s of sc.settlements) {
    if (!nodes.has(s.node)) errors.push(`settlement ${s.id}: unknown node "${s.node}"`);
    if (!factions.has(s.faction)) errors.push(`settlement ${s.id}: unknown faction "${s.faction}"`);
    if (!kinds.has(s.kind)) errors.push(`settlement ${s.id}: unknown kind "${s.kind}"`);
    for (const r of Object.keys(s.stock ?? {})) if (!res.has(r)) errors.push(`settlement ${s.id}: unknown resource "${r}"`);
    if (!(s.population >= 0)) errors.push(`settlement ${s.id}: population must be >= 0`);
  }
  for (const f of sc.factions) if (!sc.settlements.some((s) => s.faction === f.id)) warnings.push(`faction ${f.id} has no settlements (it will vanish on day 1)`);
  return { errors, warnings };
}
