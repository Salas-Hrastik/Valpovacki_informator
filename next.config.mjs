/** @type {import('next').NextConfig} */
const nextConfig = {
  // pdf-parse je CommonJS paket koji se ne smije bundlati u server build
  experimental: {
    serverComponentsExternalPackages: ['pdf-parse'],
  },
  // Administratorska analitika: statična stranica public/admin.html dostupna na /admin
  async rewrites() {
    return [{ source: '/admin', destination: '/admin.html' }];
  },
  async headers() {
    const adminZaglavlja = [
      { key: 'Cache-Control', value: 'no-store' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
    ];
    return [
      { source: '/admin', headers: adminZaglavlja },
      { source: '/admin.html', headers: adminZaglavlja },
      {
        // Widget se ugrađuje na gradsko web sjedište putem iframea —
        // dopuštamo uokvirivanje SAMO sa službenih domena (prilagodite po potrebi).
        source: '/widget',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'self' https://valpovo.hr https://*.valpovo.hr",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
