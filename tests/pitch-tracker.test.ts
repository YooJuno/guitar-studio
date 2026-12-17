import test from "node:test";
import assert from "node:assert/strict";
import { detectPitch } from "../src/lib/pitch.ts";
import { PitchTracker } from "../src/lib/pitch-tracker.ts";

const sampleRate = 48000;
function guitarFrame(endSeconds: number, noise = 0.00008): Float32Array {
  let seed = 18273;
  return Float32Array.from({ length: 32768 }, (_, i) => {
    const time = Math.max(0, endSeconds - (32768 - i) / sampleRate);
    const amplitude = 0.02 * Math.exp(-time / 0.8);
    seed = (1664525 * seed + 1013904223) >>> 0;
    const random = (seed / 4294967296 - 0.5) * noise * 2;
    return (
      amplitude *
        (Math.sin(2 * Math.PI * 110 * time) +
          0.4 * Math.sin(2 * Math.PI * 220 * time + 0.2) +
          0.18 * Math.sin(2 * Math.PI * 330 * time + 0.4)) +
      random
    );
  });
}
const rms = (samples: Float32Array) =>
  Math.sqrt(
    samples.reduce((sum, value) => sum + value * value, 0) / samples.length,
  );
const cents = (frequency: number, target: number) =>
  1200 * Math.log2(frequency / target);

test("phone-level exponential guitar decay stays measurable below the former RMS cutoff", () => {
  const tracker = new PitchTracker();
  for (const time of [0.8, 1.6, 2.4, 3.2]) {
    const samples = guitarFrame(time);
    const found = detectPitch(samples, sampleRate);
    assert.ok(found, `tail not detected at ${time}s, rms ${rms(samples)}`);
    assert.ok(Math.abs(cents(found.frequency, 110)) < 4);
    const result = tracker.update(
      found,
      time * 1000,
      rms(samples.subarray(-2048)),
    );
    assert.ok(
      result && !result.held,
      `tail incorrectly held/cleared at ${time}s`,
    );
    assert.ok(Math.abs(cents(result.frequency, 110)) < 4);
    if (time >= 2.4)
      assert.ok(
        rms(samples) < 0.002,
        "test must exercise previously rejected input",
      );
  }
  const silent = detectPitch(new Float32Array(32768), sampleRate);
  const held = tracker.update(silent, 3280, 0);
  assert.ok(held?.held);
  assert.equal(held.frequency, tracker.update(null, 3440, 0)?.frequency);
  assert.equal(
    tracker.update(null, 4000, 0),
    null,
    "true silence eventually clears",
  );
});

test("brief dropouts hold a marked historical value and strong new notes switch immediately", () => {
  const tracker = new PitchTracker();
  const initial = tracker.update({ frequency: 110, confidence: 0.99 }, 0, 0.01);
  assert.ok(initial && !initial.held);
  assert.ok(tracker.update(null, 80, 0)?.held);
  assert.ok(tracker.update(null, 240, 0)?.held);
  const next = tracker.update(
    { frequency: 146.8324, confidence: 0.99 },
    320,
    0.015,
  );
  assert.ok(next && !next.held);
  assert.equal(next.frequency, 146.8324);
  assert.equal(tracker.update(null, 1200, 0), null);
});

test("small jitter is smoothed without delaying acquisition; one weak jump cannot move the needle", () => {
  const tracker = new PitchTracker();
  assert.equal(
    tracker.update({ frequency: 110, confidence: 0.99 }, 0, 0.01)?.frequency,
    110,
  );
  const jitter = 110 * 2 ** (12 / 1200);
  const smoothed = tracker.update(
    { frequency: jitter, confidence: 0.94 },
    80,
    0.008,
  )!;
  assert.ok(
    cents(smoothed.frequency, 110) > 0 && cents(smoothed.frequency, 110) < 12,
  );
  const weakJump = tracker.update(
    { frequency: 164.81, confidence: 0.91 },
    160,
    0.007,
  )!;
  assert.ok(weakJump.held);
  assert.ok(Math.abs(cents(weakJump.frequency, 110)) < 12);
  const confirmed = tracker.update(
    { frequency: 164.82, confidence: 0.91 },
    240,
    0.007,
  )!;
  assert.ok(!confirmed.held);
  assert.equal(confirmed.frequency, 164.82);
});

