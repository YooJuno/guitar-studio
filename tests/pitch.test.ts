import assert from "node:assert/strict";
import { test } from "node:test";
import {
  detectPitch,
  detectPolyphonic,
  detectStringPitch,
} from "../src/lib/pitch.ts";

const rate = 48000;
const samples = 32768;
const cents = (actual: number, expected: number) =>
  1200 * Math.log2(actual / expected);
function tone(
  frequency: number,
  amplitude = 0.2,
  harmonics = [1, 0.45, 0.2, 0.12, 0.08, 0.05],
): Float32Array {
  return Float32Array.from({ length: samples }, (_, i) => {
    let value = 0;
    for (let h = 0; h < harmonics.length; h++)
      value +=
        amplitude *
        harmonics[h] *
        Math.sin((2 * Math.PI * frequency * (h + 1) * i) / rate + h * 0.37);
    return value;
  });
}
function mixture(frequencies: number[]): Float32Array {
  const result = new Float32Array(samples);
  frequencies.forEach((frequency, index) => {
    const signal = tone(frequency, 0.09 + index * 0.006);
    signal.forEach((value, i) => {
      result[i] += value;
    });
  });
  return result;
}

test("YIN detects guitar and five/six-string bass fundamentals including low B", () => {
  for (const frequency of [
    30.8677, 41.2034, 55, 73.4162, 82.4069, 110, 146.8324, 195.9977, 246.9417,
    329.6276, 440, 1046.502,
  ]) {
    const found = detectPitch(tone(frequency), rate);
    assert.ok(found, `no pitch for ${frequency}`);
    assert.ok(
      Math.abs(cents(found.frequency, frequency)) < 3,
      `${frequency}: got ${found.frequency}`,
    );
    assert.ok(found.confidence > 0.95);
  }
});

test("YIN handles pure, detuned, DC-offset and harmonic-rich DI tones", () => {
  for (const detune of [-38, -7, 0, 19, 44]) {
    const frequency = 110 * 2 ** (detune / 1200);
    const signal = tone(frequency, 0.12, [0.6, 1, 0.35, 0.2]);
    signal.forEach((value, i) => {
      signal[i] = value + 0.25;
    });
    const found = detectPitch(signal, rate);
    assert.ok(found);
    assert.ok(Math.abs(cents(found.frequency, frequency)) < 3);
  }
  const pure = detectPitch(tone(440, 0.1, [1]), 48000);
  assert.ok(pure && Math.abs(cents(pure.frequency, 440)) < 2);
});

test("silence, DC, low level, invalid and aperiodic input do not show a pitch", () => {
  assert.equal(detectPitch(new Float32Array(samples), rate), null);
  assert.equal(detectPitch(new Float32Array(samples).fill(0.3), rate), null);
  assert.equal(detectPitch(tone(110, 0.0001), rate), null);
  assert.equal(detectPitch(new Float32Array([NaN, Infinity]), rate), null);
  let state = 123456;
  const noise = Float32Array.from({ length: samples }, () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return (state / 4294967296 - 0.5) * 0.2;
  });
  assert.equal(detectPitch(noise, rate), null);
  assert.deepEqual(
    detectPolyphonic(
      noise,
      rate,
      [82.4069, 110, 146.8324, 195.9977, 246.9417, 329.6276],
    ),
    [null, null, null, null, null, null],
  );
});

test("polyphonic detector estimates six simultaneous detuned guitar strings", () => {
  const targets = [82.4069, 110, 146.8324, 195.9977, 246.9417, 329.6276];
  const detunes = [-17, 9, -12, 20, -6, 25];
  const frequencies = targets.map(
    (target, i) => target * 2 ** (detunes[i] / 1200),
  );
  const results = detectPolyphonic(mixture(frequencies), rate, targets);
  results.forEach((result, i) => {
    assert.ok(result, `string ${i} missing`);
    assert.ok(
      Math.abs(result.cents - detunes[i]) < 6,
      `string ${i}: got ${result.cents}, expected ${detunes[i]}`,
    );
  });
});

test("polyphonic detector supports six-string bass and low B", () => {
  const targets = [30.8677, 41.2034, 55, 73.4162, 97.9989, 130.8128];
  const detunes = [14, -19, 7, -11, 23, -8];
  const frequencies = targets.map(
    (target, i) => target * 2 ** (detunes[i] / 1200),
  );
  const results = detectPolyphonic(mixture(frequencies), rate, targets);
  results.forEach((result, i) => {
    assert.ok(result, `bass string ${i} missing`);
    assert.ok(
      Math.abs(result.cents - detunes[i]) < 9,
      `bass string ${i}: got ${result.cents}, expected ${detunes[i]}`,
    );
  });
});

