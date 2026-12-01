/**
 * Authentification de la Gateway : comptes de démonstration, mots de passe hachés (scrypt)
 * et jetons JWT HS256 signés avec la bibliothèque standard (pas de dépendance externe).
 */
const crypto = require('crypto');

const SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const DUREE_S = 8 * 3600;

// Comptes de démonstration (mots de passe surchargeables par variables d'environnement)
const COMPTES = [
  { identifiant: 'dr.benamor', motDePasse: process.env.DEMO_MEDECIN_PASSWORD || 'medecin2026', role: 'MEDECIN', nom: 'Dr. Hichem Ben Amor' },
  { identifiant: 'admin', motDePasse: process.env.DEMO_ADMIN_PASSWORD || 'admin2026', role: 'ADMIN', nom: 'Administrateur plateforme' },
  { identifiant: 'pat-1001', motDePasse: process.env.DEMO_PATIENT_PASSWORD || 'patient2026', role: 'PATIENT', nom: 'Mohamed Ben Salah', patientId: 'PAT-1001' },
  { identifiant: 'pat-1002', motDePasse: process.env.DEMO_PATIENT_PASSWORD || 'patient2026', role: 'PATIENT', nom: 'Fatma Trabelsi', patientId: 'PAT-1002' }
].map(({ motDePasse, ...c }) => {
  const sel = crypto.randomBytes(16);
  return { ...c, sel, empreinte: crypto.scryptSync(motDePasse, sel, 32) };
});

const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
const signature = data => crypto.createHmac('sha256', SECRET).update(data).digest('base64url');

function emettreJeton(c) {
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: c.identifiant, nom: c.nom, role: c.role, patientId: c.patientId || null, iat: now, exp: now + DUREE_S })}`;
  return `${data}.${signature(data)}`;
}

function verifierJeton(jeton) {
  if (typeof jeton !== 'string') return null;
  const [h, p, s] = jeton.split('.');
  if (!h || !p || !s) return null;
  const attendu = Buffer.from(signature(`${h}.${p}`));
  const recu = Buffer.from(s);
  if (attendu.length !== recu.length || !crypto.timingSafeEqual(attendu, recu)) return null;
  try {
    const charge = JSON.parse(Buffer.from(p, 'base64url').toString());
    return charge.exp > Date.now() / 1000 ? charge : null;
  } catch { return null; }
}

function connecter(identifiant, motDePasse) {
  const c = COMPTES.find(x => x.identifiant === String(identifiant || '').toLowerCase());
  // On calcule toujours une empreinte pour ne pas révéler l'existence du compte par le temps de réponse
  const empreinte = crypto.scryptSync(String(motDePasse || ''), c ? c.sel : Buffer.alloc(16), 32);
  if (!c || !crypto.timingSafeEqual(empreinte, c.empreinte)) return null;
  return { jeton: emettreJeton(c), utilisateur: { identifiant: c.identifiant, nom: c.nom, role: c.role, patientId: c.patientId || null }, expireDans: DUREE_S };
}

/** Règles d'accès par rôle. Renvoie null si autorisé, sinon un message. */
function controlerAcces(u, methode, chemin) {
  if (u.role === 'PATIENT') {
    const propre = new RegExp(`^/api/patients/${u.patientId}(/|$)`);
    const autorise = propre.test(chemin) || /^\/api\/(rendezvous|creneaux|praticiens)(\/|$|\?)/.test(chemin) || chemin === '/api/auth/moi';
    return autorise ? null : 'Accès réservé au personnel soignant';
  }
  // Le rejeu de la file reste permis au médecin : il ne fait que retenter des opérations en attente
  if (u.role !== 'ADMIN' && methode !== 'GET' && /^\/api\/orchestration\/(resilience\/pannes|config)/.test(chemin)) {
    return 'Action réservée à l\'administrateur';
  }
  return null;
}

module.exports = { connecter, verifierJeton, controlerAcces, COMPTES_DEMO: COMPTES.map(c => ({ identifiant: c.identifiant, role: c.role, nom: c.nom })) };

// Auto-contrôle : `node api-gateway/auth.js`
if (require.main === module) {
  const assert = require('assert');
  assert.strictEqual(connecter('admin', 'faux'), null);
  const s = connecter('pat-1001', 'patient2026');
  const u = verifierJeton(s.jeton);
  assert.strictEqual(u.patientId, 'PAT-1001');
  assert.strictEqual(verifierJeton(s.jeton.slice(0, -2) + 'xx'), null);
  assert.strictEqual(controlerAcces(u, 'GET', '/api/patients/PAT-1001/prescriptions'), null);
  assert.ok(controlerAcces(u, 'GET', '/api/patients/PAT-1002'));
  assert.ok(controlerAcces(u, 'GET', '/api/ambulances'));
  assert.ok(controlerAcces({ role: 'MEDECIN' }, 'PUT', '/api/orchestration/resilience/pannes/soap'));
  assert.strictEqual(controlerAcces({ role: 'ADMIN' }, 'PUT', '/api/orchestration/resilience/pannes/soap'), null);
  assert.strictEqual(controlerAcces({ role: 'MEDECIN' }, 'POST', '/api/orchestration/resilience/rejeu'), null);
  console.log('auth.js : auto-contrôle OK');
}
