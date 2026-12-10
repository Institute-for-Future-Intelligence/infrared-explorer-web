/**
 * Curve fitting for the T(t) chart's fit tool — turning a temperature curve over a time window into numbers.
 *
 * A temperature curve is not always Newton's law of cooling. That law holds for a small body of one
 * temperature in steady surroundings; heat spreading through a surface, a body with a skin and a core, a
 * heater at constant power or a difference of two curves (ΔT) each has its own shape. So the tool offers
 * several models, and says which one a curve follows:
 *
 *   linear   T = T₀ + r·x                         a steady rate (constant power, or too short a window to bend)
 *   exp      T = T∞ + A·e^(−x/τ)                  Newton's law: one time constant toward an asymptote
 *   exp2     T = T∞ + A₁·e^(−x/τ₁) + A₂·e^(−x/τ₂) a fast and a slow process (a quick drop, a slow recovery)
 *   sqrt     T = T₀ + c·√x                        diffusion from a surface that started changing at the window's start
 *   smooth   no law at all: the trend under the noise, and its rates
 *
 * with x = t − t0 the time since the window's first sample. `auto` fits linear / exp / sqrt / exp2 and keeps
 * the simplest one the data supports (pickAuto).
 *
 * Method. Every law above is LINEAR in its offsets and amplitudes once its rate constants are fixed, so the
 * constants alone are searched (a log grid, then refined) and the rest is solved exactly by least squares at
 * each step — "variable projection". The residual is always measured in temperature, never in log space, and
 * nothing requires the readings to stay on one side of the asymptote: a curve that has settled, with noise
 * or a ripple riding on it, crosses T∞ over and over and is still fitted.
 *
 * Honesty. A fit always returns numbers; whether they mean anything is another matter. Each time constant
 * carries a standard error (from the fit's covariance, widened for residuals that are correlated from one
 * sample to the next — a ripple is not white noise), and a τ the window does not pin down marks the fit
 * `weak`: the chart then reports the rate it can see, not a time constant and an asymptote it cannot.
 *
 * Pure and dependency-free. Inputs are in the chart's display unit and seconds, so τ is in seconds, rates
 * in degrees per second and asymptotes in whatever unit the chart shows.
 */

export type FitModel = 'linear' | 'exp' | 'exp2' | 'sqrt' | 'smooth';
export type FitChoice = 'auto' | FitModel;

/** The choices in menu order, with the names the chart writes. */
export const FIT_CHOICES: { value: FitChoice; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'The simplest of the laws below that each curve supports' },
  { value: 'linear', label: 'Linear', hint: 'A steady rate' },
  { value: 'exp', label: 'Exponential', hint: 'Newton’s law of cooling: one time constant' },
  { value: 'exp2', label: 'Two exponentials', hint: 'A fast and a slow process' },
  { value: 'sqrt', label: 'Square root of time', hint: 'Diffusion that began at the window’s start' },
  { value: 'smooth', label: 'Smooth trend', hint: 'No law: the trend under the noise, and its rates' },
];

interface FitBase {
  t0: number; // the window's first sample time (s): x = t − t0
  t1: number; // the window's last sample time (s)
  n: number; // finite points used
  r2: number; // coefficient of determination, clamped [0,1]
  rmse: number; // root-mean-square residual (display unit)
}

export interface LinearFit extends FitBase {
  model: 'linear';
  start: number; // the line's value at t0
  rate: number; // degrees per second
}

/** One decaying term A·e^(−k·x): its amplitude at t0, rate constant, time constant and that one's standard error. */
export interface ExpTerm {
  a: number;
  k: number;
  tau: number;
  tauErr: number | null; // null when the covariance could not be had
}

export interface ExpFit extends FitBase, ExpTerm {
  model: 'exp';
  tInf: number;
  direction: 'cooling' | 'heating'; // falling toward T∞, or rising toward it
  // The window does not pin τ down (its error is a third of it or more, or the search ran to its slow limit):
  // what the fit shows is a rate, not a time constant.
  weak: boolean;
}

export interface Exp2Fit extends FitBase {
  model: 'exp2';
  tInf: number;
  fast: ExpTerm;
  slow: ExpTerm;
  // The slow term's τ is not pinned down — it is a drift across the window, to be read as a rate
  // (slowRate, degrees per second, its mean over the window) and T∞ means nothing.
  slowUnresolved: boolean;
  slowRate: number;
  // The fast term's τ is not pinned down either: there are not two exponentials here.
  weak: boolean;
}

