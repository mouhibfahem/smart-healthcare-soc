/**
 * API Gateway — point d'entrée unique de la plateforme.
 * Rôles : routage vers les 5 services, authentification (JWT) et contrôle d'accès par rôle,
 * corrélation des requêtes (X-Request-Id), métriques, santé consolidée, client web et contrats.
 */
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { createProxyMiddleware } = require('http-proxy-middleware');
const { connecter, verifierJeton, controlerAcces, COMPTES_DEMO } = require('./auth');

const PORT = process.env.PORT || 8080;
const RACINE = path.join(__dirname, '..');
const CIBLES = {
  soap: { url: process.env.SOAP_TARGET || 'http://localhost:8001', nom: 'Dossier patient & CNAM', protocole: 'SOAP 1.1' },
  rest: { url: process.env.REST_TARGET || 'http://localhost:8002', nom: 'Portail patient & urgences', protocole: 'REST' },
  graphql: { url: process.env.GRAPHQL_TARGET || 'http://localhost:8003', nom: 'Tableau de bord médical', protocole: 'GraphQL' },
  grpc: { url: process.env.TELEMETRIE_TARGET || 'http://localhost:8004', nom: 'Télémétrie & alertes', protocole: 'gRPC' },
  orchestrateur: { url: process.env.ORCHESTRATEUR_TARGET || 'http://localhost:8005', nom: 'Orchestrateur', protocole: 'Orchestration' }
};

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

// ------------------------------------------------------------------ Sécurité, corrélation, métriques
const metriques = { demarrage: Date.now(), parService: {} };

app.use((req, res, next) => {
  req.id = req.get('x-request-id') || crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    if (!req.service) return;
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const m = (metriques.parService[req.service] ||= { requetes: 0, erreurs: 0, cumulMs: 0 });
    m.requetes++;
    m.cumulMs += ms;
    if (res.statusCode >= 500) m.erreurs++;
    if (process.env.NODE_ENV !== 'test') console.log(`${req.method} ${req.originalUrl} -> ${res.statusCode} ${ms.toFixed(1)}ms [${req.service}] ${req.id.slice(0, 8)}`);
  });
  next();
});

// ------------------------------------------------------------------ Authentification
const tentatives = new Map(); // ip -> { n, depuis }
app.post('/api/auth/login', express.json({ limit: '5kb' }), (req, res) => {
  const t = tentatives.get(req.ip) || { n: 0, depuis: Date.now() };
  if (Date.now() - t.depuis > 60000) { t.n = 0; t.depuis = Date.now(); }
  if (++t.n > 10) {
    tentatives.set(req.ip, t);
    return res.status(429).json({ error: { code: 'TROP_DE_TENTATIVES', message: 'Trop de tentatives, réessayez dans une minute' } });
  }
  tentatives.set(req.ip, t);
  const session = connecter(req.body?.identifiant, req.body?.motDePasse);
  if (!session) return res.status(401).json({ error: { code: 'IDENTIFIANTS_INVALIDES', message: 'Identifiant ou mot de passe incorrect' } });
  res.json(session);
});

app.get('/api/auth/comptes-demo', (req, res) => res.json(COMPTES_DEMO));

function jetonDe(req) {
  const h = req.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
}

// Les en-têtes d'identité ne sont jamais acceptés depuis l'extérieur : seule la Gateway les pose
function authentifier(req, res, next) {
  delete req.headers['x-user-role'];
  delete req.headers['x-patient-id'];
  delete req.headers['x-user-id'];
  const u = verifierJeton(jetonDe(req));
  if (!u) return res.status(401).json({ error: { code: 'NON_AUTHENTIFIE', message: 'Jeton absent ou expiré, reconnectez-vous' } });
  const refus = controlerAcces(u, req.method, req.baseUrl + req.path); // chemin complet même sous un préfixe monté
  if (refus) return res.status(403).json({ error: { code: 'ACCES_REFUSE', message: refus } });
  req.utilisateur = u;
  req.headers['x-user-role'] = u.role;
  req.headers['x-user-id'] = u.sub;
  if (u.patientId) req.headers['x-patient-id'] = u.patientId;
  req.headers['x-request-id'] = req.id;
  next();
}

app.get('/api/auth/moi', authentifier, (req, res) => res.json(req.utilisateur));

// ------------------------------------------------------------------ Santé & métriques
async function sonder(cle) {
  const c = CIBLES[cle];
  const t0 = Date.now();
  try {
    const r = await fetch(`${c.url}/health`, { signal: AbortSignal.timeout(2000) });
    return { cle, service: c.nom, protocole: c.protocole, status: r.ok ? 'UP' : 'DOWN', latenceMs: Date.now() - t0, details: await r.json() };
  } catch (e) {
    return { cle, service: c.nom, protocole: c.protocole, status: 'DOWN', latenceMs: Date.now() - t0, erreur: e.cause?.code || e.message };
  }
}

