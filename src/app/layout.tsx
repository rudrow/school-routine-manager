import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Routine Manager — School Routine Manager",
  description: "Weekly class routines, teacher and proxy views, Principal views, Create routine and reports.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans text-slate-800">{children}</body>
    </html>
  );
}
