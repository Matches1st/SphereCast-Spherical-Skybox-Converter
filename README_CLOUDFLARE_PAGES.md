# Deploying SphereCast to Cloudflare

SphereCast is built as a 100% static client-side web application using Next.js Static Export (`output: 'export'`). All image decoding, spherical projection math, WebGL 3D previews, seam diagnostics, and PNG/ZIP generation execute locally inside the visitor's browser—no Node server, database, environment secrets, or Gemini API key is required in production.

## Cloudflare Workers Static Assets (Default `wrangler deploy`)

`wrangler.jsonc` is configured to deploy the Next.js static export directory (`./out`) directly with **Cloudflare Workers Static Assets**—no OpenNext adapter or Node server bundle is required.

In the Cloudflare Dashboard (**Workers & Pages** build settings):

| Setting | Value |
| --- | --- |
| **Build command** | `npm run build` (or `bun run build`) |
| **Deploy command** | `npx wrangler deploy` |
| **Root directory** | `/` (repository root) |

> **Note:** Do **not** switch the build command to `opennextjs-cloudflare build`. Plain `next build` emits `./out`, and `wrangler.jsonc` tells `npx wrangler deploy` to upload `./out` directly as static assets.

### Environment Variables
None required. Leave environment variables empty so no secrets are bundled into client assets.

## Alternative: Direct Pages CLI Deploy

If you prefer deploying directly to a standalone Cloudflare Pages project without `wrangler.jsonc` Worker assets:

```bash
npm run build
npx wrangler pages deploy out
```

## Local Pre-Deploy Checklist

```bash
npm install
npm run test
npm run lint
npm run build
```

Verify that `out/index.html` and `out/samples/purple-night/*.png` exist after `npm run build`.

## Privacy Boundary

Cloudflare serves only the static application bundle. User-uploaded skybox textures remain strictly in local browser memory and are never transmitted to Cloudflare or any third-party server.
