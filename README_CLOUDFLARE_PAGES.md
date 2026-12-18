# Deploying SphereCast to Cloudflare Pages

SphereCast is built as a 100% static client-side web application using Next.js Static Export (`output: 'export'`). All image decoding, spherical projection math, WebGL 3D previews, seam diagnostics, and PNG/ZIP generation execute locally inside the visitor's browser—no Node server, database, environment secrets, or Gemini API key is required in production.

## Cloudflare Pages Build Settings

When connecting your GitHub repository in the Cloudflare Dashboard (**Workers & Pages → Create → Pages → Connect to Git**):

| Setting | Value |
| --- | --- |
| **Framework preset** | `Next.js (Static HTML Export)` (or `None`) |
| **Production branch** | `main` |
| **Build command** | `npm run build` |
| **Build output directory** | `out` |
| **Root directory** | `/` (repository root) |

### Environment Variables
None required. Leave environment variables empty so no secrets are bundled into client assets.

## Git-Based Preview & Production Workflow

1. Push feature changes to a branch and open a Pull Request on GitHub.
2. Cloudflare Pages automatically builds a **Preview Deployment** (`https://<branch>.<project>.pages.dev`) so you can verify drag-and-drop uploads, ZIP extraction, 3D WebGL cube/sphere views, and individual/ZIP PNG downloads on a live URL without touching production.
3. Merging to `main` automatically deploys to your production `*.pages.dev` URL (and any attached custom domain).

## Local Pre-Deploy Checklist

```bash
npm install
npx tsx --test lib/skybox/projection.test.ts lib/skybox/io.test.ts
npm run lint
npm run build
```

Verify that `out/index.html` and `out/samples/purple-night/*.png` exist after `npm run build`.

## Privacy Boundary

Cloudflare Pages serves only the static application bundle. User-uploaded skybox textures remain strictly in local browser memory and are never transmitted to Cloudflare or any third-party server.

## Troubleshooting

- **Build fails with image optimization error:** Confirm `next.config.ts` includes `images: { unoptimized: true }` and `output: 'export'`.
- **404 on static sample pack:** Ensure `public/samples/purple-night/Skybox_*_V4.png` is committed to Git so `next build` copies it into `out/samples/purple-night/`.
- **WebGL preview blank on older hardware:** Verify hardware acceleration is enabled in browser settings; 2D maps and PNG/ZIP exports continue working even without WebGL.
