FROM node:24-slim AS dashboard
WORKDIR /app
COPY package*.json ./
COPY dashboard/package.json dashboard/
RUN npm ci
COPY dashboard/ dashboard/
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 DATABASE_PATH=/data/reviews.db
COPY package*.json ./
RUN npm ci --omit=dev --workspaces=false
COPY src/ src/
COPY --from=dashboard /app/public public/
RUN mkdir /data && chown node /data
USER node
VOLUME /data
EXPOSE 3000
CMD ["node", "src/main.ts"]
