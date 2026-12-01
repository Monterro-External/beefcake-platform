# The MCP hub spike (BCPRO-160). One image for the hub and for the mock
# add-ons: the default command is the hub, a mock overrides the argument
# (`src/mock-sats.mts`). Sources run through tsx, as the site's jobs do.
FROM node:24-bookworm-slim
WORKDIR /app
# In a container the port is published, so listen on every interface.
ENV NODE_ENV=production \
    MCP_BIND=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
USER node
EXPOSE 3400
ENTRYPOINT ["node_modules/.bin/tsx"]
CMD ["src/hub.mts"]
