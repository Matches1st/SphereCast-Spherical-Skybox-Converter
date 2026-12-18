import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'SphereCast — Spherical Skybox Converter for Roblox',
  description:
    'Convert six-face Roblox cubemap skyboxes, cubemap cross sheets, and 2:1 panoramas into seam-checked spherical projections in the browser.',
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon.png', type: 'image/png' },
    ],
    apple: '/favicon.png',
  },
  openGraph: {
    title: 'SphereCast — Spherical Skybox Converter for Roblox',
    description:
      'Convert six-face Roblox cubemap skyboxes, cubemap cross sheets, and 2:1 panoramas into seam-checked spherical projections in the browser.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'SphereCast — Spherical Skybox Converter for Roblox',
    description:
      'Convert six-face Roblox cubemap skyboxes, cubemap cross sheets, and 2:1 panoramas into seam-checked spherical projections in the browser.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&family=Outfit:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600&display=swap"
        />
      </head>
      <body suppressHydrationWarning className="font-sans antialiased bg-[#F6F8FC] text-slate-800 selection:bg-indigo-100 selection:text-indigo-900">
        {children}
      </body>
    </html>
  );
}
