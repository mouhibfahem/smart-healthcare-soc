/**
 * Service 1 — Dossier patient informatisé & facturation assurance (SOAP 1.1).
 * Système « legacy » institutionnel : contrat WSDL strict, WS-Security, SOAP Faults,
 * feuilles de soins signées (HMAC-SHA256) et vérifiables.
 */
const express = require('express');
const soap = require('soap');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PATIENTS, HOPITAL, trouverPatient } = require('../../shared/referentiel');

const PORT = process.env.PORT || 8001;
const WS_USER = process.env.SOAP_WS_USER || 'hopital-matri';
const WS_PASSWORD = process.env.SOAP_WS_PASSWORD || 'cnam-demo-2026';
const SIGNING_KEY = process.env.SOAP_SIGNING_KEY || 'cle-de-signature-demo';
const wsdlXml = fs.readFileSync(path.join(__dirname, '..', '..', 'contracts', 'dossier.wsdl'), 'utf8');

// Nomenclature : valeur de la lettre-clé en dinars (valeurs de démonstration)
const NOMENCLATURE = {
  C: { valeur: 35, libelle: 'Consultation de médecine générale' },
  CS: { valeur: 50, libelle: 'Consultation de spécialiste' },
  K: { valeur: 2.5, libelle: 'Acte technique' },
  B: { valeur: 0.3, libelle: 'Acte de biologie' },
  Z: { valeur: 2, libelle: 'Acte de radiologie' },
  AMI: { valeur: 4, libelle: 'Soins infirmiers' },
  FU: { valeur: 180, libelle: 'Forfait urgence SAMU' }
};

// État de la caisse (en mémoire)
const plafonds = Object.fromEntries(PATIENTS.map(p => [p.id, p.cnam.plafondAnnuel]));
const feuilles = new Map();
const historique = {
  'PAT-1001': [{ numeroFeuille: 'FS-2026-000101', date: '2026-09-12', cotation: 'CS x1', libelle: NOMENCLATURE.CS.libelle, montant: 50, montantRembourse: 50 }],
  'PAT-1002': [{ numeroFeuille: 'FS-2026-000102', date: '2026-08-19', cotation: 'Z x15', libelle: 'Radiographie thoracique', montant: 30, montantRembourse: 30 }],
  'PAT-1003': [{ numeroFeuille: 'FS-2026-000103', date: '2026-11-02', cotation: 'AMI x4', libelle: NOMENCLATURE.AMI.libelle, montant: 16, montantRembourse: 16 }],
  'PAT-1004': [{ numeroFeuille: 'FS-2026-000104', date: '2026-10-15', cotation: 'B x120', libelle: 'Bilan HbA1c et ionogramme', montant: 36, montantRembourse: 36 }],
  'PAT-1005': [{ numeroFeuille: 'FS-2026-000105', date: '2026-10-28', cotation: 'C x1', libelle: NOMENCLATURE.C.libelle, montant: 35, montantRembourse: 17.5 }],
  'PAT-1006': []
};
let sequenceFeuille = 200;

const arrondi = x => Math.round(x * 1000) / 1000; // le dinar compte 1000 millimes

function fault(code, message) {
  // Le module soap transforme cet objet en <soap:Fault> avec un statut HTTP 500
  return { Fault: { faultcode: `soap:${code}`, faultstring: message } };
}

function patientOuFault(id) {
  const p = trouverPatient(id);
  if (!p) throw fault('Client', `Patient inconnu : ${id}`);
  return p;
}

function taux(p) {
  if (p.cnam.ald) return 1.0; // affection prise en charge intégralement (APCI)
  return p.cnam.filiere === 'Système de remboursement' ? 0.5 : 0.8;
}

function garantie(p, acte) {
  const n = NOMENCLATURE[acte?.lettreCle];
  const coef = Number(acte?.coefficient);
  if (!n || !(coef > 0)) throw fault('Client', `Acte invalide : lettre-clé ${acte?.lettreCle} coefficient ${acte?.coefficient}`);
  const montant = arrondi(n.valeur * coef);
  const t = taux(p);
  let rembourse = arrondi(montant * t);
  if (!p.cnam.ald) rembourse = Math.min(rembourse, plafonds[p.id]); // plafond hors ALD
  return {
    cotation: `${acte.lettreCle} x${coef}`, libelle: n.libelle, montant,
    tauxRemboursement: t, montantRembourse: rembourse, resteACharge: arrondi(montant - rembourse)
  };
}

function signer(f) {
  return crypto.createHmac('sha256', SIGNING_KEY)
    .update([f.numeroFeuille, f.patientId, f.garantie.cotation, f.garantie.montant, f.dateEmission].join('|'))
    .digest('hex');
}

