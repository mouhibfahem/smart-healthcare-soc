import { get, http } from './api.js';
import { esc, chipStatut, heureCourte, toast, toastErreur } from './ui.js';

const NOMS = { soap: 'SOAP — CNAM', rest: 'REST — Portail & SAMU', graphql: 'GraphQL — Tableau de bord' };

/** Panneau disjoncteurs + file de rejeu. Renvoie une fonction d'arrêt. */
export function monterResilience(conteneur, session) {
  const admin = session.utilisateur.role === 'ADMIN';
  conteneur.innerHTML = `
    <div class="panel-head"><h2>Résilience</h2><span class="hint">Disjoncteurs de l'orchestrateur et file de rejeu</span></div>
    <div class="breakers" id="breakers"></div>
    <div class="panel-head" style="border-top:1px solid var(--line-2)"><h2>File de rejeu</h2><span class="hint" id="dlq-n"></span>
      <div class="tools"><button class="btn btn-s" id="rejouer">Rejouer maintenant</button></div></div>
    <ul class="list" id="dlq"></ul>
    ${admin ? '' : '<p class="panel-body muted" style="font-size:13.5px;border-top:1px solid var(--line-2)">L\'injection de pannes est réservée à l\'administrateur.</p>'}`;

  async function maj() {
    let r;
    try { r = await get('/api/orchestration/resilience'); } catch { return; }
    conteneur.querySelector('#breakers').innerHTML = r.disjoncteurs.map(d => `
      <div class="breaker">
        <span class="dot ${d.etat === 'FERME' ? 'dot-ok' : d.etat === 'OUVERT' ? 'dot-alarm dot-pulse' : 'dot-warn'}"></span>
        <span><span class="name">${esc(NOMS[d.service])}</span> ${chipStatut(d.etat)}</span>
        <label class="switch" title="Simuler une panne du service">
          <input type="checkbox" class="danger" data-svc="${d.service}" ${d.panneSimulee ? 'checked' : ''} ${admin ? '' : 'disabled'}>
          <span>Panne</span>
        </label>
        <div class="meta">${d.stats.succes} succès · ${d.stats.echecs} échecs · ${d.stats.rejets} appels court-circuités${d.etat === 'OUVERT' ? ` · nouvel essai dans ${Math.ceil(d.reessaiDansMs / 1000)} s` : ''}${d.derniereErreur && d.etat !== 'FERME' ? ` · ${esc(d.derniereErreur.message)}` : ''}</div>
      </div>`).join('');
    conteneur.querySelector('#dlq-n').textContent = r.fileRejeu.length ? `${r.fileRejeu.length} opération(s) en attente` : 'vide';
    conteneur.querySelector('#dlq').innerHTML = r.fileRejeu.map(i => `
      <li><strong>${esc(i.libelle)}</strong> <span class="muted">— ${esc(i.workflowId)}, ${heureCourte(i.ajouteLe)}, ${i.tentatives} tentative(s)</span></li>`).join('')
      || '<li class="muted" style="font-size:14px">Aucune opération différée. Activez une panne SOAP puis lancez une prise en charge.</li>';
  }

  conteneur.addEventListener('change', async e => {
    const svc = e.target.dataset.svc;
    if (!svc) return;
    try {
      await http('PUT', `/api/orchestration/resilience/pannes/${svc}`, { active: e.target.checked });
      toast({ titre: e.target.checked ? `Panne simulée : ${NOMS[svc]}` : `${NOMS[svc]} rétabli`, ton: e.target.checked ? 'warn' : 'ok' });
      maj();
    } catch (ex) { e.target.checked = !e.target.checked; toastErreur(ex); }
  });
  conteneur.querySelector('#rejouer').onclick = async () => {
    try {
      const { data } = await http('POST', '/api/orchestration/resilience/rejeu');
      toast({ titre: `${data.rejoues} opération(s) rejouée(s)`, texte: data.restants ? `${data.restants} restent en attente (service toujours indisponible ?)` : 'File vide', ton: data.restants ? 'warn' : 'ok' });
      maj();
    } catch (ex) { toastErreur(ex); }
  };

  maj();
  const t = setInterval(maj, 2000);
  return () => clearInterval(t);
}
