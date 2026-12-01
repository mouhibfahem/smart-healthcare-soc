/**
 * Génère les icônes de l'application (écran d'accueil Android / iOS, onglet du navigateur).
 * Design : fond vert foncé plein, carré vert d'eau aux coins arrondis au centre, tracé ECG vert foncé
 * (même tracé que le logo SVG de la barre latérale).
 *   node scripts/icones.js
 * Sans dépendance : rastérisation avec suréchantillonnage 4x4, encodage PNG via zlib.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const VERT = [0x1f, 0x4e, 0x4a];     // --scrub
const CLAIR = [0xe3, 0xef, 0xed];    // --scrub-ink
// Tracé du logo (viewBox 24x24) : M2 13h4l2.5-6 3.5 11 2.5-7 1.5 2h6, épaisseur 2.6
const POINTS = [[2, 13], [6, 13], [8.5, 7], [12, 18], [14.5, 11], [16, 13], [22, 13]];
const EPAISSEUR = 2.6;

function distSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Point dans un carré arrondi [x0, x0+c] ? (r = rayon des coins en pixels)
function dansCarre(x, y, x0, c, r) {
  if (x < x0 || y < x0 || x > x0 + c || y > x0 + c) return false;
  const cx = Math.min(Math.max(x, x0 + r), x0 + c - r), cy = Math.min(Math.max(y, x0 + r), x0 + c - r);
  return Math.hypot(x - cx, y - cy) <= r;
}

/**
 * fond   : true = fond vert plein (écran d'accueil), false = transparent (onglet du navigateur)
 * carre  : côté du carré clair, en part de l'icône
 * coins  : rayon des coins du carré clair, en part de son côté
 * glyphe : largeur du tracé, en part du côté du carré clair
 */
function dessiner(s, { fond, carre, coins, glyphe }) {
  const c = carre * s, x0 = (s - c) / 2, r = coins * c;
  const k = (glyphe * c) / 24;
  const o = x0 + (c - glyphe * c) / 2;
  const pts = POINTS.map(([x, y]) => [o + x * k, o + y * k]);
  const demi = (EPAISSEUR / 2) * k;
  const N = 4;
  const rgba = Buffer.alloc(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      let clair = 0, trait = 0;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const px = x + (i + 0.5) / N, py = y + (j + 0.5) / N;
        if (!dansCarre(px, py, x0, c, r)) continue;
        let d = Infinity;
        for (let n = 0; n < pts.length - 1; n++) d = Math.min(d, distSegment(px, py, pts[n], pts[n + 1]));
        if (d <= demi) trait++; else clair++;
      }
      const n2 = N * N, pClair = clair / n2, pTrait = trait / n2, pVert = 1 - pClair - pTrait;
      const p = (y * s + x) * 4;
      if (fond) {
        // vert foncé partout sauf la part claire du carré
        for (let ch = 0; ch < 3; ch++) rgba[p + ch] = Math.round(VERT[ch] * (pVert + pTrait) + CLAIR[ch] * pClair);
        rgba[p + 3] = 255;
      } else {
        const a = pClair + pTrait;
        for (let ch = 0; ch < 3; ch++) rgba[p + ch] = a ? Math.round((CLAIR[ch] * pClair + VERT[ch] * pTrait) / a) : 0;
        rgba[p + 3] = Math.round(a * 255);
      }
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

const ACCUEIL = { fond: true, carre: 0.70, coins: 0.16, glyphe: 0.56 };
// « maskable » : Android peut découper l'icône (cercle, goutte…) ; le carré reste dans la zone sûre (80 %)
const MASQUABLE = { fond: true, carre: 0.56, coins: 0.16, glyphe: 0.56 };
// Onglet du navigateur : le logo seul, comme dans la barre latérale
const ONGLET = { fond: false, carre: 1, coins: 8 / 34, glyphe: 20 / 34 };

const dossier = path.join(__dirname, '..', 'client-web', 'icons');
fs.mkdirSync(dossier, { recursive: true });
for (const f of fs.readdirSync(dossier)) if (f.endsWith('.png')) fs.unlinkSync(path.join(dossier, f));
const fichiers = {
  'icon-144.png': [144, ACCUEIL],
  'icon-192.png': [192, ACCUEIL],
  'icon-256.png': [256, ACCUEIL],
  'icon-384.png': [384, ACCUEIL],
  'icon-512.png': [512, ACCUEIL],
  'maskable-192.png': [192, MASQUABLE],
  'maskable-512.png': [512, MASQUABLE],
  'apple-touch-icon.png': [180, ACCUEIL],
  'favicon-32.png': [32, ONGLET],
  'favicon-48.png': [48, ONGLET]
};
for (const [nom, [s, opt]] of Object.entries(fichiers)) {
  fs.writeFileSync(path.join(dossier, nom), dessiner(s, opt));
  console.log(`icons/${nom} (${s}x${s})`);
}
