import type { ClockMark } from './types.ts';

export interface ClockFit {
  /** Server time (ms) of the first sample. */
  startMs: number;
  /** True samples per second, measured against the server's clock. */
  rate: number;
}

const MIN_SPAN_MS = 120_000;
const MAX_DRIFT = 0.001;

/**
 * Two sound cards that both claim 48 kHz drift apart by up to a few hundred
 * milliseconds an hour. The marks let us measure each card against one clock.
 * Late delivery only ever makes a mark later, never earlier, so we fit a line
 * and then fit again to the earlier half.
 */
export function fitClock(marks: ClockMark[], nominalRate: number, fallbackStartMs: number): ClockFit {
  if (marks.length === 0) return { startMs: fallbackStartMs, rate: nominalRate };
  const nominal = (ms: ClockMark[]): ClockFit => ({
    startMs: Math.min(...ms.map(([n, t]) => t - (n / nominalRate) * 1000)),
    rate: nominalRate,
  });
  const span = marks[marks.length - 1]![1] - marks[0]![1];
  if (marks.length < 20 || span < MIN_SPAN_MS) return nominal(marks);

  const line = (pts: ClockMark[]) => {
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    let sxy = 0;
    let sxx = 0;
    for (const [x, y] of pts) {
      sxy += (x - mx) * (y - my);
      sxx += (x - mx) ** 2;
    }
    const slope = sxy / sxx;
    return { slope, start: my - slope * mx };
  };
  let fit = line(marks);
  for (let i = 0; i < 3; i++) {
    const res = marks.map(([x, y]) => y - (fit.start + fit.slope * x));
    const median = [...res].sort((a, b) => a - b)[Math.floor(res.length / 2)]!;
    fit = line(marks.filter((_, j) => res[j]! <= median));
  }
  const rate = 1000 / fit.slope;
  // A larger error than any real sound card means samples were lost, not that the clock is off.
  if (!Number.isFinite(rate) || Math.abs(rate / nominalRate - 1) > MAX_DRIFT) return nominal(marks);
  return { startMs: fit.start, rate };
}

export interface Gap {
  /** The sample before which sound is missing. */
  at: number;
  ms: number;
}

const GAP_MS = 15;
const MAX_GAPS = 200;

/**
 * An overloaded computer drops moments of sound. Everything after comes early, by up to a second or more in an hour, which no steady
 * rate can explain. Each mark says how far the sound has fallen behind the clock. Late delivery soon recovers and a loss never does,
 * so a loss is a jump that every later mark confirms. Returns the gaps, and the marks as they would have been without them.
 */