export interface SqrtFit extends FitBase {
  model: 'sqrt';
  start: number; // the value at t0
  coef: number; // degrees per √second
}

export interface SmoothFit extends FitBase {
  model: 'smooth';
  ts: number[]; // sample times (s)
  values: number[]; // the trend at each
}

export type CurveFit = LinearFit | ExpFit | Exp2Fit | SqrtFit | SmoothFit;

/** Minimum points for any fit… */
export const MIN_FIT_POINTS = 4;
// …and for two exponentials: five parameters, and something left over to judge them by.
const MIN_EXP2_POINTS = 7;
/** The fewest points in a window the choice can be fitted to — what "too few points" is measured against. */
export const minFitPoints = (choice: FitChoice): number => (choice === 'exp2' ? MIN_EXP2_POINTS : MIN_FIT_POINTS);

// A τ whose standard error is more than this share of it is not determined by the window.
const TAU_REL_ERR_MAX = 1 / 3;
// The slowest time constant searched, in window lengths: past it an exponential is a straight line.
const TAU_MAX_WINDOWS = 20;
// The share of a window's points each point of the smooth trend is drawn from.
const SMOOTH_SPAN = 0.25;

// ---------------------------------------------------------------------------------------------------------
// Linear algebra, small and dense: the systems here are 2×2 to 5×5.

/** Invert a square matrix by Gauss–Jordan elimination with partial pivoting; null when it is singular. */
const invert = (m: number[][]): number[][] | null => {
  const p = m.length;
  const a = m.map((row, i) => [...row, ...Array.from({ length: p }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < p; c++) {
    let pivot = c;
    for (let r = c + 1; r < p; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r;
    if (Math.abs(a[pivot][c]) < 1e-13) return null;
    [a[c], a[pivot]] = [a[pivot], a[c]];
    const d = a[c][c];
    for (let j = c; j < 2 * p; j++) a[c][j] /= d;
    for (let r = 0; r < p; r++) {
      if (r === c) continue;
      const f = a[r][c];
      if (f === 0) continue;
      for (let j = c; j < 2 * p; j++) a[r][j] -= f * a[c][j];
    }
  }
  return a.map((row) => row.slice(p));
};

/**
 * Least squares of `ys` on the columns `cols` (each as long as ys): the coefficients and the residual sum of
 * squares, or null when the columns are not independent. Each column is scaled to unit length first, so a
 * column of tiny numbers (an exponential that has died away) is judged by its shape, not its size.
 */
const leastSquares = (cols: number[][], ys: number[]): { beta: number[]; ssr: number } | null => {
  const p = cols.length;
  const n = ys.length;
  const scale = cols.map((c) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += c[i] * c[i];
    return Math.sqrt(s);
  });
  if (scale.some((s) => !(s > 1e-300))) return null;
  const gram: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const rhs: number[] = new Array(p).fill(0);
  for (let a = 0; a < p; a++) {
    for (let b = a; b < p; b++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += cols[a][i] * cols[b][i];
      gram[a][b] = gram[b][a] = s / (scale[a] * scale[b]);
    }
    let s = 0;
    for (let i = 0; i < n; i++) s += cols[a][i] * ys[i];
    rhs[a] = s / scale[a];
  }
  const inv = invert(gram);
  if (!inv) return null;
  const beta = inv.map((row, a) => row.reduce((s, v, b) => s + v * rhs[b], 0) / scale[a]);
  let ssr = 0;
  for (let i = 0; i < n; i++) {
    let fit = 0;
    for (let a = 0; a < p; a++) fit += beta[a] * cols[a][i];
    ssr += (ys[i] - fit) ** 2;
  }
  return Number.isFinite(ssr) && beta.every(Number.isFinite) ? { beta, ssr } : null;
};

// ---------------------------------------------------------------------------------------------------------
// The window's points, prepared once for every model.

interface Series {
  t0: number;
  xs: number[]; // seconds since t0, ascending
  ys: number[];
  n: number;
  width: number; // the window's length in seconds (xs[n − 1])
  dt: number; // the median spacing of the samples
  sst: number; // total sum of squares about the mean
  span: number; // max − min
}

const prepare = (pts: { t: number; T: number }[]): Series | null => {
  const clean = pts.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.T)).sort((p, q) => p.t - q.t);
  const n = clean.length;
  if (n < MIN_FIT_POINTS) return null;
  const t0 = clean[0].t;
  const xs = clean.map((p) => p.t - t0);
  const ys = clean.map((p) => p.T);
  const width = xs[n - 1];
  if (!(width > 0)) return null;
  let min = Infinity;
  let max = -Infinity;
  let mean = 0;
  for (const y of ys) {
    if (y < min) min = y;
    if (y > max) max = y;
    mean += y;
  }
  mean /= n;
  const span = max - min;
  if (span < 1e-9) return null; // flat within the window: nothing to fit
  let sst = 0;
  for (const y of ys) sst += (y - mean) ** 2;
  const gaps = xs
    .slice(1)
    .map((x, i) => x - xs[i])
    .filter((g) => g > 0)
    .sort((a, b) => a - b);
  const dt = gaps.length ? gaps[gaps.length >> 1] : width / (n - 1);
  return { t0, xs, ys, n, width, dt, sst, span };
};