test("muted strings and lower-string harmonics are not all reported as played", () => {
  const targets = [82.4069, 110, 146.8324, 195.9977, 246.9417, 329.6276];
  const results = detectPolyphonic(tone(targets[0]), rate, targets);
  assert.ok(results[0]);
  for (let i = 1; i < results.length; i++)
    assert.equal(results[i], null, `unplayed string ${i} reported`);
  assert.deepEqual(
    detectPolyphonic(new Float32Array(samples), rate, targets),
    targets.map(() => null),
  );
});

const guitar = [82.4069, 110, 146.8324, 195.9977, 246.9417, 329.6276];
const bass = [27.5, 41.2034, 55, 73.4162, 97.9989, 130.8128];

test("open-string detector uses harmonic evidence without snapping to preset frequencies", () => {
  for (const targets of [guitar, bass]) {
    for (const target of targets) {
      for (const detune of [-41, 17]) {
        const frequency = target * 2 ** (detune / 1200);
        for (const harmonics of [
          [0.08, 1, 0.19, 0.07],
          [0, 0.8, 1, 0.2],
          [1],
        ]) {
          const found = detectStringPitch(
            tone(frequency, 0.1, harmonics),
            rate,
            targets,
          );
          assert.ok(found && found.confidence >= 0.9);
          assert.ok(
            Math.abs(cents(found.frequency, frequency)) < 2,
            `${frequency}: ${found.frequency}`,
          );
        }
      }
    }
  }
});

test("a pure high E is never divided to match a lower string, even at other sample rates", () => {
  for (const sampleRate of [44100, 48000, 96000]) {
    const frequency = 332.9;
    const samples = tone((frequency * rate) / sampleRate, 0.08, [1, 0.5, 0.11]);
    const found = detectStringPitch(samples, sampleRate, guitar);
    assert.ok(found && Math.abs(cents(found.frequency, frequency)) < 2);
  }
});

test("single-string detection rejects silence, impulses, noise and out-of-range hum", () => {
  let seed = 1209;
  const noise = Float32Array.from({ length: samples }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 0.08;
  });
  const impulse = new Float32Array(samples);
  impulse[samples - 4000] = 0.8;
  for (const data of [
    noise,
    impulse,
    new Float32Array(samples),
    tone(60, 0.04, [1]),
    tone(50, 0.04, [1]),
    tone(110, 0.0001),
  ]) {
    assert.equal(detectStringPitch(data, rate, guitar), null);
  }
});

test("the latest pluck replaces a ringing previous string within 180 ms", () => {
  const previous = tone(guitar[0]);
  const next = tone(guitar[5], 0.09);
  const split = samples - Math.round(rate * 0.18);
  previous.set(next.subarray(split), split);
  const found = detectStringPitch(previous, rate, guitar);
  assert.ok(found && Math.abs(cents(found.frequency, guitar[5])) < 2);
});

test("quiet B and high E stay on their own frequencies next to louder harmonics", () => {
  const offsets = [-16, 14, -22, 8, 9, 36];
  const gains = [0.22, 0.07, 0.12, 0.03, 0.038, 0.025];
  const signal = new Float32Array(samples);
  guitar.forEach((target, index) => {
    const string = tone(
      target * 2 ** (offsets[index] / 1200),
      gains[index],
      [0.23, 1, 0.44, 0.31, 0.2, 0.09],
    );
    string.forEach((value, i) => {
      signal[i] += value;
    });
  });
  const estimates = detectPolyphonic(signal, rate, guitar);
  estimates.forEach((estimate, index) => {
    assert.ok(estimate, `string ${index} missing`);
    assert.ok(Math.abs(estimate.cents - offsets[index]) < 5);
  });
});

test("a low E with a weak fundamental and unusually strong harmonics does not light B or high E", () => {
  const signal = tone(
    guitar[0],
    0.2,
    [0.08, 1, 0.5, 0.35, 0.25, 0.35, 0.1, 0.21, 0.08, 0.05],
  );
  const [low, ...others] = detectPolyphonic(signal, rate, guitar);
  assert.ok(low && Math.abs(low.cents) < 3);
  assert.ok(others.every((estimate) => estimate === null));
});
