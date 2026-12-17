import type { PitchEstimate } from "./pitch";

export interface TrackedPitch extends PitchEstimate {
  /** A held result is historical evidence, never a current in-tune indication. */
  held: boolean;
  ageMs: number;
}
export interface PitchTrackerOptions {
  holdMs?: number;
  attackConfidence?: number;
  sustainConfidence?: number;
  minimumLevel?: number;
  /** Require two consecutive measurements within this distance to acquire a pitch. */
  confirmCents?: number;
}

/** Confidence hysteresis and logarithmic smoothing, independent of browser/audio APIs. */
export class PitchTracker {
  private last: PitchEstimate | null = null;
  private lastValidAt = -Infinity;
  private lastFrameAt = -Infinity;
  private noiseFloor = 0.00005;
  private pending: PitchEstimate | null = null;
  private previousLevel = 0;
  private attackAt = -Infinity;
  private previousRaw: number | null = null;
  private readonly holdMs: number;
  private readonly attackConfidence: number;
  private readonly sustainConfidence: number;
  private readonly minimumLevel: number;
  private readonly confirmCents?: number;

  constructor(options: PitchTrackerOptions = {}) {
    this.holdMs = options.holdMs ?? 720;
    this.attackConfidence = options.attackConfidence ?? 0.9;
    this.sustainConfidence = options.sustainConfidence ?? 0.8;
    this.minimumLevel = options.minimumLevel ?? 0.00012;
    this.confirmCents = options.confirmCents;
  }

  reset(): void {
    this.last = null;
    this.previousLevel = 0;
    this.attackAt = -Infinity;
    this.previousRaw = null;
    this.pending = null;
    this.lastValidAt = -Infinity;
    this.lastFrameAt = -Infinity;
    this.noiseFloor = 0.00005;
  }

  recentFrequency(nowMs: number): number | null {
    return nowMs - this.lastValidAt <= this.holdMs
      ? (this.last?.frequency ?? null)
      : null;
  }

  update(
    rawEstimate: PitchEstimate | null,
    nowMs: number,
    level: number,
    strings?: readonly number[],
  ): TrackedPitch | null {
    if (!Number.isFinite(nowMs)) return null;
    const interval = nowMs - this.lastFrameAt;
    const elapsed = Math.max(1, Math.min(250, interval));
    if (interval > 220) {
      this.pending = null;
      this.previousRaw = null;
    }
    // The level meter sees the onset before the centre of the FFT window.
    if (level > Math.max(this.minimumLevel, this.previousLevel * 1.7))
      this.attackAt = nowMs;
    this.previousLevel = Number.isFinite(level) ? level : 0;
    this.lastFrameAt = nowMs;
    const age = nowMs - this.lastValidAt;
    let divisor = 1;
    // When the fundamental fades first, follow the measured harmonic only
    // while it agrees with the last live string. Never fold a new attack or
    // a possible higher open string (e.g. switching from E2 to E4).
    if (
      rawEstimate &&
      strings &&
      this.last &&
      age <= 180 &&
      this.attackAt < this.lastValidAt &&
      nowMs - this.attackAt > 180
    ) {
      const ratio = rawEstimate.frequency / this.last.frequency;
      const harmonic = Math.round(ratio);
      const nearOpen = (hz: number) =>
        strings.some((target) => Math.abs(1200 * Math.log2(hz / target)) < 130);
      if (
        harmonic >= 2 &&
        harmonic <= 5 &&
        Math.abs(1200 * Math.log2(ratio / harmonic)) <= 25 &&
        nearOpen(this.last.frequency) &&
        !nearOpen(rawEstimate.frequency)
      ) {
        divisor = harmonic;
      }
    }
    const estimate =
      rawEstimate && divisor > 1
        ? { ...rawEstimate, frequency: rawEstimate.frequency / divisor }
        : rawEstimate;
    const usable =
      estimate &&
      Number.isFinite(estimate.frequency) &&
      estimate.frequency > 0 &&
      Number.isFinite(estimate.confidence);
    const distance =
      usable && this.last
        ? Math.abs(1200 * Math.log2(estimate.frequency / this.last.frequency))
        : Infinity;
    const continuing = !!this.last && age <= this.holdMs && distance < 65;
    const threshold = continuing
      ? this.sustainConfidence
      : this.attackConfidence;
    // A quiet periodic tail can continue below the acquisition threshold. If it
    // sits inside an observed noise floor, demand stronger periodic evidence.
    const required =
      level < this.noiseFloor * 1.25 ? Math.max(threshold, 0.96) : threshold;
    const accepted =
      usable &&
      Number.isFinite(level) &&
      level >= this.minimumLevel &&
      estimate.confidence >= required;
    if (accepted) {
      const confirmation = this.confirmCents;
      const needsConfirmation =
        confirmation !== undefined &&
        (!this.last || age > this.holdMs || distance > confirmation);
      const jump = !!this.last && age <= this.holdMs && distance >= 65;
      // A harmonic can look highly periodic even as the string decays.
      // Confirm a jump except on a clear new attack or after a gap.
      if (
        (needsConfirmation ||
          (jump &&
            (estimate.confidence < 0.94 ||
              (this.attackAt <= this.lastValidAt && age < 220)))) &&
        !(
          this.pending &&
          Math.abs(
            1200 * Math.log2(estimate.frequency / this.pending.frequency),
          ) < (confirmation ?? 35)
        )
      ) {
        this.pending = estimate;
        this.previousRaw = null;
      } else {
        let frequency = estimate.frequency;
        if (continuing && this.last && !needsConfirmation) {
          // Median in pitch space rejects isolated spikes. A sustained change
          // gets a faster response than small movements around the centre.
          const last = this.last.frequency;
          const raw = estimate.frequency;
          if (this.previousRaw !== null) {
            frequency = Math.max(
              Math.min(last, this.previousRaw),
              Math.min(Math.max(last, this.previousRaw), raw),
            );
          }
          const delta = Math.log2(frequency / last);
          const tau = Math.abs(delta * 1200) > 7 ? 85 : 215;
          const alpha = 1 - Math.exp(-elapsed / tau);
          frequency = last * 2 ** (alpha * delta);
        }
        this.previousRaw = continuing ? estimate.frequency : null;
        this.last = { frequency, confidence: estimate.confidence };
        this.lastValidAt = nowMs;
        this.pending = null;
        return { ...this.last, held: false, ageMs: 0 };
      }
    } else {
      this.pending = null;
      if (!this.last || age > this.holdMs) {
        const finiteLevel = Number.isFinite(level) ? Math.max(0, level) : 0;
        const speed = finiteLevel < this.noiseFloor ? 0.3 : 0.08;
        this.noiseFloor +=
          speed * (Math.min(0.02, finiteLevel) - this.noiseFloor);
      }
    }
    if (!this.last || age > this.holdMs) {
      this.last = null;
      return null;
    }
    return {
      ...this.last,
      confidence: this.last.confidence * Math.exp(-age / 1000),
      held: true,
      ageMs: Math.max(0, age),
    };
  }
}
