/**
 * Service 5 — Orchestrateur du processus « prise en charge d'une alerte à domicile ».
 *
 *   1. gRPC    : réception de l'alerte (abonnement en flux serveur) + triage NEWS2
 *   2. SOAP    : dossier patient, droits CNAM, feuille de soins signée (WS-Security)
 *   3. REST    : envoi de l'ambulance la plus proche et réservation d'un box
 *   4. GraphQL : fiche d'intervention publiée sur le tableau de bord du médecin
 *
 * Chaque appel distant passe par un disjoncteur. En cas de panne, le processus continue
 * en mode dégradé (la vie du patient prime sur la facturation) et les opérations
 * différées sont placées dans une file de rejeu.
 */
const express = require('express');
const soap = require('soap');
const { client: clientGrpc } = require('../../shared/grpc');
const { trouverPatient } = require('../../shared/referentiel');
const { triage } = require('../../shared/clinique');
const { Disjoncteur, CircuitOuvertError } = require('./disjoncteur');

const PORT = process.env.PORT || 8005;
const SOAP_URL = process.env.SOAP_SERVICE_URL || 'http://localhost:8001';
const REST_URL = process.env.REST_SERVICE_URL || 'http://localhost:8002';
const GRAPHQL_URL = process.env.GRAPHQL_SERVICE_URL || 'http://localhost:8003/graphql';
const GRPC_URL = process.env.GRPC_SERVER_URL || 'localhost:50051';
const SEUIL = +(process.env.CIRCUIT_FAILURE_THRESHOLD || 2);
const DELAI = +(process.env.CIRCUIT_RECOVERY_TIMEOUT_MS || 15000);
const TIMEOUT_MS = 2500;
const ANTI_REBOND_MS = 90000; // un seul workflow automatique par patient sur cette durée

const grpc = clientGrpc(GRPC_URL);
const workflows = [];
const fileRejeu = [];
const dernierAuto = {};
let modeAuto = true;
let seqWf = 0;

const disjoncteurs = {
  soap: new Disjoncteur('soap', { seuil: SEUIL, delaiMs: DELAI, surFermeture: () => rejouerFile() }),
  rest: new Disjoncteur('rest', { seuil: SEUIL, delaiMs: DELAI }),
  graphql: new Disjoncteur('graphql', { seuil: SEUIL, delaiMs: DELAI, surFermeture: () => rejouerFile() })
};

// ------------------------------------------------------------------ Clients
let soapClient = null;
async function clientSoap() {
  if (soapClient) return soapClient;
  const c = await soap.createClientAsync(`${SOAP_URL}/ws/dossier?wsdl`, { endpoint: `${SOAP_URL}/ws/dossier`, wsdl_options: { timeout: TIMEOUT_MS } });
  c.setSecurity(new soap.WSSecurity(process.env.SOAP_WS_USER || 'hopital-matri', process.env.SOAP_WS_PASSWORD || 'cnam-demo-2026', { passwordType: 'PasswordText', hasTimeStamp: false }));
  soapClient = c;
  return c;
}

const masquer = xml => xml && xml.replace(/(<wsse:Password[^>]*>)[^<]*(<\/wsse:Password>)/, '$1••••••$2');

// Appel SOAP : renvoie le résultat et les enveloppes XML réellement échangées
async function appelSoap(operation, args) {
  const c = await clientSoap();
  const [resultat, xmlReponse, , xmlRequete] = await c[`${operation}Async`](args, { timeout: TIMEOUT_MS });
  return { operation, resultat, xmlRequete: masquer(xmlRequete), xmlReponse };
}

