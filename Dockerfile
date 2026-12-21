FROM node:22-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm install

# Needed by wait-for-db.sh to poll MySQL port on startup
RUN apk add --no-cache netcat-openbsd

COPY . .

# Compile Tailwind CSS into public/css/tailwind.css and strip devDependencies
RUN npm run build:css && npm prune --omit=dev

# Ensure uploads directory exists for persistent volume mount
RUN mkdir -p /usr/src/app/public/uploads

COPY ./scripts/wait-for-db.sh /usr/local/bin/wait-for-db.sh
RUN chmod +x /usr/local/bin/wait-for-db.sh

EXPOSE 3000
CMD ["node", "index.js"]