test("quiet broadband noise, DC and silence never acquire a pitch; reset clears held evidence", () => {
  let seed = 312998;
  const noise = Float32Array.from({ length: 32768 }, () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 0.002;
  });
  assert.equal(detectPitch(noise, sampleRate), null);
  const tracker = new PitchTracker();
  for (let time = 0; time < 1000; time += 80)
    assert.equal(
      tracker.update(detectPitch(noise, sampleRate), time, rms(noise)),
      null,
    );
  assert.equal(
    tracker.update({ frequency: 110, confidence: 0.7 }, 1100, 0.0004),
    null,
  );
  tracker.update({ frequency: 110, confidence: 0.99 }, 1180, 0.01);
  tracker.reset();
  assert.equal(tracker.update(null, 1260, 0), null);
});

const standard = [82.4069, 110, 146.8324, 195.9977, 246.9417, 329.6276];
const confident = (frequency: number) => ({ frequency, confidence: 0.99 });

test("a fading low E stays on its measured harmonic until the high E string is played", () => {
  const tracker = new PitchTracker();
  const low = standard[0] * 2 ** (-14 / 1200);
  for (let ms = 0; ms < 1200; ms += 80) {
    const result = tracker.update(
      confident(ms < 400 ? low : low * 2),
      ms,
      0.1 * Math.exp(-ms / 500),
      standard,
    );
    assert.ok(result && !result.held);
    assert.ok(Math.abs(cents(result.frequency, low)) < 0.1);
  }
  const high = tracker.update(confident(standard[5]), 1200, 0.15, standard);
  assert.equal(high?.frequency, standard[5]);
  assert.equal(high?.held, false);
  tracker.reset();
  assert.equal(
    tracker.update(confident(2 * low), 1300, 0.1, standard)?.frequency,
    2 * low,
  );
});

test("reject one strong jump without a new attack, then follow a confirmed change", () => {
  const tracker = new PitchTracker();
  tracker.update(confident(110), 0, 0.1, standard);
  const spike = tracker.update(confident(329.63), 80, 0.08, standard);
  assert.ok(spike?.held && spike.frequency === 110);
  assert.equal(
    tracker.update(confident(110), 160, 0.07, standard)?.held,
    false,
  );
  assert.ok(tracker.update(confident(146.83), 240, 0.07, standard)?.held);
  assert.equal(
    tracker.update(confident(146.83), 320, 0.07, standard)?.frequency,
    146.83,
  );
});

test("small alternating errors settle, while a real tuning change is followed", () => {
  const tracker = new PitchTracker();
  tracker.update(confident(110), 0, 0.05, standard);
  for (let i = 1; i <= 12; i++) {
    const jitter = i % 2 ? 5 : -5;
    const pitch = tracker.update(
      confident(110 * 2 ** (jitter / 1200)),
      i * 80,
      0.05,
      standard,
    );
    assert.ok(pitch && Math.abs(cents(pitch.frequency, 110)) < 2);
  }
  const newPitch = 110 * 2 ** (28 / 1200);
  for (let i = 13; i <= 18; i++) {
    const result = tracker.update(confident(newPitch), i * 80, 0.05, standard);
    assert.ok(result && !result.held);
    if (i === 18) assert.ok(Math.abs(cents(result.frequency, newPitch)) < 2);
  }
});

test("polyphonic tracking rejects a single-frame detection and holds a confirmed reading across dropouts", () => {
  const tracker = new PitchTracker({ confirmCents: 18, holdMs: 950 });
  assert.equal(tracker.update(confident(110), 0, 0.05), null);
  assert.equal(tracker.update(null, 80, 0.05), null);
  assert.equal(tracker.update(confident(110), 160, 0.05), null);
  assert.equal(tracker.update(confident(110.1), 240, 0.05)?.held, false);
  const spike = tracker.update(confident(110 * 2 ** (40 / 1200)), 320, 0.05);
  assert.ok(spike?.held && spike.frequency === 110.1);
  assert.equal(tracker.update(null, 1040, 0.01)?.frequency, 110.1);
  assert.equal(tracker.update(null, 1200, 0.01), null);
  assert.equal(tracker.recentFrequency(1200), null);
});
