import { get, http } from '../api.js';
import { esc, chipStatut, heure, heureCourte, libelleAlerte, colorerXml, indenterXml, colorerJson, colorerGraphql, pct, toastErreur } from '../ui.js';
import { monterResilience } from '../resilience.js';

const DESCRIPTIONS = {
  gRPC: 'Le serveur de télémétrie pousse l\'alerte à l\'orchestrateur, abonné en flux serveur.',
  SOAP: 'Consultation du dossier, vérification des droits et émission de la feuille de soins signée.',
  REST: 'Ambulance disponible la plus proche et box réservé aux urgences.',
  GraphQL: 'La fiche d\'intervention apparaît sur le tableau de bord du médecin.'
};

function echanges(e) {
  if (e.protocole === 'SOAP' && e.echanges?.length) {
    return e.echanges.map(x => `
      <h4><strong>${esc(x.operation)}</strong> — enveloppe envoyée (WS-Security)</h4><pre class="code">${colorerXml(indenterXml(x.xmlRequete))}</pre>
      <h4>Réponse</h4><pre class="code">${colorerXml(indenterXml(x.xmlReponse))}</pre>`).join('');
  }
  if (e.protocole === 'GraphQL') {
    return `<h4>Mutation</h4><pre class="code">${colorerGraphql(e.requete || '')}</pre>
      <h4>Variables</h4><pre class="code">${colorerJson(e.variables || {})}</pre>
      ${e.reponse ? `<h4>Réponse</h4><pre class="code">${colorerJson(e.reponse)}</pre>` : ''}`;
  }
  if (e.protocole === 'REST') {
    return `<h4>${esc(e.appel || '')}</h4><pre class="code">${colorerJson(e.requete || {})}</pre>
      ${e.reponse ? `<h4>Réponse HTTP ${e.httpStatus}</h4><pre class="code">${colorerJson(e.reponse)}</pre>` : ''}`;
  }
  if (e.reponse) return `<h4>${esc(e.appel || 'Message Protobuf')}</h4><pre class="code">${colorerJson(e.reponse)}</pre>`;
  return '<p class="muted">Aucun échange : appel non tenté.</p>';
}

function detail(wf, animer) {
  const r = wf.resultat || {};
  return `
    <div class="panel-head">
      <h2>${esc(wf.nomPatient)}</h2>
      <span class="hint">${esc(wf.id)} · ${wf.declencheur === 'AUTOMATIQUE' ? 'déclenché par le capteur' : 'déclenché par le régulateur'} à ${heure(wf.debut)}</span>
      <div class="tools">${chipStatut(wf.statut)}</div>
    </div>
    <div class="wf-summary">
      <div><div class="l">Événement</div><div class="v">${esc(libelleAlerte(r.typeAlerte || '—'))}</div><div class="muted" style="font-size:13px">NEWS2 ${r.news2 ?? '–'}</div></div>
      <div><div class="l">Triage</div><div class="v">${r.priorite ? chipStatut(r.priorite) : '–'} ${esc(r.orientation || '')}</div></div>
      <div><div class="l">Ambulance</div><div class="v">${esc(r.ambulance || 'Régulation radio')}</div><div class="muted" style="font-size:13px">${r.etaMinutes ? `arrivée estimée ${r.etaMinutes} min · ${esc(r.boxReserve)}` : 'aucun envoi automatique'}</div></div>
      <div><div class="l">Durée totale</div><div class="v num">${wf.dureeMs ?? '…'} <small class="muted" style="font-size:14px">ms</small></div></div>
    </div>
    <ol class="steps ${animer ? 'reveal' : ''}">
      ${wf.etapes.map((e, i) => `
        <li class="step ${e.statut}">
          <span class="step-idx">${i + 1}</span>
          <div class="step-head"><span class="proto proto-${e.protocole}">${e.protocole}</span><h3>${esc(e.titre)}</h3>${e.statut === 'DEGRADE' ? chipStatut('DEGRADE') : ''}<span class="ms">${e.dureeMs != null ? `${e.dureeMs.toFixed(1)} ms` : ''}</span></div>
          <p class="step-note">${esc(e.note || DESCRIPTIONS[e.protocole])}</p>
          ${e.erreur ? `<p class="step-err">${esc(e.erreur)}</p>` : ''}
          <details><summary>Voir les messages échangés</summary><div class="xchg">${echanges(e)}</div></details>
        </li>`).join('')}
    </ol>
    <div class="panel-body" style="border-top:1px solid var(--line-2)">
      <dl class="kv">
        <dt>Couverture CNAM</dt><dd>${r.droitsCNAM === true ? `droits ouverts, prise en charge ${pct(r.tauxPriseEnCharge)}` : r.droitsCNAM === false ? 'droits fermés' : 'non vérifiée — prise en charge conservatoire'}</dd>
        <dt>Feuille de soins</dt><dd>${esc(r.numeroFeuilleSoins || 'en attente de régularisation')}</dd>
        <dt>Fiche médecin</dt><dd>${esc(r.ficheId || 'en file de rejeu')}</dd>
        <dt>Conduite à tenir</dt><dd>${(r.conduite || []).map(esc).join('<br>')}</dd>
      </dl>
    </div>`;
}

