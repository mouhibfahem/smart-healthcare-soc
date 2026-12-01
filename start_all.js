/**
 * Lance toute la plateforme en local (sans Docker) avec des journaux préfixés par service.
 * Ctrl+C arrête l'ensemble.
 */
const { spawn } = require('child_process');
const path = require('path');

// Un hébergeur (Render, Railway…) impose PORT : seul le point d'entrée public (la Gateway) doit l'utiliser.
const PORT_PUBLIC = process.env.PORT || 8080;

const PROCESSUS = [
  { nom: 'soap', script: 'services/soap-dossier/server.js', couleur: 35, env: { PORT: 8001 } },
  { nom: 'rest', script: 'services/rest-portail/server.js', couleur: 34, env: { PORT: 8002 } },
  { nom: 'grpc', script: 'services/grpc-telemetrie/server.js', couleur: 32, env: { HTTP_PORT: 8004, GRPC_PORT: 50051 } },
  { nom: 'graphql', script: 'services/graphql-dashboard/server.js', couleur: 31, env: { PORT: 8003 } },
  { nom: 'orchestr', script: 'services/orchestrateur/server.js', couleur: 33, delai: 800, env: { PORT: 8005 } },
  { nom: 'gateway', script: 'api-gateway/server.js', couleur: 36, env: { PORT: PORT_PUBLIC } },
  { nom: 'iot', script: 'services/grpc-telemetrie/iot_simulator.js', couleur: 90, delai: 1200, env: {} }
];

const enfants = [];
const prefixe = (p, flux) => data => data.toString().split('\n').filter(l => l.trim())
  .forEach(l => flux.write(`\x1b[${p.couleur}m${p.nom.padEnd(8)}\x1b[0m ${l}\n`));

for (const p of PROCESSUS) {
  setTimeout(() => {
    // Tas mémoire borné : les 7 processus doivent tenir dans 512 Mo (offre gratuite des hébergeurs)
    const c = spawn(process.execPath, ['--max-old-space-size=64', '--max-semi-space-size=2', path.join(__dirname, p.script)], { env: { ...process.env, ...p.env } });
    c.stdout.on('data', prefixe(p, process.stdout));
    c.stderr.on('data', prefixe(p, process.stderr));
    c.on('exit', code => code && console.error(`${p.nom} s'est arrêté (code ${code})`));
    enfants.push(c);
  }, p.delai || 0);
}

setTimeout(() => console.log(`\nPlateforme prête : http://localhost:${PORT_PUBLIC}  (Ctrl+C pour arrêter)\n`), 2500);

const arret = () => { enfants.forEach(c => c.kill()); process.exit(0); };
process.on('SIGINT', arret);
process.on('SIGTERM', arret);
