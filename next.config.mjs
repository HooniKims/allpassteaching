/** @type {import('next').NextConfig} */
const nextConfig = {
    reactStrictMode: true,
    serverExternalPackages: ['@rhwp/core'],
    outputFileTracingIncludes: {
        '/api/export*/*': ['./node_modules/@rhwp/core/rhwp_bg.wasm', './node_modules/@rhwp/core/LICENSE', './node_modules/@rhwp/core/notices/**/*'],
    },
};

export default nextConfig;
