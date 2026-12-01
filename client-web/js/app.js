import { http, get, gql, getSession, setSession, bus, connecterTempsReel, deconnecterTempsReel } from './api.js';
import { $, esc, svg, toast, libelleAlerte, heure, fermerTiroir } from './ui.js';
import { TraceEcg, rafraichirPapiers } from './ecg.js';

// ------------------------------------------------------------------ État partagé
export const etat = {
  patients: new Map(),   // id -> profil clinique
  mesures: new Map(),    // id -> dernière mesure gRPC
  alertes: [],           // plus récentes en premier
  capteurs: new Set(),
  sante: null
};

bus.addEventListener('ws:snapshot', ({ detail }) => {
  detail.mesures.forEach(m => etat.mesures.set(m.patient_id, m));
  etat.alertes = detail.alertes;
  etat.capteurs = new Set(detail.capteurs);
  majCompteurAlertes();
});
bus.addEventListener('ws:mesure', ({ detail }) => etat.mesures.set(detail.patient_id, detail));
bus.addEventListener('ws:capteur', ({ detail }) => { detail.connecte ? etat.capteurs.add(detail.patientId) : etat.capteurs.delete(detail.patientId); });
bus.addEventListener('ws:alerte', ({ detail: a }) => {
  etat.alertes.unshift(a);
  etat.alertes = etat.alertes.slice(0, 100);
  majCompteurAlertes();
  const p = etat.patients.get(a.patient_id);
  if (a.origine === 'CAPTEUR') {
    toast({
      titre: `${libelleAlerte(a.type)} — ${p?.nom || a.patient_id}`,
      texte: `${a.valeur} · NEWS2 ${a.news2} · priorité ${a.priorite}. Prise en charge lancée automatiquement.`,
      ton: 'alarm', duree: 9000,
      action: { libelle: 'Suivre la prise en charge', fn: () => naviguer('orchestration') }
    });
  }
});
bus.addEventListener('ws:alerte-maj', ({ detail: a }) => {
  const i = etat.alertes.findIndex(x => x.alerte_id === a.alerte_id);
  if (i >= 0) etat.alertes[i] = a;
  majCompteurAlertes();
});

export const nomPatient = id => etat.patients.get(id)?.nom || id;

// ------------------------------------------------------------------ Vues
const VUES = [
  { id: 'apercu', titre: 'Tableau de service', sous: 'Patients télésurveillés, du plus grave au plus stable', icone: 'board', groupe: 'Supervision', roles: ['MEDECIN', 'ADMIN'] },
  { id: 'surveillance', titre: 'Télésurveillance', sous: 'Flux des capteurs à domicile — gRPC', icone: 'pulse', groupe: 'Supervision', roles: ['MEDECIN', 'ADMIN'], alertes: true },
  { id: 'regulation', titre: 'Régulation SAMU', sous: 'Flotte d\'ambulances et interventions — REST', icone: 'map', groupe: 'Supervision', roles: ['MEDECIN', 'ADMIN'] },
  { id: 'orchestration', titre: 'Prise en charge des alertes', sous: 'Workflow gRPC → SOAP → REST → GraphQL', icone: 'flow', groupe: 'Processus', roles: ['MEDECIN', 'ADMIN'] },
  { id: 'medical', titre: 'Dossiers patients', sous: 'Vue consolidée à la demande — GraphQL', icone: 'chart', groupe: 'Dossiers', roles: ['MEDECIN', 'ADMIN'] },
  { id: 'assurance', titre: 'Dossier certifié et CNAM', sous: 'Système institutionnel — SOAP / WSDL', icone: 'shield', groupe: 'Dossiers', roles: ['MEDECIN', 'ADMIN'] },
  { id: 'portail', titre: 'Rendez-vous et ordonnances', sous: 'Portail patient — REST / OpenAPI', icone: 'calendar', groupe: 'Dossiers', roles: ['MEDECIN', 'ADMIN', 'PATIENT'] },
  { id: 'architecture', titre: 'Architecture et résilience', sous: 'Services, contrats, disjoncteurs', icone: 'layers', groupe: 'Plateforme', roles: ['MEDECIN', 'ADMIN'] }
];
const TITRE_PATIENT = { portail: { titre: 'Mon espace santé', sous: 'Rendez-vous, ordonnances et coordonnées' } };

let demontage = null;
let vueActive = null;

