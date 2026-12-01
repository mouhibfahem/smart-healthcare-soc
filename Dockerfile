# Image « tout-en-un » pour l'hébergement sur une seule machine (Render, Railway, Fly.io, VPS).
# Les 5 services, la Gateway et le simulateur IoT tournent dans un même conteneur via start_all.js.
# Pour l'architecture microservices complète (un conteneur par service) : docker compose up --build
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY shared ./shared
COPY contracts ./contracts
COPY services ./services
COPY api-gateway ./api-gateway
COPY client-web ./client-web
COPY start_all.js ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=15s --retries=3 CMD wget -qO- http://127.0.0.1:${PORT:-8080}/api/gateway/health || exit 1
CMD ["node", "start_all.js"]
