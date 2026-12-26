import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["postgres"],
  // Next's default is 1 MB. Leaves room for the form around a CSV_MAX_BYTES file.
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
};

export default nextConfig;
