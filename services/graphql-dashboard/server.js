/**
 * Service 3 — Tableau de bord médical & consolidation (GraphQL).
 * Agrège à la demande : référentiel clinique + télémétrie (gRPC, via sa passerelle HTTP)
 * + rendez-vous/prescriptions (REST) + fiches d'intervention (stockées ici).
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { buildSchema, graphql, GraphQLError } = require('graphql');
const { PATIENTS, trouverPatient, age } = require('../../shared/referentiel');
const { news2, niveauRisque } = require('../../shared/clinique');

const PORT = process.env.PORT || 8003;
const TELEMETRIE_URL = process.env.TELEMETRIE_URL || 'http://localhost:8004';
const REST_URL = process.env.REST_URL || 'http://localhost:8002';
const typeDefs = fs.readFileSync(path.join(__dirname, '..', '..', 'contracts', 'schema.graphql'), 'utf8');
const schema = buildSchema(typeDefs);

const fiches = [];
let seqFiche = 0;

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(2000) });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.json();
}

/** Contexte par requête : chaque source n'est appelée qu'une fois (mémoïsation). */
function contexte() {
  const memo = new Map();
  const une = (cle, fn) => { if (!memo.has(cle)) memo.set(cle, fn()); return memo.get(cle); };
  return {
    sourcesIndisponibles: new Set(),
    async source(nom, cle, fn, defaut) {
      try { return await une(cle, fn); } catch (e) { this.sourcesIndisponibles.add(nom); return defaut; }
    },
    telemetrie() { return this.source('telemetrie', 'tel', () => getJson(`${TELEMETRIE_URL}/api/telemetrie/patients`), []); },
    alertes() { return this.source('telemetrie', 'alertes', () => getJson(`${TELEMETRIE_URL}/api/telemetrie/alertes?limite=100`), []); },
    historique(id, n) { return this.source('telemetrie', `h:${id}:${n}`, () => getJson(`${TELEMETRIE_URL}/api/telemetrie/patients/${id}/historique?limite=${n}`), []); },
    rendezVous() { return this.source('rest', 'rdv', () => getJson(`${REST_URL}/api/rendezvous`), []); }
  };
}

const versConstantes = m => m && ({
  horodatage: m.horodatage, bpm: m.bpm, spo2: m.spo2, frequenceRespiratoire: m.frequence_respiratoire,
  tensionSystolique: m.tension_systolique, tensionDiastolique: m.tension_diastolique,
  temperature: m.temperature, conscience: m.conscience, news2: m.news2, critique: m.critique
});

const versAlerte = a => ({
  id: a.alerte_id, patientId: a.patient_id, type: a.type, valeur: a.valeur, description: a.description,
  horodatage: a.horodatage, priorite: a.priorite, news2: a.news2, origine: a.origine, acquittee: !!a.acquittee,
  patient: () => vuePatient(trouverPatient(a.patient_id))
});

const versFiche = f => ({ ...f, patient: () => vuePatient(trouverPatient(f.patientId)) });

// Vue GraphQL d'un patient : les champs coûteux sont des fonctions, résolues seulement si demandées
function vuePatient(p) {
  if (!p) return null;
  const mesure = async ctx => (await ctx.telemetrie()).find(t => t.patientId === p.id);
  const risque = async ctx => {
    const m = (await mesure(ctx))?.derniereMesure;
    if (!m) return { score: null, niveau: 'STABLE' };
    const s = news2({ bpm: m.bpm, spo2: m.spo2, fr: m.frequence_respiratoire, sys: m.tension_systolique, temp: m.temperature, conscience: m.conscience }, { echelle2: p.service === 'PNEUMOLOGIE' });
    return { score: s.score, niveau: niveauRisque(s.score, s.risque) };
  };
  return {
    id: p.id, nom: p.nom, age: age(p.dateNaissance), sexe: p.sexe, groupeSanguin: p.groupeSanguin,
    service: p.service, pathologies: p.pathologies, codesCIM10: p.codesCIM10,
    medecinTraitant: p.medecinTraitant, domicile: p.domicile, traitements: p.traitements,
    _risque: risque,
    niveauRisque: async (_, ctx) => (await risque(ctx)).niveau,
    news2: async (_, ctx) => (await risque(ctx)).score,
    capteurConnecte: async (_, ctx) => !!(await mesure(ctx))?.capteurConnecte,
    derniereConstante: async (_, ctx) => versConstantes((await mesure(ctx))?.derniereMesure),
    constantes: async ({ limite }, ctx) => (await ctx.historique(p.id, Math.min(limite, 300))).map(versConstantes),
    alertes: async ({ limite }, ctx) => (await ctx.alertes()).filter(a => a.patient_id === p.id).slice(0, limite).map(versAlerte),
    rendezVous: async (_, ctx) => (await ctx.rendezVous()).filter(r => r.patientId === p.id && r.statut !== 'ANNULE'),
    fichesIntervention: () => fiches.filter(f => f.patientId === p.id).map(versFiche),
    resumeSoins: async ({ minutes }, ctx) => {
      const n = Math.min(Math.max(minutes, 1), 5) * 60;
      const h = await ctx.historique(p.id, n);
      const depuis = Date.now() - minutes * 60000;
      const moy = xs => xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : null;
      const bpm = h.map(m => m.bpm), spo2 = h.map(m => m.spo2);
      return {
        periodeMinutes: minutes, nbMesures: h.length,
        bpmMoyen: moy(bpm), bpmMin: h.length ? Math.min(...bpm) : null, bpmMax: h.length ? Math.max(...bpm) : null,
        spo2Moyen: moy(spo2), spo2Min: h.length ? Math.min(...spo2) : null,
        news2Max: h.length ? Math.max(...h.map(m => m.news2)) : null,
        nbMesuresCritiques: h.filter(m => m.critique).length,
        nbAlertes: (await ctx.alertes()).filter(a => a.patient_id === p.id && Date.parse(a.horodatage) >= depuis).length,
        nbInterventions: fiches.filter(f => f.patientId === p.id).length
      };
    }
  };
}

