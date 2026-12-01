# Rapport technique

**Plateforme intelligente d'hôpital connecté et de suivi de santé à domicile (Smart Healthcare)**
Module Service Oriented Computing — 3ᵉ année ING GINF — 2026-2027

---

## 1. Périmètre fonctionnel

Le domaine retenu est la **télésurveillance à domicile** de patients chroniques suivis par l'Hôpital
Universitaire Mahmoud El Matri (Ariana) : insuffisance cardiaque, BPCO, troubles neurocognitifs avec risque
de chute, diabète de type 1, angor, insuffisance rénale. Six patients fictifs portent chacun un capteur
(patch ECG, oxymètre, montre de détection de chute, capteur de glycémie, tensiomètre).

Trois populations d'utilisateurs, conformément au cahier des charges :

| Acteur | Besoin | Écrans |
|---|---|---|
| Médecin régulateur | Voir qui se dégrade, suivre les prises en charge, consulter un dossier complet | Tableau de service, Télésurveillance, Régulation, Prise en charge, Dossiers, CNAM |
| Patient | Gérer ses rendez-vous, consulter ses ordonnances, mettre à jour ses coordonnées | Mon espace santé |
| Administrateur | Superviser la plateforme, tester la tolérance aux pannes | Tout + injection de pannes |

Un **référentiel commun** (`shared/referentiel.js`) garantit que l'identifiant `PAT-xxxx` désigne le même
patient dans tous les services ; chaque service n'en lit que la partie qui le concerne.

## 2. Les services et leur protocole

### 2.1 Dossier patient & facturation assurance — SOAP

Choix du protocole : système institutionnel, contrat formel stable, sécurité au niveau message, échanges
avec un organisme tiers (CNAM). C'est le profil type d'un service SOAP « legacy ».

- **Contrat** `contracts/dossier.wsdl` : WSDL 1.1, style document/literal, schéma XSD avec types restreints
  (`IdentifiantPatient` par motif `PAT-[0-9]{4}`, énumération `LettreCle`), types complexes `Acte`,
  `Garantie`, `ActeCertifie`.
- **Opérations** : `consulterDossier`, `verifierDroitsCNAM`, `emettreFeuilleDeSoins`,
  `verifierFeuilleDeSoins`, `consulterHistorique`, `comparerPrisesEnCharge`.
- **Nomenclature** : un acte est une lettre-clé et un coefficient (ex. `CS x1`, `B x120`, `FU x1`),
  le montant vaut coefficient × valeur de la lettre-clé.
- **Règles de remboursement** : 100 % pour un assuré en affection prise en charge intégralement (APCI),
  80 % en filière publique ou privée, 50 % en système de remboursement ; plafond annuel hors APCI.
- **Sécurité** : en-tête **WS-Security UsernameToken** vérifié sur chaque requête ; sans lui,
  le service répond par une SOAP Fault `AuthenticationFailure`.
- **Intégrité** : chaque feuille de soins est signée en HMAC-SHA256 (numéro, patient, cotation, montant,
  date). `verifierFeuilleDeSoins` recalcule la signature et la compare en temps constant.
- **Erreurs** : patient inconnu, acte invalide ou praticien manquant produisent une SOAP Fault `soap:Client`.

### 2.2 Portail patient & urgences — REST

Choix du protocole : ressources simples manipulées en CRUD par une application web, mise en cache et
outillage HTTP standard.

- **Contrat** `contracts/openapi.json` (OpenAPI 3.0.3), servi par Swagger UI sur `/docs`.
- **Ressources** : `patients`, `patients/{id}/prescriptions`, `praticiens`, `creneaux`, `rendezvous`,
  `ambulances`, `urgences`.
- **Sémantique HTTP** : `201` + en-tête `Location` à la création, `204` à l'annulation (annulation logique,
  l'historique est conservé), `409` si le créneau vient d'être pris, `422` pour une validation métier
  (format de téléphone `+216 XX XXX XXX`, créneau hors plages), `403` hors de son périmètre, `503` si aucune
  ambulance n'est disponible. Erreurs au format `{ error: { code, message } }`.
