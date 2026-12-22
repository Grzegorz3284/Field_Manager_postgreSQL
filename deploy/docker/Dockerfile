# Wariant VPS: jeden obraz, backend serwuje także zbudowany frontend.
# Budowanie z katalogu głównego: docker build -f deploy/docker/Dockerfile -t field-manager .
FROM node:22-alpine AS build
WORKDIR /app
COPY backend/package.json backend/package-lock.json backend/
COPY frontend/package.json frontend/package-lock.json frontend/
RUN npm ci --prefix backend && npm ci --prefix frontend
COPY backend backend
COPY frontend frontend
RUN npm run build --prefix backend && npm run build --prefix frontend

FROM node:22-alpine AS runtime
ENV NODE_ENV=production PORT=5000
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/backend/dist ./dist
COPY backend/db ./db
COPY --from=build /app/frontend/build ../frontend/build
USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://localhost:5000/api/v1/health || exit 1
CMD ["node", "dist/index.js"]
