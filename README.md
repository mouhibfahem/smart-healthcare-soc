# Smart Healthcare — hôpital connecté et télésurveillance à domicile

Projet du module **Service Oriented Computing** — 3ᵉ année ING GINF, 2026-2027.

Plateforme de services interopérables pour l'Hôpital Universitaire Mahmoud El Matri (Ariana) :
des capteurs portés par des patients à domicile envoient leurs constantes en continu ; quand une
valeur devient critique, un processus métier vérifie la couverture CNAM, envoie l'ambulance la plus
proche et publie une fiche d'intervention sur le tableau de bord du médecin — en traversant
**quatre protocoles différents** (gRPC, SOAP, REST, GraphQL) derrière une **API Gateway** unique.

> Toutes les données (patients, médecins, montants) sont fictives.

**Démo en ligne : https://matri-sante.onrender.com** (hébergement gratuit : la première ouverture après une période d'inactivité prend environ une minute).

**Présentation de soutenance : https://matri-sante.onrender.com/presentation.html** (interactive, reliée à la plateforme ; touche `?` pour les raccourcis, `N` pour les notes de l'orateur).

---

## Démarrage rapide

Prérequis : Node.js 20 ou plus.

```bash
npm install
npm start            # lance les 5 services, la Gateway et le simulateur IoT
```

Ouvrir **http://localhost:8080** et choisir un compte de démonstration :

| Compte | Mot de passe | Rôle | Accès |
|---|---|---|---|
| `dr.benamor` | `medecin2026` | Médecin régulateur | Toutes les vues cliniques |
| `admin` | `admin2026` | Administrateur | Tout, y compris l'injection de pannes |
| `pat-1001` / `pat-1002` | `patient2026` | Patient | Son espace uniquement (rendez-vous, ordonnances, coordonnées) |

Avec Docker (un conteneur par service) :

```bash
docker compose up --build
```

Tests d'intégration (plateforme démarrée) :

```bash
npm test          # 25 tests : 4 protocoles, sécurité, orchestration, résilience
npm run test:unit # auto-contrôles : score NEWS2, disjoncteur, jetons JWT
```

Mise en ligne : voir [DEPLOYMENT.md](DEPLOYMENT.md).

---

## Architecture

```mermaid
flowchart LR
  C[Client web] -->|HTTPS + WebSocket| G[API Gateway<br/>JWT · rôles · routage]
  G --> S1[Dossier & CNAM<br/>SOAP 1.1]
  G --> S2[Portail & SAMU<br/>REST]
  G --> S3[Tableau médical<br/>GraphQL]
  G --> S4[Télémétrie<br/>gRPC]
  G --> O[Orchestrateur]
  IOT[Capteurs IoT] <-->|flux bidirectionnel| S4
  S4 -->|AbonnerAlertes<br/>flux serveur| O
  O -->|WS-Security| S1
  O --> S2
  O -->|mutation| S3
  S3 -.consolide.-> S2
  S3 -.consolide.-> S4
```

Seule la Gateway est exposée. Les services communiquent sur un réseau privé.

| Service | Protocole | Port | Rôle | Contrat |
|---|---|---|---|---|
| Dossier patient & facturation | SOAP 1.1 document/literal | 8001 | Dossier certifié, droits CNAM, feuilles de soins signées, historique, comparaison de garanties | [`contracts/dossier.wsdl`](contracts/dossier.wsdl) |
| Portail patient & urgences | REST | 8002 | Créneaux, rendez-vous (CRUD), ordonnances, profil, flotte d'ambulances, interventions | [`contracts/openapi.json`](contracts/openapi.json) · `/docs` |
| Tableau de bord médical | GraphQL | 8003 | Dossier consolidé en une requête, filtres, agrégations, fiches d'intervention | [`contracts/schema.graphql`](contracts/schema.graphql) |
| Télémétrie & alertes | gRPC (HTTP/2, Protobuf) | 50051 (+ 8004 passerelle HTTP/WebSocket) | Flux des capteurs, détection des seuils, score NEWS2, alertes | [`contracts/telemetrie.proto`](contracts/telemetrie.proto) |
| Orchestrateur | — | 8005 | Workflow d'urgence, disjoncteurs, file de rejeu | — |
| API Gateway | HTTP | 8080 | Point d'entrée unique, authentification, contrôle d'accès, métriques, client web | — |

### Ce que chaque protocole démontre

- **SOAP** — contrat WSDL strict avec types XSD (lettres-clés `C`, `CS`, `K`, `B`, `Z`, `AMI`, `FU`, identifiant `PAT-xxxx`),
  en-tête **WS-Security UsernameToken** obligatoire, **SOAP Faults** explicites, feuilles de soins signées en
  **HMAC-SHA256** et vérifiables (une signature altérée est rejetée). Taux de remboursement : 100 % en affection
  longue durée (APCI), 80 % en filière publique ou privée, 50 % en système de remboursement.
- **REST** — ressources et sous-ressources (`/api/patients/{id}/prescriptions`), codes HTTP précis
  (201 + `Location`, 204, 400, 403, 404, 409 en cas de créneau déjà pris, 422, 503), annulation logique,
  liens hypermédia `_links`, format d'erreur uniforme, documentation Swagger UI.
