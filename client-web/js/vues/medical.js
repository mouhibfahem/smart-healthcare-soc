import { gql } from '../api.js';
import { esc, chipStatut, newsBadge, heureCourte, colorerGraphql, LIBELLES_SERVICE, toast, toastErreur } from '../ui.js';
import { ouvrirDossier } from '../dossier.js';

const CHAMPS = [
  ['constantes', 'Dernière mesure', 'derniereConstante { bpm spo2 tensionSystolique tensionDiastolique }', true],
  ['traitement', 'Traitement', 'traitements { medicament dosage }', true],
  ['alertes', 'Alertes', 'alertes(limite: 3) { type priorite horodatage }', false],
  ['rdv', 'Rendez-vous', 'rendezVous { debut praticien }', false],
  ['resume', 'Synthèse 5 min', 'resumeSoins(minutes: 5) { bpmMoyen bpmMax spo2Min news2Max nbAlertes }', false]
];

export default async function medical(el) {
  el.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h2>Vue d'ensemble</h2><span class="hint">Agrégation calculée par le serveur GraphQL</span></div>
      <div class="panel-body stats" id="stats"></div>
    </section>
    <div class="split">
      <section class="panel">
        <div class="panel-head">
          <h2>Patients</h2>
          <div class="tools">
            <select class="select" id="f-service" style="width:auto" aria-label="Service hospitalier">
              <option value="">Tous les services</option>
              ${Object.entries(LIBELLES_SERVICE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
            </select>
            <div class="seg" id="f-niveau" role="group" aria-label="Niveau de risque">
              <button aria-pressed="true" data-v="">Tous</button><button aria-pressed="false" data-v="CRITIQUE">Critiques</button>
              <button aria-pressed="false" data-v="MODERE">Modérés</button><button aria-pressed="false" data-v="STABLE">Stables</button>
            </div>
            <input class="input" id="f-recherche" placeholder="Nom, pathologie, CIM-10" style="width:200px" aria-label="Recherche">
          </div>
        </div>
        <div class="table-wrap"><table class="table"><thead id="thead"></thead><tbody id="tbody"></tbody></table></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Champs demandés</h2></div>
        <div class="panel-body" style="display:grid;gap:8px" id="champs">
          ${CHAMPS.map(([k, l, , def]) => `<label class="switch"><input type="checkbox" data-champ="${k}" ${def ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        </div>
        <div class="panel-head" style="border-top:1px solid var(--line-2)"><h2>Requête envoyée</h2><span class="hint" id="poids"></span></div>
        <div class="panel-body"><pre class="code" id="requete" style="max-height:300px"></pre></div>
      </section>
    </div>
    <section class="panel">
      <div class="panel-head"><h2>Fiches d'intervention</h2><span class="hint">Publiées par l'orchestrateur (mutation creerFicheIntervention)</span></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Fiche</th><th>Heure</th><th>Patient</th><th>Priorité</th><th>Motif</th><th>Ambulance</th><th>Orientation</th><th>Statut</th></tr></thead>
        <tbody id="fiches"></tbody>
      </table></div>
    </section>`;

  const filtre = { service: '', niveau: '', recherche: '' };

  function construireRequete() {
    const actifs = CHAMPS.filter(([k]) => el.querySelector(`[data-champ="${k}"]`).checked);
    const f = [];
    if (filtre.service) f.push(`service: ${filtre.service}`);
    if (filtre.niveau) f.push(`niveauRisque: ${filtre.niveau}`);
    if (filtre.recherche) f.push(`recherche: ${JSON.stringify(filtre.recherche)}`);
    const args = f.length ? `(filtre: { ${f.join(', ')} })` : '';
    return { actifs: actifs.map(c => c[0]), query: `{\n  patients${args} {\n    id nom age service niveauRisque news2\n${actifs.map(c => `    ${c[2]}`).join('\n')}\n  }\n}` };
  }

  async function chargerPatients() {
    const { actifs, query } = construireRequete();
    el.querySelector('#requete').innerHTML = colorerGraphql(query);
    try {
      const { data, octets, ms } = await gql(query);
      el.querySelector('#poids').textContent = `${octets.toLocaleString('fr-FR')} octets · ${ms} ms`;
      const a = new Set(actifs);
      el.querySelector('#thead').innerHTML = `<tr><th>Patient</th><th>Risque</th><th>NEWS2</th>${a.has('constantes') ? '<th>FC</th><th>SpO₂</th><th>PA</th>' : ''}${a.has('traitement') ? '<th>Traitement</th>' : ''}${a.has('alertes') ? '<th>Alertes</th>' : ''}${a.has('rdv') ? '<th>Prochain RDV</th>' : ''}${a.has('resume') ? '<th>5 min</th>' : ''}</tr>`;
      el.querySelector('#tbody').innerHTML = data.patients.map(p => {
        const c = p.derniereConstante;
        return `<tr class="clickable" data-id="${esc(p.id)}" tabindex="0">
          <td><strong>${esc(p.nom)}</strong><div class="muted" style="font-size:13px">${esc(LIBELLES_SERVICE[p.service])} · ${p.age} ans</div></td>
          <td>${chipStatut(p.niveauRisque)}</td><td>${newsBadge(p.news2)}</td>
          ${a.has('constantes') ? `<td class="num">${c?.bpm ?? '–'}</td><td class="num">${c?.spo2 ?? '–'}</td><td class="num">${c ? `${c.tensionSystolique}/${c.tensionDiastolique}` : '–'}</td>` : ''}
          ${a.has('traitement') ? `<td style="font-size:13.5px">${p.traitements.map(t => esc(t.medicament)).join(', ')}</td>` : ''}
          ${a.has('alertes') ? `<td>${p.alertes.map(x => chipStatut(x.priorite)).join(' ') || '<span class="muted">–</span>'}</td>` : ''}
          ${a.has('rdv') ? `<td style="font-size:13.5px">${p.rendezVous[0] ? `${heureCourte(p.rendezVous[0].debut)} ${esc(p.rendezVous[0].praticien)}` : '–'}</td>` : ''}
          ${a.has('resume') ? `<td style="font-size:13.5px">FC moy. ${p.resumeSoins.bpmMoyen ?? '–'}, max ${p.resumeSoins.bpmMax ?? '–'}, NEWS2 max ${p.resumeSoins.news2Max ?? '–'}</td>` : ''}
        </tr>`;
      }).join('') || '<tr><td colspan="9" class="empty">Aucun patient ne correspond à ces filtres.</td></tr>';
    } catch (e) { el.querySelector('#tbody').innerHTML = `<tr><td colspan="9"><div class="banner alarm">${esc(e.message)}</div></td></tr>`; }
  }

  async function chargerStats() {
    try {
      const { data } = await gql('{ statistiques { totalPatients capteursConnectes news2Moyen alertesNonAcquittees interventionsOuvertes parNiveau { niveau total } } }');
      const s = data.statistiques;
      const n = k => s.parNiveau.find(x => x.niveau === k)?.total ?? 0;
      el.querySelector('#stats').innerHTML = [
        [n('CRITIQUE'), 'critiques', n('CRITIQUE') > 0], [n('MODERE'), 'modérés'], [n('STABLE'), 'stables'],
        [s.news2Moyen.toLocaleString('fr-FR'), 'NEWS2 moyen'], [s.alertesNonAcquittees, 'alertes non acquittées', s.alertesNonAcquittees > 0],
        [s.interventionsOuvertes, 'interventions ouvertes']
      ].map(([v, l, a]) => `<div class="stat ${a ? 'alarm' : ''}"><div class="n">${esc(v)}</div><div class="l">${esc(l)}</div></div>`).join('');
    } catch { /* affichage conservé */ }
  }

  async function chargerFiches() {
    if (el.querySelector('#fiches').contains(document.activeElement)) return; // menu de statut en cours d'utilisation
    try {
      const { data } = await gql('{ fichesIntervention(limite: 15) { id creeLe priorite motif ambulance etaMinutes orientation statut modeDegrade patient { nom } } }');
      el.querySelector('#fiches').innerHTML = data.fichesIntervention.map(f => `
        <tr>
          <td><strong>${esc(f.id)}</strong>${f.modeDegrade ? ' <span class="chip chip-warn">Dégradé</span>' : ''}</td><td class="num">${heureCourte(f.creeLe)}</td>
          <td>${esc(f.patient?.nom)}</td><td>${chipStatut(f.priorite)}</td><td>${esc(f.motif)}</td>
          <td>${esc(f.ambulance || 'radio')}${f.etaMinutes ? ` · ${f.etaMinutes} min` : ''}</td><td>${esc(f.orientation || '')}</td>
          <td><select class="select" data-fiche="${esc(f.id)}" style="width:auto;padding:4px 8px" aria-label="Statut de la fiche">
            ${['OUVERTE', 'EN_COURS', 'CLOTUREE'].map(s => `<option ${s === f.statut ? 'selected' : ''} value="${s}">${{ OUVERTE: 'Ouverte', EN_COURS: 'En cours', CLOTUREE: 'Clôturée' }[s]}</option>`).join('')}
          </select></td>
        </tr>`).join('') || '<tr><td colspan="8" class="empty">Aucune fiche : elles sont créées à la fin de chaque prise en charge.</td></tr>';
    } catch { /* affichage conservé */ }
  }

  el.querySelector('#fiches').onchange = async e => {
    const id = e.target.dataset.fiche;
    if (!id) return;
    try {
      await gql('mutation M($id: ID!, $s: StatutFiche!) { mettreAJourFiche(id: $id, statut: $s) { id statut } }', { id, s: e.target.value });
      toast({ titre: `Fiche ${id} mise à jour`, ton: 'ok' });
      chargerStats();
    } catch (ex) { toastErreur(ex); }
  };
  el.querySelector('#tbody').onclick = e => { const id = e.target.closest('[data-id]')?.dataset.id; if (id) ouvrirDossier(id); };
  el.querySelector('#tbody').onkeydown = e => { if (e.key === 'Enter') e.target.click(); };
  el.querySelector('#champs').onchange = chargerPatients;
  el.querySelector('#f-service').onchange = e => { filtre.service = e.target.value; chargerPatients(); };
  el.querySelector('#f-niveau').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    el.querySelectorAll('#f-niveau button').forEach(x => x.setAttribute('aria-pressed', x === b));
    filtre.niveau = b.dataset.v;
    chargerPatients();
  };
  let tempo;
  el.querySelector('#f-recherche').oninput = e => { clearTimeout(tempo); tempo = setTimeout(() => { filtre.recherche = e.target.value.trim(); chargerPatients(); }, 250); };

  await Promise.all([chargerPatients(), chargerStats(), chargerFiches()]);
  const t = setInterval(() => { chargerStats(); chargerFiches(); }, 4000);
  return () => { clearInterval(t); clearTimeout(tempo); };
}
