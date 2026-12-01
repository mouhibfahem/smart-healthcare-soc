import { gql } from './api.js';
import { esc, ouvrirTiroir, newsBadge, chipStatut, libelleAlerte, heureCourte, jour, depuis, LIBELLES_SERVICE, colorerGraphql } from './ui.js';

// Une seule requête pour tout le dossier : c'est le cœur de l'intérêt de GraphQL ici.
export const REQUETE_DOSSIER = `query Dossier($id: ID!) {
  patient(id: $id) {
    nom age sexe groupeSanguin service pathologies codesCIM10
    medecinTraitant domicile niveauRisque news2 capteurConnecte
    derniereConstante { bpm spo2 frequenceRespiratoire tensionSystolique tensionDiastolique temperature conscience horodatage }
    resumeSoins(minutes: 5) { nbMesures bpmMoyen bpmMin bpmMax spo2Moyen spo2Min news2Max nbMesuresCritiques nbAlertes }
    traitements { medicament dosage frequence }
    rendezVous { debut praticien specialite motif }
    alertes(limite: 5) { type valeur horodatage priorite acquittee }
    fichesIntervention { id creeLe priorite motif ambulance etaMinutes boxReserve statut modeDegrade numeroFeuilleSoins }
  }
}`;

export async function ouvrirDossier(id) {
  const corps = ouvrirTiroir({ titre: 'Dossier patient', sousTitre: esc(id), contenu: '<div class="empty">Chargement du dossier…</div>' });
  try {
    const { data, octets, ms, extensions } = await gql(REQUETE_DOSSIER, { id });
    const p = data.patient;
    if (!p) { corps.innerHTML = '<div class="empty">Patient introuvable.</div>'; return; }
    const c = p.derniereConstante;
    const r = p.resumeSoins;
    document.querySelector('.drawer-head h2').textContent = p.nom;
    document.querySelector('.drawer-head .muted').innerHTML = `${esc(id)} · ${p.age} ans · ${esc(LIBELLES_SERVICE[p.service] || p.service)} · ${chipStatut(p.niveauRisque)}`;
    corps.innerHTML = `
      ${extensions?.sourcesIndisponibles ? `<div class="banner">Sources indisponibles : ${esc(extensions.sourcesIndisponibles.join(', '))}. Les données affichées sont partielles.</div>` : ''}
      <section class="panel">
        <div class="panel-head"><h2>Dernière mesure</h2><span class="hint">${c ? depuis(c.horodatage) : 'aucune'}</span><div class="tools">${newsBadge(p.news2)}</div></div>
        ${c ? `<div class="panel-body vitals-grid">
          <div class="vital"><span class="lbl">FC</span><span class="val">${c.bpm}</span></div>
          <div class="vital"><span class="lbl">SpO₂</span><span class="val">${c.spo2}</span></div>
          <div class="vital"><span class="lbl">PA</span><span class="val">${c.tensionSystolique}/${c.tensionDiastolique}</span></div>
          <div class="vital"><span class="lbl">FR</span><span class="val">${c.frequenceRespiratoire}</span></div>
          <div class="vital"><span class="lbl">T°</span><span class="val">${c.temperature.toFixed(1)}</span></div>
        </div>` : '<div class="empty">Aucun capteur connecté.</div>'}
        <div class="panel-body" style="border-top:1px solid var(--line-2)">
          <p class="muted" style="font-size:14px">Sur 5 minutes (${r.nbMesures} mesures) : FC ${r.bpmMin ?? '–'}–${r.bpmMax ?? '–'} (moy. ${r.bpmMoyen ?? '–'}), SpO₂ min ${r.spo2Min ?? '–'} %, NEWS2 max ${r.news2Max ?? '–'}, ${r.nbMesuresCritiques} mesure(s) critique(s), ${r.nbAlertes} alerte(s).</p>
        </div>
      </section>
      <section class="panel"><div class="panel-head"><h2>Identité clinique</h2></div><div class="panel-body">
        <dl class="kv">
          <dt>Pathologies</dt><dd>${esc(p.pathologies.join(', '))} <span class="muted">(${esc(p.codesCIM10.join(', '))})</span></dd>
          <dt>Groupe sanguin</dt><dd>${esc(p.groupeSanguin)}</dd>
          <dt>Médecin traitant</dt><dd>${esc(p.medecinTraitant)}</dd>
          <dt>Domicile</dt><dd>${esc(p.domicile)}</dd>
          <dt>Capteur</dt><dd>${p.capteurConnecte ? 'connecté' : 'déconnecté'}</dd>
        </dl></div></section>
      <section class="panel"><div class="panel-head"><h2>Traitement en cours</h2></div>
        <ul class="list">${p.traitements.map(t => `<li><strong>${esc(t.medicament)}</strong> ${esc(t.dosage)} <span class="muted">— ${esc(t.frequence)}</span></li>`).join('') || '<li class="muted">Aucun</li>'}</ul></section>
      <section class="panel"><div class="panel-head"><h2>Alertes récentes</h2></div>
        <ul class="list">${p.alertes.map(a => `<li>${chipStatut(a.priorite)} <strong>${esc(libelleAlerte(a.type))}</strong> ${esc(a.valeur)} <span class="muted">— ${heureCourte(a.horodatage)}${a.acquittee ? ', acquittée' : ''}</span></li>`).join('') || '<li class="muted">Aucune alerte</li>'}</ul></section>
      <section class="panel"><div class="panel-head"><h2>Interventions</h2></div>
        <ul class="list">${p.fichesIntervention.map(f => `<li>${chipStatut(f.priorite)} <strong>${esc(f.id)}</strong> ${chipStatut(f.statut)} ${f.modeDegrade ? '<span class="chip chip-warn">Mode dégradé</span>' : ''}<div class="muted" style="font-size:13.5px">${heureCourte(f.creeLe)} · ${esc(f.ambulance || 'régulation radio')}${f.etaMinutes ? ` · ${f.etaMinutes} min` : ''} · ${esc(f.boxReserve || '—')}${f.numeroFeuilleSoins ? ` · ${esc(f.numeroFeuilleSoins)}` : ''}</div></li>`).join('') || '<li class="muted">Aucune intervention</li>'}</ul></section>
      <section class="panel"><div class="panel-head"><h2>Prochains rendez-vous</h2></div>
        <ul class="list">${p.rendezVous.map(v => `<li><strong>${jour(v.debut)} ${heureCourte(v.debut)}</strong> — ${esc(v.praticien)} <span class="muted">(${esc(v.motif)})</span></li>`).join('') || '<li class="muted">Aucun</li>'}</ul></section>
      <details class="panel"><summary class="panel-body" style="cursor:pointer">Requête GraphQL utilisée (${octets} octets reçus en ${ms} ms, 3 services consolidés)</summary>
        <div class="panel-body"><pre class="code">${colorerGraphql(REQUETE_DOSSIER)}</pre></div></details>`;
  } catch (e) {
    corps.innerHTML = `<div class="banner alarm">${esc(e.message)}</div>`;
  }
}

