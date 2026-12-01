# Mise en ligne

Deux façons de déployer, selon l'hébergeur.

| Option | Quand l'utiliser | Ce qui tourne |
|---|---|---|
| **A. Image tout-en-un** (`Dockerfile` à la racine) | Hébergeur « une app = un conteneur » : Render, Railway, Fly.io, Koyeb | Les 5 services, la Gateway et le simulateur dans un conteneur, seule la Gateway écoute sur `$PORT` |
| **B. Docker Compose** (`docker-compose.yml`) | VPS (Ubuntu, Debian) ou machine de soutenance | Un conteneur par service sur un réseau privé : la vraie architecture microservices |

Dans les deux cas, **fixez `JWT_SECRET`** : sinon il est tiré au hasard à chaque démarrage et les
utilisateurs sont déconnectés à chaque redéploiement.

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## A. Render (ou Railway, Koyeb) avec l'image tout-en-un

1. Pousser le projet sur un dépôt GitHub.
2. Render → *New* → *Web Service* → choisir le dépôt. Render détecte le `Dockerfile`.
3. Variables d'environnement : `JWT_SECRET` (obligatoire), éventuellement les mots de passe de démonstration.
4. *Health check path* : `/api/gateway/health`.
5. Déployer. L'URL publique sert le client web, l'API et le WebSocket (Render gère le HTTPS et `wss://`).

Points à savoir :
- L'offre gratuite de Render met le service en veille après inactivité : le premier chargement prend ~30 s.
- Les données sont en mémoire : un redémarrage remet la démonstration à zéro (voulu pour une démo).
- Le port gRPC 50051 n'est pas exposé sur ce type d'hébergeur ; la télémétrie passe par le simulateur
  interne au conteneur, ce qui suffit pour l'application. Pour brancher un capteur externe, utilisez l'option B.

Railway : *New project* → *Deploy from GitHub repo* → ajouter `JWT_SECRET`. Même image, rien d'autre à régler.

---

## B. VPS avec Docker Compose

```bash
# sur le serveur
sudo apt install -y docker.io docker-compose-v2 nginx
git clone <votre-depot> smart-healthcare && cd smart-healthcare
cp .env.example .env        # puis renseigner JWT_SECRET
docker compose up -d --build
docker compose ps           # tous les services doivent être "healthy"
```

La Gateway écoute sur le port 8080 de la machine. Pour un nom de domaine en HTTPS :

```bash
sudo cp nginx.conf /etc/nginx/sites-available/smart-healthcare
sudo sed -i 's/health.hopital-matri.tn www.health.hopital-matri.tn localhost/votre-domaine.tn/' /etc/nginx/sites-available/smart-healthcare
sudo ln -s /etc/nginx/sites-available/smart-healthcare /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d votre-domaine.tn
```

`nginx.conf` relaie déjà le WebSocket `/ws/telemetrie` (en-têtes `Upgrade`) et limite le débit.

Mettre à jour : `git pull && docker compose up -d --build`.
Journaux d'un service : `docker compose logs -f orchestrateur`.

### Sans Docker (PM2)

```bash
npm ci --omit=dev
npm install -g pm2
JWT_SECRET=... pm2 start ecosystem.config.js && pm2 save && pm2 startup
```

---

## Vérifier un déploiement

```bash
curl https://votre-url/api/gateway/health     # "statut": "OPERATIONNEL"
GATEWAY_URL=https://votre-url GRPC_SERVER_URL=votre-ip:50051 npm test
```

(La partie gRPC directe des tests demande que le port 50051 soit joignable, donc l'option B.)

## Variables d'environnement

Toutes sont décrites dans [`.env.example`](.env.example). Si vous changez les mots de passe de démonstration,
les boutons « Comptes de démonstration » de l'écran de connexion ne rempliront plus que l'identifiant.
