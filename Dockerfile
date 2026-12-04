# Banca Victoria — imagen para Render / Docker
FROM node:22-bookworm-slim

WORKDIR /app

# Dependencias del sistema (opcional, útil para builds nativos)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Instalar dependencias
COPY package.json package-lock.json ./
RUN npm ci

# Playwright + Chromium para consultar páginas con contenido JavaScript.
RUN npm install --no-save --package-lock=false playwright@1.56.1 \
    && npx playwright install --with-deps chromium \
    && npm ls playwright --depth=0 \
    && node --input-type=module -e "import('playwright').then(({chromium}) => console.log('Playwright listo:', chromium.executablePath()))"

# Código fuente
COPY . .

# Build frontend + bundle del backend
RUN npm run build \
    && node --input-type=module -e "import('playwright').then(({chromium}) => console.log('Playwright disponible desde runtime:', chromium.executablePath()))"

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# db:push + seed + servidor (el start del package.json)
CMD ["npm", "start"]
