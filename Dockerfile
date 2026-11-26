FROM node:20-bookworm-slim

# Install LibreOffice + Vietnamese/Unicode fonts for accurate Word & PowerPoint conversion
RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-writer \
    libreoffice-impress \
    fonts-dejavu \
    fonts-liberation \
    fonts-noto-core \
    fontconfig \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
COPY server.js ./
COPY public ./public

RUN mkdir -p /app/data/books /app/data/tmp

ENV PORT=8787
EXPOSE 8787

CMD ["node", "server.js"]