const base = (s: Series, ssr: number): FitBase => ({
  t0: s.t0,
  t1: s.t0 + s.width,
  n: s.n,
  r2: s.sst > 1e-12 ? Math.min(1, Math.max(0, 1 - ssr / s.sst)) : 1,
  rmse: Math.sqrt(ssr / s.n),
});

/**
 * How much wider the errors are than independent residuals would make them: (1 + ρ)/(1 − ρ) for the lag-1
 * autocorrelation ρ of the residuals. A fit through a ripple leaves residuals that follow one another for
 * many samples, so its n points are worth far fewer; white noise leaves this at 1.
 */
const errorInflation = (residuals: number[]): number => {
  let num = 0;
  let den = 0;
  for (let i = 0; i < residuals.length; i++) {
    den += residuals[i] * residuals[i];
    if (i > 0) num += residuals[i] * residuals[i - 1];
  }
  if (!(den > 1e-24)) return 1;
  const rho = Math.min(0.98, Math.max(0, num / den));
  return (1 + rho) / (1 - rho);
};

// ---------------------------------------------------------------------------------------------------------
// The laws.

const ones = (n: number): number[] => new Array(n).fill(1);

const fitLinear = (s: Series): { fit: LinearFit; ssr: number } | null => {
  const ls = leastSquares([ones(s.n), s.xs], s.ys);
  if (!ls) return null;
  return { fit: { model: 'linear', ...base(s, ls.ssr), start: ls.beta[0], rate: ls.beta[1] }, ssr: ls.ssr };
};

const fitSqrt = (s: Series): { fit: SqrtFit; ssr: number } | null => {
  const ls = leastSquares([ones(s.n), s.xs.map(Math.sqrt)], s.ys);
  if (!ls) return null;
  return { fit: { model: 'sqrt', ...base(s, ls.ssr), start: ls.beta[0], coef: ls.beta[1] }, ssr: ls.ssr };
};

// The rate constants searched: from an exponential so slow it is a line across the window, to one that is
// over within a sample spacing (anything faster is one point's worth of evidence).
const rateBounds = (s: Series): [number, number] => [1 / (TAU_MAX_WINDOWS * s.width), 1 / s.dt];

const logGrid = (lo: number, hi: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => Math.exp(Math.log(lo) + ((Math.log(hi) - Math.log(lo)) * i) / (count - 1)));

/**
 * The standard error of each rate constant of a sum of exponentials at its solution, from the covariance
 * σ²·(JᵀJ)⁻¹ of the full model (offset, amplitudes and rate constants together), widened by the residuals'
 * autocorrelation. Null per term when it cannot be had (too few points, a singular Jacobian).
 */
