import type { Metadata, Viewport } from "next";
import "./globals.css";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const metadata: Metadata = {
  title: "Solenne Bay — Open World Driving",
  description: "A free, open-source open-world driving and exploration game that runs in your browser.",
  manifest: `${base}/manifest.webmanifest`,
  applicationName: "Solenne Bay",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Solenne Bay" },
  icons: { icon: `${base}/icon.svg`, apple: `${base}/icon.svg` },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#0b1220",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