async function appelHttp(url, options = {}) {
  const r = await fetch(url, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const corps = r.status === 204 ? null : await r.json();
  if (!r.ok) throw new Error(corps?.error?.message || `HTTP ${r.status}`);
  return { status: r.status, corps };
}

async function appelGraphql(query, variables) {
  const { corps } = await appelHttp(GRAPHQL_URL, { method: 'POST', body: JSON.stringify({ query, variables }) });
  if (corps.errors?.length) throw new Error(corps.errors.map(e => e.message).join(' ; '));
  return corps.data;
}

const MUTATION_FICHE = `mutation CreerFiche($input: FicheInput!) {
  creerFicheIntervention(input: $input) { id statut creeLe patient { nom } }
}`;

// ------------------------------------------------------------------ Workflow
async function etape(wf, { protocole, titre }, fn) {
  const e = { protocole, titre, statut: 'EN_COURS', debut: new Date().toISOString() };
  wf.etapes.push(e);
  const t0 = process.hrtime.bigint();
  try {
    Object.assign(e, await fn(e));
    if (e.statut === 'EN_COURS') e.statut = 'SUCCES';
  } catch (err) {
    e.statut = 'ECHEC';
    e.erreur = err.message;
  }
  e.dureeMs = Number(process.hrtime.bigint() - t0) / 1e6;
  return e;
}

async function executerWorkflow({ patientId, alerte, declencheur }) {
  const p = trouverPatient(patientId);
  if (!p) throw Object.assign(new Error(`Patient inconnu : ${patientId}`), { status: 404 });

  const wf = {
    id: `WF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(++seqWf).padStart(3, '0')}`,
    patientId, nomPatient: p.nom, declencheur, statut: 'EN_COURS',
    debut: new Date().toISOString(), etapes: [], resultat: {}
  };
  workflows.unshift(wf);
  if (workflows.length > 50) workflows.pop();
  const t0 = Date.now();
  const r = wf.resultat;

  // 1. gRPC — réception de l'alerte et triage
  await etape(wf, { protocole: 'gRPC', titre: 'Réception de l\'alerte temps réel' }, async () => {
    if (!alerte) {
      // déclenchement manuel : l'alerte est émise par un appel unaire
      alerte = await new Promise((ok, ko) => grpc.EmettreAlerte({
        patient_id: patientId, type: 'ALERTE_MANUELLE', valeur: '—',
        description: 'Prise en charge déclenchée par le régulateur', origine: 'MANUELLE'
      }, { deadline: Date.now() + TIMEOUT_MS }, (err, a) => err ? ko(err) : ok(a)));
    }
    const t = triage(alerte.news2, [{ type: alerte.type }].filter(x => x.type !== 'ALERTE_MANUELLE'));
    if (declencheur === 'MANUEL' && t.priorite === 'P3') {
      // le régulateur a jugé l'appel justifié : priorité minimale P2
      Object.assign(t, triage(5, []));
    }
    Object.assign(r, { alerteId: alerte.alerte_id, typeAlerte: alerte.type, news2: alerte.news2, ...t });
    return {
      appel: alerte.origine === 'CAPTEUR' ? 'AbonnerAlertes (flux serveur)' : 'EmettreAlerte (unaire)',
      reponse: { alerte_id: alerte.alerte_id, type: alerte.type, valeur: alerte.valeur, news2: alerte.news2, priorite: alerte.priorite, mesure: alerte.mesure },
      note: `Triage : ${t.priorite}, orientation ${t.orientation.toLowerCase()}`
    };
  });
  if (!r.priorite) { wf.statut = 'ECHEC'; wf.dureeMs = Date.now() - t0; return wf; }

  // 2. SOAP — dossier, droits CNAM et feuille de soins
  await etape(wf, { protocole: 'SOAP', titre: 'Dossier patient et couverture CNAM' }, async () => {
    try {
      const echanges = [];
      const dossier = await disjoncteurs.soap.executer(() => appelSoap('consulterDossier', { patientId }));
      echanges.push(dossier);
      const acte = { lettreCle: 'FU', coefficient: 1 };
      const droits = await disjoncteurs.soap.executer(() => appelSoap('verifierDroitsCNAM', { patientId, codeVignette: dossier.resultat.codeVignette, acte }));
      echanges.push(droits);
      Object.assign(r, { droitsCNAM: droits.resultat.droitsOuverts, tauxPriseEnCharge: droits.resultat.garantie.tauxRemboursement, groupeSanguin: dossier.resultat.groupeSanguin });
      if (droits.resultat.droitsOuverts) {
        const feuille = await disjoncteurs.soap.executer(() => appelSoap('emettreFeuilleDeSoins', { patientId, praticien: 'SAMU — Hôpital Mahmoud El Matri', acte }));
        echanges.push(feuille);
        r.numeroFeuilleSoins = feuille.resultat.numeroFeuille;
      }
      return { echanges, note: droits.resultat.motif };
    } catch (e) {
      // Mode dégradé : couverture conservatoire, la facturation sera rejouée plus tard
      Object.assign(r, { droitsCNAM: null, tauxPriseEnCharge: null, numeroFeuilleSoins: null });
      ajouterAuRejeu(wf, 'soap', 'Émission de la feuille de soins', { patientId });
      return { statut: 'DEGRADE', erreur: e.message, note: e instanceof CircuitOuvertError
        ? 'Circuit ouvert : CNAM non sollicitée, prise en charge conservatoire accordée'
        : 'CNAM injoignable : prise en charge conservatoire accordée, facturation différée' };
    }
  });

  // 3. REST — ambulance et box d'urgence
  await etape(wf, { protocole: 'REST', titre: 'Envoi de l\'ambulance et réservation du box' }, async () => {
    const requete = { patientId, motif: `${r.typeAlerte} — NEWS2 ${r.news2}`, priorite: r.priorite, workflowId: wf.id };
    try {
      const { status, corps } = await disjoncteurs.rest.executer(() => appelHttp(`${REST_URL}/api/urgences`, { method: 'POST', body: JSON.stringify(requete) }));
      Object.assign(r, { urgenceId: corps.id, ambulance: corps.indicatif, etaMinutes: corps.etaMinutes, boxReserve: corps.boxReserve, distanceKm: corps.distanceKm });
      return { appel: 'POST /api/urgences', requete, httpStatus: status, reponse: corps,
        note: corps.dejaEnCours ? `Intervention ${corps.id} déjà en cours, réutilisée` : `${corps.indicatif} à ${corps.distanceKm} km, arrivée estimée ${corps.etaMinutes} min` };
    } catch (e) {
      Object.assign(r, { ambulance: null, etaMinutes: null, boxReserve: null });
      return { statut: 'DEGRADE', appel: 'POST /api/urgences', requete, erreur: e.message, note: 'Portail injoignable : régulation par radio, appel du SAMU 190 à effectuer' };
    }
  });

  // 4. GraphQL — fiche sur le tableau de bord
  const input = {
    patientId, workflowId: wf.id, priorite: r.priorite, news2: r.news2,
    motif: `${r.typeAlerte}`, droitsCNAM: r.droitsCNAM, tauxPriseEnCharge: r.tauxPriseEnCharge,
    numeroFeuilleSoins: r.numeroFeuilleSoins, ambulance: r.ambulance, etaMinutes: r.etaMinutes,
    boxReserve: r.boxReserve, orientation: r.orientation, conduiteATenir: r.conduite,
    modeDegrade: wf.etapes.some(e => e.statut === 'DEGRADE')
  };
  await etape(wf, { protocole: 'GraphQL', titre: 'Fiche d\'intervention sur le tableau du médecin' }, async () => {
    try {
      const data = await disjoncteurs.graphql.executer(() => appelGraphql(MUTATION_FICHE, { input }));
      r.ficheId = data.creerFicheIntervention.id;
      return { requete: MUTATION_FICHE, variables: { input }, reponse: data, note: `Fiche ${r.ficheId} publiée` };
    } catch (e) {
      ajouterAuRejeu(wf, 'graphql', 'Publication de la fiche d\'intervention', { input });
      return { statut: 'DEGRADE', requete: MUTATION_FICHE, variables: { input }, erreur: e.message, note: 'Tableau de bord injoignable : fiche mise en file de rejeu' };
    }
  });

  const statuts = wf.etapes.map(e => e.statut);
  wf.statut = statuts.includes('ECHEC') ? 'ECHEC' : statuts.includes('DEGRADE') ? 'DEGRADE' : 'TERMINE';
  wf.dureeMs = Date.now() - t0;
  console.log(`[Orchestrateur] ${wf.id} ${wf.statut} en ${wf.dureeMs} ms (${p.nom})`);
  return wf;
}

// ------------------------------------------------------------------ File de rejeu (dead-letter queue)
function ajouterAuRejeu(wf, service, libelle, donnees) {
  fileRejeu.push({ id: `DLQ-${Date.now().toString(36).toUpperCase()}`, workflowId: wf.id, service, libelle, donnees, tentatives: 0, ajouteLe: new Date().toISOString() });
}

let rejeuEnCours = false;
async function rejouerFile() {
  if (rejeuEnCours) return { rejoues: 0, restants: fileRejeu.length };
  rejeuEnCours = true;
  let rejoues = 0;
  try {
    for (const item of [...fileRejeu]) {
      item.tentatives++;
      try {
        if (item.service === 'soap') {
          const f = await disjoncteurs.soap.executer(() => appelSoap('emettreFeuilleDeSoins', { patientId: item.donnees.patientId, praticien: 'SAMU — Hôpital Mahmoud El Matri (régularisation)', acte: { lettreCle: 'FU', coefficient: 1 } }));
          const wf = workflows.find(w => w.id === item.workflowId);
          if (wf) wf.resultat.numeroFeuilleSoins = f.resultat.numeroFeuille;
        } else {
          await disjoncteurs.graphql.executer(() => appelGraphql(MUTATION_FICHE, item.donnees));
        }
        fileRejeu.splice(fileRejeu.indexOf(item), 1);
        rejoues++;
      } catch { /* reste dans la file */ }
    }
  } finally { rejeuEnCours = false; }
  if (rejoues) console.log(`[Orchestrateur] ${rejoues} opération(s) rejouée(s) depuis la file`);
  return { rejoues, restants: fileRejeu.length };
}

// ------------------------------------------------------------------ Abonnement gRPC aux alertes
function abonner() {
  const flux = grpc.AbonnerAlertes({ abonne: 'orchestrateur' });
  console.log(`[Orchestrateur] Abonné aux alertes gRPC (${GRPC_URL})`);
  flux.on('data', alerte => {
    if (!modeAuto || alerte.origine !== 'CAPTEUR') return;
    if (Date.now() - (dernierAuto[alerte.patient_id] || 0) < ANTI_REBOND_MS) return;
    dernierAuto[alerte.patient_id] = Date.now();
    executerWorkflow({ patientId: alerte.patient_id, alerte, declencheur: 'AUTOMATIQUE' })
      .catch(e => console.error('[Orchestrateur] Workflow automatique en échec :', e.message));
  });
  let relance = false;
  const relancer = () => { if (relance) return; relance = true; setTimeout(abonner, 3000); };
  flux.on('error', e => { console.warn(`[Orchestrateur] Flux d'alertes interrompu (${e.code}), reconnexion dans 3 s`); relancer(); });
  flux.on('end', relancer);
}
abonner();

// ------------------------------------------------------------------ API HTTP
const app = express();
app.use(express.json());
const api = express.Router();

api.get('/workflows', (req, res) => res.json(workflows.slice(0, Math.min(+req.query.limite || 20, 50))));
api.get('/workflows/:id', (req, res) => {
  const wf = workflows.find(w => w.id === req.params.id);
  return wf ? res.json(wf) : res.status(404).json({ error: { code: 'WORKFLOW_INCONNU', message: 'Workflow introuvable' } });
});
api.post('/workflows', async (req, res) => {
  try {
    const wf = await executerWorkflow({ patientId: req.body?.patientId, declencheur: 'MANUEL' });
    res.status(201).json(wf);
  } catch (e) {
    res.status(e.status || 500).json({ error: { code: e.status === 404 ? 'PATIENT_INCONNU' : 'ERREUR', message: e.message } });
  }
});

api.get('/config', (req, res) => res.json({ modeAuto, antiRebondMs: ANTI_REBOND_MS }));
api.put('/config', (req, res) => {
  if (typeof req.body?.modeAuto !== 'boolean') return res.status(422).json({ error: { code: 'VALIDATION', message: 'modeAuto (booléen) attendu' } });
  modeAuto = req.body.modeAuto;
  res.json({ modeAuto, antiRebondMs: ANTI_REBOND_MS });
});

api.get('/resilience', (req, res) => res.json({
  disjoncteurs: Object.values(disjoncteurs).map(d => d.etatPublic()),
  fileRejeu
}));
api.put('/resilience/pannes/:service', (req, res) => {
  const d = disjoncteurs[req.params.service];
  if (!d) return res.status(404).json({ error: { code: 'SERVICE_INCONNU', message: 'Services : soap, rest, graphql' } });
  d.panneSimulee = !!req.body?.active;
  res.json(d.etatPublic());
});
api.post('/resilience/rejeu', async (req, res) => res.json(await rejouerFile()));

app.use('/api/orchestration', api);

app.get('/health', (req, res) => res.json({
  service: 'orchestrateur', status: 'UP', protocol: 'Orchestration (gRPC + SOAP + REST + GraphQL)',
  modeAuto, workflows: workflows.length, fileRejeu: fileRejeu.length,
  disjoncteurs: Object.fromEntries(Object.entries(disjoncteurs).map(([k, d]) => [k, d.etat])),
  uptimeSeconds: Math.floor(process.uptime())
}));

const server = app.listen(PORT, () => console.log(`[Orchestrateur] Service sur le port ${PORT}`));
function arret() { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); }
process.on('SIGTERM', arret);
process.on('SIGINT', arret);
