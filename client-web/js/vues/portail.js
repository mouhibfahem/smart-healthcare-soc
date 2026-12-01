import { get, http, bus } from '../api.js';
import { esc, chipStatut, heureCourte, jour, jourLong, toast, toastErreur, ouvrirTiroir, fermerTiroir } from '../ui.js';

const cleJour = iso => iso.slice(0, 10);

export default async function portail(el, { etat, session }) {
  const estPatient = session.utilisateur.role === 'PATIENT';
  let patientId = estPatient ? session.utilisateur.patientId : [...etat.patients.keys()][0];

  el.innerHTML = `
    ${estPatient ? '' : `<div class="panel panel-body" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
      <label for="portail-patient">Agir pour le compte de</label>
      <select class="select" id="portail-patient" style="width:auto">${[...etat.patients.values()].map(p => `<option value="${p.id}">${esc(p.nom)} — ${p.id}</option>`).join('')}</select>
      <span class="muted" style="font-size:14px">Un patient connecté ne voit que ses propres données (contrôle fait par la Gateway et le service REST).</span></div>`}
    <div class="split">
      <div class="col">
        <section class="panel">
          <div class="panel-head"><h2>Rendez-vous à venir</h2></div>
          <ul class="list" id="rdv"></ul>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Prendre rendez-vous</h2><span class="hint">Créneaux libres sur les 10 prochains jours ouvrés</span></div>
          <div class="panel-body form" id="resa"></div>
        </section>
      </div>
      <div class="col">
        <section class="panel"><div class="panel-head"><h2>Ordonnances</h2></div><ul class="list" id="ordos"></ul></section>
        <section class="panel"><div class="panel-head"><h2>Coordonnées</h2></div><form class="panel-body form" id="profil" novalidate></form></section>
        <section class="panel"><div class="panel-head"><h2>Journal des appels REST</h2></div><ul class="list http-log" id="log"><li class="muted">Les requêtes de cette page s'afficheront ici.</li></ul></section>
      </div>
    </div>`;

  const praticiens = await get('/api/praticiens');
  const specialites = [...new Set(praticiens.map(p => p.specialite))];

  // ---------------------------------------------------------------- Rendez-vous
  async function chargerRdv() {
    const liste = await get(`/api/rendezvous?patientId=${encodeURIComponent(patientId)}`);
    const aVenir = liste.filter(r => r.statut !== 'ANNULE' || Date.parse(r.debut) > Date.now() - 86400e3);
    el.querySelector('#rdv').innerHTML = aVenir.map(r => `
      <li class="rdv ${r.statut === 'ANNULE' ? 'annule' : ''}">
        <div class="date"><b>${new Date(r.debut).toLocaleDateString('fr-FR', { day: 'numeric', timeZone: 'Africa/Tunis' })}</b><small>${new Date(r.debut).toLocaleDateString('fr-FR', { month: 'short', timeZone: 'Africa/Tunis' })}</small></div>
        <div><strong>${heureCourte(r.debut)} — ${esc(r.praticien)}</strong> ${chipStatut(r.statut)}
          <div class="muted" style="font-size:14px">${esc(r.specialite)} · ${esc(r.motif)}</div></div>
        <div style="display:flex;gap:6px">${r.statut === 'CONFIRME' ? `<button class="btn btn-s" data-deplacer="${esc(r.id)}">Déplacer</button><button class="btn btn-ghost btn-s" data-annuler="${esc(r.id)}">Annuler</button>` : ''}</div>
      </li>`).join('') || '<li class="empty">Aucun rendez-vous prévu. Choisissez un créneau ci-dessous.</li>';
    return liste;
  }

  el.querySelector('#rdv').onclick = async e => {
    const annuler = e.target.closest('[data-annuler]');
    const deplacer = e.target.closest('[data-deplacer]');
    if (annuler) {
      if (annuler.dataset.confirme !== '1') {
        annuler.dataset.confirme = '1';
        annuler.textContent = 'Confirmer l\'annulation';
        annuler.className = 'btn btn-danger btn-s';
        return;
      }
      try { await http('DELETE', `/api/rendezvous/${annuler.dataset.annuler}`); toast({ titre: 'Rendez-vous annulé', ton: 'ok' }); chargerRdv(); chargerCreneaux(); }
      catch (ex) { toastErreur(ex); }
    }
    if (deplacer) ouvrirDeplacement(deplacer.dataset.deplacer);
  };

  async function ouvrirDeplacement(id) {
    const r = await get(`/api/rendezvous/${id}`);
    const creneaux = await get(`/api/creneaux?praticienId=${r.praticienId}`);
    const corps = ouvrirTiroir({ titre: 'Déplacer le rendez-vous', sousTitre: `${esc(r.praticien)} · actuellement ${esc(jour(r.debut))} ${heureCourte(r.debut)}`, contenu: '' });
    const parJour = groupe(creneaux);
    corps.innerHTML = Object.entries(parJour).map(([j, cs]) => `<section><h3 style="font-size:15px;margin-bottom:8px">${esc(jourLong(cs[0].debut))}</h3>
      <div class="slots">${cs.map(c => `<button class="slot" data-debut="${esc(c.debut)}">${heureCourte(c.debut)}</button>`).join('')}</div></section>`).join('');
    corps.onclick = async e => {
      const b = e.target.closest('[data-debut]');
      if (!b) return;
      try {
        await http('PATCH', `/api/rendezvous/${id}`, { debut: b.dataset.debut });
        fermerTiroir();
        toast({ titre: 'Rendez-vous déplacé', texte: `${jourLong(b.dataset.debut)} à ${heureCourte(b.dataset.debut)}`, ton: 'ok' });
        chargerRdv(); chargerCreneaux();
      } catch (ex) { toastErreur(ex, 'Déplacement impossible'); }
    };
  }

  // ---------------------------------------------------------------- Réservation
  const resa = { specialite: specialites[0], praticienId: null, jour: null, debut: null };
  let creneaux = [];
  const groupe = cs => cs.reduce((acc, c) => ((acc[cleJour(c.debut)] ||= []).push(c), acc), {});

  async function chargerCreneaux() {
    const ps = praticiens.filter(p => p.specialite === resa.specialite);
    if (!ps.some(p => p.id === resa.praticienId)) resa.praticienId = ps[0].id;
    creneaux = await get(`/api/creneaux?praticienId=${resa.praticienId}`);
    const parJour = groupe(creneaux);
    if (!parJour[resa.jour]) resa.jour = Object.keys(parJour)[0];
    if (!creneaux.some(c => c.debut === resa.debut)) resa.debut = null;
    rendreResa(ps, parJour);
  }

  function rendreResa(ps, parJour) {
    el.querySelector('#resa').innerHTML = `
      <div class="form-row">
        <div class="field"><label for="r-spe">Spécialité</label><select class="select" id="r-spe">${specialites.map(s => `<option ${s === resa.specialite ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
        <div class="field"><label for="r-pra">Praticien</label><select class="select" id="r-pra">${ps.map(p => `<option value="${p.id}" ${p.id === resa.praticienId ? 'selected' : ''}>${esc(p.nom)}</option>`).join('')}</select></div>
      </div>
      <div class="days" role="group" aria-label="Jour">${Object.entries(parJour).map(([j, cs]) => `<button type="button" class="day" data-jour="${j}" aria-pressed="${j === resa.jour}"><small>${esc(jour(cs[0].debut).split(' ')[0])}</small><b>${new Date(cs[0].debut).toLocaleDateString('fr-FR', { day: 'numeric', timeZone: 'Africa/Tunis' })}</b><small>${cs.length} libres</small></button>`).join('')}</div>
      <div class="slots" role="group" aria-label="Heure">${(parJour[resa.jour] || []).map(c => `<button type="button" class="slot" data-debut="${esc(c.debut)}" aria-pressed="${c.debut === resa.debut}">${heureCourte(c.debut)}</button>`).join('') || '<span class="muted">Aucun créneau libre.</span>'}</div>
      <div class="field"><label for="r-motif">Motif</label><input class="input" id="r-motif" maxlength="200" placeholder="Ex. contrôle tensionnel"></div>
      <div><button class="btn btn-primary" id="r-ok" ${resa.debut ? '' : 'disabled'}>${resa.debut ? `Réserver le ${esc(jourLong(resa.debut))} à ${heureCourte(resa.debut)}` : 'Choisissez un créneau'}</button></div>`;
  }

  el.querySelector('#resa').onchange = e => {
    if (e.target.id === 'r-spe') { resa.specialite = e.target.value; resa.praticienId = null; chargerCreneaux(); }
    if (e.target.id === 'r-pra') { resa.praticienId = e.target.value; chargerCreneaux(); }
  };
  el.querySelector('#resa').onclick = async e => {
    const j = e.target.closest('[data-jour]');
    const s = e.target.closest('.slot');
    if (j) { resa.jour = j.dataset.jour; resa.debut = null; rendreResa(praticiens.filter(p => p.specialite === resa.specialite), groupe(creneaux)); }
    if (s) {
      const motif = el.querySelector('#r-motif').value;
      resa.debut = s.dataset.debut;
      rendreResa(praticiens.filter(p => p.specialite === resa.specialite), groupe(creneaux));
      el.querySelector('#r-motif').value = motif;
    }
    if (e.target.id === 'r-ok') {
      e.target.disabled = true;
      try {
        await http('POST', '/api/rendezvous', { patientId, praticienId: resa.praticienId, debut: resa.debut, motif: el.querySelector('#r-motif').value || undefined });
        toast({ titre: 'Rendez-vous confirmé', texte: `${jourLong(resa.debut)} à ${heureCourte(resa.debut)}`, ton: 'ok' });
        resa.debut = null;
        chargerRdv(); chargerCreneaux();
      } catch (ex) { toastErreur(ex, 'Réservation impossible'); chargerCreneaux(); }
    }
  };

  // ---------------------------------------------------------------- Ordonnances et profil
  async function chargerOrdos() {
    const o = await get(`/api/patients/${patientId}/prescriptions`);
    el.querySelector('#ordos').innerHTML = o.map(x => `<li><strong>${esc(x.medicament)}</strong> ${esc(x.dosage)}${x.renouvelable ? ' <span class="chip chip-info">Renouvelable</span>' : ''}
      <div class="muted" style="font-size:13.5px">${esc(x.frequence)} · depuis le ${esc(x.date)} · ${esc(x.prescripteur)}</div></li>`).join('') || '<li class="muted">Aucune ordonnance</li>';
  }

  async function chargerProfil() {
    const p = await get(`/api/patients/${patientId}`);
    el.querySelector('#profil').innerHTML = `
      <div class="field"><label for="p-tel">Téléphone</label><input class="input" id="p-tel" name="telephone" value="${esc(p.telephone)}" inputmode="tel"></div>
      <div class="field"><label for="p-mail">E-mail</label><input class="input" id="p-mail" name="email" type="email" value="${esc(p.email)}"></div>
      <div class="field"><label for="p-dom">Domicile</label><input class="input" id="p-dom" name="domicile" value="${esc(p.domicile)}"></div>
      <div class="form-row">
        <div class="field"><label for="p-cun">Contact d'urgence</label><input class="input" id="p-cun" name="cuNom" value="${esc(p.contactUrgence.nom)}"></div>
        <div class="field"><label for="p-cut">Son téléphone</label><input class="input" id="p-cut" name="cuTel" value="${esc(p.contactUrgence.telephone)}"></div>
      </div>
      <p class="form-error" id="p-err" hidden></p>
      <div><button class="btn btn-primary" type="submit">Enregistrer</button></div>`;
  }

  el.querySelector('#profil').onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    const err = el.querySelector('#p-err');
    err.hidden = true;
    try {
      await http('PATCH', `/api/patients/${patientId}`, { telephone: d.telephone, email: d.email, domicile: d.domicile, contactUrgence: { nom: d.cuNom, telephone: d.cuTel } });
      toast({ titre: 'Coordonnées enregistrées', ton: 'ok' });
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  };

  // ---------------------------------------------------------------- Journal HTTP
  const log = [];
  const onHttp = ({ detail: d }) => {
    if (!/\/api\/(rendezvous|creneaux|praticiens|patients)/.test(d.url)) return;
    log.unshift(d);
    el.querySelector('#log').innerHTML = log.slice(0, 8).map(x => `<li><span class="st ${x.status < 400 ? 'ok' : 'ko'}">${x.status}</span><span>${esc(x.methode)} ${esc(x.url.replace(location.origin, ''))}</span><span class="muted" style="margin-left:auto">${x.ms} ms</span></li>`).join('');
  };
  bus.addEventListener('http', onHttp);

  async function toutCharger() {
    try { await Promise.all([chargerRdv(), chargerCreneaux(), chargerOrdos(), chargerProfil()]); }
    catch (ex) { toastErreur(ex, 'Portail indisponible'); }
  }
  el.querySelector('#portail-patient')?.addEventListener('change', e => { patientId = e.target.value; toutCharger(); });
  await toutCharger();
  return () => bus.removeEventListener('http', onHttp);
}