const ORDRE = { CRITIQUE: 0, MODERE: 1, STABLE: 2 };

const root = {
  async patients({ filtre = {} }, ctx) {
    let liste = PATIENTS.filter(p => !filtre.service || p.service === filtre.service);
    if (filtre.recherche) {
      const q = filtre.recherche.toLowerCase();
      liste = liste.filter(p => [p.nom, ...p.pathologies, ...p.codesCIM10].some(x => x.toLowerCase().includes(q)));
    }
    const vues = liste.map(vuePatient);
    const risques = await Promise.all(vues.map(v => v._risque(ctx)));
    return vues
      .map((v, i) => ({ v, r: risques[i] }))
      .filter(({ r }) => (!filtre.niveauRisque || r.niveau === filtre.niveauRisque) && (filtre.news2Min == null || (r.score ?? 0) >= filtre.news2Min))
      .sort((a, b) => ORDRE[a.r.niveau] - ORDRE[b.r.niveau] || (b.r.score ?? 0) - (a.r.score ?? 0))
      .map(({ v }) => v);
  },

  patient({ id }) {
    return vuePatient(trouverPatient(id));
  },

  async alertes({ limite, nonAcquittees }, ctx) {
    return (await ctx.alertes()).filter(a => !nonAcquittees || !a.acquittee).slice(0, limite).map(versAlerte);
  },

  fichesIntervention({ statut, limite }) {
    return fiches.filter(f => !statut || f.statut === statut).slice(0, limite).map(versFiche);
  },

  async statistiques(_, ctx) {
    const vues = PATIENTS.map(vuePatient);
    const risques = await Promise.all(vues.map(v => v._risque(ctx)));
    const tel = await ctx.telemetrie();
    const scores = risques.map(r => r.score).filter(s => s != null);
    return {
      totalPatients: PATIENTS.length,
      capteursConnectes: tel.filter(t => t.capteurConnecte).length,
      news2Moyen: scores.length ? +(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : 0,
      parNiveau: ['CRITIQUE', 'MODERE', 'STABLE'].map(n => ({ niveau: n, total: risques.filter(r => r.niveau === n).length })),
      parService: [...new Set(PATIENTS.map(p => p.service))].map(s => ({
        service: s,
        total: PATIENTS.filter(p => p.service === s).length,
        critiques: PATIENTS.filter((p, i) => p.service === s && risques[i].niveau === 'CRITIQUE').length
      })),
      alertesNonAcquittees: (await ctx.alertes()).filter(a => !a.acquittee).length,
      interventionsOuvertes: fiches.filter(f => f.statut !== 'CLOTUREE').length
    };
  },

  creerFicheIntervention({ input }) {
    if (!trouverPatient(input.patientId)) throw new GraphQLError(`Patient inconnu : ${input.patientId}`, { extensions: { code: 'PATIENT_INCONNU' } });
    const f = { id: `FICHE-${String(++seqFiche).padStart(4, '0')}`, creeLe: new Date().toISOString(), statut: 'OUVERTE', ...input };
    fiches.unshift(f);
    if (fiches.length > 200) fiches.pop();
    return versFiche(f);
  },

  mettreAJourFiche({ id, statut }) {
    const f = fiches.find(x => x.id === id);
    if (!f) throw new GraphQLError(`Fiche inconnue : ${id}`, { extensions: { code: 'FICHE_INCONNUE' } });
    f.statut = statut;
    return versFiche(f);
  }
};

const app = express();
app.use(express.json({ limit: '100kb' }));

app.post('/graphql', async (req, res) => {
  const { query, variables, operationName } = req.body || {};
  if (!query) return res.status(400).json({ errors: [{ message: 'Le champ "query" est obligatoire' }] });
  const ctx = contexte();
  const result = await graphql({ schema, source: query, rootValue: root, contextValue: ctx, variableValues: variables, operationName });
  // Consolidation tolérante aux pannes : on signale les sources indisponibles sans faire échouer la requête
  if (ctx.sourcesIndisponibles.size) result.extensions = { sourcesIndisponibles: [...ctx.sourcesIndisponibles] };
  res.json(result);
});

app.get('/schema.graphql', (req, res) => res.type('text/plain').send(typeDefs));

app.get('/health', (req, res) => res.json({
  service: 'graphql-dashboard', status: 'UP', protocol: 'GraphQL (SDL)',
  fichesIntervention: fiches.length, uptimeSeconds: Math.floor(process.uptime())
}));

const server = app.listen(PORT, () => console.log(`[GraphQL] Service sur le port ${PORT} — POST /graphql`));
function arret() { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); }
process.on('SIGTERM', arret);
process.on('SIGINT', arret);
