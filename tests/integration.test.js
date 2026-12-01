/**
 * Tests d'intégration de la plateforme (à lancer pendant que `npm start` tourne).
 *   npm test                        -> cible http://localhost:8080
 *   GATEWAY_URL=https://... npm test -> cible un déploiement
 * Utilise le lanceur de tests intégré de Node (node:test).
 */
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const soap = require('soap');
const { client: clientGrpc } = require('../shared/grpc');

const G = (process.env.GATEWAY_URL || 'http://localhost:8080').replace(/\/$/, '');
const GRPC = process.env.GRPC_SERVER_URL || 'localhost:50051';
const jetons = {};

async function api(methode, chemin, { jeton, corps, entetes = {} } = {}) {
  const r = await fetch(G + chemin, {
    method: methode,
    headers: { ...(corps ? { 'content-type': 'application/json' } : {}), ...(jeton ? { authorization: `Bearer ${jeton}` } : {}), ...entetes },
    body: corps ? JSON.stringify(corps) : undefined
  });
  const texte = await r.text();
  let data = null;
  try { data = texte ? JSON.parse(texte) : null; } catch { data = texte; }
  return { status: r.status, data, headers: r.headers };
}

async function connexion(identifiant, motDePasse) {
  const r = await api('POST', '/api/auth/login', { corps: { identifiant, motDePasse } });
  assert.equal(r.status, 200, `connexion ${identifiant}`);
  return r.data.jeton;
}

const gql = (query, variables) => api('POST', '/graphql', { jeton: jetons.medecin, corps: { query, variables } });
const attendre = ms => new Promise(r => setTimeout(r, ms));

before(async () => {
  jetons.medecin = await connexion('dr.benamor', 'medecin2026');
  jetons.admin = await connexion('admin', 'admin2026');
  jetons.patient = await connexion('pat-1001', 'patient2026');
});

