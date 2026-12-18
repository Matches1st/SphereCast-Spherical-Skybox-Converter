# SphereCast — Add Sphere Mode

```text
SPHERECAST — ADD SPHERE MODE + THE COMPLETE 3D SPHERE WORKBENCH

You are working in the existing GitHub repository:
https://github.com/Matches1st/SphereCast-Spherical-Skybox-Converter

This is an incremental feature implementation, not a rebuild. Preserve the current design language, Next.js/TypeScript architecture, import workflow, Classic conversion, Web Worker processing, tests, export panel, Bun CI and Cloudflare Pages deployment. Do not replace working features or redesign the whole product.

READ THE ATTACHED MATERIALS FIRST
1. Sphere_Mode_Implementation_Specification.pdf — detailed technical and UX contract. Read it fully.
2. Sphere_Mode_Skybox_Test.zip — GOLDEN REFERENCE OUTPUT from the first successful Sphere Mode experiment. Inspect README_SphereMode.txt, Source_Face_Mapping.json, SphereMode_Seam_Report.json, all six PNGs, spherical master, cubemap cross and montage.
3. sphere(4).html — the original interactive sphere geometry and controls. Inspect its `sphere-config` JSON, outside/inside modes, view presets, orbit controls, outline/sticker/cube controls, 2D panorama/cross exports, and no-box patch geometry.
4. sphere-all-views.zip — the no-box outside and inside view exports. It includes view images/SVGs and should be used to verify the patch layout and orientation.
5. Sky Box Test With Chat GPT.zip — the six ORIGINAL source textures used for the golden Sphere Mode experiment. These are source assets, not output examples. Preserve their colors and artwork.
6. Sphere_Mode_Skybox_Test.zip is the golden output; Sky Box Test With Chat GPT.zip is the original source. Do not confuse them.

PRIMARY OBJECTIVE
Add Sphere Mode as a distinct conversion method. Map the six source images onto one continuous spherical shell made from two polar caps and four spherical belt patches. Then capture six standard 90-degree perspective views from the exact sphere center to create six standard Roblox Skybox PNGs.

Sphere Mode is NOT the existing equirectangular-to-cubemap path with `angularWarpK`. Keep Classic and all existing presets unchanged. The new mode must reproduce the golden output first.

EXACT PATCH GEOMETRY
Use unit sphere radius R = 1.
- Cap boundary: alpha = arccos(0.75) = 41.40962210927086 degrees.
- North cap: latitude >= +alpha. South cap: latitude <= -alpha.
- Belt: -alpha <= latitude <= +alpha.
- In orthographic top view, the cap boundary has radius 0.75 R.
- Longitude sector boundaries: 45, 135, 225 and 315 degrees.
- Sector centers: 0, 90, 180 and 270 degrees.
- Use lambda = atan2(x, z), with +Z = 0 degrees and +X = 90 degrees.

SOURCE PATCH ASSIGNMENTS (from Source_Face_Mapping.json)
- UP -> TOP / north (+Y) polar cap.
- DOWN -> BOTTOM / south (-Y) polar cap.
- FRONT -> SOUTH / +Z belt sector, center 0 degrees.
- LEFT -> EAST / +X belt sector, center 90 degrees.
- BACK -> NORTH / -Z belt sector, center 180 degrees.
- RIGHT -> WEST / -X belt sector, center 270 degrees.
These sphere labels are not Roblox property names. Roblox export properties remain SkyboxFt/Bk/Lf/Rt/Up/Dn.

MAPPING AND GOLDEN REFERENCE
For normalized direction d=(x,y,z):
- lambda = atan2(x,z)
- phi = asin(clamp(y,-1,+1))
- polar radial coordinate rho = cos(phi)/0.75 (0 at the pole, 1 at cap edge)
- each belt patch spans 90 degrees longitude and -alpha..+alpha latitude.
The square UP/DOWN source images must map continuously onto complete circular caps. Use an invertible square-to-disk mapping; the entire square perimeter must map onto the complete circle perimeter. Do not crop to an inscribed circle and leave empty corners. Use the exact north/south texture handedness/orientation from the golden output and original HTML, not intuition.
Each belt image is mapped to its corresponding 90-degree spherical sector using an explicit per-face orientation table. Test patch centers, edge direction, cap orientation and all boundary transitions with calibration textures.
The golden output package is authoritative for actual mapping orientation and appearance. Reproduce it, including its small inherited source-edge differences, rather than applying an “improved” mapping that only looks plausible.

CAPTURE PIPELINE
Capture six standard square cubemap views from one virtual camera at the exact sphere center.
- Use the existing Roblox face basis in `lib/skybox/projection.ts`.
- Export FOV is exactly 90 degrees for each square face. The 104-degree camera FOV in the HTML is for interactive inspection only and must not be used for exports because the views overlap.
- For each face pixel construct ray = normalize(forward + u*right + v*up), using exact edge endpoints u/v in [-1,+1].
- Sample the same pure Sphere Mode mapping function used by every preview.
- All six outputs are ordinary PNGs. No LocalScript, MeshPart, plugin, model or runtime setup is exported to Roblox.

COLOR LOCK — ABSOLUTE REQUIREMENT
The previous skybox test was disappointing because the colors were changed. Do not repeat that.
- No brightness, contrast, saturation, hue, exposure, gamma, tone mapping, color grading, sharpening, blur, denoise, relighting or other global pixel processing.
- Sample decoded source RGBA pixels directly in the CPU/worker mapping engine. Do not use a tone-mapped WebGL/Three.js screenshot as exported image data.
- Bilinear/supersampled resampling is allowed only for spatial remapping. Keep it deterministic.
- Preserve source alpha by default; never silently flatten against a dark background. If alpha flattening is offered, it must be explicit and opt-in.
- Do not auto-blend source patch boundaries in the initial Sphere Mode preset. The original images have small pre-existing RGB differences at some patch boundaries; preserve them. An optional seam blend can be added later, disabled by default.
- Preview-only overlays (outlines, labels, stickers, cube/walls, HUD, animation) must never be baked into output PNGs.

IMPLEMENTATION ARCHITECTURE
- Add a separate pure mapping module, suggested `lib/skybox/sphereMode.ts`.
- Add `SphereModeSettings` and result types without altering Classic defaults/types.
- Add a dedicated worker request and typed worker-client method, e.g. `runFromSphereMode()`; transfer large RGBA buffers instead of cloning them.
- Extend `SkyboxStudio` with a `classic | sphere` conversion-mode selector and applied-settings tracking.
- Extend/refactor `Skybox3DViewport` or add focused components for the Sphere Mode outside sphere, inside sphere, output cube and comparison views. Keep mapping math in a pure shared module; preview and export must use the same map or a mathematically identical implementation.
- Extend `Maps2DView` for Sphere Mode panorama, patch boundaries, cubemap cross and six individual output faces.
- Reuse current individual PNG and ZIP export behavior. Add Sphere Mode mapping JSON and README/seam report to the ZIP.
- Keep all processing client-side and in the existing worker architecture. Do not introduce server-side image upload or remote storage.

NEW USER EXPERIENCE — THE FULL 3D WORKBENCH
The new Sphere Mode needs more than a conversion button. The user wants to inspect the shell and the generated cube without repeatedly uploading PNGs to Roblox.

A. OUTSIDE SPHERE VIEW (a primary view)
Show the actual uploaded sky textures warped/mapped onto the outside of the two-cap/four-belt sphere. This must be the real Sphere Mode mapping, not placeholder noise, generic material or a static screenshot.
- Freely rotate/orbit the sphere and zoom in/out.
- Support the original HTML's outside orthographic view and a perspective outside view if practical.
- Include six camera presets: Top, Bottom, North, South, East, West.
- Include drag orbit, optional auto-orbit, reset, and show/hide controls.
- Include a compact spec HUD with camera mode, azimuth/elevation, zoom/FOV and current mapping rotation.
- Display the cap and four belt patch outlines as an overlay. Add an independent show/hide toggle and adjustable line thickness. Outlines must be display-only and not alter the mapped textures.
- Include optional face stickers/labels so the user can identify FRONT/SOUTH, LEFT/EAST, BACK/NORTH, RIGHT/WEST and TOP/BOTTOM. Stickers must be independently togglable and never export.
- Include optional inscribed-cube and cube-wall overlays as visualization aids, matching the original HTML's toggles. They must not be required for Sphere Mode to work.

B. INSIDE SPHERE VIEW
Provide an inside-perspective camera at the sphere center looking outward at the mapped shell. This carries over the original HTML's Inside View concept. Let the user orbit their viewing direction. Offer a configurable interactive FOV; the HTML's 104-degree FOV can be the initial reference. Be very clear that this interactive preview FOV does not change the 90-degree export captures.

C. ROTATING OUTPUT CUBE VIEW
Add a separate 3D view showing the actual six exported PNGs applied to a cube. The cube must be freely rotatable/zoomable. Provide optional cube-edge/seam overlays with a separate visibility toggle. Do not represent the cube with a flat cross image; it must be a real 3D cube preview.

D. BEFORE / AFTER COMPARISON
Provide a side-by-side or swipe/split view comparing the source spherical shell with the converted output cube (or source cube vs output cube where appropriate). Synchronize camera yaw/pitch so both views show the same direction. The user should be able to rotate the comparison views together. Comparison must use the applied conversion result, not stale preview data.

E. TWO-DIMENSIONAL MAPS
Keep the 2D views too:
- equirectangular spherical master with cap and belt boundary overlays;
- 4x3 cubemap cross;
- individual six output faces.
The 2D patch outlines should be toggleable separately from the actual image.

F. ORIGINAL HTML CONTROLS TO CARRY OVER
Carry over the relevant inspection controls from `sphere(4).html`: Top/Bottom/North/South/East/West view presets, Inside View, outside/inside camera modes, orbit/auto-orbit, zoom, reset, hide/show controls, side stickers, inscribed Cube overlay, cube walls, adjustable outline width, panorama/cross views and download actions.
The original HTML also has a procedural Skin/Noise generator (Perlin, simplex, Worley, etc.). It must NOT alter user-uploaded images or the Sphere Mode export. It may be omitted from the image-conversion path; if retained for completeness, isolate it in a clearly labeled preview-only sandbox, off by default and disconnected from the exporter.

SPHERE MAPPING EDIT MODE — REQUIRED FEATURE
Add a separate mode for rotating the texture/patch mapping over the sphere before it is reprojected onto the output cube.
- Provide Yaw, Pitch and Roll controls in degrees, slider + numeric input, reset-to-zero, fine step controls, and optional cardinal-angle snapping.
- A drag gizmo or three-axis rotation handles are encouraged.
- Distinguish this from orbiting the camera: camera orbit only moves the viewer; mapping edit rotates the whole environment/patch layout relative to the sphere/capture axes.
- Implement as a rigid 3D rotation, preferably a quaternion. Define and document the Euler display order (e.g. yaw about +Y, pitch about +X, roll about +Z) and keep the quaternion as the canonical state.
- For a view/capture direction d_view, sample source texture at d_source = inverse(q_mapping) * d_view. Keep this convention consistent for every preview and export. Do not independently rotate only the output PNGs after capture.
- The outside sphere, inside view, 2D master, output cube preview, before/after comparison and final six PNGs must all reflect the same mapping quaternion.
- The default quaternion is identity and must reproduce the golden reference exactly (within documented resampling tolerance).
- Preview changes may update live, but changing mapping rotation must mark old outputs stale. Require Apply/Reproject before export. Never let the UI show one orientation while downloading files from another.
- Store quaternion plus displayed yaw/pitch/roll in the settings and ZIP mapping JSON.

OPTIONAL FUTURE EXPLAINER ANIMATION (NOT A RELEASE BLOCKER)
The user would also like a later visual animation explaining the conversion. Plan an extension point, but do not let this delay the core feature:
1. Show the six original square images.
2. Animate UP/DOWN becoming polar caps and the four side images wrapping around the spherical belt.
3. Move a virtual camera to the sphere center and show six 90-degree capture directions/frusta.
4. Show the six resulting PNGs forming the output cube.
Include play/pause/replay/step if implemented. The animation must be explanatory only; it should visualize the actual mapping settings and not become a separate fake conversion path.

TESTS THAT MUST BE ADDED
Geometry/mapping:
- alpha = acos(0.75), cos(alpha) = 0.75, projected cap radius = .75.
- Correct cap/belt coverage with no gaps/overlaps.
- Longitude boundaries and sector centers exact.
- Square-to-disk and inverse mapping round trip for center, edge midpoints, corners and randomized points.
- North/south cap orientation and handedness; all four side face center/orientation checks.
- Every unit direction resolves to exactly one valid source patch/UV with no NaN or uncovered area.
- Synthetic face/UV calibration tests catch face swaps, rotations and flips.
- RGB identity at exact texel hits; prove no color transform exists in the export path.
- Golden-reference regression against Sphere_Mode_Skybox_Test.zip with documented metric/tolerance.

Capture/seams:
- Correct six Roblox 90-degree capture bases and endpoint rays.
- Twelve output edge joins and eight cube corners.
- Separate source patch-boundary differences from output cubemap-border equality.

3D UX and mapping edit:
- All six camera preset directions target the correct azimuth/elevation.
- Outside/inside/outside-perspective modes change the camera only and never change output image bytes.
- Toggling patch outlines, stickers, cube/walls overlays or HUD does not alter the exported bytes.
- Output cube preview samples the exact six current output images.
- Before/after camera sync keeps yaw/pitch/FOV aligned.
- Mapping quaternion identity reproduces golden output; yaw/pitch/roll rotations match known axis tests.
- Preview mapping and worker/export mapping are equivalent for a set of test directions.
- Changing mapping rotation invalidates applied output and blocks stale export until reprojected.

Import/export/safety:
- Keep current import formats and memory limits.
- Sphere Mode requires all six faces in the first release; explain unsupported inputs instead of silently falling back.
- Individual PNG downloads and ZIP exports include the correct face mapping, README, settings and seam diagnostics.
- Keep the original Classic import/export tests passing.

VALIDATION AND DEPLOYMENT
Run:
- `bun run test`
- `bun run lint`
- `bun run build`
Keep `.github/workflows/ci.yml` using Bun consistently. Keep Next.js static export output in `out/` for Cloudflare Pages. Verify GitHub Actions after pushing. Do not claim Roblox rendering parity until the result has been tested in Roblox Studio.

ACCEPTANCE CRITERIA
- Classic mode remains unchanged.
- Sphere Mode matches the supplied golden package and exact source patch assignments.
- Original source colors/brightness remain unchanged except unavoidable deterministic spatial interpolation.
- Outside sphere, inside sphere, rotating output cube, before/after comparison and 2D maps all show the same applied Sphere Mode result.
- Outline/sticker/cube overlays are display-only.
- Mapping Edit Mode rotates the environment consistently in every preview and export.
- No blank cap corners, black gaps, missing spherical surface, square ceiling or unintended UV flips.
- All tests, lint, build and GitHub Actions pass.

WORK STYLE
Read the files before coding. Implement in small steps. Do not just return a plan or mockup; build the real feature in the existing app. Preserve working functionality and the visual design. If the golden mapping orientation is unclear, inspect the HTML, source mapping JSON and golden pixels, then add a calibration test rather than guessing. The UI layout and design details are yours to improve, but the feature requirements and export correctness above are non-negotiable.

```
