/**
 * Real-time driver: the world keeps moving at a fixed pace whatever the player does.
 *
 *   const clock = new WorldClock(sim, { minutesPerSecond: 2 });
 *   // every frame (or a setInterval, or a worker loop):
 *   clock.tick(realSeconds);
 *
 * It accumulates fractional time and advances the simulation one whole hour at a time, so the
 * result is identical to calling sim.advance() directly (determinism is kept). `minuteOfHour`
 * gives renderers sub-hour time for smooth local scenes.
 */
import type { Simulation } from './sim';

export interface ClockOptions {
  /** game minutes per real second (2 = a day lasts 12 real minutes) */
  minutesPerSecond: number;
  /** never advance more than this many hours in one tick (a tab that slept for an hour shouldn't freeze the game) */
  maxHoursPerTick?: number;
}

export class WorldClock {
  paused = false;
  minutesPerSecond: number;
  private carry = 0; // minutes not yet turned into hours
  private maxHours: number;

  constructor(private sim: Simulation, opts: ClockOptions) {
    this.minutesPerSecond = opts.minutesPerSecond;
    this.maxHours = opts.maxHoursPerTick ?? 24;
  }

  get minuteOfHour() { return this.carry; }

  /** feed real seconds; returns the game minutes that passed */
  tick(realSeconds: number): number {
    if (this.paused) return 0;
    return this.addMinutes(realSeconds * this.minutesPerSecond);
  }

  /** move game time forward by minutes (actions that take time: sleeping, crafting, walking) */
  addMinutes(min: number): number {
    this.carry += min;
    let hours = Math.floor(this.carry / 60);
    if (hours > this.maxHours) { hours = this.maxHours; this.carry = 0; }
    this.carry -= hours * 60;
    if (hours > 0) this.sim.advance(hours);
    return min;
  }
}
