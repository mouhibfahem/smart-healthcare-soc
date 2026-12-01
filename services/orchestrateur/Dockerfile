# Construire depuis la racine du projet : docker build -f services/orchestrateur/Dockerfile .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY services/orchestrateur/package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY shared ./shared
COPY contracts ./contracts
COPY services/orchestrateur ./services/orchestrateur
USER node
EXPOSE 8005
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:8005/health || exit 1
CMD ["node", "services/orchestrateur/server.js"]
