FROM node:20-alpine AS base

WORKDIR /app

COPY package*.json ./
RUN npm config set legacy-peer-deps true \
  && npm ci --omit=dev

COPY . .

ENV NODE_ENV=production \
    SERVICE_NAME=catalog-node \
    SERVICE_VERSION=1.0.0 \
    DEPLOYMENT_ENVIRONMENT=development \
    PORT=3000

EXPOSE 3000

CMD ["node", "src/index.js"]
