import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resampleRatio, slugify } from '../server/pack.ts';
import { findGaps, findLag, fitClock } from '../server/sync.ts';
import type { ClockMark } from '../server/types.ts';

// Repeatable noise, so a failure can be reproduced.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

test('fitClock measures a sound card that runs fast, despite late deliveries', () => {
  const random = rng(1);
  const trueRate = 48_000 * (1 + 60e-6);
  const marks: ClockMark[] = [];
  for (let s = 2; s <= 3600; s += 2) {
    const late = random() < 0.1 ? random() * 400 : random() * 12;
    marks.push([Math.round(trueRate * s), 1_000_000 + s * 1000 + late]);
  }
  const fit = fitClock(marks, 48_000, 0);
  assert.ok(Math.abs(fit.rate - trueRate) < 0.1, `rate ${fit.rate}`);
  assert.ok(Math.abs(fit.startMs - 1_000_000) < 12, `start ${fit.startMs}`);
});

test('fitClock trusts the stated rate for short takes and for impossible drift', () => {
  const short: ClockMark[] = [[96_000, 2010], [192_000, 4003]];
  assert.deepEqual(fitClock(short, 48_000, 0), { startMs: 3, rate: 48_000 });
  const lossy: ClockMark[] = Array.from({ length: 200 }, (_, i) => [i * 90_000, i * 2000]);
  assert.equal(fitClock(lossy, 48_000, 0).rate, 48_000);
  assert.deepEqual(fitClock([], 44_100, 7), { startMs: 7, rate: 44_100 });
});

test('findGaps puts lost sound back where it went missing, and is not fooled by drift or late deliveries', () => {
  for (const ppm of [-90, 0, 90]) {
    const random = rng(3);
    const rate = 48_000 * (1 + ppm * 1e-6);
    const lost = new Map([[600, 300], [1500, 40], [2400, 550]]);
    let missing = 0;
    const marks: ClockMark[] = [];
    for (let s = 2; s <= 3600; s += 2) {
      missing += lost.get(s) ?? 0;
      marks.push([Math.round(rate * (s - missing / 1000)), 1_000_000 + s * 1000 + (random() < 0.1 ? random() * 400 : random() * 12)]);
    }
    const found = findGaps(marks, 48_000);
    assert.deepEqual(found.gaps.map((g) => Math.round(g.at / 48_000 / 10) * 10), [600, 1500, 2400], `${ppm} ppm`);
    for (const [i, ms] of [300, 40, 550].entries()) assert.ok(Math.abs(found.gaps[i]!.ms - ms) < 15, `${ppm} ppm: ${found.gaps[i]!.ms} for ${ms}`);
    assert.ok(Math.abs(fitClock(found.marks, 48_000, 0).rate - rate) < 0.2);
  }
  const steady: ClockMark[] = Array.from({ length: 1800 }, (_, i) => [i * 96_000, i * 2000 * (1 + 80e-6)]);
  assert.deepEqual(findGaps(steady, 48_000).gaps, []);
});

test('findLag finds the same sound later or earlier, and refuses silence and strangers', () => {
  const random = rng(2);
  const noise = Float32Array.from({ length: 40_000 }, () => random() - 0.5);
  const a = noise.slice(1000, 30_000);
  assert.equal(findLag(a, noise.slice(700, 30_000), 4000), 300);
  assert.equal(findLag(a, noise.slice(1450, 30_000), 4000), -450);
  assert.equal(findLag(a, new Float32Array(20_000), 4000), null);
  assert.equal(findLag(a, Float32Array.from({ length: 20_000 }, () => random() - 0.5), 4000), null);
});

test('resampleRatio is accurate to under a millisecond in three hours', () => {
  for (const rate of [48_000, 48_002.87, 47_997.31, 44_100.4]) {
    const [from, to] = resampleRatio(rate, 48_000);
    assert.ok(Math.abs(to / from / (48_000 / rate) - 1) * 3 * 3600 * 1000 < 1, `${rate}`);
  }
});

test('slugify makes safe file names from any name', () => {
  assert.equal(slugify('Zoë O’Brien-Smith'), 'zoe-obrien-smith');
  assert.equal(slugify('../../etc'), 'etc');
  assert.equal(slugify('李'), 'speaker');
});
