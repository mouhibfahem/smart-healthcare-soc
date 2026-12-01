import { get, http } from '../api.js';
import { esc, chipStatut, heureCourte, toast, toastErreur } from '../ui.js';

// Tuiles OpenStreetMap (sans clé) ; le mode nuit les assombrit par filtre CSS
const TUILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ETAPES = ['EN_ROUTE', 'SUR_PLACE', 'TRANSPORT', 'ARRIVEE_HOPITAL', 'CLOTUREE'];

function distanceKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export default async function regulation(el) {
  el.innerHTML = `
    <div class="split">
      <section class="panel">
        <div class="panel-head"><h2>Grand Tunis</h2><span class="hint" id="carte-info"></span></div>
        <div class="map" id="carte" role="application" aria-label="Carte de la flotte"></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Flotte</h2></div>
        <ul class="list" id="flotte"></ul>
      </section>
    </div>
    <section class="panel">
      <div class="panel-head"><h2>Interventions</h2><span class="hint">Créées par l'orchestrateur via POST /api/urgences</span></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>N°</th><th>Heure</th><th>Patient</th><th>Priorité</th><th>Ambulance</th><th>Distance</th><th>Box</th><th>Statut</th><th></th></tr></thead>
        <tbody id="urgences"></tbody>
      </table></div>
    </section>`;

  if (!window.L) {
    el.querySelector('#carte').innerHTML = '<div class="empty">La bibliothèque cartographique n\'a pas pu être chargée (connexion Internet requise).</div>';
  }

  const [flotteInit, profils] = await Promise.all([get('/api/ambulances'), get('/api/patients').catch(() => [])]);
  const hopital = flotteInit.hopital;
  el.querySelector('#carte-info').textContent = `Simulation accélérée ×${flotteInit.acceleration}, trajets à vol d'oiseau`;

  let carte = null;
  const marqueurs = new Map(), domiciles = new Map(), trajets = new Map();

  if (window.L) {
    carte = L.map(el.querySelector('#carte'), { zoomControl: true, attributionControl: true }).setView([hopital.gps.lat, hopital.gps.lng], 12);
    L.tileLayer(TUILES, {
      maxZoom: 19, className: 'tuiles',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">contributeurs OpenStreetMap</a>'
    }).addTo(carte);
    L.marker([hopital.gps.lat, hopital.gps.lng], {
      icon: L.divIcon({ className: '', html: '<div class="hosp-marker" title="Hôpital"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M12 5v14M5 12h14"/></svg></div>', iconSize: [32, 32], iconAnchor: [16, 16] })
    }).addTo(carte).bindTooltip(esc(hopital.nom));
    profils.forEach(p => {
      const m = L.marker([p.gps.lat, p.gps.lng], { icon: L.divIcon({ className: '', html: '<div class="home-marker"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }) })
        .addTo(carte).bindTooltip(`${esc(p.nom)}<br>${esc(p.domicile)}`);
      domiciles.set(p.id, m);
    });
    const bornes = L.latLngBounds([[hopital.gps.lat, hopital.gps.lng], ...profils.map(p => [p.gps.lat, p.gps.lng]), ...flotteInit.flotte.map(a => [a.position.lat, a.position.lng])]);
    carte.fitBounds(bornes.pad(0.1));
    setTimeout(() => carte.invalidateSize(), 100);
  }

  function majCarte(flotte, urgences) {
    if (!carte) return;
    const actives = new Map(urgences.filter(u => u.statut !== 'CLOTUREE').map(u => [u.id, u]));
    for (const a of flotte) {
      const pos = [a.position.lat, a.position.lng];
      const html = `<div class="amb-marker amb-${a.statut}">${esc(a.id.split('-')[1])}</div>`;
      if (!marqueurs.has(a.id)) {
        marqueurs.set(a.id, L.marker(pos, { icon: L.divIcon({ className: '', html, iconSize: [30, 30], iconAnchor: [15, 15] }), zIndexOffset: 500 }).addTo(carte).bindTooltip(esc(a.indicatif)));
      } else {
        const m = marqueurs.get(a.id);
        m.setLatLng(pos);
        m.setIcon(L.divIcon({ className: '', html, iconSize: [30, 30], iconAnchor: [15, 15] }));
      }
      const u = actives.get(a.urgenceId);
      const cible = u && (u.statut === 'EN_ROUTE' ? u.destination : ['TRANSPORT', 'SUR_PLACE'].includes(u.statut) ? hopital.gps : null);
      if (cible) {
        const pts = [pos, [cible.lat, cible.lng]];
        if (trajets.has(a.id)) trajets.get(a.id).setLatLngs(pts);
        else trajets.set(a.id, L.polyline(pts, { color: u.statut === 'EN_ROUTE' ? '#c8102e' : '#1d5e9c', weight: 3, dashArray: '6 8' }).addTo(carte));
      } else if (trajets.has(a.id)) { trajets.get(a.id).remove(); trajets.delete(a.id); }
    }
    const enAlerte = new Set([...actives.values()].map(u => u.patientId));
    domiciles.forEach((m, id) => {
      m.setIcon(L.divIcon({ className: '', html: `<div class="home-marker ${enAlerte.has(id) ? 'alerte' : ''}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] }));
    });
  }

  function majFlotte(flotte, urgences) {
    el.querySelector('#flotte').innerHTML = flotte.map(a => {
      const u = urgences.find(x => x.id === a.urgenceId);
      let mission = `<div class="muted" style="font-size:13.5px">${esc(a.type)} · base ${esc(a.base)}</div>`;
      if (u) {
        const idx = ETAPES.indexOf(u.statut);
        let progression = (idx / (ETAPES.length - 1)) * 100;
        if (u.statut === 'EN_ROUTE') progression = Math.max(0, 1 - distanceKm(a.position, u.destination) / (u.distanceKm || 1)) * 25;
        mission = `<div style="font-size:14px;margin-top:2px">${esc(u.nomPatient)} — ${esc(u.adresse)}</div>
          <div class="progress" style="margin-top:6px" aria-label="Progression de la mission"><span style="width:${progression.toFixed(0)}%"></span></div>
          <div class="journal">${u.journal.map(j => `<span class="chip">${esc(j.statut.replace('_', ' ').toLowerCase())} ${heureCourte(j.le)}</span>`).join('')}</div>`;
      }
      return `<li><div style="display:flex;gap:8px;align-items:center"><strong>${esc(a.indicatif)}</strong>${chipStatut(a.statut)}<span class="muted" style="margin-left:auto;font-size:13px">${esc(a.equipage.split(',')[0])}</span></div>${mission}</li>`;
    }).join('');
  }

  function majUrgences(urgences) {
    el.querySelector('#urgences').innerHTML = urgences.map(u => `
      <tr>
        <td><strong>${esc(u.id)}</strong></td><td class="num">${heureCourte(u.creeLe)}</td>
        <td>${esc(u.nomPatient)}</td><td>${chipStatut(u.priorite)}</td><td>${esc(u.indicatif)}</td>
        <td class="num">${u.distanceKm} km · ${u.etaMinutes} min</td><td>${esc(u.boxReserve)}</td><td>${chipStatut(u.statut)}</td>
        <td>${u.statut !== 'CLOTUREE' ? `<button class="btn btn-s" data-clore="${esc(u.id)}">Clôturer</button>` : ''}</td>
      </tr>`).join('') || '<tr><td colspan="9" class="empty">Aucune intervention. Elles apparaissent ici quand l\'orchestrateur envoie une ambulance.</td></tr>';
  }
  el.querySelector('#urgences').onclick = async e => {
    const id = e.target.closest('[data-clore]')?.dataset.clore;
    if (!id) return;
    try { await http('PATCH', `/api/urgences/${encodeURIComponent(id)}`, { statut: 'CLOTUREE' }); toast({ titre: `Intervention ${id} clôturée`, ton: 'ok' }); maj(); }
    catch (ex) { toastErreur(ex); }
  };

  async function maj() {
    try {
      const [f, urgences] = await Promise.all([get('/api/ambulances'), get('/api/urgences')]);
      majCarte(f.flotte, urgences); majFlotte(f.flotte, urgences); majUrgences(urgences);
    } catch { /* service REST momentanément indisponible */ }
  }
  await maj();
  const t = setInterval(maj, 1000);
  return () => { clearInterval(t); if (carte) carte.remove(); };
}