const service = {
  DossierPatientService: {
    DossierPatientPort: {
      consulterDossier({ patientId }) {
        const p = patientOuFault(patientId);
        return {
          patientId: p.id, nom: p.nom, dateNaissance: p.dateNaissance, sexe: p.sexe, groupeSanguin: p.groupeSanguin,
          matriculeCNAM: p.cnam.matricule, codeVignette: p.cnam.vignette, filiere: p.cnam.filiere, affectionLongueDuree: p.cnam.ald,
          apci: p.cnam.apci || '', antecedents: p.antecedents, medecinTraitant: p.medecinTraitant,
          etablissement: `${HOPITAL.nom} (${HOPITAL.codeCNAM})`
        };
      },

      verifierDroitsCNAM({ patientId, codeVignette, acte }) {
        const p = patientOuFault(patientId);
        const vignetteValide = codeVignette === p.cnam.vignette;
        const g = garantie(p, acte);
        return {
          droitsOuverts: vignetteValide,
          vignetteValide,
          nom: p.nom,
          filiere: p.cnam.filiere,
          garantie: vignetteValide ? g : { ...g, tauxRemboursement: 0, montantRembourse: 0, resteACharge: g.montant },
          plafondAnnuelRestant: p.cnam.ald ? -1 : plafonds[p.id],
          motif: !vignetteValide ? 'Code vignette non reconnu' : p.cnam.ald ? `Prise en charge intégrale ${p.cnam.apci}` : `Ticket modérateur ${Math.round((1 - g.tauxRemboursement) * 100)} %`,
          dateVerification: new Date().toISOString()
        };
      },

      emettreFeuilleDeSoins({ patientId, praticien, acte, dateActe }) {
        const p = patientOuFault(patientId);
        if (!praticien) throw fault('Client', 'Le praticien est obligatoire');
        const g = garantie(p, acte);
        const f = {
          numeroFeuille: `FS-2026-${String(++sequenceFeuille).padStart(6, '0')}`,
          patientId: p.id, praticien, garantie: g,
          dateEmission: new Date().toISOString()
        };
        f.signature = signer(f);
        feuilles.set(f.numeroFeuille, f);
        if (!p.cnam.ald) plafonds[p.id] = arrondi(plafonds[p.id] - g.montantRembourse);
        historique[p.id].unshift({
          // le module soap convertit xsd:date en objet Date : on normalise
          numeroFeuille: f.numeroFeuille, date: new Date(dateActe || f.dateEmission).toISOString().slice(0, 10),
          cotation: g.cotation, libelle: g.libelle, montant: g.montant, montantRembourse: g.montantRembourse
        });
        return { numeroFeuille: f.numeroFeuille, garantie: g, dateEmission: f.dateEmission, signature: f.signature, algorithme: 'HMAC-SHA256' };
      },

      verifierFeuilleDeSoins({ numeroFeuille, signature }) {
        const f = feuilles.get(numeroFeuille);
        if (!f) throw fault('Client', `Feuille de soins inconnue : ${numeroFeuille}`);
        const attendu = Buffer.from(signer(f), 'hex');
        const recu = Buffer.from(String(signature || ''), 'hex');
        return {
          numeroFeuille,
          signatureValide: recu.length === attendu.length && crypto.timingSafeEqual(recu, attendu),
          emetteur: `${HOPITAL.nom} (${HOPITAL.codeCNAM})`,
          dateVerification: new Date().toISOString()
        };
      },

      consulterHistorique({ patientId }) {
        const p = patientOuFault(patientId);
        const actes = historique[p.id];
        return { patientId: p.id, nom: p.nom, totalRembourse: arrondi(actes.reduce((a, x) => a + x.montantRembourse, 0)), acte: actes };
      },

      comparerPrisesEnCharge({ patientId, acteA, acteB }) {
        const p = patientOuFault(patientId);
        const a = garantie(p, acteA);
        const b = garantie(p, acteB);
        return {
          priseEnChargeA: a, priseEnChargeB: b,
          ecartResteACharge: arrondi(Math.abs(a.resteACharge - b.resteACharge)),
          plusAvantageuse: a.resteACharge === b.resteACharge ? 'EGALITE' : a.resteACharge < b.resteACharge ? 'A' : 'B'
        };
      }
    }
  }
};

const app = express();

// Nomenclature publique, utile au client web pour composer les actes
app.get('/api/soap/nomenclature', (req, res) => res.json(NOMENCLATURE));

app.get('/health', (req, res) => res.json({
  service: 'soap-dossier', status: 'UP', protocol: 'SOAP 1.1 / WSDL 1.1',
  operations: Object.keys(service.DossierPatientService.DossierPatientPort),
  feuillesEmises: feuilles.size, uptimeSeconds: Math.floor(process.uptime())
}));

const server = app.listen(PORT, () => {
  const soapServer = soap.listen(server, '/ws/dossier', service, wsdlXml);
  // WS-Security : UsernameToken obligatoire
  soapServer.authenticate = security => {
    const token = security && security.UsernameToken;
    const pwd = token && (typeof token.Password === 'object' ? token.Password.$value : token.Password);
    return !!token && token.Username === WS_USER && pwd === WS_PASSWORD;
  };
  soapServer.log = (type, data) => { if (type === 'error') console.error('[SOAP]', data); };
  console.log(`[SOAP] Service sur le port ${PORT} — WSDL : /ws/dossier?wsdl`);
});

function arret() { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); }
process.on('SIGTERM', arret);
process.on('SIGINT', arret);
