# Construire depuis la racine du projet : docker build -f services/grpc-telemetrie/Dockerfile .
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY services/grpc-telemetrie/package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY shared ./shared
COPY contracts ./contracts
COPY services/grpc-telemetrie ./services/grpc-telemetrie
USER node
EXPOSE 8004 50051
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:8004/health || exit 1
CMD ["node", "services/grpc-telemetrie/server.js"]
