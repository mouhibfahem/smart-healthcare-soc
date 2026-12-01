/**
 * Règles cliniques partagées : score NEWS2 (Royal College of Physicians, 2017)
 * et seuils d'alerte télémétrique. Utilisé par le service gRPC (détection)
 * et par l'orchestrateur (triage).
 */

// Échelle SpO2 n°2 du NEWS2 : patients hypercapniques (BPCO) dont la cible est 88–92 %.
function pointsSpo2(spo2, echelle2) {
  if (echelle2) {
    if (spo2 <= 83) return 3;
    if (spo2 <= 85) return 2;
    if (spo2 <= 87) return 1;
    return 0;
  }
  if (spo2 <= 91) return 3;
  if (spo2 <= 93) return 2;
  if (spo2 <= 95) return 1;
  return 0;
}

/** v = { bpm, spo2, fr, sys, temp, conscience } ; conscience : 'A' (alerte) ou C/V/P/U */
function news2(v, { echelle2 = false } = {}) {
  const detail = {};
  const fr = v.fr;
  detail.fr = fr <= 8 ? 3 : fr <= 11 ? 1 : fr <= 20 ? 0 : fr <= 24 ? 2 : 3;
  detail.spo2 = pointsSpo2(v.spo2, echelle2);
  const s = v.sys;
  detail.sys = s <= 90 ? 3 : s <= 100 ? 2 : s <= 110 ? 1 : s <= 219 ? 0 : 3;
  const h = v.bpm;
  detail.bpm = h <= 40 ? 3 : h <= 50 ? 1 : h <= 90 ? 0 : h <= 110 ? 1 : h <= 130 ? 2 : 3;
  detail.conscience = !v.conscience || v.conscience === 'A' ? 0 : 3;
  const t = v.temp;
  detail.temp = t <= 35 ? 3 : t <= 36 ? 1 : t <= 38 ? 0 : t <= 39 ? 1 : 2;

  const score = Object.values(detail).reduce((a, b) => a + b, 0);
  const unParametreA3 = Object.values(detail).some(x => x === 3);
  let risque = 'FAIBLE';
  if (score >= 7) risque = 'ELEVE';
  else if (score >= 5) risque = 'MOYEN';
  else if (unParametreA3) risque = 'FAIBLE_MOYEN';
  return { score, risque, detail };
}

/** Correspondance NEWS2 -> niveau de risque exposé par le tableau de bord. */
function niveauRisque(score, risque) {
  if (risque === 'ELEVE') return 'CRITIQUE';
  if (risque === 'MOYEN' || risque === 'FAIBLE_MOYEN') return 'MODERE';
  return 'STABLE';
}

/** Retourne la liste des anomalies critiques d'une mesure (vide si rien d'alarmant). */
function anomaliesCritiques(m) {
  const a = [];
  if (m.bpm === 0) a.push({ type: 'ARRET_CARDIAQUE', valeur: 'FC 0 bpm', message: 'Aucune activité cardiaque détectée' });
  else if (m.bpm > 140) a.push({ type: 'TACHYCARDIE', valeur: `FC ${m.bpm} bpm`, message: 'Tachycardie sévère' });
  else if (m.bpm < 40) a.push({ type: 'BRADYCARDIE', valeur: `FC ${m.bpm} bpm`, message: 'Bradycardie sévère' });
  if (m.spo2 < 88) a.push({ type: 'DESATURATION', valeur: `SpO₂ ${m.spo2} %`, message: 'Désaturation en oxygène' });
  if (m.sys > 0 && m.sys < 90) a.push({ type: 'HYPOTENSION', valeur: `PA ${m.sys}/${m.dia}`, message: 'Hypotension, risque de choc' });
  if (m.sys >= 180) a.push({ type: 'CRISE_HYPERTENSIVE', valeur: `PA ${m.sys}/${m.dia}`, message: 'Poussée hypertensive' });
  if (m.temp >= 39.5) a.push({ type: 'HYPERTHERMIE', valeur: `${m.temp} °C`, message: 'Fièvre élevée' });
  if (m.chute) a.push({ type: 'CHUTE', valeur: 'Accéléromètre', message: 'Chute détectée sans relevé' });
  return a;
}

/** Triage du régulateur : priorité et conduite à tenir dérivées du NEWS2 et des anomalies. */
function triage(score, anomalies) {
  const types = anomalies.map(a => a.type);
  let priorite = 'P3';
  if (score >= 7 || types.includes('ARRET_CARDIAQUE')) priorite = 'P1';
  else if (score >= 5 || anomalies.length) priorite = 'P2';

  const conduite = [];
  if (types.includes('ARRET_CARDIAQUE')) conduite.push('Réanimation cardio-pulmonaire guidée par téléphone, défibrillateur à bord');
  if (types.includes('TACHYCARDIE') || types.includes('BRADYCARDIE')) conduite.push('ECG 12 dérivations à l\'arrivée, scope continu');
  if (types.includes('DESATURATION')) conduite.push('Oxygénothérapie, objectif SpO₂ selon terrain');
  if (types.includes('HYPOTENSION')) conduite.push('Deux voies veineuses, remplissage prudent');
  if (types.includes('CHUTE')) conduite.push('Immobilisation, recherche de traumatisme crânien');
  if (types.includes('CRISE_HYPERTENSIVE')) conduite.push('Contrôle tensionnel, recherche de signes neurologiques');
  if (types.includes('HYPERTHERMIE')) conduite.push('Bilan infectieux, antipyrétique');
  if (!conduite.length) conduite.push('Surveillance rapprochée, réévaluation à 15 minutes');

  const orientation = priorite === 'P1' ? 'Salle de déchocage' : priorite === 'P2' ? 'Urgences, box de surveillance' : 'Consultation programmée';
  return { priorite, orientation, conduite };
}

module.exports = { news2, niveauRisque, anomaliesCritiques, triage };

// Auto-contrôle : `node shared/clinique.js`
if (require.main === module) {
  const assert = require('assert');
  assert.strictEqual(news2({ bpm: 75, spo2: 98, fr: 16, sys: 120, temp: 37, conscience: 'A' }).score, 0);
  const grave = news2({ bpm: 150, spo2: 85, fr: 28, sys: 85, temp: 39.5, conscience: 'V' });
  assert.strictEqual(grave.score, 3 + 3 + 3 + 3 + 3 + 2);
  assert.strictEqual(grave.risque, 'ELEVE');
  assert.strictEqual(news2({ bpm: 84, spo2: 89, fr: 18, sys: 126, temp: 36.9 }, { echelle2: true }).detail.spo2, 0);
  assert.strictEqual(news2({ bpm: 75, spo2: 98, fr: 16, sys: 120, temp: 37, conscience: 'U' }).risque, 'FAIBLE_MOYEN');
  assert.deepStrictEqual(anomaliesCritiques({ bpm: 80, spo2: 97, sys: 120, dia: 80, temp: 37 }), []);
  assert.strictEqual(triage(12, [{ type: 'TACHYCARDIE' }]).priorite, 'P1');
  console.log('clinique.js : auto-contrôle OK');
}