export default async function orchestration(el, { etat, session }) {
  const admin = session.utilisateur.role === 'ADMIN';
  el.innerHTML = `
    <div class="split-l">
      <div class="col">
        <section class="panel">
          <div class="panel-head"><h2>Déclencher</h2></div>
          <div class="panel-body form">
            <div class="field"><label for="wf-patient">Patient</label>
              <select class="select" id="wf-patient">${[...etat.patients.values()].map(p => `<option value="${p.id}">${esc(p.nom)} — ${p.id}</option>`).join('')}</select></div>
            <button class="btn btn-primary" id="wf-lancer">Lancer la prise en charge</button>
            <label class="switch"><input type="checkbox" id="wf-auto" ${admin ? '' : 'disabled'}><span>Prise en charge automatique des alertes capteur</span></label>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Historique</h2><span class="hint" id="wf-n"></span></div>
          <ul class="list wf-list" id="wf-list" role="listbox" aria-label="Prises en charge"></ul>
        </section>
      </div>
      <div class="col">
        <section class="panel" id="wf-detail"><div class="empty">Aucune prise en charge pour l'instant. Lancez-en une à gauche, ou simulez un épisode depuis la télésurveillance.</div></section>
        <section class="panel" id="resilience"></section>
      </div>
    </div>`;

  let workflows = [];
  let selection = null;
  let dernierVu = null;

  function rendreListe() {
    el.querySelector('#wf-n').textContent = workflows.length ? `${workflows.length} récentes` : '';
    el.querySelector('#wf-list').innerHTML = workflows.map(w => `
      <li role="option" tabindex="0" data-id="${esc(w.id)}" aria-selected="${w.id === selection}">
        <div class="row1"><strong>${esc(w.nomPatient)}</strong>${chipStatut(w.statut)}</div>
        <div class="row2">${heureCourte(w.debut)} · ${esc(libelleAlerte(w.resultat.typeAlerte || ''))} · ${w.declencheur === 'AUTOMATIQUE' ? 'capteur' : 'régulateur'} · ${w.dureeMs ?? '…'} ms</div>
      </li>`).join('') || '<li class="muted" style="font-size:14px">Vide</li>';
  }

  // Sur écran étroit, le détail est sous l historique : on y amène l utilisateur
  const versDetail = () => matchMedia("(max-width: 1180px)").matches && el.querySelector("#wf-detail").scrollIntoView({ behavior: "smooth", block: "start" });

  function rendreDetail(animer) {
    const wf = workflows.find(w => w.id === selection);
    if (wf) el.querySelector('#wf-detail').innerHTML = detail(wf, animer);
  }

  async function charger() {
    try { workflows = await get('/api/orchestration/workflows?limite=30'); } catch { return; }
    const plusRecent = workflows[0]?.id;
    const nouveau = plusRecent && plusRecent !== dernierVu && dernierVu !== null;
    if (dernierVu === null || nouveau) {
      selection = plusRecent || null;
      rendreListe();
      rendreDetail(nouveau);
    } else rendreListe();
    dernierVu = plusRecent || '';
  }

  el.querySelector('#wf-list').onclick = e => {
    const li = e.target.closest('[data-id]');
    if (!li) return;
    selection = li.dataset.id;
    rendreListe();
    rendreDetail(false);
    versDetail();
  };
  el.querySelector('#wf-list').onkeydown = e => e.key === 'Enter' && e.target.click();

  el.querySelector('#wf-lancer').onclick = async e => {
    e.target.disabled = true;
    e.target.textContent = 'Orchestration en cours…';
    try {
      await http('POST', '/api/orchestration/workflows', { patientId: el.querySelector('#wf-patient').value });
      await charger();
      versDetail();
    } catch (ex) { toastErreur(ex, 'Prise en charge impossible'); }
    finally { e.target.disabled = false; e.target.textContent = 'Lancer la prise en charge'; }
  };

  const auto = el.querySelector('#wf-auto');
  get('/api/orchestration/config').then(c => { auto.checked = c.modeAuto; }).catch(() => {});
  auto.onchange = async () => {
    try { await http('PUT', '/api/orchestration/config', { modeAuto: auto.checked }); } catch (ex) { auto.checked = !auto.checked; toastErreur(ex); }
  };

  const arretResilience = monterResilience(el.querySelector('#resilience'), session);
  await charger();
  const t = setInterval(charger, 2000);
  return () => { clearInterval(t); arretResilience(); };
}
