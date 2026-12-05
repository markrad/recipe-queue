FROM oven/bun:1 AS base
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN bun install
COPY tsconfig.json ./
COPY src ./src
ENV PORT=3010
ENV QUEUE_FILE=/app/data/queue.json
VOLUME /app/data
EXPOSE 3010
CMD ["bun", "run", "src/server.ts"]
