# Construire depuis la racine du projet : docker build -f services/rest-portail/Dockerfile .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY services/rest-portail/package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY shared ./shared
COPY contracts ./contracts
COPY services/rest-portail ./services/rest-portail
USER node
EXPOSE 8002
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:8002/health || exit 1
CMD ["node", "services/rest-portail/server.js"]
