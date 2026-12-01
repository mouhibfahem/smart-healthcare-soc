/**
 * Service 4 — Télémétrie médicale & alertes temps réel (gRPC).
 * - Serveur gRPC natif (HTTP/2, Protobuf) sur GRPC_PORT : capteurs IoT et orchestrateur.
 * - Passerelle HTTP/WebSocket sur HTTP_PORT : le navigateur ne parle pas gRPC natif.
 */
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { grpc, pkg } = require('../../shared/grpc');
const { PATIENTS, trouverPatient } = require('../../shared/referentiel');
const { news2, anomaliesCritiques, triage } = require('../../shared/clinique');

const GRPC_PORT = process.env.GRPC_PORT || 50051;
const HTTP_PORT = process.env.HTTP_PORT || 8004;
const HISTORIQUE_MAX = 300;          // 5 minutes à 1 mesure/seconde
const DELAI_ENTRE_ALERTES_MS = 60000; // pas plus d'une alerte automatique par patient et par minute

const derniere = {};       // patientId -> Mesure
const historique = {};     // patientId -> Mesure[]
const alertes = [];        // plus récentes en premier
const capteurs = new Map();       // patientId -> flux bidirectionnel ouvert
const surveillants = new Map();   // patientId -> Set(flux serveur)
const abonnes = new Set();        // flux AbonnerAlertes
const derniereAlerteAuto = {};    // patientId -> timestamp
let wss;

function diffuser(evt) {
  if (!wss) return;
  const msg = JSON.stringify(evt);
  wss.clients.forEach(c => c.readyState === WebSocket.OPEN && c.send(msg));
}

function normaliser(m) {
  return {
    patient_id: m.patient_id,
    capteur_id: m.capteur_id || 'INCONNU',
    horodatage: m.horodatage || new Date().toISOString(),
    bpm: Math.round(m.bpm), spo2: Math.round(m.spo2),
    frequence_respiratoire: Math.round(m.frequence_respiratoire),
    tension_systolique: Math.round(m.tension_systolique), tension_diastolique: Math.round(m.tension_diastolique),
    temperature: Math.round(m.temperature * 10) / 10,
    conscience: m.conscience || 'A', chute: !!m.chute
  };
}

function traiterMesure(brute) {
  const m = normaliser(brute);
  const patient = trouverPatient(m.patient_id);
  if (!patient) return null;
  const echelle2 = patient.service === 'PNEUMOLOGIE';
  const v = { bpm: m.bpm, spo2: m.spo2, fr: m.frequence_respiratoire, sys: m.tension_systolique, dia: m.tension_diastolique, temp: m.temperature, conscience: m.conscience, chute: m.chute };
  const score = news2(v, { echelle2 });
  const anomalies = anomaliesCritiques(v);
  m.news2 = score.score;
  m.critique = anomalies.length > 0 || score.risque === 'ELEVE';

  derniere[m.patient_id] = m;
  (historique[m.patient_id] ||= []).push(m);
  if (historique[m.patient_id].length > HISTORIQUE_MAX) historique[m.patient_id].shift();

  diffuser({ type: 'mesure', data: m });
  (surveillants.get(m.patient_id) || new Set()).forEach(s => s.write(m));

  if (m.critique && Date.now() - (derniereAlerteAuto[m.patient_id] || 0) > DELAI_ENTRE_ALERTES_MS) {
    derniereAlerteAuto[m.patient_id] = Date.now();
    const principale = anomalies[0] || { type: 'DETERIORATION_NEWS2', valeur: `NEWS2 ${score.score}`, message: 'Score NEWS2 élevé' };
    creerAlerte({
      patient_id: m.patient_id, type: principale.type, valeur: principale.valeur,
      description: anomalies.length ? anomalies.map(a => a.message).join(', ') : principale.message,
      origine: 'CAPTEUR', mesure: m, news2: score.score, anomalies
    });
  }
  return m;
}

