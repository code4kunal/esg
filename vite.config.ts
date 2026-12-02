// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { nitro } from "nitro/vite";
import { loadEnv, type Plugin } from "vite";

// SiteOps (ea-platform) — same platform ea-voltline signs in with. In `vite dev`
// the browser calls `/siteops-api/*` and the dev server forwards it, because
// SiteOps CORS does not list localhost. Target comes from VITE_SITE_OPS_API_URL
// so the proxy and the Microsoft login always use the same SiteOps.
const env = loadEnv("development", process.cwd(), "VITE_");
const SITEOPS_API = (
  env.VITE_SITE_OPS_API_URL || "https://platform-service.transvolt.in/api/v1"
).replace(/\/$/, "");

/**
 * Dev-only `/siteops-api` → SiteOps forwarder. A plain `server.proxy` entry is
 * not used because Nitro's dev handler answers every request before Vite's
 * proxy middleware runs; `enforce: "pre"` registers this one first.
 */
function siteopsDevProxy(): Plugin {
  const PREFIX = "/siteops-api";
  return {
    name: "esg-siteops-dev-proxy",
    apply: "serve",
    enforce: "pre",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith(`${PREFIX}/`)) return next();
        try {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const headers: Record<string, string> = {};
          for (const h of ["authorization", "content-type", "accept"]) {
            const v = req.headers[h];
            if (typeof v === "string") headers[h] = v;
          }
          const upstream = await fetch(`${SITEOPS_API}${req.url.slice(PREFIX.length)}`, {
            method: req.method,
            headers,
            body:
              chunks.length && req.method !== "GET" && req.method !== "HEAD"
                ? Buffer.concat(chunks)
                : undefined,
          });
          res.statusCode = upstream.status;
          const type = upstream.headers.get("content-type");
          if (type) res.setHeader("content-type", type);
          res.end(Buffer.from(await upstream.arrayBuffer()));
        } catch (err) {
          res.statusCode = 502;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ detail: `SiteOps unreachable: ${String(err)}` }));
        }
      });
    },
  };
}

// Disable Cloudflare (designed for Workers) and use Nitro for Vercel deployment.
// Nitro auto-detects the Vercel platform and outputs serverless functions + static assets.
export default defineConfig({
  cloudflare: false,
  tanstackStart: {
    server: { entry: "server" },
  },
  plugins: [siteopsDevProxy(), nitro()],
  vite: {
    preview: {
      allowedHosts: true,
    },
  },
});