- **GraphQL** — le service **consolide** trois sources (référentiel clinique, télémétrie gRPC, rendez-vous REST)
  en une seule requête ; le client ne reçoit que les champs demandés (l'écran « Dossiers patients » affiche
  la requête et le poids de la réponse) ; `resumeSoins` agrège 5 minutes de mesures côté serveur ;
  si une source tombe, la réponse reste partielle et le signale dans `extensions`.
- **gRPC** — les **quatre modes** : unaire (`EmettreAlerte`, `DerniereMesure`), flux serveur
  (`SurveillerPatient`, `AbonnerAlertes`), flux client (`EnvoyerLotMesures`), **bidirectionnel**
  (`ConnecterCapteur` : le capteur envoie ses mesures, la centrale lui renvoie des consignes).

---

## Partie A — le processus métier

Déclenché **automatiquement** par une alerte capteur, ou manuellement par le régulateur :

1. **gRPC** — l'orchestrateur, abonné en flux serveur, reçoit l'alerte (type, valeur, mesure, score NEWS2) et la trie (P1 / P2 / P3).
2. **SOAP** — `consulterDossier` → `verifierDroitsCNAM` (forfait urgence `FU`) → `emettreFeuilleDeSoins` signée.
3. **REST** — `POST /api/urgences` : l'ambulance disponible la plus proche part, un box est réservé (déchocage pour P1).
4. **GraphQL** — mutation `creerFicheIntervention` : la fiche apparaît sur le tableau du médecin.

Chaque étape est chronométrée réellement et les messages échangés (enveloppes SOAP, requêtes REST,
mutation GraphQL, message Protobuf) sont consultables dans l'écran « Prise en charge des alertes ».

### Résilience

Chaque appel passe par un **disjoncteur** (fermé → ouvert après 2 échecs → demi-ouvert après 15 s).
Si la CNAM (SOAP) est injoignable, le patient n'attend pas : prise en charge conservatoire, l'ambulance part,
et l'émission de la feuille de soins est placée dans une **file de rejeu**, rejouée automatiquement dès que
le disjoncteur se referme. L'administrateur peut simuler la panne de chaque service depuis l'interface.

---

## Le client web

| Écran | Protocole mis en avant |
|---|---|
| Tableau de service — patients triés par gravité, tracés ECG, fil d'événements | WebSocket (gRPC) + REST + orchestrateur |
| Télésurveillance — un moniteur par patient, simulation d'épisodes cliniques | gRPC (flux bidirectionnel) |
| Régulation SAMU — carte, ambulances en mouvement, interventions | REST |
| Prise en charge des alertes — workflow pas à pas, disjoncteurs, file de rejeu | Orchestration |
| Dossiers patients — filtres, choix des champs, fiches d'intervention | GraphQL |
| Dossier certifié et CNAM — 6 opérations, enveloppes XML réelles, feuille imprimable | SOAP |
| Rendez-vous et ordonnances — réservation, déplacement, annulation, profil | REST |
| Architecture et résilience — schéma vivant, contrats, trafic de la Gateway | — |

Les tracés ECG sont reconstitués à partir de la fréquence cardiaque reçue en temps réel (papier normalisé
25 mm/s, 10 mm/mV) ; ce ne sont pas des signaux ECG bruts. Mode nuit disponible (« garde de nuit »).

---

## Scénario de démonstration (5 minutes)

1. Se connecter en `admin`. Le **tableau de service** montre 6 patients télésurveillés en direct.
2. **Télésurveillance** → sur Mohamed Ben Salah, choisir « Tachycardie » → *Simuler l'épisode*.
   La FC monte, le moniteur passe en alarme, une notification annonce la prise en charge automatique.
3. *Suivre la prise en charge* : les 4 étapes, leurs durées et les messages réellement échangés.
4. **Régulation SAMU** : l'ambulance roule vers le domicile, puis vers l'hôpital.
5. **Architecture et résilience** → activer la panne SOAP, relancer une prise en charge : mode dégradé,
   l'ambulance part quand même, la feuille de soins attend dans la file. Désactiver la panne : elle est rejouée.
6. **Dossier certifié et CNAM** → émettre une feuille de soins, l'imprimer, vérifier sa signature, puis l'altérer.
7. Se reconnecter en `pat-1001` : le patient ne voit que son espace et réserve un rendez-vous.

---

## Arborescence

```
api-gateway/        Gateway : routage, JWT, contrôle d'accès, métriques (+ auth.js)
services/
  soap-dossier/     SOAP — dossier, CNAM, feuilles de soins
  rest-portail/     REST — portail, rendez-vous, ambulances, urgences
  graphql-dashboard/GraphQL — consolidation
  grpc-telemetrie/  gRPC — serveur + passerelle WebSocket + simulateur IoT
  orchestrateur/    Workflow d'urgence + disjoncteur
shared/             Référentiel patients commun, règles cliniques (NEWS2), chargement du .proto
contracts/          WSDL, OpenAPI, SDL, Proto
client-web/         Interface (HTML, CSS, modules JavaScript, sans étape de build)
tests/              Tests d'intégration (node:test)
Dockerfile          Image tout-en-un pour l'hébergement
docker-compose.yml  Un conteneur par service
```
