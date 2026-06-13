FROM node:20-slim

# Install system dependencies for image, document, and video processing
RUN apt-get update && apt-get install -y \
    ffmpeg \
    ghostscript \
    graphicsmagick \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy packages and install dependencies
COPY package*.json ./
RUN npm install

# Copy configuration and code files
COPY tsconfig.json ./
COPY src ./src

# Build the TypeScript project
RUN npm run build

EXPOSE 3000

# Start server by default
CMD ["npm", "start"]
