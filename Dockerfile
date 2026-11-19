# ClipHeist engine: the Node API plus yt-dlp, ffmpeg and Deno (yt-dlp uses Deno for YouTube's JS checks).
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && curl -fsSL -o /usr/local/bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux \
  && chmod a+rx /usr/local/bin/yt-dlp
COPY --from=denoland/deno:bin-2.1.4 /deno /usr/local/bin/deno

WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
RUN npm ci --workspace server --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server/src server/src
COPY server/certs server/certs

ENV NODE_ENV=production \
    PORT=10000 \
    MEDIA_DIR=/tmp/clipheist-media \
    DATABASE_FILE=/tmp/clipheist.db \
    WORKERS=2 \
    MEDIA_WORKERS=1
USER node
EXPOSE 10000
CMD ["node", "server/src/index.js"]
