FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit
COPY src ./src
ARG WORKER_VERSION=dev-unversioned
ENV WORKER_VERSION=$WORKER_VERSION PORT=8080
USER node
EXPOSE 8080
CMD ["node", "src/node/server.ts"]