app.get('/api/gateway/health', async (req, res) => {
  const services = await Promise.all(Object.keys(CIBLES).map(sonder));
  res.json({
    statut: services.every(s => s.status === 'UP') ? 'OPERATIONNEL' : 'DEGRADE',
    uptimeSecondes: Math.floor(process.uptime()),
    horodatage: new Date().toISOString(),
    services
  });
});

app.get('/api/gateway/metriques', authentifier, (req, res) => {
  res.json({
    depuis: new Date(metriques.demarrage).toISOString(),
    services: Object.entries(metriques.parService).map(([service, m]) => ({
      service, requetes: m.requetes, erreurs: m.erreurs, latenceMoyenneMs: +(m.cumulMs / m.requetes).toFixed(1)
    }))
  });
});

app.get('/health', (req, res) => res.json({ service: 'api-gateway', status: 'UP' }));

// ------------------------------------------------------------------ Routage vers les services
function proxy(cle, chemins, options = {}) {
  return createProxyMiddleware({
    target: CIBLES[cle].url,
    changeOrigin: true,
    pathFilter: chemins,
    proxyTimeout: 10000,
    on: {
      error: (err, req, res) => {
        if (res.writeHead && !res.headersSent) {
          res.writeHead(502, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 'SERVICE_INDISPONIBLE', message: `${CIBLES[cle].nom} ne répond pas` } }));
        } else if (res.destroy) res.destroy();
      }
    },
    ...options
  });
}

const marquer = cle => (req, res, next) => { req.service = cle; next(); };
const publicSi = test => (req, res, next) => (test(req) ? next() : authentifier(req, res, next));

// Les proxys sont montés sans préfixe (pathFilter) pour que le chemin complet soit transmis.
// SOAP : le WSDL et la nomenclature sont publics, les appels exigent un jeton
app.use('/ws/dossier', marquer('soap'), publicSi(req => req.method === 'GET'));
app.use('/api/soap', marquer('soap'));
app.use(proxy('soap', ['/ws/dossier', '/api/soap']));

// REST : la documentation Swagger est publique
const REST = ['/api/patients', '/api/rendezvous', '/api/creneaux', '/api/praticiens', '/api/ambulances', '/api/urgences'];
app.use('/docs', marquer('rest'));
app.use(REST, marquer('rest'), authentifier);
app.use(proxy('rest', ['/docs', '/openapi.json', ...REST]));

// GraphQL : le schéma SDL est public
app.use('/schema.graphql', marquer('graphql'));
app.use('/graphql', marquer('graphql'), authentifier);
app.use(proxy('graphql', ['/graphql', '/schema.graphql']));

// gRPC (passerelle HTTP + WebSocket)
app.use('/api/telemetrie', marquer('grpc'), authentifier);
app.use(proxy('grpc', ['/api/telemetrie']));
const proxyWs = proxy('grpc', ['/ws/telemetrie'], { ws: true });

// Orchestrateur
app.use('/api/orchestration', marquer('orchestrateur'), authentifier);
app.use(proxy('orchestrateur', ['/api/orchestration']));

app.use('/api', (req, res) => res.status(404).json({ error: { code: 'ROUTE_INCONNUE', message: `${req.method} ${req.originalUrl} n'existe pas` } }));

// ------------------------------------------------------------------ Contrats et client web
app.use('/contracts', express.static(path.join(RACINE, 'contracts'), {
  setHeaders: (res, p) => { if (/\.(proto|graphql)$/.test(p)) res.setHeader('Content-Type', 'text/plain; charset=utf-8'); }
}));
// no-cache = revalidation par ETag (réponse 304) : une mise à jour du client est vue immédiatement
app.use(express.static(path.join(RACINE, 'client-web'), { setHeaders: res => res.setHeader('Cache-Control', 'no-cache') }));
app.use((req, res) => req.method === 'GET'
  ? res.sendFile(path.join(RACINE, 'client-web', 'index.html'))
  : res.status(404).json({ error: { code: 'ROUTE_INCONNUE', message: 'Route inconnue' } }));

const server = app.listen(PORT, () => console.log(`[Gateway] http://localhost:${PORT}`));

// WebSocket : le jeton est transmis dans l'URL (?token=) car le navigateur ne peut pas poser d'en-tête
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/ws/telemetrie' || !verifierJeton(url.searchParams.get('token'))) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  proxyWs.upgrade(req, socket, head);
});

function arret() { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); }
process.on('SIGTERM', arret);
process.on('SIGINT', arret);
