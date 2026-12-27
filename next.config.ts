import type { NextConfig } from "next";

/** Only our own storage: "**.supabase.co" would let anyone's project feed images to our server. */
const ownStorageHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "https://not-configured.invalid").hostname;

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: ownStorageHost,
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },
  async redirects() {
    return [
      { source: "/legal/terms", destination: "/terms", permanent: true },
      { source: "/legal/privacy", destination: "/privacy", permanent: true },
      { source: "/legal/refund", destination: "/refund-policy", permanent: true },
      { source: "/style", destination: "/style/makossa-tribe-fuego", permanent: false },
    ];
  },
};

export default nextConfig;