function creerAlerte({ patient_id, type, valeur, description, origine, mesure, news2: score, anomalies }) {
  const m = mesure || derniere[patient_id] || null;
  const s = score ?? (m ? m.news2 : 0);
  const alerte = {
    alerte_id: `ALT-${Date.now().toString(36).toUpperCase()}`,
    patient_id, type, valeur, description,
    horodatage: new Date().toISOString(),
    news2: s,
    priorite: triage(s, anomalies || [{ type }]).priorite,
    origine: origine || 'MANUELLE',
    mesure: m,
    acquittee: false
  };
  alertes.unshift(alerte);
  if (alertes.length > 100) alertes.pop();
  console.warn(`[gRPC] Alerte ${alerte.priorite} ${type} pour ${patient_id} (${origine})`);
  diffuser({ type: 'alerte', data: alerte });
  abonnes.forEach(a => a.write(alerte));
  return alerte;
}

// ------------------------------------------------------------------ gRPC
const implementation = {
  ConnecterCapteur(call) {
    let patientId = null;
    call.on('data', mesure => {
      if (!patientId) {
        patientId = mesure.patient_id;
        capteurs.set(patientId, call);
        console.log(`[gRPC] Capteur connecté : ${mesure.capteur_id} (${patientId})`);
        diffuser({ type: 'capteur', data: { patientId, connecte: true } });
      }
      traiterMesure(mesure);
    });
    const fin = () => {
      if (patientId && capteurs.get(patientId) === call) {
        capteurs.delete(patientId);
        diffuser({ type: 'capteur', data: { patientId, connecte: false } });
      }
    };
    call.on('end', () => { fin(); call.end(); });
    call.on('error', fin);
    call.on('cancelled', fin);
  },

  EnvoyerLotMesures(call, callback) {
    const lot = [];
    call.on('data', m => { const t = traiterMesure(m); if (t) lot.push(t); });
    call.on('end', () => {
      const n = lot.length || 1;
      callback(null, {
        patient_id: lot[0]?.patient_id || '',
        total_mesures: lot.length,
        mesures_critiques: lot.filter(m => m.critique).length,
        bpm_moyen: +(lot.reduce((a, m) => a + m.bpm, 0) / n).toFixed(1),
        spo2_moyen: +(lot.reduce((a, m) => a + m.spo2, 0) / n).toFixed(1),
        news2_max: Math.max(0, ...lot.map(m => m.news2))
      });
    });
  },

  SurveillerPatient(call) {
    const id = call.request.patient_id;
    if (!trouverPatient(id)) return call.destroy({ code: grpc.status.NOT_FOUND, details: `Patient inconnu : ${id}` });
    if (!surveillants.has(id)) surveillants.set(id, new Set());
    surveillants.get(id).add(call);
    if (derniere[id]) call.write(derniere[id]);
    call.on('cancelled', () => surveillants.get(id).delete(call));
  },

  AbonnerAlertes(call) {
    console.log(`[gRPC] Abonné aux alertes : ${call.request.abonne || 'anonyme'}`);
    abonnes.add(call);
    call.on('cancelled', () => abonnes.delete(call));
    call.on('error', () => abonnes.delete(call));
  },

  EmettreAlerte(call, callback) {
    const r = call.request;
    if (!trouverPatient(r.patient_id)) return callback({ code: grpc.status.NOT_FOUND, details: `Patient inconnu : ${r.patient_id}` });
    callback(null, creerAlerte({ ...r, origine: r.origine || 'MANUELLE' }));
  },

  DerniereMesure(call, callback) {
    const m = derniere[call.request.patient_id];
    if (!m) return callback({ code: grpc.status.NOT_FOUND, details: 'Aucune mesure pour ce patient' });
    callback(null, m);
  }
};

const grpcServer = new grpc.Server();
grpcServer.addService(pkg.TelemetrieService.service, implementation);
grpcServer.bindAsync(`0.0.0.0:${GRPC_PORT}`, grpc.ServerCredentials.createInsecure(), (err, port) => {
  if (err) { console.error('[gRPC] Échec du démarrage :', err.message); process.exit(1); }
  console.log(`[gRPC] Serveur HTTP/2 sur le port ${port}`);
});

