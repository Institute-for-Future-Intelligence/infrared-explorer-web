import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CurveFit, evalFit, fitCurve, fitMeanRate, fitNetChange, sampleFit } from './curveFit';

// A repeatable noise source (mulberry32), so a failing case fails the same way every run.
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// Roughly normal, unit variance.
const gauss = (r: () => number) => (r() + r() + r() + r() + r() + r() - 3) * Math.SQRT2;

const series = (n: number, duration: number, f: (t: number) => number) =>
  Array.from({ length: n }, (_, i) => {
    const t = (duration * i) / (n - 1);
    return { t, T: f(t) };
  });

const near = (actual: number, expected: number, tolerance: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual}, expected ${expected} ± ${tolerance}`);

const as = <M extends CurveFit['model']>(fit: CurveFit | null, model: M): Extract<CurveFit, { model: M }> => {
  assert.ok(fit, 'a fit');
  assert.equal(fit.model, model);
  return fit as Extract<CurveFit, { model: M }>;
};

describe('fitCurve: what cannot be fitted', () => {
  it('is null for too few points, a flat series, or one instant', () => {
    assert.equal(
      fitCurve([
        { t: 0, T: 1 },
        { t: 1, T: 2 },
        { t: 2, T: 3 },
      ]),
      null,
    );
    assert.equal(fitCurve(series(20, 100, () => 21.5)), null);
    assert.equal(fitCurve(Array.from({ length: 6 }, (_, i) => ({ t: 5, T: i }))), null);
  });

  it('skips readings that are not numbers', () => {
    const pts = series(30, 300, (t) => 20 + 0.01 * t);
    pts[4].T = NaN;
    pts[9].T = Infinity;
    const fit = as(fitCurve(pts, 'linear'), 'linear');
    assert.equal(fit.n, 28);
    near(fit.rate, 0.01, 1e-9, 'rate');
  });
});

describe('fitCurve: each law recovers its own numbers', () => {
  it('linear', () => {
    const fit = as(
      fitCurve(
        series(50, 600, (t) => 18 + 0.02 * t),
        'linear',
      ),
      'linear',
    );
    near(fit.rate, 0.02, 1e-9, 'rate');
    near(fit.start, 18, 1e-9, 'start');
    assert.ok(fit.r2 > 0.999999);
  });

  it('exponential, cooling and heating', () => {
    const cool = as(
      fitCurve(
        series(80, 600, (t) => 22 + 40 * Math.exp(-t / 120)),
        'exp',
      ),
      'exp',
    );
    near(cool.tau, 120, 0.1, 'tau');
    near(cool.tInf, 22, 0.01, 'tInf');
    assert.equal(cool.direction, 'cooling');
    assert.equal(cool.weak, false);

    const heat = as(
      fitCurve(
        series(80, 600, (t) => 60 - 35 * Math.exp(-t / 200)),
        'exp',
      ),
      'exp',
    );
    near(heat.tau, 200, 0.2, 'tau');
    near(heat.tInf, 60, 0.02, 'tInf');
    assert.equal(heat.direction, 'heating');
  });

  it('exponential from a window that starts late: t0 is the window’s first sample', () => {
    const pts = series(80, 600, (t) => 22 + 40 * Math.exp(-t / 120)).filter((p) => p.t >= 150);
    const fit = as(fitCurve(pts, 'exp'), 'exp');
    near(fit.tau, 120, 0.1, 'tau');
    near(fit.t0, pts[0].t, 1e-9, 't0');
    near(evalFit(fit, 300), 22 + 40 * Math.exp(-300 / 120), 0.01, 'value at 300 s');
  });

  it('an exponential that has settled, with noise across its asymptote', () => {
    // The readings cross T∞ again and again once the curve is flat — the case a log-linearised fit refuses.
    const r = rng(7);
    const pts = series(200, 1800, (t) => 25 + 12 * Math.exp(-t / 150) + 0.15 * gauss(r));
    const fit = as(fitCurve(pts, 'exp'), 'exp');
    near(fit.tau, 150, 8, 'tau');
    near(fit.tInf, 25, 0.05, 'tInf');
    assert.equal(fit.weak, false);
    assert.ok(fit.tauErr != null && fit.tauErr > 0 && fit.tauErr < 15, `tauErr ${fit.tauErr}`);
  });

  it('two exponentials: a fast drop and a slow recovery', () => {
    const pts = series(200, 3000, (t) => 20 + 8 * Math.exp(-t / 40) - 6 * Math.exp(-t / 700));
    const fit = as(fitCurve(pts, 'exp2'), 'exp2');
    near(fit.fast.tau, 40, 0.5, 'fast tau');
    near(fit.slow.tau, 700, 5, 'slow tau');
    near(fit.tInf, 20, 0.02, 'tInf');
    near(fit.fast.a, 8, 0.05, 'fast amplitude');
    near(fit.slow.a, -6, 0.05, 'slow amplitude');
    assert.equal(fit.weak, false);
    assert.equal(fit.slowUnresolved, false);
  });

  it('square root of time', () => {
    const fit = as(
      fitCurve(
        series(60, 900, (t) => 21 + 0.3 * Math.sqrt(t)),
        'sqrt',
      ),
      'sqrt',
    );
    near(fit.coef, 0.3, 1e-9, 'coef');
    near(fit.start, 21, 1e-9, 'start');
  });

  it('smooth trend: the ripple goes, the trend stays', () => {
    const trend = (t: number) => 20 + 0.004 * t;
    const pts = series(200, 3600, (t) => trend(t) + 0.5 * Math.sin((2 * Math.PI * t) / 145));
    const fit = as(fitCurve(pts, 'smooth'), 'smooth');
    // Away from the ends, the trend is within a tenth of the ripple's amplitude of the true line.
    for (const t of [600, 1200, 1800, 2400, 3000]) near(evalFit(fit, t), trend(t), 0.05, `trend at ${t}`);
    near(fitMeanRate(fit), 0.004, 0.0005, 'mean rate');
  });
});

describe('fitCurve: a number the window does not pin down is not reported as one', () => {
  it('marks an exponential fitted to a line with a ripple as weak', () => {
    const pts = series(200, 3500, (t) => -18 + 0.0032 * t + 0.5 * Math.sin((2 * Math.PI * t) / 145));
    const fit = as(fitCurve(pts, 'exp'), 'exp');
    assert.equal(fit.weak, true);
    // The rate it does show is the line's.
    near(fitMeanRate(fit), 0.0032, 0.0003, 'mean rate');
  });

  it('keeps a clean exponential whose τ is longer than the window', () => {
    // Little of the curve is in the window, but with clean readings that little is enough.
    const fit = as(
      fitCurve(
        series(120, 600, (t) => 22 + 30 * Math.exp(-t / 1500)),
        'exp',
      ),
      'exp',
    );
    assert.equal(fit.weak, false);
    near(fit.tau, 1500, 15, 'tau');
  });

  it('reads the slow half of a fast drop on a steady drift as a rate', () => {
    const r = rng(3);
    const pts = series(200, 3500, (t) => -6 - 12 * (1 - Math.exp(-t / 45)) + 0.003 * t + 0.05 * gauss(r));
    const fit = as(fitCurve(pts, 'exp2'), 'exp2');
    assert.equal(fit.weak, false);
    near(fit.fast.tau, 45, 4, 'fast tau');
    assert.equal(fit.slowUnresolved, true);
    near(fit.slowRate, 0.003, 0.0004, 'slow rate');
  });
});

describe('fitCurve: auto keeps the simplest law the data supports', () => {
  const pick = (pts: { t: number; T: number }[]) => {
    const fit = fitCurve(pts);
    assert.ok(fit);
    return fit.model;
  };

  it('a line, clean or noisy, is linear', () => {
    assert.equal(pick(series(100, 1200, (t) => 20 + 0.01 * t)), 'linear');
    const r = rng(11);
    assert.equal(pick(series(200, 1200, (t) => 20 + 0.01 * t + 0.2 * gauss(r))), 'linear');
  });

  it('a line with a ripple on it is linear, not an exponential of unbounded τ', () => {
    const fit = as(
      fitCurve(series(200, 3500, (t) => -18 + 0.0032 * t + 0.5 * Math.sin((2 * Math.PI * t) / 145))),
      'linear',
    );
    near(fit.rate, 0.0032, 0.0002, 'rate');
  });

  it('an exponential is exp, clean or noisy', () => {
    assert.equal(pick(series(100, 900, (t) => 22 + 40 * Math.exp(-t / 150))), 'exp');
    const r = rng(5);
    assert.equal(pick(series(200, 900, (t) => 22 + 40 * Math.exp(-t / 150) + 0.3 * gauss(r))), 'exp');
  });

  it('diffusion is sqrt', () => {
    const r = rng(9);
    assert.equal(pick(series(150, 900, (t) => 21 + 0.3 * Math.sqrt(t) + 0.05 * gauss(r))), 'sqrt');
  });

  it('a fast drop and a slow recovery is two exponentials', () => {
    const r = rng(2);
    const pts = series(200, 3000, (t) => 20 + 8 * Math.exp(-t / 40) - 6 * Math.exp(-t / 700) + 0.05 * gauss(r));
    assert.equal(pick(pts), 'exp2');
  });

  it('too few points for a law to be claimed is linear', () => {
    assert.equal(pick(series(4, 30, (t) => 22 + 40 * Math.exp(-t / 10))), 'linear');
  });

  it('a ring that drops in the first minute then climbs for an hour under a ripple (the recording that asked for this)', () => {
    const r = rng(21);
    const pts = series(200, 3500, (t) => {
      const ripple = 0.5 * Math.sin((2 * Math.PI * t) / 145);
      return -2.3 - 17 * (1 - Math.exp(-t / 30)) + 0.0033 * t + ripple + 0.05 * gauss(r);
    });
    const fit = as(fitCurve(pts), 'exp2');
    near(fit.fast.tau, 30, 12, 'fast tau');
    assert.equal(fit.slowUnresolved, true);
    near(fit.slowRate, 0.0033, 0.0006, 'slow rate');
    assert.ok(fit.r2 > 0.9, `r2 ${fit.r2}`);
  });
});

describe('evalFit / sampleFit / net change', () => {
  it('samples the curve across a window, ends included', () => {
    const fit = as(
      fitCurve(
        series(50, 600, (t) => 18 + 0.02 * t),
        'linear',
      ),
      'linear',
    );
    const pts = sampleFit(fit, 100, 200, 5);
    assert.deepEqual(
      pts.map((p) => p.t),
      [100, 125, 150, 175, 200],
    );
    near(pts[0].T, 20, 1e-9, 'first');
    near(pts[4].T, 22, 1e-9, 'last');
    near(fitNetChange(fit), 12, 1e-9, 'net change');
    near(fitMeanRate(fit), 0.02, 1e-12, 'mean rate');
  });

  it('holds the smooth trend flat outside its window', () => {
    const fit = as(
      fitCurve(
        series(40, 400, (t) => 20 + 0.01 * t),
        'smooth',
      ),
      'smooth',
    );
    assert.equal(evalFit(fit, -50), fit.values[0]);
    assert.equal(evalFit(fit, 900), fit.values[fit.values.length - 1]);
  });

  it('fits six series of 200 samples in auto quickly enough to follow a drag', () => {
    const r = rng(1);
    const all = Array.from({ length: 6 }, (_, j) =>
      series(200, 3500, (t) => 20 + (j + 1) * Math.exp(-t / (60 * (j + 1))) + 0.001 * t + 0.1 * gauss(r)),
    );
    const started = performance.now();
    for (const pts of all) assert.ok(fitCurve(pts));
    const ms = performance.now() - started;
    assert.ok(ms < 400, `auto fit of six series took ${ms.toFixed(0)} ms`);
  });
});
