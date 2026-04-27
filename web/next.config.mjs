/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // pdfjs-dist ships its worker as an ESM module; we serve it from /public/wasm
  // and reference it by URL, so no special webpack/turbopack config is needed.
};

export default nextConfig;