function vuesAutorisees() {
  const role = getSession()?.utilisateur.role;
  return VUES.filter(v => v.roles.includes(role));
}

export function naviguer(id) { location.hash = `#/${id}`; }

async function afficherVue() {
  const autorisees = vuesAutorisees();
  const id = location.hash.replace('#/', '');
  const v = autorisees.find(x => x.id === id) || autorisees[0];
  if (`#/${v.id}` !== location.hash) { history.replaceState(null, '', `#/${v.id}`); }
  if (vueActive === v.id) return;
  vueActive = v.id;
  fermerTiroir();
  if (demontage) { try { demontage(); } catch { /* vue déjà détruite */ } demontage = null; }

  const patient = getSession().utilisateur.role === 'PATIENT';
  const libelles = (patient && TITRE_PATIENT[v.id]) || v;
  $('#titre-vue').textContent = libelles.titre;
  $('#sous-titre-vue').textContent = libelles.sous;
  document.title = `${libelles.titre} — Smart Healthcare`;
  document.querySelectorAll('#nav a').forEach(a => a.dataset.vue === v.id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  menu(false);

  const el = $('#vue');
  el.innerHTML = '<div class="empty">Chargement…</div>';
  try {
    const module = await import(`./vues/${v.id}.js`);
    if (vueActive !== v.id) return;
    el.innerHTML = '';
    demontage = await module.default(el, { etat, naviguer, nomPatient, session: getSession() });
  } catch (e) {
    console.error(e);
    el.innerHTML = `<div class="banner alarm">Cette vue n'a pas pu être chargée : ${esc(e.message)}</div>`;
  }
}

function construireNavigation() {
  const groupes = {};
  vuesAutorisees().forEach(v => (groupes[v.groupe] ||= []).push(v));
  const patient = getSession().utilisateur.role === 'PATIENT';
  $('#nav').innerHTML = Object.entries(groupes).map(([g, vues]) => `
    ${patient ? '' : `<div class="nav-group">${esc(g)}</div>`}
    ${vues.map(v => `<a href="#/${v.id}" data-vue="${v.id}">${svg(v.icone)}<span>${esc((patient && TITRE_PATIENT[v.id]?.titre) || v.titre)}</span>${v.alertes ? '<span class="count" id="nb-alertes" hidden></span>' : ''}</a>`).join('')}
  `).join('');
}

function majCompteurAlertes() {
  const el = $('#nb-alertes');
  if (!el) return;
  const n = etat.alertes.filter(a => !a.acquittee).length;
  el.textContent = n;
  el.hidden = n === 0;
}

// ------------------------------------------------------------------ Santé des services (barre du haut)
async function sonderSante() {
  try {
    etat.sante = await get('/api/gateway/health');
    $('#sante').innerHTML = etat.sante.services.map(s =>
      `<span title="${esc(s.service)} : ${s.status === 'UP' ? `${s.latenceMs} ms` : 'injoignable'}"><i class="dot ${s.status === 'UP' ? 'dot-ok' : 'dot-alarm'}"></i>${esc(s.protocole.split(' ')[0])}</span>`
    ).join('');
  } catch { $('#sante').innerHTML = '<span><i class="dot dot-alarm"></i>Gateway injoignable</span>'; }
}

// ------------------------------------------------------------------ Session
let minuteries = [];

async function demarrerApplication() {
  const s = getSession();
  $('#ecran-connexion').hidden = true;
  $('#app').hidden = false;
  $('#who').textContent = s.utilisateur.nom;
  $('#role').textContent = { MEDECIN: 'Médecin régulateur', ADMIN: 'Administrateur', PATIENT: `Patient · ${s.utilisateur.patientId}` }[s.utilisateur.role];
  construireNavigation();

  if (s.utilisateur.role !== 'PATIENT') {
    try {
      const { data } = await gql('{ patients { id nom age sexe service pathologies domicile medecinTraitant groupeSanguin } }');
      data.patients.forEach(p => etat.patients.set(p.id, p));
    } catch (e) { toast({ titre: 'Liste des patients indisponible', texte: e.message, ton: 'warn' }); }
    connecterTempsReel();
  }
  sonderSante();
  minuteries.push(setInterval(sonderSante, 10000));
  vueActive = null;
  afficherVue();
}

function deconnexion(message) {
  setSession(null);
  deconnecterTempsReel();
  minuteries.forEach(clearInterval);
  minuteries = [];
  if (demontage) { demontage(); demontage = null; }
  vueActive = null;
  Object.assign(etat, { patients: new Map(), mesures: new Map(), alertes: [], capteurs: new Set() });
  $('#app').hidden = true;
  afficherConnexion();
  if (message) toast({ titre: message, ton: 'warn' });
}

bus.addEventListener('session-expiree', () => getSession() && deconnexion('Session expirée, reconnectez-vous'));

let traceConnexion = null;
async function afficherConnexion() {
  $('#ecran-connexion').hidden = false;
  if (!traceConnexion) traceConnexion = new TraceEcg($('#login-trace'), { bpm: () => 72, mmPx: 5, grille: false, couleur: '#cfe5e1' });
  $('#identifiant').focus();
  try {
    const comptes = await get('/api/auth/comptes-demo');
    const mdp = { MEDECIN: 'medecin2026', ADMIN: 'admin2026', PATIENT: 'patient2026' };
    const roles = { MEDECIN: 'Médecin régulateur', ADMIN: 'Administrateur', PATIENT: 'Patient' };
    $('#comptes-demo').innerHTML = comptes.map(c => `
      <button type="button" data-id="${esc(c.identifiant)}" data-mdp="${mdp[c.role]}">
        <span><strong>${esc(c.nom)}</strong><br><small>${roles[c.role]}</small></span><small>${esc(c.identifiant)}</small>
      </button>`).join('');
    $('#comptes-demo').onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      $('#identifiant').value = b.dataset.id;
      $('#motDePasse').value = b.dataset.mdp;
      $('#form-connexion').requestSubmit();
    };
  } catch { $('#comptes-demo').innerHTML = '<p class="muted">Gateway injoignable : démarrez la plateforme.</p>'; }
}