export function findGaps(marks: ClockMark[], nominalRate: number): { gaps: Gap[]; marks: ClockMark[] } {
  const GROUP = 10;
  if (marks.length < GROUP * 3) return { gaps: [], marks };
  const ideal = marks.map(([n]) => (n / nominalRate) * 1000);
  const late = marks.map(([, t], i) => t - ideal[i]!);
  // A first idea of the card's own steady drift: the usual change from one group to the next. A loss is unusual, so it does not sway a median.
  const steps: number[] = [];
  for (let i = GROUP; i + GROUP <= late.length; i += GROUP) {
    steps.push((Math.min(...late.slice(i, i + GROUP)) - Math.min(...late.slice(i - GROUP, i))) / (ideal[i]! - ideal[i - GROUP]!));
  }
  let drift = steps.sort((x, y) => x - y)[(steps.length - 1) >> 1]!;
  let gaps: (Gap & { index: number })[] = [];
  let whole = marks;
  // Each round measures the drift again without the gaps found so far, which then shows the gaps more exactly.
  for (let round = 0; round < 3; round++) {
    const level = late.map((v, i) => v - drift * ideal[i]!);
    const floor = [...level];
    for (let i = floor.length - 2; i >= 0; i--) floor[i] = Math.min(floor[i]!, floor[i + 1]!);
    gaps = [];
    // The last few marks have too little after them to confirm anything.
    for (let i = 1; i < floor.length - 5; i++) {
      const ms = floor[i]! - floor[i - 1]!;
      if (ms >= GAP_MS) gaps.push({ index: i, at: Math.round((marks[i - 1]![0] + marks[i]![0]) / 2), ms });
    }
    // One mark may have been delivered late, so take the size of each gap from several on both sides.
    const edges = [0, ...gaps.map((g) => g.index), marks.length];
    gaps = gaps.map((g, k) => ({
      ...g, ms: Math.min(...level.slice(g.index, Math.min(g.index + GROUP, edges[k + 2]!))) - Math.min(...level.slice(Math.max(edges[k]!, g.index - GROUP), g.index)),
    })).filter((g) => g.ms > 0);
    if (gaps.length > MAX_GAPS) gaps = [...gaps].sort((x, y) => y.ms - x.ms).slice(0, MAX_GAPS).sort((x, y) => x.index - y.index);
    let sum = 0;
    let next = 0;
    whole = marks.map(([n, t], i): ClockMark => {
      while (gaps[next] && gaps[next]!.index <= i) sum += gaps[next++]!.ms;
      return [n, t - sum];
    });
    // Only the slope within each stretch counts, so a gap measured a little wrong does not bend the drift.
    let sxy = 0;
    let sxx = 0;
    const ends = [0, ...gaps.map((g) => g.index), marks.length];
    for (let e = 1; e < ends.length; e++) {
      const xs: number[] = [];
      const ys: number[] = [];
      for (let i = ends[e - 1]!; i + GROUP <= ends[e]!; i += GROUP) {
        const least = Math.min(...late.slice(i, i + GROUP));
        xs.push(ideal[late.indexOf(least, i)]!);
        ys.push(least);
      }
      const mx = xs.reduce((n, x) => n + x, 0) / xs.length;
      const my = ys.reduce((n, y) => n + y, 0) / ys.length;
      for (const [i, x] of xs.entries()) {
        sxy += (x - mx) * (ys[i]! - my);
        sxx += (x - mx) ** 2;
      }
    }
    if (sxx) drift = sxy / sxx;
  }
  return { gaps: gaps.map(({ at, ms }) => ({ at, ms: Math.round(ms * 10) / 10 })), marks: whole };
}

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k);
      const wi = Math.sin(ang * k);
      for (let i = k; i < n; i += len) {
        const j = i + len / 2;
        const xr = re[j]! * wr - im[j]! * wi;
        const xi = re[j]! * wi + im[j]! * wr;
        re[j] = re[i]! - xr;
        im[j] = im[i]! - xi;
        re[i] = re[i]! + xr;
        im[i] = im[i]! + xi;
      }
    }
  }
}

/**
 * How many samples later the same sound appears in `b` than in `a`, or null
 * when the two do not clearly match (silence, or a muted microphone).
 */
export function findLag(a: Float32Array, b: Float32Array, maxLag: number): number | null {
  let n = 1;
  while (n < a.length + b.length) n <<= 1;
  const load = (src: Float32Array) => {
    const re = new Float64Array(n);
    let energy = 0;
    // First difference: removes hum and DC, which would otherwise give a flat, vague peak.
    for (let i = 1; i < src.length; i++) {
      re[i] = src[i]! - src[i - 1]!;
      energy += re[i]! ** 2;
    }
    const im = new Float64Array(n);
    fft(re, im);
    return { re, im, energy };
  };
  const A = load(a);
  const B = load(b);
  if (A.energy < 1e-6 || B.energy < 1e-6) return null;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // conj(A) * B, conjugated so that a forward FFT acts as the inverse.
    re[i] = A.re[i]! * B.re[i]! + A.im[i]! * B.im[i]!;
    im[i] = -(A.re[i]! * B.im[i]! - A.im[i]! * B.re[i]!);
  }
  fft(re, im);
  let best = 0;
  let bestLag = 0;
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const v = re[(lag + n) % n]! / n;
    if (v > best) {
      best = v;
      bestLag = lag;
    }
  }
  return best / Math.sqrt(A.energy * B.energy) > 0.3 ? bestLag : null;
}