const rateErrors = (s: Series, tInf: number, terms: { a: number; k: number }[]): (number | null)[] => {
  const m = terms.length;
  const p = 1 + 2 * m;
  const none = terms.map(() => null);
  if (s.n <= p) return none;
  const cols: number[][] = [ones(s.n)];
  for (const term of terms) cols.push(s.xs.map((x) => Math.exp(-term.k * x)));
  for (const term of terms) cols.push(s.xs.map((x) => -term.a * x * Math.exp(-term.k * x)));
  const residuals = s.ys.map((y, i) => {
    let fit = tInf;
    for (let j = 0; j < m; j++) fit += terms[j].a * cols[1 + j][i];
    return y - fit;
  });
  const ssr = residuals.reduce((sum, r) => sum + r * r, 0);
  // Scale the columns before inverting: the rate-constant columns are in degree-seconds, the others in
  // degrees, and a raw JᵀJ of the two is needlessly ill-conditioned.
  const scale = cols.map((c) => Math.sqrt(c.reduce((sum, v) => sum + v * v, 0)));
  if (scale.some((v) => !(v > 1e-300))) return none;
  const jtj = cols.map((ca, a) =>
    cols.map((cb, b) => {
      let sum = 0;
      for (let i = 0; i < s.n; i++) sum += ca[i] * cb[i];
      return sum / (scale[a] * scale[b]);
    }),
  );
  const inv = invert(jtj);
  if (!inv) return none;
  const sigma2 = (ssr / (s.n - p)) * errorInflation(residuals);
  return terms.map((_, j) => {
    const idx = 1 + m + j;
    const variance = (sigma2 * inv[idx][idx]) / (scale[idx] * scale[idx]);
    return variance >= 0 && Number.isFinite(variance) ? Math.sqrt(variance) : null;
  });
};

const term = (a: number, k: number, kErr: number | null): ExpTerm => ({
  a,
  k,
  tau: 1 / k,
  // τ = 1/k, so its error is the rate constant's over k².
  tauErr: kErr == null ? null : kErr / (k * k),
});

const resolved = (t: ExpTerm, kMin: number): boolean =>
  t.k > kMin * 1.02 && t.tauErr != null && t.tauErr / t.tau <= TAU_REL_ERR_MAX;

const fitExp = (s: Series): { fit: ExpFit; ssr: number } | null => {
  const [kMin, kMax] = rateBounds(s);
  if (!(kMax > kMin)) return null;
  const one = ones(s.n);
  const at = (k: number) => leastSquares([one, s.xs.map((x) => Math.exp(-k * x))], s.ys);
  const cost = (k: number) => at(k)?.ssr ?? Infinity;

  const grid = logGrid(kMin, kMax, 48);
  let best = 0;
  let bestCost = Infinity;
  grid.forEach((k, i) => {
    const c = cost(k);
    if (c < bestCost) {
      bestCost = c;
      best = i;
    }
  });
  if (!Number.isFinite(bestCost)) return null;

  // Golden-section refinement in log k between the best grid point's neighbours.
  let lo = Math.log(grid[Math.max(0, best - 1)]);
  let hi = Math.log(grid[Math.min(grid.length - 1, best + 1)]);
  const gr = (Math.sqrt(5) - 1) / 2;
  let c = hi - gr * (hi - lo);
  let d = lo + gr * (hi - lo);
  let fc = cost(Math.exp(c));
  let fd = cost(Math.exp(d));
  for (let it = 0; it < 60 && hi - lo > 1e-7; it++) {
    if (fc < fd) {
      hi = d;
      d = c;
      fd = fc;
      c = hi - gr * (hi - lo);
      fc = cost(Math.exp(c));
    } else {
      lo = c;
      c = d;
      fc = fd;
      d = lo + gr * (hi - lo);
      fd = cost(Math.exp(d));
    }
  }
  let k = Math.exp((lo + hi) / 2);
  let ls = at(k);
  if (!ls || ls.ssr > bestCost) {
    k = grid[best];
    ls = at(k);
  }
  if (!ls) return null;
  const [tInf, a] = ls.beta;
  const [kErr] = rateErrors(s, tInf, [{ a, k }]);
  const t = term(a, k, kErr);
  return {
    fit: {
      model: 'exp',
      ...base(s, ls.ssr),
      ...t,
      tInf,
      direction: a >= 0 ? 'cooling' : 'heating',
      weak: !resolved(t, kMin),
    },
    ssr: ls.ssr,
  };
};