describe('API Gateway', () => {
  test('les 5 services sont joignables', async () => {
    const r = await api('GET', '/api/gateway/health');
    assert.equal(r.status, 200);
    for (const s of r.data.services) assert.equal(s.status, 'UP', `${s.service} est ${s.status}`);
  });

  test('mauvais mot de passe : 401', async () => {
    const r = await api('POST', '/api/auth/login', { corps: { identifiant: 'admin', motDePasse: 'faux' } });
    assert.equal(r.status, 401);
  });

  test('sans jeton : 401 sur les quatre protocoles', async () => {
    assert.equal((await api('GET', '/api/rendezvous')).status, 401);
    assert.equal((await api('POST', '/graphql', { corps: { query: '{ statistiques { totalPatients } }' } })).status, 401);
    assert.equal((await api('GET', '/api/telemetrie/alertes')).status, 401);
    assert.equal((await api('POST', '/ws/dossier', { corps: {} })).status, 401);
  });

  test('un patient ne voit pas le dossier d\'un autre patient', async () => {
    assert.equal((await api('GET', '/api/patients/PAT-1001', { jeton: jetons.patient })).status, 200);
    assert.equal((await api('GET', '/api/patients/PAT-1002', { jeton: jetons.patient })).status, 403);
    assert.equal((await api('GET', '/api/ambulances', { jeton: jetons.patient })).status, 403);
  });

  test('les en-têtes d\'identité envoyés par le client sont ignorés', async () => {
    const r = await api('GET', '/api/patients/PAT-1002', { jeton: jetons.patient, entetes: { 'x-user-role': 'ADMIN', 'x-patient-id': 'PAT-1002' } });
    assert.equal(r.status, 403);
  });

  test('chaque réponse porte un identifiant de corrélation', async () => {
    const r = await api('GET', '/api/praticiens', { jeton: jetons.medecin });
    assert.match(r.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
  });

  test('les contrats sont publics', async () => {
    for (const c of ['/ws/dossier?wsdl', '/schema.graphql', '/contracts/telemetrie.proto', '/docs/']) {
      assert.equal((await api('GET', c)).status, 200, c);
    }
  });
});

describe('SOAP — dossier et CNAM', () => {
  let c;
  before(async () => {
    c = await soap.createClientAsync(`${G}/ws/dossier?wsdl`, { endpoint: `${G}/ws/dossier`, wsdl_headers: {} });
    c.addHttpHeader('Authorization', `Bearer ${jetons.medecin}`);
  });

  test('sans WS-Security : SOAP Fault', async () => {
    await assert.rejects(c.consulterDossierAsync({ patientId: 'PAT-1001' }), e => /AuthenticationFailure|Invalid username/.test(e.message + JSON.stringify(e.root || {})));
  });

  test('consulterDossier puis verifierDroitsCNAM', async () => {
    c.setSecurity(new soap.WSSecurity('hopital-matri', 'cnam-demo-2026', { passwordType: 'PasswordText', hasTimeStamp: false }));
    const [d] = await c.consulterDossierAsync({ patientId: 'PAT-1005' });
    assert.equal(d.nom, 'Youssef Hammami');
    const [v] = await c.verifierDroitsCNAMAsync({ patientId: 'PAT-1005', codeVignette: d.codeVignette, acte: { lettreCle: 'CS', coefficient: 1 } });
    assert.equal(v.droitsOuverts, true);
    assert.equal(v.garantie.tauxRemboursement, 0.5);
    assert.equal(v.garantie.resteACharge, 25);
  });

  test('feuille de soins : signature valide, puis altérée', async () => {
    const [f] = await c.emettreFeuilleDeSoinsAsync({ patientId: 'PAT-1001', praticien: 'Test', acte: { lettreCle: 'C', coefficient: 1 }, dateActe: '2026-12-01' });
    assert.match(f.numeroFeuille, /^FS-2026-\d{6}$/);
    const [ok] = await c.verifierFeuilleDeSoinsAsync({ numeroFeuille: f.numeroFeuille, signature: f.signature });
    assert.equal(ok.signatureValide, true);
    const altere = (f.signature[0] === 'a' ? 'b' : 'a') + f.signature.slice(1);
    const [ko] = await c.verifierFeuilleDeSoinsAsync({ numeroFeuille: f.numeroFeuille, signature: altere });
    assert.equal(ko.signatureValide, false);
  });

  test('patient inconnu : SOAP Fault explicite', async () => {
    await assert.rejects(c.consulterHistoriqueAsync({ patientId: 'PAT-9999' }), e => JSON.stringify(e.root || {}).includes('Patient inconnu'));
  });
});

describe('REST — portail et rendez-vous', () => {
  let creneau, rdv;
  test('créneaux disponibles', async () => {
    const r = await api('GET', '/api/creneaux?praticienId=PR-06', { jeton: jetons.patient });
    assert.equal(r.status, 200);
    assert.ok(r.data.length > 0);
    creneau = r.data[r.data.length - 1].debut;
  });

  test('réservation : 201 avec Location, puis 409 sur le même créneau', async () => {
    const r = await api('POST', '/api/rendezvous', { jeton: jetons.patient, corps: { praticienId: 'PR-06', debut: creneau, motif: 'test' } });
    assert.equal(r.status, 201);
    assert.equal(r.data.patientId, 'PAT-1001', 'le patient est imposé par la Gateway');
    assert.equal(r.headers.get('location'), `/api/rendezvous/${r.data.id}`);
    rdv = r.data;
    const doublon = await api('POST', '/api/rendezvous', { jeton: jetons.medecin, corps: { patientId: 'PAT-1002', praticienId: 'PR-06', debut: creneau } });
    assert.equal(doublon.status, 409);
  });

  test('validation : 422 sur un téléphone invalide', async () => {
    const r = await api('PATCH', '/api/patients/PAT-1001', { jeton: jetons.patient, corps: { telephone: '123' } });
    assert.equal(r.status, 422);
  });

  test('annulation : 204 puis statut ANNULE', async () => {
    assert.equal((await api('DELETE', `/api/rendezvous/${rdv.id}`, { jeton: jetons.patient })).status, 204);
    assert.equal((await api('GET', `/api/rendezvous/${rdv.id}`, { jeton: jetons.patient })).data.statut, 'ANNULE');
  });
});

describe('GraphQL — consolidation', () => {
  test('filtre dynamique par service', async () => {
    const r = await gql('{ patients(filtre: { service: CARDIOLOGIE }) { id service } }');
    assert.equal(r.status, 200);
    assert.ok(r.data.data.patients.length >= 2);
    assert.ok(r.data.data.patients.every(p => p.service === 'CARDIOLOGIE'));
  });

  test('dossier consolidé en une requête (référentiel + REST + gRPC)', async () => {
    const r = await gql('query($id: ID!) { patient(id: $id) { nom traitements { medicament } rendezVous { debut } derniereConstante { bpm } resumeSoins { nbMesures } } }', { id: 'PAT-1001' });
    const p = r.data.data.patient;
    assert.equal(p.nom, 'Mohamed Ben Salah');
    assert.ok(p.traitements.length > 0);
    assert.ok(Array.isArray(p.rendezVous));
    assert.ok(p.derniereConstante && p.derniereConstante.bpm >= 0, 'le simulateur IoT doit tourner');
  });

  test('erreur de schéma renvoyée proprement', async () => {
    const r = await gql('{ patients { champInexistant } }');
    assert.ok(r.data.errors?.length);
  });
});

describe('gRPC — télémétrie', () => {
  const stub = clientGrpc(GRPC);

  test('unaire : DerniereMesure', async () => {
    const m = await new Promise((ok, ko) => stub.DerniereMesure({ patient_id: 'PAT-1002' }, (e, r) => e ? ko(e) : ok(r)));
    assert.equal(m.patient_id, 'PAT-1002');
    assert.ok(m.bpm > 0);
  });

  test('flux client : EnvoyerLotMesures', async () => {
    const bilan = await new Promise((ok, ko) => {
      const flux = stub.EnvoyerLotMesures((e, r) => e ? ko(e) : ok(r));
      for (let i = 0; i < 5; i++) flux.write({ patient_id: 'PAT-1006', capteur_id: 'TEST', bpm: 80, spo2: 97, frequence_respiratoire: 16, tension_systolique: 130, tension_diastolique: 80, temperature: 36.8, conscience: 'A' });
      flux.end();
    });
    assert.equal(bilan.total_mesures, 5);
    assert.equal(bilan.mesures_critiques, 0);
  });

  test('flux serveur : SurveillerPatient reçoit des mesures', async () => {
    const m = await new Promise((ok, ko) => {
      const flux = stub.SurveillerPatient({ patient_id: 'PAT-1004' });
      flux.on('data', d => { ok(d); flux.cancel(); });
      flux.on('error', e => e.code !== 1 && ko(e)); // 1 = CANCELLED
    });
    assert.equal(m.patient_id, 'PAT-1004');
  });
});

describe('Orchestration et résilience', () => {
  const lancer = patientId => api('POST', '/api/orchestration/workflows', { jeton: jetons.medecin, corps: { patientId } });
  const panne = active => api('PUT', '/api/orchestration/resilience/pannes/soap', { jeton: jetons.admin, corps: { active } });

  test('workflow nominal : 4 étapes réussies dans l\'ordre gRPC, SOAP, REST, GraphQL', async () => {
    const r = await lancer('PAT-1003');
    assert.equal(r.status, 201);
    assert.equal(r.data.statut, 'TERMINE', JSON.stringify(r.data.etapes.map(e => [e.protocole, e.statut, e.erreur])));
    assert.deepEqual(r.data.etapes.map(e => e.protocole), ['gRPC', 'SOAP', 'REST', 'GraphQL']);
    assert.match(r.data.resultat.numeroFeuilleSoins, /^FS-/);
    assert.match(r.data.resultat.ficheId, /^FICHE-/);
  });

  test('un médecin ne peut pas injecter de panne', async () => {
    const r = await api('PUT', '/api/orchestration/resilience/pannes/soap', { jeton: jetons.medecin, corps: { active: true } });
    assert.equal(r.status, 403);
  });

  test('panne SOAP : mode dégradé, ambulance envoyée, facturation mise en file puis rejouée', async () => {
    await panne(true);
    try {
      const r = await lancer('PAT-1004');
      assert.equal(r.data.statut, 'DEGRADE');
      assert.equal(r.data.etapes[1].statut, 'DEGRADE');
      assert.equal(r.data.etapes[2].statut, 'SUCCES', 'l\'ambulance part malgré la panne');
      const res = await api('GET', '/api/orchestration/resilience', { jeton: jetons.medecin });
      assert.ok(res.data.fileRejeu.some(i => i.workflowId === r.data.id));
    } finally { await panne(false); }
    // le disjoncteur peut être ouvert : on attend la fin du délai puis on rejoue
    let restants = 1;
    for (let i = 0; i < 20 && restants > 0; i++) {
      restants = (await api('POST', '/api/orchestration/resilience/rejeu', { jeton: jetons.medecin })).data.restants;
      if (restants) await attendre(1000);
    }
    assert.equal(restants, 0);
  });

  test('alerte capteur : le workflow démarre tout seul', { timeout: 40000 }, async () => {
    const debut = new Date().toISOString();
    const r = await api('POST', '/api/telemetrie/scenarios', { jeton: jetons.medecin, corps: { patientId: 'PAT-1006', scenario: 'DESATURATION', dureeSecondes: 15 } });
    assert.equal(r.status, 202);
    let wf;
    for (let i = 0; i < 30 && !wf; i++) {
      await attendre(1000);
      const l = (await api('GET', '/api/orchestration/workflows', { jeton: jetons.medecin })).data;
      wf = l.find(w => w.patientId === 'PAT-1006' && w.declencheur === 'AUTOMATIQUE' && w.debut >= debut);
      // anti-rebond : un workflow automatique récent pour ce patient compte aussi
      wf ||= l.find(w => w.patientId === 'PAT-1006' && w.declencheur === 'AUTOMATIQUE' && Date.now() - Date.parse(w.debut) < 90000);
    }
    assert.ok(wf, 'aucun workflow automatique');
    assert.equal(wf.etapes[0].protocole, 'gRPC');
    await api('POST', '/api/telemetrie/scenarios', { jeton: jetons.medecin, corps: { patientId: 'PAT-1006', scenario: 'RETOUR_NORMAL' } });
  });
});
