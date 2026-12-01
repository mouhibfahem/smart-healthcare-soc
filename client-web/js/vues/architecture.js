import { get } from '../api.js';
import { esc } from '../ui.js';
import { monterResilience } from '../resilience.js';

const NOEUDS = {
  client: { x: 20, y: 168, w: 150, h: 64, titre: 'Client web', sous: 'navigateur' },
  gateway: { x: 220, y: 150, w: 180, h: 100, titre: 'API Gateway', sous: 'JWT · rôles · routage' },
  soap: { x: 470, y: 14, w: 210, h: 62, titre: 'Dossier & CNAM', sous: 'SOAP 1.1 · WSDL' },
  rest: { x: 470, y: 104, w: 210, h: 62, titre: 'Portail & SAMU', sous: 'REST · OpenAPI' },
  graphql: { x: 470, y: 194, w: 210, h: 62, titre: 'Tableau médical', sous: 'GraphQL · SDL' },
  grpc: { x: 470, y: 284, w: 210, h: 62, titre: 'Télémétrie', sous: 'gRPC · Protobuf' },
  orchestrateur: { x: 760, y: 120, w: 180, h: 90, titre: 'Orchestrateur', sous: 'workflow d\'urgence' },
  iot: { x: 760, y: 284, w: 180, h: 62, titre: 'Capteurs IoT', sous: 'flux bidirectionnel' }
};

const milieu = (n, cote) => cote === 'g' ? [n.x, n.y + n.h / 2] : [n.x + n.w, n.y + n.h / 2];
const courbe = ([x1, y1], [x2, y2]) => `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`;

function schema(sante) {
  const etat = cle => sante?.services.find(s => s.cle === cle);
  const N = NOEUDS;
  const aretes = [
    [courbe(milieu(N.client, 'd'), milieu(N.gateway, 'g')), true],
    ...['soap', 'rest', 'graphql', 'grpc'].map(k => [courbe(milieu(N.gateway, 'd'), milieu(N[k], 'g')), false]),
    ...['soap', 'rest', 'graphql', 'grpc'].map(k => [courbe(milieu(N.orchestrateur, 'g'), milieu(N[k], 'd')), true]),
    [courbe(milieu(N.iot, 'g'), milieu(N.grpc, 'd')), true],
    ['M310,250 L310,385 L722,385 L722,195 L760,195', false] // Gateway -> orchestrateur, entre les colonnes
  ];
  const noeud = (cle, n) => {
    const s = etat(cle);
    const cls = cle === 'client' || cle === 'gateway' || cle === 'iot' ? 'up' : s?.status === 'UP' ? 'up' : 'down';
    const info = s ? (s.status === 'UP' ? `${s.latenceMs} ms` : 'injoignable') : '';
    return `<g class="node ${cls}"><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="9"/>
      <text x="${n.x + 14}" y="${n.y + 26}" font-size="15" font-weight="700">${esc(n.titre)}</text>
      <text class="sub" x="${n.x + 14}" y="${n.y + 45}">${esc(n.sous)}</text>
      ${info ? `<text class="sub" x="${n.x + n.w - 12}" y="${n.y + 26}" text-anchor="end">${esc(info)}</text>` : ''}</g>`;
  };
  return `<svg viewBox="0 0 960 400" role="img" aria-label="Schéma de l'architecture microservices">
    ${aretes.map(([d, flux]) => `<path class="edge ${flux ? 'flow' : ''}" d="${d}"/>`).join('')}
    ${Object.entries(N).map(([k, n]) => noeud(k, n)).join('')}
  </svg>`;
}

export default async function architecture(el, { session }) {
  el.innerHTML = `
    <section class="panel archi">
      <div class="panel-head"><h2>Architecture</h2><span class="hint">Seule la Gateway est exposée ; les services communiquent sur un réseau privé. Les traits animés portent les échanges du workflow et de la télémétrie.</span></div>
      <div class="panel-body archi-scroll" id="schema"></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Contrats de service</h2></div>
      <div class="contracts">
        <a href="/ws/dossier?wsdl" target="_blank" rel="noopener"><span class="proto proto-SOAP">SOAP</span><strong>dossier.wsdl</strong><small>6 opérations, WS-Security, SOAP Faults</small></a>
        <a href="/docs/" target="_blank" rel="noopener"><span class="proto proto-REST">REST</span><strong>OpenAPI 3 · Swagger UI</strong><small>Ressources, codes HTTP, HATEOAS</small></a>
        <a href="/schema.graphql" target="_blank" rel="noopener"><span class="proto proto-GraphQL">GraphQL</span><strong>schema.graphql</strong><small>SDL : requêtes, filtres, mutations</small></a>
        <a href="/contracts/telemetrie.proto" target="_blank" rel="noopener"><span class="proto proto-gRPC">gRPC</span><strong>telemetrie.proto</strong><small>Unaire, flux serveur, client, bidirectionnel</small></a>
      </div>
    </section>
    <div class="grid-2">
      <section class="panel">
        <div class="panel-head"><h2>Trafic de la Gateway</h2><span class="hint" id="depuis"></span></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Service</th><th>Requêtes</th><th>Erreurs 5xx</th><th>Latence moyenne</th></tr></thead><tbody id="metriques"></tbody></table></div>
      </section>
      <section class="panel" id="resilience"></section>
    </div>`;

  async function maj() {
    const [sante, m] = await Promise.all([get('/api/gateway/health').catch(() => null), get('/api/gateway/metriques').catch(() => null)]);
    el.querySelector('#schema').innerHTML = schema(sante);
    if (m) {
      el.querySelector('#depuis').textContent = `depuis ${new Date(m.depuis).toLocaleTimeString('fr-FR', { timeZone: 'Africa/Tunis' })}`;
      el.querySelector('#metriques').innerHTML = m.services.sort((a, b) => b.requetes - a.requetes).map(s => `
        <tr><td><strong>${esc(s.service)}</strong></td><td class="num">${s.requetes.toLocaleString('fr-FR')}</td><td class="num">${s.erreurs}</td><td class="num">${s.latenceMoyenneMs} ms</td></tr>`).join('');
    }
  }
  const arret = monterResilience(el.querySelector('#resilience'), session);
  await maj();
  const t = setInterval(maj, 3000);
  return () => { clearInterval(t); arret(); };
}
