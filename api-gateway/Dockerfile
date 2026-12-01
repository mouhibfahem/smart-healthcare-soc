# Construire depuis la racine du projet : docker build -f api-gateway/Dockerfile .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY api-gateway/package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY shared ./shared
COPY contracts ./contracts
COPY api-gateway ./api-gateway
COPY client-web ./client-web
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "api-gateway/server.js"]