const fitExp2 = (s: Series): { fit: Exp2Fit; ssr: number } | null => {
  if (s.n < MIN_EXP2_POINTS) return null;
  const [kMin, kMax] = rateBounds(s);
  if (!(kMax > kMin)) return null;
  const { xs, n } = s;
  const column = (k: number) => xs.map((x) => Math.exp(-k * x));
  // The two rate constants must stay apart, or their columns are one column twice.
  const MIN_RATIO = Math.log(1.5);

  // The search's cost — the residual left by the best offset and amplitudes for a pair of rate constants —
  // is asked for hundreds of times a fit, and the fit is redone on every move of a drag: so it is worked
  // from sums, with the offset eliminated by centring (a 2×2 system in closed form), not through the
  // general solver. The answer's own coefficients come from that solver, below.
  const yMean = s.ys.reduce((sum, y) => sum + y, 0) / n;
  const yc = s.ys.map((y) => y - yMean);
  const residual = (m1: number, m2: number, s11: number, s12: number, s22: number, s1y: number, s2y: number) => {
    // Centred sums: Σ(e − ē)² and the like.
    const c11 = s11 - n * m1 * m1;
    const c22 = s22 - n * m2 * m2;
    const c12 = s12 - n * m1 * m2;
    const det = c11 * c22 - c12 * c12;
    if (!(det > 1e-10 * c11 * c22)) return Infinity;
    const a1 = (c22 * s1y - c12 * s2y) / det;
    const a2 = (c11 * s2y - c12 * s1y) / det;
    return Math.max(0, s.sst - a1 * s1y - a2 * s2y);
  };
  const cost = (l1: number, l2: number) => {
    const k1 = Math.exp(l1);
    const k2 = Math.exp(l2);
    let m1 = 0;
    let m2 = 0;
    let s11 = 0;
    let s12 = 0;
    let s22 = 0;
    let s1y = 0;
    let s2y = 0;
    for (let i = 0; i < n; i++) {
      const e1 = Math.exp(-k1 * xs[i]);
      const e2 = Math.exp(-k2 * xs[i]);
      m1 += e1;
      m2 += e2;
      s11 += e1 * e1;
      s12 += e1 * e2;
      s22 += e2 * e2;
      s1y += e1 * yc[i];
      s2y += e2 * yc[i];
    }
    return residual(m1 / n, m2 / n, s11, s12, s22, s1y, s2y);
  };

  // Coarse search over every pair of a log grid (fast index above slow index, two steps apart or more)…
  const grid = logGrid(kMin, kMax, 28);
  const cols = grid.map(column);
  const colMean = cols.map((c) => c.reduce((sum, v) => sum + v, 0) / n);
  const colSq = cols.map((c) => c.reduce((sum, v) => sum + v * v, 0));
  const colY = cols.map((c) => c.reduce((sum, v, i) => sum + v * yc[i], 0));
  let bestCost = Infinity;
  let b1 = -1;
  let b2 = -1;
  for (let i = 2; i < grid.length; i++) {
    for (let j = 0; j <= i - 2; j++) {
      let cross = 0;
      for (let q = 0; q < n; q++) cross += cols[i][q] * cols[j][q];
      const c = residual(colMean[i], colMean[j], colSq[i], cross, colSq[j], colY[i], colY[j]);
      if (c < bestCost) {
        bestCost = c;
        b1 = i;
        b2 = j;
      }
    }
  }
  if (b1 < 0 || !Number.isFinite(bestCost)) return null;

  // …then a pattern search in (log k₁, log k₂) from the best pair, halving the step when no move helps.
  const lMin = Math.log(kMin);
  const lMax = Math.log(kMax);
  let l1 = Math.log(grid[b1]);
  let l2 = Math.log(grid[b2]);
  let step = (lMax - lMin) / (grid.length - 1) / 2;
  const moves: [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
  ];
  for (let it = 0; it < 200 && step > 1e-3; it++) {
    let moved = false;
    for (const [d1, d2] of moves) {
      const n1 = Math.min(lMax, Math.max(lMin, l1 + d1 * step));
      const n2 = Math.min(lMax, Math.max(lMin, l2 + d2 * step));
      if (n1 - n2 < MIN_RATIO) continue;
      const c = cost(n1, n2);
      if (c < bestCost) {
        bestCost = c;
        l1 = n1;
        l2 = n2;
        moved = true;
      }
    }
    if (!moved) step /= 2;
  }

  const k1 = Math.exp(l1);
  const k2 = Math.exp(l2);
  const ls = leastSquares([ones(n), column(k1), column(k2)], s.ys);
  if (!ls) return null;
  const [tInf, a1, a2] = ls.beta;
  const [e1, e2] = rateErrors(s, tInf, [
    { a: a1, k: k1 },
    { a: a2, k: k2 },
  ]);
  const fast = term(a1, k1, e1);
  const slow = term(a2, k2, e2);
  return {
    fit: {
      model: 'exp2',
      ...base(s, ls.ssr),
      tInf,
      fast,
      slow,
      slowUnresolved: !resolved(slow, kMin),
      slowRate: (a2 * (Math.exp(-k2 * s.width) - 1)) / s.width,
      weak: !resolved(fast, kMin),
    },
    ssr: ls.ssr,
  };
};

