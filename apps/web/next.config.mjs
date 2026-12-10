import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,
  images: { formats: ['image/avif', 'image/webp'] },
  experimental: {
    // Monorepo: trace from the repo root so the standalone bundle carries the
    // workspace node_modules it actually imports.
    outputFileTracingRoot: path.join(__dirname, '../../'),
  },
};

export default nextConfig;
