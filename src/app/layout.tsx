import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Routine Manager — School Routine Manager",
  description: "Weekly class routines, teacher and proxy views, Principal views, Create routine and reports.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans text-slate-800">{children}</body>
    </html>
  );
}