/**
 * The trend with no law assumed: at each sample, a straight line fitted to its nearest quarter of the
 * window's points, nearer ones weighing more (LOESS, tricube weights), read at that sample. Wide enough to
 * average a ripple away; a sudden change is spread over the same width, so the trend says where a curve is
 * heading and by how much, not how fast it jumped.
 */
const fitSmooth = (s: Series): { fit: SmoothFit; ssr: number } => {
  const { xs, ys, n } = s;
  const q = Math.min(n, Math.max(5, Math.ceil(SMOOTH_SPAN * n)));
  // The q samples nearest a sample are a run of the (time-ordered) series: [lo, lo + q), slid forward as
  // the sample moves on.
  let lo = 0;
  const values = xs.map((x0, at) => {
    while (lo + q < n && xs[lo + q] - x0 < x0 - xs[lo]) lo++;
    const reach = Math.max(x0 - xs[lo], xs[lo + q - 1] - x0) || s.width;
    let sw = 0;
    let swx = 0;
    let swy = 0;
    let swxx = 0;
    let swxy = 0;
    for (let i = lo; i < lo + q; i++) {
      const u = Math.abs(xs[i] - x0) / reach;
      if (u >= 1) continue;
      const v = 1 - u * u * u;
      const w = v * v * v;
      const dx = xs[i] - x0;
      sw += w;
      swx += w * dx;
      swy += w * ys[i];
      swxx += w * dx * dx;
      swxy += w * dx * ys[i];
    }
    if (!(sw > 0)) return ys[at];
    const det = sw * swxx - swx * swx;
    // The local line's value at x0 is its intercept; with no spread in time it is the weighted mean.
    return det > 1e-12 * sw * swxx ? (swxx * swy - swx * swxy) / det : swy / sw;
  });
  let ssr = 0;
  for (let i = 0; i < n; i++) ssr += (ys[i] - values[i]) ** 2;
  return { fit: { model: 'smooth', ...base(s, ssr), ts: xs.map((x) => s.t0 + x), values }, ssr };
};

// ---------------------------------------------------------------------------------------------------------
// Auto: the simplest law the data supports.

// The laws Auto weighs, simplest claim first.
const SIMPLEST_FIRST: FitModel[] = ['linear', 'sqrt', 'exp', 'exp2'];
// Parameters counted against a law: its own, plus the noise variance.
const PARAMS: Record<Exclude<FitModel, 'smooth'>, number> = { linear: 3, sqrt: 3, exp: 4, exp2: 6 };

/**
 * Pick among the laws by AICc — goodness of fit against the number of parameters — counting the points for
 * what they are worth: residuals that follow one another (a ripple, a slow wobble the law doesn't describe)
 * make n samples worth n/inflation independent ones, and without that correction the richest law always
 * wins on a long recording. With few effective points a richer law must cut the residual by a wide margin
 * (about a third for an exponential over a line, a half for a second exponential); with many, by little.
 * A law whose own numbers are not pinned down (`weak`) is passed over, and of the laws within two points
 * of the best — as well supported as it, by the usual reading of AIC — the simplest is kept: a line before
 * √t, √t before an exponential, one exponential before two.
 */
