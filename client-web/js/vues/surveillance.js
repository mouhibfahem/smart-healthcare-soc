import { http, bus } from '../api.js';
import { esc, niveauVital, newsBadge, libelleAlerte, heure, chipStatut, toast, toastErreur, LIBELLES_SERVICE } from '../ui.js';
import { TraceEcg } from '../ecg.js';
import { ouvrirDossier } from '../dossier.js';

const SCENARIOS = [
  ['TACHYCARDIE', 'Tachycardie'],
  ['DESATURATION', 'Désaturation'],
  ['ARRET_CARDIAQUE', 'Arrêt cardiaque'],
  ['CHUTE', 'Chute'],
  ['CRISE_HYPERTENSIVE', 'Crise hypertensive'],
  ['HYPERTHERMIE', 'Hyperthermie']
];

export default async function surveillance(el, { etat, nomPatient }) {
  el.innerHTML = `
    <div class="banner" style="background:var(--info-bg);color:var(--info)">
      Chaque capteur envoie une mesure par seconde au serveur gRPC (flux bidirectionnel). « Simuler » renvoie une consigne au capteur par ce même flux :
      dès qu'un seuil critique est franchi, le serveur émet une alerte et l'orchestrateur lance la prise en charge.
    </div>
    <div class="monitors" id="monitors"></div>
    <section class="panel">
      <div class="panel-head"><h2>Alertes</h2><span class="hint">Détectées par le serveur gRPC ou émises par le régulateur</span></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Heure</th><th>Priorité</th><th>Patient</th><th>Événement</th><th>Valeur</th><th>NEWS2</th><th>Origine</th><th></th></tr></thead>
        <tbody id="alertes"></tbody>
      </table></div>
    </section>`;

  const grille = el.querySelector('#monitors');
  const cartes = new Map();

  for (const p of etat.patients.values()) {
    const c = document.createElement('article');
    c.className = 'panel monitor';
    c.innerHTML = `
      <div class="monitor-head">
        <h3>${esc(p.nom)}</h3>
        <span class="meta">${esc(LIBELLES_SERVICE[p.service] || p.service)} · ${p.age} ans · ${esc(p.pathologies[0])}</span>
        <div class="right"><span data-k="capteur"></span><span data-k="news"></span></div>
      </div>
      <div class="monitor-body">
        <canvas aria-label="Tracé ECG reconstitué de ${esc(p.nom)}"></canvas>
        <div class="monitor-vitals">
          <div class="vital wide" data-v="bpm"><span class="lbl">Fréquence cardiaque</span><span><span class="val"></span><span class="unit">bpm</span></span></div>
          <div class="vital" data-v="spo2"><span class="lbl">SpO₂</span><span><span class="val"></span><span class="unit">%</span></span></div>
          <div class="vital" data-v="fr"><span class="lbl">Resp.</span><span><span class="val"></span><span class="unit">/min</span></span></div>
          <div class="vital" data-v="sys"><span class="lbl">Pression art.</span><span><span class="val"></span></span></div>
          <div class="vital" data-v="temp"><span class="lbl">Temp.</span><span><span class="val"></span><span class="unit">°C</span></span></div>
        </div>
      </div>
      <div class="monitor-foot">
        <label class="sr-only" for="sc-${p.id}">Épisode à simuler</label>
        <select class="select" id="sc-${p.id}">${SCENARIOS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
        <button class="btn btn-s" data-act="simuler">Simuler l'épisode</button>
        <button class="btn btn-ghost btn-s" data-act="normal">Retour à la normale</button>
        <button class="btn btn-ghost btn-s" data-act="dossier" style="margin-left:auto">Dossier</button>
      </div>`;
    grille.append(c);
    cartes.set(p.id, c);
    new TraceEcg(c.querySelector('canvas'), { bpm: () => etat.mesures.get(p.id)?.bpm ?? 0, mmPx: 3.2 });

    c.querySelector('.monitor-foot').onclick = async e => {
      const act = e.target.closest('button')?.dataset.act;
      if (!act) return;
      if (act === 'dossier') return ouvrirDossier(p.id);
      const scenario = act === 'normal' ? 'RETOUR_NORMAL' : c.querySelector('select').value;
      try {
        await http('POST', '/api/telemetrie/scenarios', { patientId: p.id, scenario, dureeSecondes: 30 });
        toast({ titre: act === 'normal' ? 'Consigne envoyée au capteur' : `Épisode « ${SCENARIOS.find(s => s[0] === scenario)[1]} » transmis`, texte: `${p.nom} — via le flux bidirectionnel gRPC`, ton: 'ok' });
      } catch (ex) { toastErreur(ex, 'Consigne non transmise'); }
    };
  }

  function majMoniteurs() {
    for (const [id, c] of cartes) {
      const m = etat.mesures.get(id);
      const connecte = etat.capteurs.has(id);
      const bpco = etat.patients.get(id)?.service === 'PNEUMOLOGIE';
      c.querySelector('[data-k="capteur"]').innerHTML = connecte
        ? '<span class="chip chip-ok"><i class="dot dot-ok dot-pulse"></i>Capteur en ligne</span>'
        : '<span class="chip"><i class="dot"></i>Hors ligne</span>';
      c.querySelector('[data-k="news"]').innerHTML = m ? newsBadge(m.news2) : '';
      const set = (k, txt, niv) => { const v = c.querySelector(`[data-v="${k}"]`); v.className = `vital ${k === 'bpm' ? 'wide ' : ''}${niv}`; v.querySelector('.val').textContent = txt; };
      if (!m) { ['bpm', 'spo2', 'fr', 'sys', 'temp'].forEach(k => set(k, '–', '')); continue; }
      set('bpm', m.bpm, niveauVital('bpm', m.bpm));
      set('spo2', m.spo2, niveauVital('spo2', m.spo2, { bpco }));
      set('fr', m.frequence_respiratoire, niveauVital('fr', m.frequence_respiratoire));
      set('sys', `${m.tension_systolique}/${m.tension_diastolique}`, niveauVital('sys', m.tension_systolique));
      set('temp', m.temperature.toFixed(1), niveauVital('temp', m.temperature));
      c.classList.toggle('critique', !!m.critique);
    }
  }

  function majAlertes() {
    el.querySelector('#alertes').innerHTML = etat.alertes.slice(0, 20).map(a => `
      <tr>
        <td class="num">${heure(a.horodatage)}</td>
        <td>${chipStatut(a.priorite)}</td>
        <td>${esc(nomPatient(a.patient_id))}</td>
        <td><strong>${esc(libelleAlerte(a.type))}</strong><div class="muted" style="font-size:13px">${esc(a.description)}</div></td>
        <td>${esc(a.valeur)}</td>
        <td>${newsBadge(a.news2)}</td>
        <td>${a.origine === 'CAPTEUR' ? 'Capteur' : 'Manuelle'}</td>
        <td>${a.acquittee ? '<span class="muted">Acquittée</span>' : `<button class="btn btn-s" data-acq="${esc(a.alerte_id)}">Acquitter</button>`}</td>
      </tr>`).join('') || '<tr><td colspan="8" class="empty">Aucune alerte. Simulez un épisode sur un moniteur.</td></tr>';
  }
  el.querySelector('#alertes').onclick = async e => {
    const id = e.target.closest('[data-acq]')?.dataset.acq;
    if (!id) return;
    try { await http('PATCH', `/api/telemetrie/alertes/${encodeURIComponent(id)}`, { acquittee: true }); } catch (ex) { toastErreur(ex); }
  };

  const onAlerte = () => majAlertes();
  bus.addEventListener('ws:alerte', onAlerte);
  bus.addEventListener('ws:alerte-maj', onAlerte);
  bus.addEventListener('ws:snapshot', onAlerte);
  majMoniteurs(); majAlertes();
  const t = setInterval(majMoniteurs, 1000);
  return () => {
    clearInterval(t);
    bus.removeEventListener('ws:alerte', onAlerte);
    bus.removeEventListener('ws:alerte-maj', onAlerte);
    bus.removeEventListener('ws:snapshot', onAlerte);
  };
}
