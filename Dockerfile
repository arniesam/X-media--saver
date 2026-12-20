FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY fonts ./fonts
ENV PORT=8080
EXPOSE 8080
CMD ["npx", "tsx", "src/server.ts"]
