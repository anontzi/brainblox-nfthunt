# The hunt server together with the game it serves. Keys and cards are not in the image.
FROM node:22-slim
WORKDIR /app
ADD https://github.com/anontzi/brainblox/archive/refs/heads/main.tar.gz /tmp/game.tar.gz
RUN mkdir /game && tar -xzf /tmp/game.tar.gz -C /game --strip-components=1 && rm /tmp/game.tar.gz
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY game/hunt.js /game/hunt.js
ENV GAME_DIR=/game HUNT_DIR=/data HOST=0.0.0.0
CMD ["node", "server/start.mjs"]
