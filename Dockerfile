FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# Sin dependencias: solo se copia lo que hace falta para ejecutar la app.
COPY package.json ./
COPY servidor.js index.html diagramas.html ./
COPY css ./css
COPY js ./js
COPY sincronizacion ./sincronizacion
COPY datos/ejemplo.json ./datos/ejemplo.json

# Volumen persistente de Fly para la base SQLite.
RUN mkdir -p /data

ENV HOST=0.0.0.0 \
    PORT=5173 \
    QUINIELA_BD=/data/quiniela.db \
    QUINIELA_DATOS=/data/estado.json

EXPOSE 5173
CMD ["node", "servidor.js"]
