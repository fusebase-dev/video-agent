# Renderer/worker image. Browser adapters may use their own Playwright image.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 ffmpeg fonts-dejavu-core ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/video-guides
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY bin ./bin
COPY src ./src
COPY schemas ./schemas
COPY profiles ./profiles
USER node
WORKDIR /work
ENTRYPOINT ["node", "/opt/video-guides/bin/video-agent.mjs"]
