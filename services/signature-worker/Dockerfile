FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
# The service has no npm dependencies, so there is nothing to install.
COPY package.json ./
COPY src ./src
ARG WORKER_VERSION=dev-unversioned
ENV WORKER_VERSION=$WORKER_VERSION PORT=8080
# Mount a volume here when PIN_STORE_DRIVER=file.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
CMD ["node", "src/node/server.ts"]
