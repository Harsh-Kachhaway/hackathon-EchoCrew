/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    const target = process.env.INTERNAL_API_URL || "http://localhost:8000";
    return [
      {
        source: "/api/:path*",
        destination: `${target}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;