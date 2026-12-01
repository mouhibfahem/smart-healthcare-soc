import { get, bus } from '../api.js';
import { esc, niveauVital, newsBadge, libelleAlerte, heureCourte, chipStatut, LIBELLES_SERVICE } from '../ui.js';
import { TraceEcg } from '../ecg.js';
import { ouvrirDossier } from '../dossier.js';

export default async function apercu(el, { etat, nomPatient, naviguer }) {
  el.innerHTML = `
    <div class="stats" id="stats"></div>
    <div class="split">
      <section class="panel">
        <div class="panel-head"><h2>Patients télésurveillés</h2><span class="hint">Triés par score NEWS2. Cliquez sur une ligne pour ouvrir le dossier.</span></div>
        <div class="table-wrap"><table class="table board">
          <thead><tr><th>Patient</th><th>Rythme</th><th>FC</th><th>SpO₂</th><th>PA</th><th>FR</th><th>T°</th><th>NEWS2</th></tr></thead>
          <tbody id="board"></tbody>
        </table></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Fil des événements</h2></div>
        <ul class="list feed" id="feed"></ul>
      </section>
    </div>`;

  const tbody = el.querySelector('#board');
  const lignes = new Map();
  for (const p of etat.patients.values()) {
    const tr = document.createElement('tr');
    tr.className = 'clickable';
    tr.tabIndex = 0;
    tr.innerHTML = `
      <td><div class="pname">${esc(p.nom)}</div><div class="pmeta">${esc(LIBELLES_SERVICE[p.service] || p.service)} · ${p.age} ans · ${esc(p.id)}</div></td>
      <td class="ecg-cell"><canvas class="strip"></canvas></td>
      <td><span class="v" data-k="bpm"></span></td><td><span class="v" data-k="spo2"></span></td>
      <td><span class="v" data-k="sys"></span></td><td><span class="v" data-k="fr"></span></td>
      <td><span class="v" data-k="temp"></span></td><td data-k="news"></td>`;
    tr.onclick = () => ouvrirDossier(p.id);
    tr.onkeydown = e => e.key === 'Enter' && ouvrirDossier(p.id);
    tbody.append(tr);
    lignes.set(p.id, tr);
    new TraceEcg(tr.querySelector('canvas'), { bpm: () => etat.mesures.get(p.id)?.bpm ?? 0, mmPx: 2 });
  }
  if (!lignes.size) tbody.innerHTML = '<tr><td colspan="8" class="empty">Aucun patient : le service GraphQL est injoignable.</td></tr>';

  let ambulances = null, workflows = [];

  function majTableau() {
    const ordre = [...lignes.keys()].sort((a, b) => (etat.mesures.get(b)?.news2 ?? -1) - (etat.mesures.get(a)?.news2 ?? -1));
    ordre.forEach(id => {
      const tr = lignes.get(id);
      const m = etat.mesures.get(id);
      const bpco = etat.patients.get(id)?.service === 'PNEUMOLOGIE';
      const set = (k, val, niv) => { const s = tr.querySelector(`[data-k="${k}"]`); s.textContent = val; s.className = `v ${niv}`; };
      if (m) {
        set('bpm', m.bpm, niveauVital('bpm', m.bpm));
        set('spo2', m.spo2, niveauVital('spo2', m.spo2, { bpco }));
        set('sys', `${m.tension_systolique}/${m.tension_diastolique}`, niveauVital('sys', m.tension_systolique));
        set('fr', m.frequence_respiratoire, niveauVital('fr', m.frequence_respiratoire));
        set('temp', m.temperature.toFixed(1), niveauVital('temp', m.temperature));
        tr.querySelector('[data-k="news"]').innerHTML = newsBadge(m.news2);
      } else {
        ['bpm', 'spo2', 'sys', 'fr', 'temp'].forEach(k => set(k, '–', ''));
        tr.querySelector('[data-k="news"]').innerHTML = '<span class="chip">Capteur déconnecté</span>';
      }
      tr.classList.toggle('critique', !!m?.critique);
      tbody.append(tr); // déplace la ligne sans recréer le tracé
    });
  }

  function majStats() {
    const nonAcq = etat.alertes.filter(a => !a.acquittee).length;
    const critiques = [...etat.mesures.values()].filter(m => m.news2 >= 7).length;
    const dispo = ambulances ? ambulances.flotte.filter(a => a.statut === 'DISPONIBLE').length : '–';
    const stats = [
      [critiques, 'patients à risque élevé', critiques > 0],
      [nonAcq, 'alertes non acquittées', nonAcq > 0],
      [`${etat.capteurs.size}/${etat.patients.size}`, 'capteurs connectés'],
      [`${dispo}/${ambulances?.flotte.length ?? '–'}`, 'ambulances disponibles'],
      [workflows.length, 'prises en charge récentes']
    ];
    el.querySelector('#stats').innerHTML = stats.map(([n, l, a]) => `<div class="stat ${a ? 'alarm' : ''}"><div class="n">${esc(n)}</div><div class="l">${esc(l)}</div></div>`).join('');
  }

  function majFeed() {
    const evts = [
      ...etat.alertes.slice(0, 15).map(a => ({ t: a.horodatage, html: `<div class="what">${chipStatut(a.priorite)} ${esc(libelleAlerte(a.type))} — ${esc(nomPatient(a.patient_id))}</div><div class="det">${esc(a.valeur)} · NEWS2 ${a.news2} · ${a.origine === 'CAPTEUR' ? 'détectée par le capteur' : 'émise manuellement'}</div>` })),
      ...workflows.slice(0, 15).map(w => ({ t: w.debut, html: `<div class="what">${chipStatut(w.statut)} Prise en charge ${esc(w.id)}</div><div class="det">${esc(w.nomPatient)} · ${esc(w.resultat.ambulance || 'sans ambulance')}${w.resultat.etaMinutes ? `, arrivée ${w.resultat.etaMinutes} min` : ''} · ${w.dureeMs ?? '…'} ms</div>`, wf: true }))
    ].sort((a, b) => b.t.localeCompare(a.t)).slice(0, 14);
    el.querySelector('#feed').innerHTML = evts.map(e => `<li ${e.wf ? 'style="cursor:pointer" data-wf' : ''}><span class="when">${heureCourte(e.t)}</span>${e.html}</li>`).join('')
      || '<li class="empty">Aucun événement. Simulez un épisode depuis la télésurveillance pour voir la chaîne complète.</li>';
  }
  el.querySelector('#feed').onclick = e => e.target.closest('[data-wf]') && naviguer('orchestration');

  async function chargerDistants() {
    [ambulances, workflows] = await Promise.all([
      get('/api/ambulances').catch(() => ambulances),
      get('/api/orchestration/workflows?limite=15').catch(() => workflows)
    ]);
    majStats(); majFeed();
  }

  const onAlerte = () => { majFeed(); majStats(); setTimeout(chargerDistants, 800); };
  bus.addEventListener('ws:alerte', onAlerte);
  majTableau(); majStats(); majFeed();
  await chargerDistants();
  const t1 = setInterval(() => { majTableau(); majStats(); }, 1000);
  const t2 = setInterval(chargerDistants, 4000);
  return () => { clearInterval(t1); clearInterval(t2); bus.removeEventListener('ws:alerte', onAlerte); };
}
