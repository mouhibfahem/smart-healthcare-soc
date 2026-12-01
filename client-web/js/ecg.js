/**
 * Tracé ECG en balayage, sur papier millimétré normalisé (25 mm/s, 10 mm/mV).
 * La forme d'onde PQRST est reconstituée à partir de la fréquence cardiaque reçue
 * en temps réel ; elle illustre le rythme, ce n'est pas un signal ECG brut.
 */
const traces = new Set();
let rafId = null;

const css = nom => getComputedStyle(document.documentElement).getPropertyValue(nom).trim();
const gauss = (x, mu, sigma) => Math.exp(-(((x - mu) / sigma) ** 2));

function battement(s, rr) {
  const k = Math.min(1, rr / 0.75); // les ondes se resserrent quand le rythme s'accélère
  return 0.12 * gauss(s, 0.10 * k, 0.025 * k)
    - 0.08 * gauss(s, 0.19 * k, 0.008)
    + 1.00 * gauss(s, 0.21 * k, 0.010)
    - 0.22 * gauss(s, 0.235 * k, 0.010)
    + 0.28 * gauss(s, 0.40 * k, 0.045 * k);
}

export class TraceEcg {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ bpm: () => number, mmPx?: number, grille?: boolean, couleur?: string }} options
   */
  constructor(canvas, { bpm, mmPx = 3.2, grille = true, couleur = null } = {}) {
    Object.assign(this, { canvas, lireBpm: bpm, mmPx, grille, couleurFixe: couleur });
    this.ctx = canvas.getContext('2d');
    this.t = 0;
    this.prochainBattement = 0.2;
    this.dernierBattement = -10;
    this.x = 0;
    this.yPrec = null;
    this.redimensionner(true);
    // la mise en page peut changer après la création (passage en fiches sur téléphone, rotation)
    this.observateur = new ResizeObserver(() => this.redimensionner());
    this.observateur.observe(canvas);
    traces.add(this);
    if (!rafId) rafId = requestAnimationFrame(boucle);
  }

  redimensionner(force = false) {
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth || 300, h = this.canvas.clientHeight || 100;
    if (!force && w === this.w && h === this.h && dpr === this.dpr) return;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.w = w; this.h = h; this.dpr = dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.fond = this.dessinerPapier();
    this.ctx.drawImage(this.fond, 0, 0, w, h);
    this.x = 0;
    this.yPrec = null;
  }

  dessinerPapier() {
    const c = document.createElement('canvas');
    c.width = this.canvas.width; c.height = this.canvas.height;
    const g = c.getContext('2d');
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (!this.grille) return c;
    g.fillStyle = css('--ecg-paper');
    g.fillRect(0, 0, this.w, this.h);
    const ligne = (pas, couleur, epaisseur) => {
      g.strokeStyle = couleur; g.lineWidth = epaisseur;
      g.beginPath();
      for (let x = 0.5; x < this.w; x += pas) { g.moveTo(x, 0); g.lineTo(x, this.h); }
      for (let y = this.h / 2 % pas + 0.5; y < this.h; y += pas) { g.moveTo(0, y); g.lineTo(this.w, y); }
      g.stroke();
    };
    ligne(this.mmPx, css('--ecg-minor'), 0.6);
    ligne(this.mmPx * 5, css('--ecg-major'), 0.9);
    return c;
  }

  signal(t) {
    const bpm = Math.max(0, this.lireBpm() || 0);
    if (t >= this.prochainBattement) {
      if (bpm > 0) {
        const rr = 60 / bpm;
        this.dernierBattement = this.prochainBattement;
        this.prochainBattement += rr * (1 + (Math.random() - 0.5) * 0.03);
        this.rr = rr;
      } else {
        this.prochainBattement = t + 0.5; // asystolie : plus de complexes
      }
    }
    const s = t - this.dernierBattement;
    const v = bpm > 0 && s < this.rr ? battement(s, this.rr) : 0;
    return v + (Math.random() - 0.5) * 0.02;
  }

  avancer(dt) {
    const { ctx, w, h } = this;
    const pxParS = this.mmPx * 25;
    const mid = h * 0.58;
    const ampli = this.mmPx * 10 * Math.min(1, h / (this.mmPx * 18));
    let reste = dt * pxParS;
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = this.couleurFixe || css('--ecg-trace');
    while (reste > 0) {
      const pas = Math.min(1, reste);
      reste -= pas;
      this.t += pas / pxParS;
      const xN = this.x + pas;
      const y = mid - this.signal(this.t) * ampli;
      // efface une bande devant le curseur pour l'effet de balayage
      const gap = 12;
      ctx.clearRect(xN, 0, gap, h);
      if (this.grille) ctx.drawImage(this.fond, xN * this.dpr, 0, gap * this.dpr, h * this.dpr, xN, 0, gap, h);
      if (this.yPrec != null) {
        ctx.beginPath();
        ctx.moveTo(this.x, this.yPrec);
        ctx.lineTo(xN, y);
        ctx.stroke();
      }
      this.x = xN;
      this.yPrec = y;
      if (this.x >= w) { this.x = 0; this.yPrec = null; }
    }
  }

  detruire() { this.observateur.disconnect(); traces.delete(this); }
}

let tPrec = null;
function boucle(ts) {
  const dt = tPrec == null ? 0 : Math.min((ts - tPrec) / 1000, 0.1);
  tPrec = ts;
  for (const tr of traces) {
    if (!tr.canvas.isConnected) { tr.detruire(); continue; }
    tr.avancer(dt);
  }
  rafId = traces.size ? requestAnimationFrame(boucle) : null;
  if (!rafId) tPrec = null;
}

// Changement de thème ou de taille : on redessine le papier
export function rafraichirPapiers() { traces.forEach(t => t.redimensionner(true)); }
