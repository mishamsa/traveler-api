# Етап 1: лише залежності, потрібні для роботи
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Етап 2: робочий образ
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY db/migrations ./db/migrations
COPY tools ./tools
COPY config ./config
# Користувач node уже є в базовому образі, root не потрібен
USER node
EXPOSE 4567
CMD ["node", "src/server.js"]
