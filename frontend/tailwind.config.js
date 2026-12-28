/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // dark dashboard shell
        panel: "#0d0f12",
        surface: "#15181d",
        surface2: "#1c2026",
        edge: "#2a2f37",
        ink: "#e6e9ef",
        muted: "#8b93a1",
        // Color law — mirrors the physical panel:
        //   brand  = money / healthy / resolved (green)
        //   info   = customer (blue)
        //   danger = critical incident ONLY (red)
        //   warn   = warning / acked / stale (amber)
        //   night  = reminder / quiet / night (purple)
        brand: "#4cdf7a",
        info: "#5aa9ff",
        warn: "#ffb020",
        danger: "#ff5c5c",
        night: "#b18cff",
      },
      fontFamily: {
        sans: ['"Inter Variable"', "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "Menlo", "monospace"],
      },
      // Type scale (one system for every tab). Uppercase for eyebrows is by class.
      fontSize: {
        eyebrow: ["11px", { lineHeight: "16px", letterSpacing: "0.08em", fontWeight: "600" }],
        meta: ["12px", { lineHeight: "16px" }],
        body: ["14px", { lineHeight: "20px" }],
        label: ["16px", { lineHeight: "22px", letterSpacing: "-0.005em", fontWeight: "600" }],
        title: ["20px", { lineHeight: "28px", letterSpacing: "-0.01em", fontWeight: "600" }],
        value: ["24px", { lineHeight: "28px", letterSpacing: "-0.01em", fontWeight: "600" }],
        hero: ["40px", { lineHeight: "44px", letterSpacing: "-0.02em", fontWeight: "600" }],
      },
      keyframes: {
        "crit-pulse": {
          "0%, 100%": { boxShadow: "0 0 0 0 rgba(255, 92, 92, 0.0)" },
          "50%": { boxShadow: "0 0 0 4px rgba(255, 92, 92, 0.16)" },
        },
      },
      animation: {
        "crit-pulse": "crit-pulse 2.4s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};
