import type { Metadata, Viewport } from "next";
import "./globals.css";
import SwRegister from "./sw-register";

export const metadata: Metadata = {
  title: "Routine Manager — School Routine Manager",
  description: "Weekly class routines, teacher and proxy views, Principal views, Create routine and reports.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Routine Manager", statusBarStyle: "default" },
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/icon.svg", type: "image/svg+xml" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#166534",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans text-slate-800">
        <SwRegister />
        {children}
      </body>
    </html>
  );
}
