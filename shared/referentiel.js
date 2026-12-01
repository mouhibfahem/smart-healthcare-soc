/**
 * Référentiel commun (données de démonstration fictives).
 * Chaque microservice en lit la partie qui le concerne : identité + CNAM (SOAP),
 * coordonnées + prescriptions (REST), profil clinique (GraphQL), constantes de base (gRPC).
 * Un seul identifiant patient (PAT-xxxx) circule dans toute la plateforme.
 */

const HOPITAL = {
  nom: 'Hôpital Universitaire Mahmoud El Matri',
  ville: 'Ariana',
  codeCNAM: '104-ARI',
  gps: { lat: 36.8625, lng: 10.1956 }
};

const PATIENTS = [
  {
    id: 'PAT-1001', nom: 'Mohamed Ben Salah', dateNaissance: '1958-04-12', sexe: 'M', groupeSanguin: 'O+',
    service: 'CARDIOLOGIE', pathologies: ['Insuffisance cardiaque chronique', 'Hypertension artérielle'], codesCIM10: ['I50.0', 'I10'],
    medecinTraitant: 'Dr. Hichem Ben Amor', domicile: 'Résidence Ennasr 2, Av. Hédi Nouira, Ariana', gps: { lat: 36.8608, lng: 10.1625 },
    telephone: '+216 71 888 123', email: 'm.bensalah@example.tn', contactUrgence: { nom: 'Leila Ben Salah (épouse)', telephone: '+216 98 456 789' },
    cnam: { matricule: '58041210234', filiere: 'Filière publique', vignette: 'VIG-2026-ARI-10234', ald: true, apci: 'APCI-04 Insuffisance cardiaque', plafondAnnuel: 1450 },
    antecedents: 'Infarctus du myocarde (2021), pose de stent',
    traitements: [
      { medicament: 'Bisoprolol', dosage: '5 mg', frequence: '1 cp le matin', debut: '2026-01-10' },
      { medicament: 'Acide acétylsalicylique', dosage: '75 mg', frequence: '1 sachet le midi', debut: '2026-01-10' },
      { medicament: 'Furosémide', dosage: '40 mg', frequence: '1 cp le matin', debut: '2026-06-02' }
    ],
    capteur: 'PATCH-ECG-0451', base: { bpm: 76, spo2: 96, fr: 16, sys: 128, dia: 82, temp: 36.8 }
  },
  {
    id: 'PAT-1002', nom: 'Fatma Trabelsi', dateNaissance: '1970-08-25', sexe: 'F', groupeSanguin: 'A+',
    service: 'PNEUMOLOGIE', pathologies: ['BPCO stade II'], codesCIM10: ['J44.9'],
    medecinTraitant: 'Dr. Sonia Khemir', domicile: 'Rue Habib Bourguiba, La Marsa', gps: { lat: 36.8782, lng: 10.3247 },
    telephone: '+216 71 777 456', email: 'f.trabelsi@example.tn', contactUrgence: { nom: 'Mounir Trabelsi (frère)', telephone: '+216 22 113 355' },
    cnam: { matricule: '70082545678', filiere: 'Filière privée', vignette: 'VIG-2026-TUN-45678', ald: true, apci: 'APCI-08 Insuffisance respiratoire chronique', plafondAnnuel: 980 },
    antecedents: 'Asthme sévère, allergie à la pénicilline',
    traitements: [
      { medicament: 'Budésonide/Formotérol', dosage: '200/6 µg', frequence: '1 inhalation matin et soir', debut: '2025-06-15' },
      { medicament: 'Salbutamol', dosage: '100 µg', frequence: '2 bouffées si gêne', debut: '2025-06-15' }
    ],
    capteur: 'OXY-0219', base: { bpm: 84, spo2: 94, fr: 19, sys: 126, dia: 80, temp: 36.9 }
  },
  {
    id: 'PAT-1003', nom: 'Ali Gharbi', dateNaissance: '1947-02-18', sexe: 'M', groupeSanguin: 'B-',
    service: 'GERIATRIE', pathologies: ['Troubles neurocognitifs modérés', 'Risque de chute'], codesCIM10: ['G30.9', 'R29.6'],
    medecinTraitant: 'Dr. Nadia Mansour', domicile: 'Av. Taïeb Mhiri, Ariana Ville', gps: { lat: 36.8665, lng: 10.1647 },
    telephone: '+216 71 999 789', email: 'a.gharbi@example.tn', contactUrgence: { nom: 'Samira Gharbi (fille)', telephone: '+216 55 446 688' },
    cnam: { matricule: '47021878912', filiere: 'Filière publique', vignette: 'VIG-2026-ARI-78912', ald: true, apci: 'APCI-01 Maladie d\'Alzheimer', plafondAnnuel: 2500 },
    antecedents: 'Ostéoporose sévère, fracture du col fémoral (2024)',
    traitements: [
      { medicament: 'Donépézil', dosage: '10 mg', frequence: 'Au coucher', debut: '2024-03-01' },
      { medicament: 'Cholécalciférol', dosage: '100 000 UI', frequence: '1 ampoule / 3 mois', debut: '2024-05-01' }
    ],
    capteur: 'MONTRE-CHUTE-0877', base: { bpm: 70, spo2: 96, fr: 16, sys: 132, dia: 78, temp: 36.5 }
  },
  {
    id: 'PAT-1004', nom: 'Amira Jlassi', dateNaissance: '1990-11-05', sexe: 'F', groupeSanguin: 'AB+',
    service: 'ENDOCRINOLOGIE', pathologies: ['Diabète de type 1'], codesCIM10: ['E10.9'],
    medecinTraitant: 'Dr. Karim Bouazizi', domicile: 'Av. de l\'Indépendance, Borj Louzir', gps: { lat: 36.8497, lng: 10.2056 },
    telephone: '+216 52 300 410', email: 'a.jlassi@example.tn', contactUrgence: { nom: 'Hedi Jlassi (mari)', telephone: '+216 52 300 411' },
    cnam: { matricule: '90110534567', filiere: 'Filière publique', vignette: 'VIG-2026-ARI-34567', ald: true, apci: 'APCI-03 Diabète insulinodépendant', plafondAnnuel: 1600 },
    antecedents: 'Diabète juvénile sous pompe à insuline',
    traitements: [{ medicament: 'Insuline asparte (pompe)', dosage: 'Selon glycémie', frequence: 'Continu', debut: '2023-01-15' }],
    capteur: 'CGM-1102', base: { bpm: 74, spo2: 98, fr: 14, sys: 118, dia: 74, temp: 36.7 }
  },
  {
    id: 'PAT-1005', nom: 'Youssef Hammami', dateNaissance: '1964-03-30', sexe: 'M', groupeSanguin: 'A-',
    service: 'CARDIOLOGIE', pathologies: ['Angor stable'], codesCIM10: ['I20.8'],
    medecinTraitant: 'Dr. Hichem Ben Amor', domicile: 'Cité El Ghazela, Ariana', gps: { lat: 36.8924, lng: 10.1866 },
    telephone: '+216 98 120 777', email: 'y.hammami@example.tn', contactUrgence: { nom: 'Rim Hammami (épouse)', telephone: '+216 98 120 778' },
    cnam: { matricule: '64033012345', filiere: 'Système de remboursement', vignette: 'VIG-2026-ARI-12345', ald: false, apci: null, plafondAnnuel: 600 },
    antecedents: 'Tabagisme sevré (2019)',
    traitements: [{ medicament: 'Trinitrine', dosage: '0,4 mg', frequence: 'Si douleur thoracique', debut: '2025-09-01' }],
    capteur: 'PATCH-ECG-0452', base: { bpm: 72, spo2: 97, fr: 15, sys: 124, dia: 79, temp: 36.8 }
  },
  {
    id: 'PAT-1006', nom: 'Leila Mansour', dateNaissance: '1975-07-14', sexe: 'F', groupeSanguin: 'O+',
    service: 'NEPHROLOGIE', pathologies: ['Insuffisance rénale chronique stade 3'], codesCIM10: ['N18.3'],
    medecinTraitant: 'Dr. Mehdi Chahed', domicile: 'Riadh El Andalous, Ariana', gps: { lat: 36.8826, lng: 10.1572 },
    telephone: '+216 24 650 900', email: 'l.mansour@example.tn', contactUrgence: { nom: 'Omar Mansour (fils)', telephone: '+216 24 650 901' },
    cnam: { matricule: '75071423456', filiere: 'Filière publique', vignette: 'VIG-2026-ARI-23456', ald: true, apci: 'APCI-12 Insuffisance rénale chronique', plafondAnnuel: 1800 },
    antecedents: 'Hypertension secondaire',
    traitements: [{ medicament: 'Ramipril', dosage: '5 mg', frequence: '1 cp le matin', debut: '2025-02-01' }],
    capteur: 'TENSIO-0330', base: { bpm: 80, spo2: 97, fr: 16, sys: 138, dia: 86, temp: 36.9 }
  }
];

function trouverPatient(id) {
  return PATIENTS.find(p => p.id === id) || null;
}

function age(dateNaissance, ref = new Date()) {
  const d = new Date(dateNaissance);
  let a = ref.getFullYear() - d.getFullYear();
  if (ref < new Date(ref.getFullYear(), d.getMonth(), d.getDate())) a--;
  return a;
}

module.exports = { HOPITAL, PATIENTS, trouverPatient, age };
