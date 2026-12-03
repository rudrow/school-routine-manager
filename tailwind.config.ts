import type { Config } from "tailwindcss";
const config: Config = { content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"], theme: { extend: { colors: { pine: { 700: "#14532d", 800: "#166534", 900: "#052e16" } } } }, plugins: [] };
export default config;
