// PM2 (VPS sans Docker) : pm2 start ecosystem.config.js && pm2 save
const commun = { autorestart: true, max_memory_restart: '300M', env: { NODE_ENV: 'production' } };
module.exports = {
  apps: [
    { ...commun, name: 'soap-dossier', script: 'services/soap-dossier/server.js', env: { ...commun.env, PORT: 8001 } },
    { ...commun, name: 'rest-portail', script: 'services/rest-portail/server.js', env: { ...commun.env, PORT: 8002 } },
    { ...commun, name: 'grpc-telemetrie', script: 'services/grpc-telemetrie/server.js', env: { ...commun.env, HTTP_PORT: 8004, GRPC_PORT: 50051 } },
    { ...commun, name: 'graphql-dashboard', script: 'services/graphql-dashboard/server.js', env: { ...commun.env, PORT: 8003 } },
    { ...commun, name: 'orchestrateur', script: 'services/orchestrateur/server.js', env: { ...commun.env, PORT: 8005 } },
    // JWT_SECRET doit être fixé en production pour que les sessions survivent à un redémarrage
    { ...commun, name: 'api-gateway', script: 'api-gateway/server.js', env: { ...commun.env, PORT: 8080 } },
    { ...commun, name: 'iot-simulateur', script: 'services/grpc-telemetrie/iot_simulator.js' }
  ]
};
