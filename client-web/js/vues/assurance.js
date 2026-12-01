import { get, soap } from '../api.js';
import { esc, colorerXml, indenterXml, dinars, pct, jourLong, heure, toastErreur } from '../ui.js';

const OPERATIONS = [
  ['consulterDossier', 'Dossier certifié', 'Identité, filière CNAM, affection longue durée'],
  ['verifierDroitsCNAM', 'Droits et couverture', 'Vignette, taux de remboursement, reste à charge'],
  ['emettreFeuilleDeSoins', 'Feuille de soins', 'Acte coté en lettre-clé, signature HMAC-SHA256'],
  ['verifierFeuilleDeSoins', 'Vérifier une signature', 'Intégrité d\'une feuille émise'],
  ['consulterHistorique', 'Historique certifié', 'Actes remboursés par la caisse'],
  ['comparerPrisesEnCharge', 'Comparer deux actes', 'Garanties de deux prises en charge']
];

export default async function assurance(el, { etat, session }) {
  const nomenclature = await get('/api/soap/nomenclature').catch(() => ({}));
  const optionsActe = Object.entries(nomenclature).map(([k, v]) => `<option value="${k}">${k} — ${esc(v.libelle)} (${dinars(v.valeur)})</option>`).join('');
  const vignettes = {};
  let derniereFeuille = null;
  let op = 'consulterDossier';

  el.innerHTML = `
    <div class="split-l">
      <section class="panel">
        <div class="panel-head"><h2>Opérations du WSDL</h2><a class="hint" href="/ws/dossier?wsdl" target="_blank" rel="noopener">Voir le contrat</a></div>
        <div class="panel-body ops" id="ops">
          ${OPERATIONS.map(([k, t, d]) => `<button class="op" data-op="${k}" aria-pressed="${k === op}"><strong>${k}</strong><span>${t} — ${d}</span></button>`).join('')}
        </div>
      </section>
      <div class="col">
        <section class="panel">
          <div class="panel-head"><h2 id="op-titre"></h2><span class="hint">SOAP 1.1 document/literal · WS-Security UsernameToken</span></div>
          <form class="panel-body form" id="form"></form>
        </section>
        <section class="panel" id="resultat" hidden></section>
        <section class="panel" id="xml" hidden>
          <div class="panel-head"><h2>Messages échangés</h2><span class="hint" id="xml-info"></span></div>
          <div class="panel-body xml-pair">
            <div><h3>Requête envoyée par le navigateur</h3><pre class="code" id="xml-req"></pre></div>
            <div><h3>Réponse du service</h3><pre class="code" id="xml-rep"></pre></div>
          </div>
        </section>
      </div>
    </div>`;

  const selectPatient = `<div class="field"><label for="patientId">Patient</label><select class="select" id="patientId" name="patientId">
    ${[...etat.patients.values()].map(p => `<option value="${p.id}">${esc(p.nom)} — ${p.id}</option>`).join('')}
    <option value="PAT-9999">Patient inconnu (déclenche une SOAP Fault)</option></select></div>`;
  const champActe = (pfx, label, lc = 'CS', coef = 1) => `<div class="form-row">
    <div class="field"><label for="${pfx}lc">${label} — lettre-clé</label><select class="select" id="${pfx}lc" name="${pfx}lc">${optionsActe.replace(`value="${lc}"`, `value="${lc}" selected`)}</select></div>
    <div class="field"><label for="${pfx}coef">Coefficient</label><input class="input" id="${pfx}coef" name="${pfx}coef" type="number" min="0.5" step="0.5" value="${coef}" required></div></div>`;

  function formulaire() {
    const f = el.querySelector('#form');
    el.querySelector('#op-titre').textContent = OPERATIONS.find(o => o[0] === op)[1];
    let champs = '';
    if (op === 'verifierFeuilleDeSoins') {
      champs = `<div class="field"><label for="numeroFeuille">Numéro de feuille</label><input class="input" id="numeroFeuille" name="numeroFeuille" value="${esc(derniereFeuille?.numeroFeuille || '')}" placeholder="Émettez d'abord une feuille de soins" required></div>
        <div class="field"><label for="signature">Signature</label><input class="input" id="signature" name="signature" value="${esc(derniereFeuille?.signature || '')}" required style="font-family:var(--font-code);font-size:13px"></div>
        <p class="muted" style="font-size:13.5px">Modifiez un caractère de la signature pour constater le rejet.</p>`;
    } else {
      champs = selectPatient;
      if (op === 'verifierDroitsCNAM') champs += `<div class="field"><label for="codeVignette">Code vignette CNAM</label><input class="input" id="codeVignette" name="codeVignette" required></div>${champActe('', 'Acte')}`;
      if (op === 'emettreFeuilleDeSoins') champs += `<div class="field"><label for="praticien">Praticien</label><input class="input" id="praticien" name="praticien" value="${esc(session.utilisateur.nom)}" required></div>${champActe('', 'Acte')}`;
      if (op === 'comparerPrisesEnCharge') champs += champActe('a', 'Acte A', 'C') + champActe('b', 'Acte B', 'CS');
    }
    f.innerHTML = `${champs}<div><button class="btn btn-primary" type="submit">Envoyer la requête SOAP</button></div>`;
    const p = f.querySelector('#patientId');
    if (p && op === 'verifierDroitsCNAM') {
      const remplir = async () => {
        if (!vignettes[p.value]) {
          const r = await soap('consulterDossier', { patientId: p.value }).catch(() => null);
          if (r?.resultat) vignettes[p.value] = r.resultat.codeVignette;
        }
        f.querySelector('#codeVignette').value = vignettes[p.value] || '';
      };
      p.onchange = remplir;
      remplir();
    }
  }

  function args(form) {
    const d = Object.fromEntries(new FormData(form));
    const acte = pfx => ({ lettreCle: d[`${pfx}lc`], coefficient: d[`${pfx}coef`] });
    switch (op) {
      case 'verifierDroitsCNAM': return { patientId: d.patientId, codeVignette: d.codeVignette, acte: acte('') };
      case 'emettreFeuilleDeSoins': return { patientId: d.patientId, praticien: d.praticien, acte: acte(''), dateActe: new Date().toISOString().slice(0, 10) };
      case 'verifierFeuilleDeSoins': return { numeroFeuille: d.numeroFeuille, signature: d.signature };
      case 'comparerPrisesEnCharge': return { patientId: d.patientId, acteA: acte('a'), acteB: acte('b') };
      default: return { patientId: d.patientId };
    }
  }

  const garantie = g => `<table class="table"><tbody>
    <tr><td>Cotation</td><td><strong>${esc(g.cotation)}</strong> — ${esc(g.libelle)}</td></tr>
    <tr><td>Montant de l'acte</td><td class="num">${dinars(g.montant)}</td></tr>
    <tr><td>Taux de prise en charge</td><td class="num">${pct(g.tauxRemboursement)}</td></tr>
    <tr><td>Remboursé par la CNAM</td><td class="num">${dinars(g.montantRembourse)}</td></tr>
    <tr><td>Reste à charge</td><td class="num"><strong>${dinars(g.resteACharge)}</strong></td></tr></tbody></table>`;

  function rendreResultat(r, a) {
    const s = el.querySelector('#resultat');
    s.hidden = false;
    if (r.fault) { s.innerHTML = `<div class="panel-body"><div class="banner alarm">SOAP Fault : ${esc(r.fault)}</div></div>`; return; }
    const x = r.resultat;
    let html = '';
    if (op === 'consulterDossier') {
      vignettes[x.patientId] = x.codeVignette;
      html = `<dl class="kv">${[['Patient', `${x.nom} (${x.patientId})`], ['Naissance', x.dateNaissance], ['Groupe sanguin', x.groupeSanguin], ['Matricule CNAM', x.matriculeCNAM], ['Vignette', x.codeVignette], ['Filière', x.filiere], ['Affection longue durée', x.affectionLongueDuree === 'true' ? `oui — ${x.apci}` : 'non'], ['Antécédents', x.antecedents], ['Médecin traitant', x.medecinTraitant], ['Établissement', x.etablissement]].map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
    } else if (op === 'verifierDroitsCNAM') {
      html = `<p style="margin-bottom:12px">${x.droitsOuverts === 'true' ? '<span class="chip chip-ok">Droits ouverts</span>' : '<span class="chip chip-alarm">Droits non ouverts</span>'} ${esc(x.motif)}</p>${garantie(x.garantie)}
        <p class="muted" style="margin-top:10px;font-size:14px">Plafond annuel restant : ${x.plafondAnnuelRestant === '-1' ? 'sans plafond (ALD)' : dinars(x.plafondAnnuelRestant)}</p>`;
    } else if (op === 'emettreFeuilleDeSoins') {
      derniereFeuille = { numeroFeuille: x.numeroFeuille, signature: x.signature };
      const p = etat.patients.get(a.patientId);
      html = `<div class="fs" id="fs">
        <header><div><h3>Feuille de soins</h3><div class="muted">${esc(x.numeroFeuille)}</div></div>
          <div style="text-align:right"><strong>Hôpital Universitaire Mahmoud El Matri</strong><div class="muted">Code CNAM 104-ARI · Ariana</div></div></header>
        <dl class="kv" style="margin-bottom:14px"><dt>Assuré</dt><dd>${esc(p?.nom || a.patientId)} (${esc(a.patientId)})</dd><dt>Praticien</dt><dd>${esc(a.praticien)}</dd><dt>Émise le</dt><dd>${jourLong(x.dateEmission)} à ${heure(x.dateEmission)}</dd></dl>
        ${garantie(x.garantie)}
        <div class="sig">Signature ${esc(x.algorithme)} : ${esc(x.signature)}</div></div>
        <div style="margin-top:12px;display:flex;gap:8px"><button class="btn" id="imprimer">Imprimer</button><button class="btn btn-ghost" id="verifier">Vérifier la signature</button></div>`;
    } else if (op === 'verifierFeuilleDeSoins') {
      html = x.signatureValide === 'true'
        ? `<div class="banner" style="background:var(--ok-bg);color:var(--ok)">Signature valide : la feuille ${esc(x.numeroFeuille)} n'a pas été modifiée. Émetteur : ${esc(x.emetteur)}.</div>`
        : `<div class="banner alarm">Signature invalide : la feuille ${esc(x.numeroFeuille)} a été altérée ou la signature ne lui correspond pas.</div>`;
    } else if (op === 'consulterHistorique') {
      const actes = [].concat(x.acte || []);
      html = `<p style="margin-bottom:10px">${esc(x.nom)} — total remboursé <strong>${dinars(x.totalRembourse)}</strong></p>
        <div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Feuille</th><th>Cotation</th><th>Libellé</th><th>Montant</th><th>Remboursé</th></tr></thead><tbody>
        ${actes.map(t => `<tr><td class="num">${esc(t.date)}</td><td>${esc(t.numeroFeuille)}</td><td>${esc(t.cotation)}</td><td>${esc(t.libelle)}</td><td class="num">${dinars(t.montant)}</td><td class="num">${dinars(t.montantRembourse)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Aucun acte</td></tr>'}
        </tbody></table></div>`;
    } else if (op === 'comparerPrisesEnCharge') {
      const gagnant = { A: 'L\'acte A laisse le moins à charge', B: 'L\'acte B laisse le moins à charge', EGALITE: 'Reste à charge identique' }[x.plusAvantageuse];
      html = `<p style="margin-bottom:12px"><strong>${gagnant}</strong> — écart ${dinars(x.ecartResteACharge)}</p>
        <div class="grid-2"><div><h3 style="font-size:14px;margin-bottom:6px">Acte A</h3>${garantie(x.priseEnChargeA)}</div><div><h3 style="font-size:14px;margin-bottom:6px">Acte B</h3>${garantie(x.priseEnChargeB)}</div></div>`;
    }
    s.innerHTML = `<div class="panel-head"><h2>Résultat</h2></div><div class="panel-body">${html}</div>`;
    s.querySelector('#imprimer')?.addEventListener('click', () => window.print());
    s.querySelector('#verifier')?.addEventListener('click', () => { op = 'verifierFeuilleDeSoins'; majOps(); formulaire(); el.querySelector('#form').requestSubmit(); });
  }

  function majOps() { el.querySelectorAll('#ops .op').forEach(b => b.setAttribute('aria-pressed', b.dataset.op === op)); }

  el.querySelector('#ops').onclick = e => {
    const b = e.target.closest('[data-op]');
    if (!b) return;
    op = b.dataset.op;
    majOps();
    formulaire();
    el.querySelector('#resultat').hidden = true;
    el.querySelector('#xml').hidden = true;
  };

  el.querySelector('#form').onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const a = args(e.target);
      const r = await soap(op, a);
      el.querySelector('#xml').hidden = false;
      el.querySelector('#xml-info').textContent = `HTTP ${r.status} · ${r.ms} ms`;
      el.querySelector('#xml-req').innerHTML = colorerXml(r.requete);
      el.querySelector('#xml-rep').innerHTML = colorerXml(indenterXml(r.reponse));
      rendreResultat(r, a);
    } catch (ex) { toastErreur(ex, 'Appel SOAP impossible'); }
    finally { btn.disabled = false; }
  };

  formulaire();
}