- **HATEOAS** : chaque rendez-vous porte des liens `_links` (self, patient, annuler).
- **Créneaux** : générés sur les 10 prochains jours ouvrés, heure de Tunis, moins les créneaux réservés.
- **Urgences** : `POST /api/urgences` choisit l'ambulance disponible la plus proche (distance de
  Haversine), réserve un box (déchocage en P1) et calcule l'heure d'arrivée estimée. Un moteur de mission
  fait ensuite réellement avancer l'ambulance : en route → sur place → transport → arrivée → clôture
  (simulation accélérée ×15, trajet en ligne droite).

### 2.3 Tableau de bord médical — GraphQL

Choix du protocole : les écrans médicaux ont des besoins très variables ; GraphQL laisse le client choisir
ses champs et évite les allers-retours multiples.

- **Contrat** `contracts/schema.graphql` (SDL) : types `Patient`, `Constantes`, `Alerte`, `ResumeSoins`,
  `FicheIntervention`, `Statistiques`, enums, input `FiltrePatients`.
- **Consolidation** : le service ne stocke que les fiches d'intervention. Il compose le reste à la demande :
  constantes et alertes depuis la passerelle du service de télémétrie, rendez-vous depuis le service REST.
  Une requête `patient(id) { … }` renvoie en un seul échange le profil, la dernière mesure, les alertes
  récentes, le traitement en cours, les rendez-vous et les interventions.
- **Pas de sur-chargement** : les champs coûteux sont des résolveurs paresseux ; une source n'est appelée
  que si un champ qui en dépend est demandé, et une seule fois par requête (mémoïsation).
- **Agrégation** : `resumeSoins(minutes)` calcule côté serveur moyennes, minima, maxima et comptages sur
  jusqu'à 300 mesures ; seules quelques valeurs transitent. `statistiques` agrège par niveau et par service.
- **Tolérance** : si une source est injoignable, la réponse reste valide et la liste des sources absentes
  est indiquée dans `extensions.sourcesIndisponibles`.
- **Mutations** : `creerFicheIntervention` (étape finale du workflow), `mettreAJourFiche`.

### 2.4 Télémétrie & alertes temps réel — gRPC

Choix du protocole : flux continus, faible latence, messages binaires compacts, contrat typé.

- **Contrat** `contracts/telemetrie.proto` (proto3). Les quatre modes de communication gRPC sont utilisés :

| RPC | Mode | Utilisation |
|---|---|---|
| `ConnecterCapteur` | bidirectionnel | Le capteur envoie une mesure par seconde ; la centrale lui renvoie des consignes (scénario clinique de démonstration, retour à la normale) |
| `EnvoyerLotMesures` | flux client | Envoi d'un lot de mesures, réponse par un bilan (moyennes, NEWS2 max) |
| `SurveillerPatient` | flux serveur | Suivi en direct d'un patient |
| `AbonnerAlertes` | flux serveur | L'orchestrateur reçoit les alertes au fil de l'eau |
| `EmettreAlerte`, `DerniereMesure` | unaire | Alerte manuelle, dernière valeur connue |

- **Détection** : chaque mesure reçoit un score **NEWS2** (Royal College of Physicians, 2017, avec l'échelle
  SpO₂ n°2 pour le patient BPCO) et est comparée à des seuils critiques (arrêt cardiaque, tachy- et
  bradycardie, désaturation, hypotension, crise hypertensive, hyperthermie, chute). Une alerte est émise au
  plus une fois par minute et par patient.
- **Simulateur IoT** (`iot_simulator.js`) : un capteur par patient, valeurs de base propres à chaque
  pathologie, marche aléatoire réaliste, épisodes cliniques progressifs déclenchés par consigne.
- **Passerelle navigateur** : un navigateur ne parle pas gRPC natif ; le service expose aussi une API HTTP
  et un WebSocket qui diffuse mesures et alertes au client web.

## 3. Partie A — orchestration du processus métier

Processus modélisé : **prise en charge automatisée d'une alerte médicale à domicile**.

```
capteur ──gRPC──▶ télémétrie ──AbonnerAlertes──▶ orchestrateur
                                                   │ 1. triage NEWS2 (P1/P2/P3)
                                                   │ 2. SOAP  consulterDossier → verifierDroitsCNAM → emettreFeuilleDeSoins
                                                   │ 3. REST  POST /api/urgences (ambulance + box)
                                                   │ 4. GraphQL creerFicheIntervention
                                                   ▼
                                     fiche sur le tableau du médecin
```

- **Déclenchement** : automatique sur alerte capteur (désactivable par l'administrateur, anti-rebond de
  90 s par patient) ou manuel par le régulateur (priorité minimale P2).
