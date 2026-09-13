import type { Config } from "tailwindcss";

/**
 * One theme only: Apple's dark mode. The palette is dark-first, so components
 * use the base token names directly — there are no `dark:` variants to keep in
 * sync, and nothing renders light by accident.
 */
const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          "SF Pro Display",
          "SF Pro Text",
          "Inter",
          "Segoe UI",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
      },
      colors: {
        canvas: "rgb(var(--canvas) / <alpha-value>)",
        surface: "rgb(var(--surface) / <alpha-value>)",
        raised: "rgb(var(--raised) / <alpha-value>)",
        ink: "rgb(var(--ink) / <alpha-value>)",
        muted: "rgb(var(--muted) / <alpha-value>)",
        faint: "rgb(var(--faint) / <alpha-value>)",
        edge: "var(--edge)",
        subtle: "var(--subtle)",

        // Mint / spring green — Apple's system green
        accent: {
          DEFAULT: "rgb(var(--accent) / <alpha-value>)",
          dim: "rgb(var(--accent-dim) / <alpha-value>)",
          soft: "var(--accent-soft)",
        },
        // Statuses, muted — never neon
        alarm: {
          DEFAULT: "rgb(var(--alarm) / <alpha-value>)",
          soft: "var(--alarm-soft)",
        },
        warn: {
          DEFAULT: "rgb(var(--warn) / <alpha-value>)",
          soft: "var(--warn-soft)",
        },
      },
      borderRadius: {
        "4xl": "1.75rem",
        "5xl": "2.25rem",
      },
      boxShadow: {
        card: "var(--shadow-card)",
        lifted: "var(--shadow-lifted)",
        glow: "var(--shadow-glow)",
      },
      letterSpacing: {
        tightest: "-0.03em",
      },
      transitionTimingFunction: {
        apple: "cubic-bezier(0.4, 0, 0.2, 1)",
      },
      keyframes: {
        // Soft breathing halo for alert markers — fade/scale, never a flash
        breathe: {
          "0%, 100%": { opacity: "0.42", transform: "scale(1)" },
          "50%": { opacity: "0.06", transform: "scale(1.9)" },
        },
        "fade-up": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "fade-in": {
          from: { opacity: "0" },
          to: { opacity: "1" },
        },
        // Progress bars fill in rather than snapping to width
        grow: {
          from: { transform: "scaleX(0)" },
          to: { transform: "scaleX(1)" },
        },
      },
      animation: {
        breathe: "breathe 3.2s cubic-bezier(0.4, 0, 0.2, 1) infinite",
        "fade-up": "fade-up 0.4s cubic-bezier(0.4, 0, 0.2, 1) both",
        "fade-in": "fade-in 0.3s cubic-bezier(0.4, 0, 0.2, 1) both",
        grow: "grow 0.7s cubic-bezier(0.4, 0, 0.2, 1) both",
      },
    },
  },
  plugins: [],
};

export default config;