// ------------------------------------------------------------------ Passerelle HTTP / WebSocket
const app = express();
app.use(express.json());

app.get('/api/telemetrie/patients', (req, res) => {
  res.json(PATIENTS.map(p => ({ patientId: p.id, capteurConnecte: capteurs.has(p.id), derniereMesure: derniere[p.id] || null })));
});

app.get('/api/telemetrie/patients/:id/historique', (req, res) => {
  if (!trouverPatient(req.params.id)) return res.status(404).json({ error: { code: 'PATIENT_INCONNU', message: 'Patient inconnu' } });
  const limite = Math.min(parseInt(req.query.limite, 10) || 120, HISTORIQUE_MAX);
  res.json((historique[req.params.id] || []).slice(-limite));
});

app.get('/api/telemetrie/alertes', (req, res) => {
  let list = alertes;
  if (req.query.patientId) list = list.filter(a => a.patient_id === req.query.patientId);
  res.json(list.slice(0, Math.min(parseInt(req.query.limite, 10) || 50, 100)));
});

app.patch('/api/telemetrie/alertes/:id', (req, res) => {
  const a = alertes.find(x => x.alerte_id === req.params.id);
  if (!a) return res.status(404).json({ error: { code: 'ALERTE_INCONNUE', message: 'Alerte introuvable' } });
  a.acquittee = req.body.acquittee !== false;
  diffuser({ type: 'alerte-maj', data: a });
  res.json(a);
});

const SCENARIOS = ['TACHYCARDIE', 'DESATURATION', 'CHUTE', 'ARRET_CARDIAQUE', 'CRISE_HYPERTENSIVE', 'HYPERTHERMIE'];

// Envoie une consigne au capteur via le flux bidirectionnel gRPC
app.post('/api/telemetrie/scenarios', (req, res) => {
  const { patientId, scenario, dureeSecondes = 25 } = req.body || {};
  if (!SCENARIOS.includes(scenario) && scenario !== 'RETOUR_NORMAL') {
    return res.status(400).json({ error: { code: 'SCENARIO_INVALIDE', message: `Scénarios possibles : ${SCENARIOS.join(', ')}` } });
  }
  const flux = capteurs.get(patientId);
  if (!flux) return res.status(409).json({ error: { code: 'CAPTEUR_DECONNECTE', message: `Aucun capteur connecté pour ${patientId}. Lancez le simulateur IoT.` } });
  const consigne = scenario === 'RETOUR_NORMAL'
    ? { patient_id: patientId, type: 'RETOUR_NORMAL', scenario: '', duree_secondes: 0 }
    : { patient_id: patientId, type: 'SCENARIO', scenario, duree_secondes: Math.min(Math.max(dureeSecondes, 10), 120) };
  flux.write(consigne);
  res.status(202).json({ envoyee: true, consigne });
});

app.get('/api/telemetrie/capteurs', (req, res) => res.json([...capteurs.keys()]));

app.get('/health', (req, res) => res.json({
  service: 'grpc-telemetrie', status: 'UP', protocol: 'gRPC / Protobuf (HTTP/2)',
  grpcPort: +GRPC_PORT, capteursConnectes: capteurs.size, abonnesAlertes: abonnes.size,
  uptimeSeconds: Math.floor(process.uptime())
}));

const httpServer = http.createServer(app);
wss = new WebSocket.Server({ server: httpServer, path: '/ws/telemetrie' });
wss.on('connection', ws => {
  ws.send(JSON.stringify({ type: 'snapshot', data: { mesures: Object.values(derniere), alertes: alertes.slice(0, 20), capteurs: [...capteurs.keys()] } }));
});

httpServer.listen(HTTP_PORT, () => console.log(`[gRPC] Passerelle HTTP/WebSocket sur le port ${HTTP_PORT}`));

function arret() {
  grpcServer.tryShutdown(() => {});
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', arret);
process.on('SIGINT', arret);