- **Traçabilité** : chaque exécution conserve, étape par étape, le statut, la durée mesurée
  (`process.hrtime`) et les messages réellement échangés, y compris les enveloppes SOAP (mot de passe masqué).
- **Statut final** : `TERMINE`, `DEGRADE` (au moins un repli) ou `ECHEC`.

### Résilience

| Mécanisme | Implémentation |
|---|---|
| Délai maximal | 2,5 s par appel distant |
| Disjoncteur | Un par service appelé (`services/orchestrateur/disjoncteur.js`) : fermé → ouvert après 2 échecs consécutifs → demi-ouvert après 15 s → fermé au premier succès. En état ouvert l'appel n'est pas tenté. |
| Mode dégradé | CNAM injoignable : prise en charge conservatoire, l'ambulance part. Portail injoignable : régulation par radio signalée. Tableau de bord injoignable : fiche différée. |
| File de rejeu | Les opérations différées (feuille de soins, fiche) sont rejouées automatiquement à la fermeture du disjoncteur, ou à la demande. |
| Injection de pannes | L'administrateur simule la panne de chaque service depuis l'interface. |

Principe métier assumé : **la vie du patient prime sur la facturation** ; aucun appel administratif ne
bloque l'envoi de secours.

## 4. Partie B — architecture microservices et déploiement

### API Gateway

- Point d'entrée unique (port 8080) : routage vers les cinq services, WebSocket compris.
- **Authentification** : jetons JWT HS256 signés avec la bibliothèque standard ; mots de passe hachés
  (scrypt) et comparaisons en temps constant ; limitation à 10 tentatives de connexion par minute et par IP.
- **Contrôle d'accès par rôle**, centralisé : un patient n'accède qu'à ses propres ressources ;
  l'injection de pannes et la configuration sont réservées à l'administrateur. La Gateway supprime les
  en-têtes d'identité reçus du client et pose elle-même `X-User-Role` / `X-Patient-Id`, que le service REST
  applique (défense en profondeur).
- **Observabilité** : identifiant de corrélation `X-Request-Id` propagé aux services, journal d'accès,
  métriques par service (requêtes, erreurs, latence), santé consolidée `/api/gateway/health`.
- Contrats publics : `/ws/dossier?wsdl`, `/docs`, `/schema.graphql`, `/contracts/telemetrie.proto`.

### Conteneurs

- Un `Dockerfile` par microservice (Node 22 Alpine, dépendances de production seulement, utilisateur non
  root, sonde de santé).
- `docker-compose.yml` : six services et le simulateur sur un réseau privé, démarrage ordonné sur l'état
  de santé, seule la Gateway publiée.
- `Dockerfile` racine : image tout-en-un pour les hébergeurs à conteneur unique (voir `DEPLOYMENT.md`).

### Client web

Application monopage en modules JavaScript natifs, sans étape de compilation, servie par la Gateway.
Identité visuelle : structure vert « tenue de bloc », surfaces cliniques, valeurs vitales en chiffres
condensés, tracés ECG en balayage sur papier millimétré normalisé (reconstitués à partir de la fréquence
cardiaque reçue). Mode nuit, navigation au clavier, échappement systématique des données affichées.

## 5. Tests

| Niveau | Commande | Contenu |
|---|---|---|
| Unitaire | `npm run test:unit` | Score NEWS2 et triage, cycle complet du disjoncteur, jetons JWT et règles d'accès |
| Intégration | `npm test` | 25 tests sur la plateforme démarrée : santé, authentification et rôles, usurpation d'en-têtes, SOAP (WS-Security, signature valide puis altérée, Fault), REST (201/409/422/204), GraphQL (filtres, consolidation, erreurs), gRPC (unaire, flux client, flux serveur), workflow nominal, panne SOAP avec rejeu, déclenchement automatique de bout en bout |

## 6. Limites connues

- Données en mémoire : un redémarrage réinitialise la démonstration. Une base (PostgreSQL pour REST,
  séries temporelles pour la télémétrie) serait l'étape suivante.
- Le compte WS-Security utilisé par le client web de démonstration est visible dans le navigateur ;
  en production, seule la Gateway ou l'orchestrateur détiendrait ce secret.
- Trajets d'ambulance en ligne droite et simulation accélérée.
- La consolidation GraphQL interroge les services à chaque requête, sans cache.
