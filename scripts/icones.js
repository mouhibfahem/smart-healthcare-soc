/**
 * Génère les icônes de l'application (écran d'accueil Android / iOS) à partir du logo :
 * carré vert d'eau aux coins arrondis + tracé ECG vert foncé (même tracé que le SVG de la barre latérale).
 *   node scripts/icones.js
 * Sans dépendance : rastérisation avec suréchantillonnage 4x4, encodage PNG via zlib.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const FOND = [0xe3, 0xef, 0xed];   // --scrub-ink
const TRAIT = [0x1f, 0x4e, 0x4a];  // --scrub
// Tracé du logo (viewBox 24x24) : M2 13h4l2.5-6 3.5 11 2.5-7 1.5 2h6, épaisseur 2.6
const POINTS = [[2, 13], [6, 13], [8.5, 7], [12, 18], [14.5, 11], [16, 13], [22, 13]];
const EPAISSEUR = 2.6;

function distSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function dansCarreArrondi(x, y, s, r) {
  const cx = Math.min(Math.max(x, r), s - r), cy = Math.min(Math.max(y, r), s - r);
  return Math.hypot(x - cx, y - cy) <= r;
}

/** coins : rayon relatif (0 = carré plein, pour iOS et les icônes « maskable ») ; glyphe : part de la largeur occupée par le tracé */
function dessiner(s, { coins, glyphe }) {
  const r = coins * s;
  const k = (glyphe * s) / 24;          // unités du viewBox -> pixels
  const o = (s - glyphe * s) / 2;       // centrage
  const pts = POINTS.map(([x, y]) => [o + x * k, o + y * k]);
  const demi = (EPAISSEUR / 2) * k;
  const N = 4;
  const rgba = Buffer.alloc(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      let fond = 0, trait = 0;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const px = x + (i + 0.5) / N, py = y + (j + 0.5) / N;
        if (!dansCarreArrondi(px, py, s, r)) continue;
        fond++;
        let d = Infinity;
        for (let n = 0; n < pts.length - 1; n++) d = Math.min(d, distSegment(px, py, pts[n], pts[n + 1]));
        if (d <= demi) trait++;
      }
      const a = fond / (N * N), t = fond ? trait / fond : 0;
      const p = (y * s + x) * 4;
      for (let c = 0; c < 3; c++) rgba[p + c] = Math.round(FOND[c] * (1 - t) + TRAIT[c] * t);
      rgba[p + 3] = Math.round(a * 255);
    }
  }
  return png(s, rgba);
}

function png(s, rgba) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(s, 0); ihdr.writeUInt32BE(s, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8 bits, RGBA
  const brut = Buffer.alloc((s * 4 + 1) * s);
  for (let y = 0; y < s; y++) rgba.copy(brut, y * (s * 4 + 1) + 1, y * s * 4, (y + 1) * s * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(brut, { level: 9 })), chunk('IEND', Buffer.alloc(0))
  ]);
}

// Proportions du logo de la barre latérale : carré de 34 px, rayon 8 px, tracé de 20 px
const LOGO = { coins: 8 / 34, glyphe: 20 / 34 };
const PLEIN = { coins: 0, glyphe: 20 / 34 }; // le système arrondit lui-même (iOS, Android « maskable »)

const dossier = path.join(__dirname, '..', 'client-web', 'icons');
fs.mkdirSync(dossier, { recursive: true });
const fichiers = {
  'icon-192.png': [192, LOGO],
  'icon-512.png': [512, LOGO],
  'maskable-512.png': [512, PLEIN],
  'apple-touch-icon.png': [180, PLEIN],
  'favicon-32.png': [32, LOGO]
};
for (const [nom, [s, opt]] of Object.entries(fichiers)) {
  fs.writeFileSync(path.join(dossier, nom), dessiner(s, opt));
  console.log(`icons/${nom} (${s}x${s})`);
}
