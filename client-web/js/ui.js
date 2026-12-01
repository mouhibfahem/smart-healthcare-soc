// Utilitaires d'affichage partagés par les vues.

/** Échappe toute valeur insérée dans du HTML (les données viennent des services et des utilisateurs). */
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const $ = (sel, racine = document) => racine.querySelector(sel);
export const $$ = (sel, racine = document) => [...racine.querySelectorAll(sel)];

const fmtHeure = new Intl.DateTimeFormat('fr-FR', { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Africa/Tunis' });
const fmtHeureCourte = new Intl.DateTimeFormat('fr-FR', { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Tunis' });
const fmtJour = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Tunis' });
const fmtJourLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Tunis' });
export const heure = d => fmtHeure.format(new Date(d));
export const heureCourte = d => fmtHeureCourte.format(new Date(d));
export const jour = d => fmtJour.format(new Date(d));
export const jourLong = d => fmtJourLong.format(new Date(d));
export const dinars = x => x == null ? '—' : `${Number(x).toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} DT`;
export const pct = x => x == null ? '—' : `${Math.round(Number(x) * 100)} %`;

export function depuis(d) {
  const s = Math.round((Date.now() - new Date(d)) / 1000);
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  return heureCourte(d);
}

// Seuils d'affichage (repères visuels, la détection officielle est faite côté serveur)
export function niveauVital(cle, v, { bpco = false } = {}) {
  if (v == null) return '';
  switch (cle) {
    case 'bpm': return v > 130 || v < 45 ? 'hi' : v > 110 || v < 50 ? 'mid' : '';
    case 'spo2': return bpco ? (v < 86 ? 'hi' : v < 88 ? 'mid' : '') : (v < 90 ? 'hi' : v < 94 ? 'mid' : '');
    case 'sys': return v < 90 || v >= 180 ? 'hi' : v < 100 || v >= 160 ? 'mid' : '';
    case 'fr': return v <= 8 || v >= 25 ? 'hi' : v >= 21 ? 'mid' : '';
    case 'temp': return v >= 39.5 || v <= 35 ? 'hi' : v >= 38.1 ? 'mid' : '';
    case 'news2': return v >= 7 ? 'hi' : v >= 5 ? 'mid' : '';
    default: return '';
  }
}

export const newsBadge = n => n == null ? '<span class="news">–</span>' : `<span class="news ${niveauVital('news2', n)}" title="Score NEWS2">${esc(n)}</span>`;

export function chipStatut(s) {
  const map = {
    TERMINE: ['chip-ok', 'Terminé'], DEGRADE: ['chip-warn', 'Mode dégradé'], ECHEC: ['chip-alarm', 'Échec'], EN_COURS: ['chip-info', 'En cours'],
    CRITIQUE: ['chip-alarm', 'Critique'], MODERE: ['chip-warn', 'Modéré'], STABLE: ['chip-ok', 'Stable'],
    P1: ['chip-alarm', 'P1'], P2: ['chip-warn', 'P2'], P3: ['chip-info', 'P3'],
    DISPONIBLE: ['chip-ok', 'Disponible'], EN_INTERVENTION: ['chip-alarm', 'En intervention'],
    EN_ROUTE: ['chip-alarm', 'En route'], SUR_PLACE: ['chip-warn', 'Sur place'], TRANSPORT: ['chip-warn', 'Transport'],
    ARRIVEE_HOPITAL: ['chip-info', 'Arrivée hôpital'], CLOTUREE: ['', 'Clôturée'],
    CONFIRME: ['chip-ok', 'Confirmé'], HONORE: ['chip-info', 'Honoré'], ANNULE: ['', 'Annulé'],
    OUVERTE: ['chip-alarm', 'Ouverte'], FERME: ['chip-ok', 'Fermé'], OUVERT: ['chip-alarm', 'Ouvert'], DEMI_OUVERT: ['chip-warn', 'Demi-ouvert']
  };
  const [cls, lbl] = map[s] || ['', s];
  return `<span class="chip ${cls}">${esc(lbl)}</span>`;
}

export const LIBELLES_ALERTE = {
  ARRET_CARDIAQUE: 'Arrêt cardiaque', TACHYCARDIE: 'Tachycardie', BRADYCARDIE: 'Bradycardie', DESATURATION: 'Désaturation',
  HYPOTENSION: 'Hypotension', CRISE_HYPERTENSIVE: 'Crise hypertensive', HYPERTHERMIE: 'Hyperthermie', CHUTE: 'Chute',
  DETERIORATION_NEWS2: 'Dégradation NEWS2', ALERTE_MANUELLE: 'Alerte du régulateur'
};
export const libelleAlerte = t => LIBELLES_ALERTE[t] || t;

export const LIBELLES_SERVICE = { CARDIOLOGIE: 'Cardiologie', PNEUMOLOGIE: 'Pneumologie', GERIATRIE: 'Gériatrie', ENDOCRINOLOGIE: 'Endocrinologie', NEPHROLOGIE: 'Néphrologie' };

// ------------------------------------------------------------------ Coloration syntaxique minimale
export function colorerXml(xml) {
  return esc(xml)
    .replace(/(&lt;\/?)([\w:.-]+)/g, '$1<span class="t">$2</span>')
    .replace(/([\w:.-]+)=(&quot;.*?&quot;)/g, '<span class="a">$1</span>=<span class="s">$2</span>');
}

export function indenterXml(xml) {
  if (xml.includes('\n')) return xml;
  let niveau = 0;
  return xml.replace(/>\s*</g, '>\n<').split('\n').map(ligne => {
    if (/^<\//.test(ligne)) niveau--;
    const out = '  '.repeat(Math.max(niveau, 0)) + ligne;
    if (/^<[^!?/][^>]*[^/]>$/.test(ligne) && !/<\/[^>]+>$/.test(ligne)) niveau++;
    return out;
  }).join('\n');
}

export function colorerJson(obj) {
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
  return esc(s)
    .replace(/(&quot;[^&]*?&quot;)(\s*:)/g, '<span class="a">$1</span>$2')
    .replace(/:\s(&quot;.*?&quot;)/g, ': <span class="s">$1</span>')
    .replace(/:\s(-?\d+\.?\d*|true|false|null)/g, ': <span class="k">$1</span>');
}

export function colorerGraphql(q) {
  return esc(q)
    .replace(/\b(query|mutation|fragment|on)\b/g, '<span class="k">$1</span>')
    .replace(/(\$\w+)/g, '<span class="a">$1</span>')
    .replace(/(#.*)$/gm, '<span class="c">$1</span>');
}

// ------------------------------------------------------------------ Toasts
export function toast({ titre, texte = '', ton = 'info', action, duree = 5000 }) {
  const el = document.createElement('div');
  el.className = `toast ${ton}`;
  el.setAttribute('role', ton === 'alarm' ? 'alert' : 'status');
  el.innerHTML = `<strong>${esc(titre)}</strong>${texte ? `<p>${esc(texte)}</p>` : ''}${action ? `<div class="actions"><button class="btn btn-s">${esc(action.libelle)}</button></div>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { action.fn(); el.remove(); };
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), duree);
}

export function toastErreur(e, contexte) {
  toast({ titre: contexte || 'Action impossible', texte: e.message, ton: 'alarm', duree: 7000 });
}

// ------------------------------------------------------------------ Tiroir latéral
export function ouvrirTiroir({ titre, sousTitre = '', contenu }) {
  fermerTiroir();
  const fond = document.createElement('div');
  fond.className = 'drawer-back';
  const t = document.createElement('aside');
  t.className = 'drawer';
  t.setAttribute('role', 'dialog');
  t.setAttribute('aria-modal', 'true');
  t.setAttribute('aria-label', titre);
  t.innerHTML = `<div class="drawer-head"><div><h2>${esc(titre)}</h2><div class="muted">${sousTitre}</div></div>
    <button class="btn btn-ghost btn-s close" aria-label="Fermer">Fermer</button></div><div class="drawer-body"></div>`;
  const corps = t.querySelector('.drawer-body');
  if (typeof contenu === 'string') corps.innerHTML = contenu; else corps.append(contenu);
  fond.onclick = fermerTiroir;
  t.querySelector('.close').onclick = fermerTiroir;
  document.body.append(fond, t);
  t.querySelector('.close').focus();
  return corps;
}
export function fermerTiroir() { $$('.drawer, .drawer-back').forEach(e => e.remove()); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') fermerTiroir(); });

export const icone = {
  board: '<path d="M3 4h18v16H3zM3 9h18M9 9v11"/>',
  pulse: '<path d="M2 12h4l3-8 4 16 3-8h6"/>',
  flow: '<circle cx="5" cy="6" r="2.5"/><circle cx="19" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M7.5 6h9M6.5 8.2l4.2 7.6M17.5 8.2l-4.2 7.6"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3z"/><path d="m9 12 2 2 4-4"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>'
};
export const svg = (nom, taille = 18) => `<svg width="${taille}" height="${taille}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icone[nom]}</svg>`;
