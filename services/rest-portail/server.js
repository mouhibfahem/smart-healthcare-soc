/**
 * Service 2 — Portail patient, rendez-vous et urgences (REST / OpenAPI 3).
 * Ressources : patients, prescriptions, praticiens, créneaux, rendez-vous, ambulances, urgences.
 * Contrôle d'accès : la Gateway transmet X-User-Role et X-Patient-Id après vérification du jeton.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const swaggerUi = require('swagger-ui-express');
const { PATIENTS, HOPITAL, trouverPatient } = require('../../shared/referentiel');

const PORT = process.env.PORT || 8002;
const ACCELERATION = 15;                 // simulation accélérée : 1 s réelle = 15 s de trajet
const VITESSE_KMH = 60;
const openapi = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'contracts', 'openapi.json'), 'utf8'));

const app = express();
app.use(express.json());
app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: 'Portail patient — API REST' }));
app.get('/openapi.json', (req, res) => res.json(openapi));

// ------------------------------------------------------------------ Données
const profils = Object.fromEntries(PATIENTS.map(p => [p.id, {
  id: p.id, nom: p.nom, dateNaissance: p.dateNaissance, telephone: p.telephone, email: p.email,
  domicile: p.domicile, gps: p.gps, contactUrgence: { ...p.contactUrgence }, medecinTraitant: p.medecinTraitant
}]));

const prescriptions = Object.fromEntries(PATIENTS.map((p, i) => [p.id, p.traitements.map((t, j) => ({
  id: `ORD-${3000 + i * 10 + j}`, date: t.debut, prescripteur: p.medecinTraitant, ...t, renouvelable: j === 0
}))]));

const PRATICIENS = [
  { id: 'PR-01', nom: 'Dr. Hichem Ben Amor', specialite: 'Cardiologie' },
  { id: 'PR-02', nom: 'Dr. Sonia Khemir', specialite: 'Pneumologie' },
  { id: 'PR-03', nom: 'Dr. Nadia Mansour', specialite: 'Gériatrie' },
  { id: 'PR-04', nom: 'Dr. Karim Bouazizi', specialite: 'Endocrinologie' },
  { id: 'PR-05', nom: 'Dr. Mehdi Chahed', specialite: 'Néphrologie' },
  { id: 'PR-06', nom: 'Dr. Yosra Belhadj', specialite: 'Médecine générale' }
];

// Heure de Tunis (UTC+1 toute l'année)
const TZ = '+01:00';
function jourTunis(offsetJours) {
  const d = new Date(Date.now() + 3600e3 + offsetJours * 86400e3);
  return d.toISOString().slice(0, 10);
}
const HEURES = ['08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '14:00', '14:30', '15:00', '15:30', '16:00'];

function joursOuvres(n) {
  const jours = [];
  for (let i = 1; jours.length < n; i++) {
    const j = jourTunis(i);
    const dow = new Date(`${j}T12:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6) jours.push(j);
  }
  return jours;
}

let seqRdv = 500;
const rendezvous = [];
function ajouterRdv(patientId, praticien, debut, motif) {
  const r = {
    id: `RDV-${++seqRdv}`, patientId, nomPatient: profils[patientId].nom,
    praticienId: praticien.id, praticien: praticien.nom, specialite: praticien.specialite,
    debut, dureeMinutes: 30, motif: motif || 'Consultation de suivi', statut: 'CONFIRME',
    lieu: HOPITAL.nom, creeLe: new Date().toISOString()
  };
  rendezvous.push(r);
  return r;
}
const [j1, j2, j3] = joursOuvres(3);
ajouterRdv('PAT-1001', PRATICIENS[0], `${j1}T09:00:00${TZ}`, 'Contrôle après pose de stent');
ajouterRdv('PAT-1002', PRATICIENS[1], `${j2}T14:30:00${TZ}`, 'Exploration fonctionnelle respiratoire');
ajouterRdv('PAT-1004', PRATICIENS[3], `${j3}T10:00:00${TZ}`, 'Réglage de la pompe à insuline');
ajouterRdv('PAT-1001', PRATICIENS[0], `${j3}T15:00:00${TZ}`, 'Échographie cardiaque');

const BASES = {
  'Ariana Centre': { lat: 36.8668, lng: 10.1890 },
  'La Marsa': { lat: 36.8781, lng: 10.3165 },
  'Tunis Bab Saadoun': { lat: 36.8079, lng: 10.1645 },
  'Ennasr': { lat: 36.8545, lng: 10.1420 }
};
const ambulances = [
  { id: 'SAMU-01', indicatif: 'SAMU 01', type: 'Unité mobile de réanimation', equipage: 'Dr. Mehdi Saïdi, Inf. Rania Bouzid', base: 'Ariana Centre' },
  { id: 'SAMU-02', indicatif: 'SAMU 02', type: 'Unité mobile de réanimation', equipage: 'Dr. Olfa Masmoudi, Amb. Hatem Riahi', base: 'Ennasr' },
  { id: 'SMUR-03', indicatif: 'SMUR 03', type: 'Véhicule de secours rapide', equipage: 'Dr. Anis Zouari, Inf. Sarra Ghanmi', base: 'Tunis Bab Saadoun' },
  { id: 'SMUR-04', indicatif: 'SMUR 04', type: 'Véhicule de secours rapide', equipage: 'Dr. Yosra Belhadj, Amb. Fares Toumi', base: 'La Marsa' }
].map(a => ({ ...a, statut: 'DISPONIBLE', position: { ...BASES[a.base] }, urgenceId: null }));

let seqUrg = 40;
const urgences = [];

// ------------------------------------------------------------------ Utilitaires
const erreur = (res, status, code, message) => res.status(status).json({ error: { code, message } });

function distanceKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const minutes = km => Math.max(1, Math.round(km / VITESSE_KMH * 60));

function liensRdv(r) {
  return { ...r, _links: { self: { href: `/api/rendezvous/${r.id}` }, patient: { href: `/api/patients/${r.patientId}` }, annuler: { href: `/api/rendezvous/${r.id}`, method: 'DELETE' } } };
}

function tousLesCreneaux(praticien, jours = 10) {
  const out = [];
  for (const j of joursOuvres(jours)) for (const h of HEURES) out.push(`${j}T${h}:00${TZ}`);
  return out;
}
const occupe = (praticienId, debut, sauf) => rendezvous.some(r => r.praticienId === praticienId && r.debut === debut && r.statut !== 'ANNULE' && r.id !== sauf);

// ------------------------------------------------------------------ Contrôle d'accès (rôle transmis par la Gateway)
function acces(req) {
  return { role: req.get('x-user-role') || 'SERVICE', patientId: req.get('x-patient-id') || null };
}
function exigerPersonnel(req, res, next) {
  return acces(req).role === 'PATIENT' ? erreur(res, 403, 'ACCES_REFUSE', 'Réservé au personnel soignant') : next();
}
function verifierPatient(req, res, next) {
  const a = acces(req);
  if (a.role === 'PATIENT' && req.params.id !== a.patientId) return erreur(res, 403, 'ACCES_REFUSE', 'Vous ne pouvez consulter que votre propre dossier');
  if (!profils[req.params.id]) return erreur(res, 404, 'PATIENT_INCONNU', `Patient ${req.params.id} introuvable`);
  next();
}

// ------------------------------------------------------------------ Patients
app.get('/api/patients', exigerPersonnel, (req, res) => res.json(Object.values(profils)));
app.get('/api/patients/:id', verifierPatient, (req, res) => res.json(profils[req.params.id]));

const TEL = /^\+216 ?\d{2} ?\d{3} ?\d{3}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
app.patch('/api/patients/:id', verifierPatient, (req, res) => {
  const p = profils[req.params.id];
  const { telephone, email, domicile, contactUrgence } = req.body || {};
  const champs = [];
  if (telephone !== undefined && !TEL.test(telephone)) champs.push('telephone (format +216 XX XXX XXX)');
  if (email !== undefined && !EMAIL.test(email)) champs.push('email');
  if (domicile !== undefined && String(domicile).trim().length < 5) champs.push('domicile');
  if (contactUrgence !== undefined && (!contactUrgence.nom || !TEL.test(contactUrgence.telephone || ''))) champs.push('contactUrgence');
  if (champs.length) return erreur(res, 422, 'VALIDATION', `Champs invalides : ${champs.join(', ')}`);
  if (telephone !== undefined) p.telephone = telephone;
  if (email !== undefined) p.email = email;
  if (domicile !== undefined) p.domicile = String(domicile).trim();
  if (contactUrgence !== undefined) p.contactUrgence = { nom: contactUrgence.nom, telephone: contactUrgence.telephone };
  res.json(p);
});

app.get('/api/patients/:id/prescriptions', verifierPatient, (req, res) => res.json(prescriptions[req.params.id] || []));

// ------------------------------------------------------------------ Praticiens & créneaux
app.get('/api/praticiens', (req, res) => res.json(PRATICIENS));

app.get('/api/creneaux', (req, res) => {
  const { praticienId, specialite, date } = req.query;
  const liste = PRATICIENS.filter(p => (!praticienId || p.id === praticienId) && (!specialite || p.specialite === specialite));
  const libres = [];
  for (const p of liste) {
    for (const debut of tousLesCreneaux(p)) {
      if (date && !debut.startsWith(date)) continue;
      if (!occupe(p.id, debut)) libres.push({ praticienId: p.id, praticien: p.nom, specialite: p.specialite, debut });
    }
  }
  res.json(libres);
});

// ------------------------------------------------------------------ Rendez-vous (CRUD)
app.get('/api/rendezvous', (req, res) => {
  const a = acces(req);
  const patientId = a.role === 'PATIENT' ? a.patientId : req.query.patientId;
  let liste = rendezvous.filter(r => (!patientId || r.patientId === patientId) && (!req.query.statut || r.statut === req.query.statut));
  liste = liste.sort((x, y) => x.debut.localeCompare(y.debut));
  res.json(liste.map(liensRdv));
});

function trouverRdv(req, res) {
  const r = rendezvous.find(x => x.id === req.params.id);
  const a = acces(req);
  if (!r || (a.role === 'PATIENT' && r.patientId !== a.patientId)) { erreur(res, 404, 'RDV_INCONNU', `Rendez-vous ${req.params.id} introuvable`); return null; }
  return r;
}

app.get('/api/rendezvous/:id', (req, res) => {
  const r = trouverRdv(req, res);
  if (r) res.json(liensRdv(r));
});

app.post('/api/rendezvous', (req, res) => {
  const a = acces(req);
  const { praticienId, debut, motif } = req.body || {};
  const patientId = a.role === 'PATIENT' ? a.patientId : req.body?.patientId;
  if (!patientId || !praticienId || !debut) return erreur(res, 400, 'CHAMPS_MANQUANTS', 'patientId, praticienId et debut sont obligatoires');
  if (!profils[patientId]) return erreur(res, 404, 'PATIENT_INCONNU', `Patient ${patientId} introuvable`);
  const praticien = PRATICIENS.find(p => p.id === praticienId);
  if (!praticien) return erreur(res, 404, 'PRATICIEN_INCONNU', `Praticien ${praticienId} introuvable`);
  if (!tousLesCreneaux(praticien).includes(debut)) return erreur(res, 422, 'CRENEAU_INVALIDE', 'Ce créneau ne fait pas partie des plages de consultation');
  if (occupe(praticienId, debut)) return erreur(res, 409, 'CRENEAU_PRIS', 'Ce créneau vient d\'être réservé, choisissez-en un autre');
  const r = ajouterRdv(patientId, praticien, debut, motif);
  res.status(201).location(`/api/rendezvous/${r.id}`).json(liensRdv(r));
});

app.patch('/api/rendezvous/:id', (req, res) => {
  const r = trouverRdv(req, res);
  if (!r) return;
  const { debut, motif, statut } = req.body || {};
  if (r.statut === 'ANNULE') return erreur(res, 409, 'RDV_ANNULE', 'Un rendez-vous annulé ne peut plus être modifié');
  if (statut !== undefined && !['CONFIRME', 'HONORE', 'ANNULE'].includes(statut)) return erreur(res, 422, 'VALIDATION', 'statut : CONFIRME, HONORE ou ANNULE');
  if (debut !== undefined) {
    const praticien = PRATICIENS.find(p => p.id === r.praticienId);
    if (!tousLesCreneaux(praticien).includes(debut)) return erreur(res, 422, 'CRENEAU_INVALIDE', 'Ce créneau ne fait pas partie des plages de consultation');
    if (occupe(r.praticienId, debut, r.id)) return erreur(res, 409, 'CRENEAU_PRIS', 'Ce créneau est déjà réservé');
    r.debut = debut;
  }
  if (motif !== undefined) r.motif = String(motif).slice(0, 200);
  if (statut !== undefined) r.statut = statut;
  res.json(liensRdv(r));
});

app.delete('/api/rendezvous/:id', (req, res) => {
  const r = trouverRdv(req, res);
  if (!r) return;
  r.statut = 'ANNULE'; // annulation logique : l'historique est conservé
  res.status(204).end();
});

// ------------------------------------------------------------------ Ambulances & urgences
app.get('/api/ambulances', exigerPersonnel, (req, res) => res.json({ hopital: HOPITAL, acceleration: ACCELERATION, flotte: ambulances }));

app.get('/api/urgences', exigerPersonnel, (req, res) => res.json(urgences.slice(0, 30)));
app.get('/api/urgences/:id', exigerPersonnel, (req, res) => {
  const u = urgences.find(x => x.id === req.params.id);
  return u ? res.json(u) : erreur(res, 404, 'URGENCE_INCONNUE', 'Urgence introuvable');
});

// Déclenchement d'une intervention : ambulance disponible la plus proche + box réservé aux urgences
app.post('/api/urgences', exigerPersonnel, (req, res) => {
  const { patientId, motif, priorite = 'P1', workflowId } = req.body || {};
  const p = profils[patientId];
  if (!p) return erreur(res, 404, 'PATIENT_INCONNU', `Patient ${patientId} introuvable`);
  const dejaEnCours = urgences.find(u => u.patientId === patientId && !['CLOTUREE'].includes(u.statut));
  if (dejaEnCours) return res.status(200).json({ ...dejaEnCours, dejaEnCours: true });

  const candidates = ambulances.filter(a => a.statut === 'DISPONIBLE')
    .map(a => ({ a, km: distanceKm(a.position, p.gps) }))
    .sort((x, y) => x.km - y.km);
  if (!candidates.length) return erreur(res, 503, 'AUCUNE_AMBULANCE', 'Toutes les ambulances sont engagées');

  const { a, km } = candidates[0];
  const kmHopital = distanceKm(p.gps, HOPITAL.gps);
  const u = {
    id: `URG-${++seqUrg}`, patientId, nomPatient: p.nom, adresse: p.domicile, destination: p.gps,
    motif: motif || 'Alerte télémétrique', priorite, workflowId: workflowId || null,
    ambulanceId: a.id, indicatif: a.indicatif, distanceKm: +km.toFixed(2),
    etaMinutes: minutes(km), etaHopitalMinutes: minutes(km) + 10 + minutes(kmHopital),
    boxReserve: priorite === 'P1' ? 'Salle de déchocage 1' : 'Box de surveillance 4',
    statut: 'EN_ROUTE', creeLe: new Date().toISOString(), journal: [{ statut: 'EN_ROUTE', le: new Date().toISOString() }]
  };
  urgences.unshift(u);
  a.statut = 'EN_INTERVENTION';
  a.urgenceId = u.id;
  res.status(201).location(`/api/urgences/${u.id}`).json(u);
});

app.patch('/api/urgences/:id', exigerPersonnel, (req, res) => {
  const u = urgences.find(x => x.id === req.params.id);
  if (!u) return erreur(res, 404, 'URGENCE_INCONNUE', 'Urgence introuvable');
  if (req.body?.statut !== 'CLOTUREE') return erreur(res, 422, 'VALIDATION', 'Seule la clôture manuelle (statut CLOTUREE) est possible');
  changerStatut(u, 'CLOTUREE');
  const a = ambulances.find(x => x.id === u.ambulanceId);
  if (a && a.urgenceId === u.id) { a.statut = 'DISPONIBLE'; a.urgenceId = null; }
  res.json(u);
});

function changerStatut(u, statut) {
  u.statut = statut;
  u.journal.push({ statut, le: new Date().toISOString() });
}

// Avance une position vers une cible ; renvoie true à l'arrivée
function avancer(pos, cible, kmParTick) {
  const d = distanceKm(pos, cible);
  if (d <= kmParTick) { pos.lat = cible.lat; pos.lng = cible.lng; return true; }
  const k = kmParTick / d;
  pos.lat += (cible.lat - pos.lat) * k;
  pos.lng += (cible.lng - pos.lng) * k;
  return false;
}

// Moteur de mission : EN_ROUTE -> SUR_PLACE -> TRANSPORT -> ARRIVEE_HOPITAL -> CLOTUREE
const KM_PAR_TICK = VITESSE_KMH / 3600 * ACCELERATION;
setInterval(() => {
  for (const a of ambulances) {
    const u = urgences.find(x => x.id === a.urgenceId);
    if (!u) continue;
    const depuis = (Date.now() - Date.parse(u.journal[u.journal.length - 1].le)) / 1000;
    if (u.statut === 'EN_ROUTE' && avancer(a.position, u.destination, KM_PAR_TICK)) changerStatut(u, 'SUR_PLACE');
    else if (u.statut === 'SUR_PLACE' && depuis > 8) changerStatut(u, 'TRANSPORT');
    else if (u.statut === 'TRANSPORT' && avancer(a.position, HOPITAL.gps, KM_PAR_TICK)) changerStatut(u, 'ARRIVEE_HOPITAL');
    else if (u.statut === 'ARRIVEE_HOPITAL' && depuis > 6) {
      changerStatut(u, 'CLOTUREE');
      a.statut = 'DISPONIBLE';
      a.urgenceId = null;
    }
  }
}, 1000);

app.get('/health', (req, res) => res.json({
  service: 'rest-portail', status: 'UP', protocol: 'REST / OpenAPI 3.0',
  rendezvous: rendezvous.length, ambulancesDisponibles: ambulances.filter(a => a.statut === 'DISPONIBLE').length,
  uptimeSeconds: Math.floor(process.uptime())
}));

app.use((req, res) => erreur(res, 404, 'RESSOURCE_INCONNUE', `${req.method} ${req.path} n'existe pas`));
app.use((err, req, res, next) => erreur(res, err.status || 500, 'ERREUR', err.type === 'entity.parse.failed' ? 'Corps JSON invalide' : 'Erreur interne'));

const server = app.listen(PORT, () => console.log(`[REST] Service sur le port ${PORT} — documentation : /docs`));
function arret() { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); }
process.on('SIGTERM', arret);
process.on('SIGINT', arret);