const pickAuto = (s: Series): CurveFit | null => {
  type Candidate = { fit: LinearFit | SqrtFit | ExpFit | Exp2Fit; ssr: number };
  const fitted: (Candidate | null)[] = [fitLinear(s), fitSqrt(s), fitExp(s), fitExp2(s)];
  const candidates = fitted.filter((c): c is Candidate => c !== null);
  if (candidates.length === 0) return null;

  const richest = candidates.reduce((p, c) => (c.ssr < p.ssr ? c : p));
  const residuals = s.ys.map((y, i) => y - evalFit(richest.fit, s.t0 + s.xs[i]));
  const nEff = Math.min(s.n, Math.max(s.n / errorInflation(residuals), 15));
  // Below this the residual is the readings' own rounding: two laws that both reach it fit equally well.
  const floor = s.n * (1e-4 * s.span) ** 2;
  const aicc = (ssr: number, p: number) =>
    nEff - p - 1 > 0
      ? nEff * Math.log(Math.max(ssr, floor) / s.n) + 2 * p + (2 * p * (p + 1)) / (nEff - p - 1)
      : Infinity;

  const order = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
  const ranked = candidates
    .map((c) => ({ ...c, score: aicc(c.ssr, PARAMS[c.fit.model]) }))
    .sort((a, b) => order(a.score, b.score) || PARAMS[a.fit.model] - PARAMS[b.fit.model] || a.ssr - b.ssr);
  // Too few points to weigh any law against another: a rate is all that can be claimed.
  if (ranked[0].score === Infinity) return (candidates.find((c) => c.fit.model === 'linear') ?? ranked[0]).fit;
  const sound = ranked.filter((c) => !('weak' in c.fit && c.fit.weak));
  if (sound.length === 0) return ranked[0].fit;
  const simplicity = (c: Candidate) => SIMPLEST_FIRST.indexOf(c.fit.model);
  return sound.filter((c) => c.score - sound[0].score <= 2).sort((a, b) => simplicity(a) - simplicity(b))[0].fit;
};

// ---------------------------------------------------------------------------------------------------------
// The public surface.

/**
 * Fit (time-seconds, temperature) points with the chosen model, or with the best-supported one for `auto`.
 * Null when there are fewer than MIN_FIT_POINTS finite points, they share one instant, the readings are
 * flat, or the model cannot be fitted to so few points.
 */
export const fitCurve = (pts: { t: number; T: number }[], choice: FitChoice = 'auto'): CurveFit | null => {
  const s = prepare(pts);
  if (!s) return null;
  switch (choice) {
    case 'auto':
      return pickAuto(s);
    case 'linear':
      return fitLinear(s)?.fit ?? null;
    case 'exp':
      return fitExp(s)?.fit ?? null;
    case 'exp2':
      return fitExp2(s)?.fit ?? null;
    case 'sqrt':
      return fitSqrt(s)?.fit ?? null;
    case 'smooth':
      return fitSmooth(s).fit;
  }
};

/** The fitted curve's value at time `t` (seconds). The smooth trend is held flat outside its window. */
export const evalFit = (fit: CurveFit, t: number): number => {
  const x = t - fit.t0;
  switch (fit.model) {
    case 'linear':
      return fit.start + fit.rate * x;
    case 'exp':
      return fit.tInf + fit.a * Math.exp(-fit.k * x);
    case 'exp2':
      return fit.tInf + fit.fast.a * Math.exp(-fit.fast.k * x) + fit.slow.a * Math.exp(-fit.slow.k * x);
    case 'sqrt':
      return fit.start + fit.coef * Math.sqrt(Math.max(0, x));
    case 'smooth': {
      const { ts, values } = fit;
      if (t <= ts[0]) return values[0];
      const last = ts.length - 1;
      if (t >= ts[last]) return values[last];
      let hi = 1;
      while (ts[hi] < t) hi++;
      const gap = ts[hi] - ts[hi - 1];
      return gap > 0 ? values[hi - 1] + ((values[hi] - values[hi - 1]) * (t - ts[hi - 1])) / gap : values[hi];
    }
  }
};

/** The fitted curve's mean rate of change across its window (degrees per second), and its net change. */
export const fitNetChange = (fit: CurveFit): number => evalFit(fit, fit.t1) - evalFit(fit, fit.t0);
export const fitMeanRate = (fit: CurveFit): number => (fit.t1 > fit.t0 ? fitNetChange(fit) / (fit.t1 - fit.t0) : 0);

/** Sample the fitted curve at `n` evenly-spaced times across [tStart, tEnd] — the points of the overlay curve. */
export const sampleFit = (fit: CurveFit, tStart: number, tEnd: number, n = 256): { t: number; T: number }[] => {
  const out: { t: number; T: number }[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? tStart : tStart + ((tEnd - tStart) * i) / (n - 1);
    out[i] = { t, T: evalFit(fit, t) };
  }
  return out;
};
