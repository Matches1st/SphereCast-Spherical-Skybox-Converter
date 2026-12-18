SPHERE MODE — EXPERIMENTAL ROBLOX SKYBOX
=========================================

This is a new mapping method based on the sphere geometry and no-box exports
from the user's sphere(4).html project. It is intentionally separate from the
previous V7/equirectangular neutral and latitude-warp versions.

CONTENTS
--------
Six Roblox-ready 1024 x 1024 PNG faces:
  SphereMode_FRONT.png
  SphereMode_BACK.png
  SphereMode_LEFT.png
  SphereMode_RIGHT.png
  SphereMode_UP.png
  SphereMode_DOWN.png

Also included:
  SphereMode_Spherical_Master_4096x2048.png  (equirectangular master)
  SphereMode_Cubemap_Cross.png               (orientation overview)
  SphereMode_Face_Montage.png                (six-face preview)
  SphereMode_Seam_Report.json                (12-edge + patch-boundary validation)

GEOMETRY USED
-------------
The no-box exports and the source HTML specify this six-patch spherical shell:

- North and south polar caps begin at latitude +41.409622... and
  -41.409622... degrees.
- The cap boundary corresponds to a projected radius of 75% of the sphere's
  outside-view radius.
- Four longitude boundaries are at 45, 135, 225 and 315 degrees.
- The four belt patches are centered on FRONT/SOUTH (+Z), LEFT/EAST (+X),
  BACK/NORTH (-Z), and RIGHT/WEST (-X).
- The UP and DOWN square source images are mapped radially into circular
  spherical caps. Their square perimeters become the cap's circular boundary.
- The four side source images are wrapped onto the corresponding 90-degree
  spherical belt patches.
- The virtual capture camera is placed at the exact sphere center. Six
  perspective views are rendered at 90 degrees FOV, which is the appropriate
  rectilinear field of view for a standard six-face cubemap.

The HTML's 104-degree inside view is useful for interactive inspection, but
those views overlap; these Roblox exports use 90-degree captures so the six
faces meet correctly when used as a cubemap.

COLOR PRESERVATION
------------------
The six original source images from "Sky Box Test With Chat GPT.zip" are used.
There is no intentional brightness, contrast, hue, saturation, gamma, exposure,
or tone-mapping adjustment. Bilinear interpolation is used only because the
source pixels must be resampled onto the spherical surface and then captured
as square cubemap images.

No seam blending was applied in this first test, to avoid changing the source
pixels more than necessary. Any small pixel-level changes are due to
interpolation/resampling, not color grading.

ROBLOX SKY PROPERTIES
--------------------
SkyboxFt = SphereMode_FRONT.png
SkyboxBk = SphereMode_BACK.png
SkyboxLf = SphereMode_LEFT.png
SkyboxRt = SphereMode_RIGHT.png
SkyboxUp = SphereMode_UP.png
SkyboxDn = SphereMode_DOWN.png

Do not rotate the images after extracting them.

SEAM VALIDATION
---------------
The output's 12 neighboring cubemap face-edge pairs were compared pixel by
pixel in Roblox face orientation. The maximum RGB difference is 0 and there
are 0 mismatched pixels along the six exported cube's outside borders.

The source artwork itself has small differences where the six sphere patches
meet: up to 10 RGB levels at a few source-edge pixels (mean differences are
generally low). Those are inherited from the original PNG/WebP textures; this
first version intentionally does not blend them.

The zero outer-cubemap-edge report is an offline pixel check. It does not
guarantee that Roblox's renderer will have no visible seam under every
filtering/camera condition.

IMPORTANT EXPERIMENTAL NOTE
---------------------------
This is a first Sphere Mode test, not a claim that this mapping is the final
best possible sphericalization. It uses the exact cap latitude and longitude
divisions from the user's sphere geometry. Compare it in Roblox with the
previous neutral V7 reprojection and SphereCast's current recommended output.