$('#form-connexion').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#erreur-connexion');
  err.hidden = true;
  const btn = e.submitter || $('#form-connexion button[type=submit]');
  btn.disabled = true;
  try {
    const { data } = await http('POST', '/api/auth/login', { identifiant: $('#identifiant').value.trim(), motDePasse: $('#motDePasse').value });
    setSession(data);
    $('#motDePasse').value = '';
    await demarrerApplication();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  } finally { btn.disabled = false; }
});

// ------------------------------------------------------------------ Divers
$('#btn-deconnexion').onclick = () => deconnexion();
function menu(ouvert) {
  $('#app').classList.toggle('nav-open', ouvert);
  $('#btn-menu').setAttribute('aria-expanded', ouvert);
  if (ouvert) $('#nav a[aria-current]')?.focus();
}
$('#btn-menu').onclick = () => menu(!$('#app').classList.contains('nav-open'));
$('#nav-backdrop').onclick = () => menu(false);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#app').classList.contains('nav-open')) { menu(false); $('#btn-menu').focus(); } });

// Sur téléphone, les tableaux s'affichent en fiches : chaque cellule reçoit le titre de sa colonne
function etiqueterTableaux() {
  document.querySelectorAll('#vue table.table').forEach(t => {
    const titres = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
    if (!titres.length) return;
    t.classList.add('stack');
    t.querySelectorAll('tbody tr').forEach(tr => [...tr.children].forEach((td, i) => {
      if (td.colSpan === 1 && titres[i] && !td.dataset.label) td.dataset.label = titres[i];
    }));
  });
}
let etiquetagePrevu = false;
new MutationObserver(() => {
  if (etiquetagePrevu) return;
  etiquetagePrevu = true;
  requestAnimationFrame(() => { etiquetagePrevu = false; etiqueterTableaux(); });
}).observe($('#vue'), { childList: true, subtree: true });
function majBoutonTheme() { $('#btn-theme').textContent = document.documentElement.dataset.theme === 'dark' ? 'Mode jour' : 'Mode nuit'; }
$('#btn-theme').onclick = () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch { /* stockage indisponible */ }
  majBoutonTheme();
  rafraichirPapiers();
  bus.dispatchEvent(new Event('theme'));
};
majBoutonTheme();

setInterval(() => { $('#horloge').textContent = heure(Date.now()); }, 1000);
$('#horloge').textContent = heure(Date.now());
window.addEventListener('hashchange', () => getSession() && afficherVue());

// Démarrage : session existante valide ?
(async () => {
  if (getSession()) {
    try { await get('/api/auth/moi'); return demarrerApplication(); } catch { setSession(null); }
  }
  afficherConnexion();
})();
