"use client";
import { useEffect } from "react";
// Registers the app-shell service worker (public/sw.js). Safe no-op where
// service workers are unavailable; the manifest + icons alone still make
// the app installable.
export default function SwRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);
  return null;
}
