// Diario de noticias (Fase 3): ¿el tono de las noticias anticipa el precio?
// No existe un historial gratuito y confiable de noticias por empresa (con fecha y
// hora) que cubra muchos años, así que se mide HACIA ADELANTE: cada día se guarda el
// tono de las noticias de cada empresa y, 5 días hábiles después, qué hizo la acción
// comparada con el S&P 500.
import { load, save } from './store.js';
import { isoDate, mulberry32 } from './data.js';
import { spearman, mean } from './metrics.js';

export const MIN_OBS = 200;
export const MIN_DAYS = 20;

export class NewsJournal {
  constructor(mode) {
    this.key = 'newsj:' + mode;
    this.list = load(this.key, []);
  }

  persist() {
    this.list = this.list.slice(0, 4000);
    save(this.key, this.list);
  }

  // Una foto por empresa y por día (la primera del día: así no se mira el futuro).
  record(sym, ni, price, date = isoDate()) {
    if (!(price > 0) || !ni || !ni.count) return false;
    if (this.list.some((e) => e.sym === sym && e.date === date)) return false;
    this.list.unshift({ sym, date, t: Date.now(), score: +ni.score.toFixed(4), count: ni.count, price });
    this.persist();
    return true;
  }

  // histOf(sym) => barras diarias [{ time, close }]
  evaluate(histOf) {
    const spy = histOf('SPY');
    const idx = (bars, date) => {
      for (let i = bars.length - 1; i >= 0; i--) if (bars[i].time <= date) return i;
      return -1;
    };
    let changed = false;
    for (const e of this.list) {
      if (e.r5 != null) continue;
      const bars = histOf(e.sym);
      if (!bars || !bars.length) continue;
      const i0 = idx(bars, e.date);
      if (i0 < 0 || i0 + 5 >= bars.length) continue;
      e.r5 = bars[i0 + 5].close / e.price - 1;
      if (spy && spy.length) {
        const j0 = idx(spy, e.date);
        if (j0 >= 0 && j0 + 5 < spy.length) e.x5 = e.r5 - (spy[j0 + 5].close / spy[j0].close - 1);
      }
      changed = true;
    }
    if (changed) this.persist();
  }

  stats() {
    const rows = this.list.filter((e) => Number.isFinite(e.x5));
    const days = [...new Set(rows.map((e) => e.date))];
    const out = { n: rows.length, days: days.length, pending: this.list.filter((e) => e.r5 == null).length, enough: rows.length >= MIN_OBS && days.length >= MIN_DAYS };
    if (rows.length < 10) return out;
    out.ic = spearman(rows.map((e) => e.score), rows.map((e) => e.x5));
    const grp = (f) => {
      const g = rows.filter(f);
      return { n: g.length, mean: g.length ? mean(g.map((e) => e.x5)) : NaN };
    };
    out.pos = grp((e) => e.score > 0.15);
    out.neg = grp((e) => e.score < -0.15);
    out.neu = grp((e) => e.score >= -0.15 && e.score <= 0.15);
    // Margen de error: se remuestrean DÍAS completos (las empresas se mueven juntas).
    if (days.length >= 5) {
      const byDay = days.map((d) => rows.filter((e) => e.date === d));
      const rng = mulberry32(31);
      const B = 400;
      const ics = [];
      for (let b = 0; b < B; b++) {
        const xs = [];
        const ys = [];
        for (let k = 0; k < byDay.length; k++) {
          for (const e of byDay[Math.floor(rng() * byDay.length)]) {
            xs.push(e.score);
            ys.push(e.x5);
          }
        }
        const v = spearman(xs, ys);
        if (Number.isFinite(v)) ics.push(v);
      }
      ics.sort((a, b) => a - b);
      if (ics.length > 20) {
        out.lo = ics[Math.floor(0.025 * ics.length)];
        out.hi = ics[Math.floor(0.975 * ics.length)];
      }
    }
    return out;
  }
}
