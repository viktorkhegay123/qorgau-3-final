import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";

/**
 * The site has two homes:
 *
 *  - GitHub Pages — static files, so it can be opened from a URL on any laptop
 *    with nothing installed. That rules out server routes: everything,
 *    including the classifier, runs in the browser.
 *  - Vercel (and `npm run dev`) — a normal Next server, which is where
 *    /api/alert lives: the LoRa receiver POSTs there and the page reads it back.
 *
 * NEXT_PUBLIC_BASE_PATH is set only by the Pages deploy workflow. Left unset,
 * `npm run dev` keeps serving from / exactly as before.
 */
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export default function config(phase) {
  const withServer = Boolean(process.env.VERCEL) || phase === PHASE_DEVELOPMENT_SERVER;

  /** @type {import('next').NextConfig} */
  return {
    reactStrictMode: true,
    // Static export cannot hold route handlers (src/app/api), so it is off wherever there is
    // a server; scripts/deploy.mjs moves src/app/api aside for the Pages build.
    ...(withServer ? {} : { output: "export" }),
    basePath,
    assetPrefix: basePath || undefined,
    // Static export has no image optimiser behind it.
    images: { unoptimized: true },
    // Pages serves /selftest/ as a directory; without this the link 404s. With a server it
    // would redirect /api/alert to /api/alert/, and the receiver does not follow redirects.
    trailingSlash: !withServer,
  };
}
