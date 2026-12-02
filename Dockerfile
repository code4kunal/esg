# Stage 1: Build the Vite + Nitro application
FROM node:22-alpine AS builder

WORKDIR /app

# Copy package files (.npmrc sets legacy-peer-deps=true) and install dependencies
COPY package*.json .npmrc ./
RUN npm install

# Copy the rest of the application code
COPY . .

# Build-time Vite env vars (Vite bakes VITE_* into client/SSR bundles at build time).
# Override via --build-arg in CI/ECS deployments.
ARG VITE_SITE_OPS_API_URL=https://platform-service.transvolt.in/api/v1
ARG VITE_FLEET_ANALYTICS_API_URL=https://fleet-analytics-api.transvolt.org
ARG VITE_API_URL=http://localhost:8010/api/v1
ARG VITE_ESG_DATA_SOURCE=api
ARG VITE_ESG_SHOW_LEGACY=false

ENV NODE_ENV=production \
    VITE_SITE_OPS_API_URL=$VITE_SITE_OPS_API_URL \
    VITE_FLEET_ANALYTICS_API_URL=$VITE_FLEET_ANALYTICS_API_URL \
    VITE_API_URL=$VITE_API_URL \
    VITE_ESG_DATA_SOURCE=$VITE_ESG_DATA_SOURCE \
    VITE_ESG_SHOW_LEGACY=$VITE_ESG_SHOW_LEGACY

# Build the app (Nitro outputs .output/)
RUN npm run build

# Stage 2: Serve the built Nitro SSR + static assets
FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    NITRO_HOST=0.0.0.0 \
    NITRO_PORT=4173

COPY --from=builder /app/.output ./.output
COPY --from=builder /app/package*.json ./

# Expose the port used by Nitro (4173 to match docker-compose)
EXPOSE 4173

CMD ["node", ".output/server/index.mjs"]
