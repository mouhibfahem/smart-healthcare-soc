/**
 * Simulateur de capteurs IoT médicaux (client gRPC).
 *
 *   node iot_simulator.js                 -> tous les patients, flux bidirectionnel continu (mode par défaut)
 *   node iot_simulator.js lot PAT-1001    -> flux client : 20 mesures puis bilan
 *   node iot_simulator.js alerte PAT-1001 -> appel unaire EmettreAlerte
 */
const { client } = require('../../shared/grpc');
const { PATIENTS } = require('../../shared/referentiel');

const ADRESSE = process.env.GRPC_SERVER_URL || 'localhost:50051';
const PERIODE_MS = +(process.env.IOT_PERIODE_MS || 1000);
const stub = client(ADRESSE);
const [mode = 'flotte', cible = 'PAT-1001'] = process.argv.slice(2);

const bruit = (amplitude) => (Math.random() - 0.5) * 2 * amplitude;
const borne = (x, min, max) => Math.max(min, Math.min(max, x));

// Valeurs visées par chaque scénario à son pic (progression linéaire puis plateau)
const SCENARIOS = {
  TACHYCARDIE: { bpm: 168, spo2: -4, fr: 26, sys: -18 },
  DESATURATION: { spo2: 82, bpm: 118, fr: 30 },
  CHUTE: { chute: true, bpm: 112, conscience: 'C' },
  ARRET_CARDIAQUE: { bpm: 0, spo2: 70, fr: 4, sys: 50, conscience: 'U' },
  CRISE_HYPERTENSIVE: { sys: 205, dia: 118, bpm: 104 },
  HYPERTHERMIE: { temp: 40.1, bpm: 122, fr: 24 }
};

class Capteur {
  constructor(p) {
    this.p = p;
    this.etat = { ...p.base };
    this.episode = null; // { scenario, debut, duree }
  }

  mesure() {
    const b = this.p.base;
    const e = this.etat;
    // marche aléatoire ramenée vers la valeur de base
    e.bpm += (b.bpm - e.bpm) * 0.2 + bruit(2);
    e.spo2 += (b.spo2 - e.spo2) * 0.3 + bruit(0.6);
    e.fr += (b.fr - e.fr) * 0.3 + bruit(0.6);
    e.sys += (b.sys - e.sys) * 0.2 + bruit(2);
    e.dia += (b.dia - e.dia) * 0.2 + bruit(1.5);
    e.temp += (b.temp - e.temp) * 0.1 + bruit(0.04);

    const m = { bpm: e.bpm, spo2: e.spo2, fr: e.fr, sys: e.sys, dia: e.dia, temp: e.temp, conscience: 'A', chute: false };

    if (this.episode) {
      const ecoule = (Date.now() - this.episode.debut) / 1000;
      if (ecoule > this.episode.duree) {
        console.log(`[IoT] ${this.p.id} : fin de l'épisode ${this.episode.scenario}`);
        this.episode = null;
      } else {
        const k = Math.min(1, ecoule / 6); // pic atteint en 6 secondes
        const cibleEp = SCENARIOS[this.episode.scenario];
        for (const [cle, val] of Object.entries(cibleEp)) {
          if (cle === 'chute') m.chute = ecoule < 3; // l'accéléromètre signale l'impact
          else if (cle === 'conscience') m.conscience = k > 0.5 ? val : 'A';
          else if (cle === 'spo2' && val < 0) m.spo2 = m.spo2 + val * k;
          else if (cle === 'sys' && val < 0) m.sys = m.sys + val * k;
          else m[cle] = m[cle] + (val - m[cle]) * k + (val === 0 ? 0 : bruit(1.5));
        }
      }
    }

    return {
      patient_id: this.p.id,
      capteur_id: this.p.capteur,
      horodatage: new Date().toISOString(),
      bpm: Math.round(borne(m.bpm, 0, 230)),
      spo2: Math.round(borne(m.spo2, 50, 100)),
      frequence_respiratoire: Math.round(borne(m.fr, 0, 50)),
      tension_systolique: Math.round(borne(m.sys, 40, 240)),
      tension_diastolique: Math.round(borne(m.dia, 25, 140)),
      temperature: Math.round(borne(m.temp, 34, 42) * 10) / 10,
      conscience: m.conscience,
      chute: m.chute
    };
  }

  // Flux bidirectionnel : reconnexion automatique si la centrale redémarre
  connecter() {
    const flux = stub.ConnecterCapteur();
    flux.on('data', consigne => {
      if (consigne.type === 'SCENARIO' && SCENARIOS[consigne.scenario]) {
        console.log(`[IoT] ${this.p.id} : consigne reçue -> ${consigne.scenario} (${consigne.duree_secondes}s)`);
        this.episode = { scenario: consigne.scenario, debut: Date.now(), duree: consigne.duree_secondes || 25 };
      } else if (consigne.type === 'RETOUR_NORMAL') {
        this.episode = null;
      }
    });
    const timer = setInterval(() => flux.write(this.mesure()), PERIODE_MS);
    let relance = false;
    const relancer = () => {
      if (relance) return; // 'error' et 'end' peuvent arriver tous les deux
      relance = true;
      clearInterval(timer);
      setTimeout(() => this.connecter(), 3000);
    };
    flux.on('error', err => { console.warn(`[IoT] ${this.p.id} : centrale injoignable (${err.code}), nouvelle tentative dans 3 s`); relancer(); });
    flux.on('end', relancer);
  }
}

if (mode === 'flotte') {
  console.log(`[IoT] ${PATIENTS.length} capteurs connectés en flux bidirectionnel vers ${ADRESSE}`);
  PATIENTS.forEach((p, i) => setTimeout(() => new Capteur(p).connecter(), i * 150));
} else if (mode === 'lot') {
  const p = PATIENTS.find(x => x.id === cible) || PATIENTS[0];
  const capteur = new Capteur(p);
  const flux = stub.EnvoyerLotMesures((err, bilan) => {
    if (err) console.error('[IoT] Erreur :', err.message);
    else console.log('[IoT] Bilan renvoyé par la centrale :', bilan);
    process.exit(err ? 1 : 0);
  });
  for (let i = 0; i < 20; i++) flux.write(capteur.mesure());
  flux.end();
} else if (mode === 'alerte') {
  stub.EmettreAlerte({ patient_id: cible, type: 'TACHYCARDIE', valeur: 'FC 168 bpm', description: 'Alerte émise depuis le simulateur', origine: 'MANUELLE' }, (err, alerte) => {
    if (err) console.error('[IoT] Erreur :', err.message);
    else console.log('[IoT] Alerte enregistrée :', alerte.alerte_id, alerte.priorite);
    process.exit(err ? 1 : 0);
  });
} else {
  console.error('Modes : flotte | lot <patientId> | alerte <patientId>');
  process.exit(1);
}
