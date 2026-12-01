// Chargement du contrat telemetrie.proto, commun au serveur, à l'orchestrateur et au simulateur IoT.
const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

const PROTO_PATH = path.join(__dirname, '..', 'contracts', 'telemetrie.proto');

const definition = protoLoader.loadSync(PROTO_PATH, {
  keepCase: true, longs: String, enums: String, defaults: true, oneofs: true
});
const pkg = grpc.loadPackageDefinition(definition).healthcare.telemetrie;

function client(adresse) {
  return new pkg.TelemetrieService(adresse, grpc.credentials.createInsecure());
}

module.exports = { grpc, pkg, client, PROTO_PATH };
