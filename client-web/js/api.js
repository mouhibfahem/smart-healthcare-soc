// Accès aux services, toujours via l'API Gateway (même origine).

const CLE = 'sh-session';
let session = null;
try { session = JSON.parse(sessionStorage.getItem(CLE)); } catch { session = null; }

export const bus = new EventTarget();
export const emettre = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));

export function getSession() { return session; }
export function setSession(s) {
  session = s;
  try { s ? sessionStorage.setItem(CLE, JSON.stringify(s)) : sessionStorage.removeItem(CLE); } catch { /* navigation privée */ }
}

export class ErreurApi extends Error {
  constructor(status, code, message) { super(message); Object.assign(this, { status, code }); }
}

/** Appel JSON. Renvoie { status, data, ms } ; lève ErreurApi si le statut n'est pas 2xx. */
export async function http(methode, url, corps) {
  const t0 = performance.now();
  const res = await fetch(url, {
    method: methode,
    headers: {
      ...(corps !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(session ? { authorization: `Bearer ${session.jeton}` } : {})
    },
    body: corps !== undefined ? JSON.stringify(corps) : undefined
  });
  const ms = Math.round(performance.now() - t0);
  const texte = res.status === 204 ? '' : await res.text();
  let data = null;
  try { data = texte ? JSON.parse(texte) : null; } catch { data = texte; }
  emettre('http', { methode, url, status: res.status, ms });
  if (res.status === 401 && session) { emettre('session-expiree'); }
  if (!res.ok) throw new ErreurApi(res.status, data?.error?.code || 'ERREUR', data?.error?.message || `Erreur ${res.status}`);
  return { status: res.status, data, ms };
}

export const get = url => http('GET', url).then(r => r.data);

/** Requête GraphQL. Renvoie { data, octets, ms }. */
export async function gql(query, variables) {
  const t0 = performance.now();
  const res = await fetch('/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${session?.jeton}` },
    body: JSON.stringify({ query, variables })
  });
  const texte = await res.text();
  const ms = Math.round(performance.now() - t0);
  if (res.status === 401) emettre('session-expiree');
  let corps;
  try { corps = JSON.parse(texte); } catch { throw new ErreurApi(res.status, 'GRAPHQL', 'Réponse GraphQL illisible'); }
  if (corps.error) throw new ErreurApi(res.status, corps.error.code, corps.error.message);
  if (corps.errors?.length) throw new ErreurApi(res.status, 'GRAPHQL', corps.errors.map(e => e.message).join(' ; '));
  return { data: corps.data, extensions: corps.extensions, octets: new Blob([texte]).size, ms };
}

// ------------------------------------------------------------------ SOAP depuis le navigateur
const NS = 'http://healthcare.soc.tn/soap/dossier';
// Compte technique de démonstration du système hospitalier (WS-Security UsernameToken)
const WSSE = { utilisateur: 'hopital-matri', motDePasse: 'cnam-demo-2026' };

const echapperXml = s => String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

function versXml(obj, indent) {
  return Object.entries(obj).map(([k, v]) => {
    if (v === undefined || v === null || v === '') return '';
    if (typeof v === 'object') return `${indent}<dos:${k}>\n${versXml(v, indent + '  ')}${indent}</dos:${k}>\n`;
    return `${indent}<dos:${k}>${echapperXml(v)}</dos:${k}>\n`;
  }).join('');
}

export function enveloppeSoap(operation, args) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:dos="${NS}">
  <soapenv:Header>
    <wsse:Security xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">
      <wsse:UsernameToken>
        <wsse:Username>${WSSE.utilisateur}</wsse:Username>
        <wsse:Password>${WSSE.motDePasse}</wsse:Password>
      </wsse:UsernameToken>
    </wsse:Security>
  </soapenv:Header>
  <soapenv:Body>
    <dos:${operation}Request>
${versXml(args, '      ')}    </dos:${operation}Request>
  </soapenv:Body>
</soapenv:Envelope>`;
}

function xmlVersObjet(el) {
  const enfants = [...el.children];
  if (!enfants.length) return el.textContent;
  const o = {};
  for (const c of enfants) {
    const v = xmlVersObjet(c);
    if (c.localName in o) o[c.localName] = [].concat(o[c.localName], v);
    else o[c.localName] = v;
  }
  return o;
}

/** Envoie une vraie enveloppe SOAP à /ws/dossier. Renvoie { requete, reponse, resultat, fault, ms, status }. */
export async function soap(operation, args) {
  const requete = enveloppeSoap(operation, args);
  const t0 = performance.now();
  const res = await fetch('/ws/dossier', {
    method: 'POST',
    headers: { 'content-type': 'text/xml; charset=utf-8', SOAPAction: `"${NS}/${operation}"`, authorization: `Bearer ${session?.jeton}` },
    body: requete
  });
  const reponse = await res.text();
  const ms = Math.round(performance.now() - t0);
  emettre('http', { methode: 'POST', url: `/ws/dossier (${operation})`, status: res.status, ms });
  if (res.status === 401) emettre('session-expiree');
  const doc = new DOMParser().parseFromString(reponse, 'text/xml');
  const fault = doc.getElementsByTagNameNS('*', 'Fault')[0];
  const corps = doc.getElementsByTagNameNS('*', 'Body')[0];
  let resultat = null;
  if (!fault && corps?.firstElementChild) resultat = xmlVersObjet(corps.firstElementChild);
  return {
    requete: requete.replace(/(<wsse:Password>)[^<]*/, '$1••••••'),
    reponse, resultat, status: res.status, ms,
    // faultstring (SOAP 1.1) ou Reason/Text (format 1.2 utilisé pour les erreurs internes)
    fault: fault ? (fault.getElementsByTagName('faultstring')[0]?.textContent || fault.getElementsByTagNameNS('*', 'Text')[0]?.textContent || 'Erreur SOAP') : (res.ok ? null : `HTTP ${res.status}`)
  };
}

// ------------------------------------------------------------------ Flux temps réel (passerelle WebSocket du service gRPC)
let ws = null;
let relance = null;
export function connecterTempsReel() {
  if (!session || session.utilisateur.role === 'PATIENT') return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws/telemetrie?token=${encodeURIComponent(session.jeton)}`);
  ws.onopen = () => emettre('ws-etat', true);
  ws.onmessage = e => {
    try { const m = JSON.parse(e.data); emettre(`ws:${m.type}`, m.data); } catch { /* message ignoré */ }
  };
  ws.onclose = () => {
    emettre('ws-etat', false);
    if (session) relance = setTimeout(connecterTempsReel, 3000);
  };
}
export function deconnecterTempsReel() {
  clearTimeout(relance);
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
}
