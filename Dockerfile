# Multi-stage build for QORGAU Anti-Poaching Platform
FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Production static server
FROM nginx:alpine AS runner

RUN rm -rf /etc/nginx/conf.d/*
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/out /usr/share/nginx/html

EXPOSE 3100

CMD ["nginx", "-g", "daemon off;"]
