PURPLE NIGHT SKYBOX — V7
Standalone Roblox six-PNG skybox

CONTENTS
Six 1024 x 1024 RGB PNG files, one for each Roblox Skybox face.
No MeshPart, model, script, plugin, or runtime setup is required.

ROBLOX SKY PROPERTIES
SkyboxFt = Skybox_FRONT_V7.png
SkyboxBk = Skybox_BACK_V7.png
SkyboxLf = Skybox_LEFT_V7.png
SkyboxRt = Skybox_RIGHT_V7.png
SkyboxUp = Skybox_UP_V7.png
SkyboxDn = Skybox_DOWN_V7.png

Do not rotate the images after extracting them. The UP and DOWN faces are
already oriented for Roblox.

HOW V7 WAS MADE
1. The six V4 face images were sampled as directional views of one sphere.
2. These samples were combined into a continuous 2048 x 1024 equirectangular
   spherical master. A narrow directional blend softens small disagreements
   where the original cube faces met.
3. Six new square 90-degree perspective views were rendered from the exact
   center of that sphere, facing the six Roblox directions.
4. The six images were exported in Roblox's actual face orientation.

WHY THIS IS DIFFERENT FROM V6
V6 cut the UP face into a circle and darkened/cropped the corners of the side
faces. That left large unfilled-looking regions. V7 does not crop or mask any
part of any face. Every output pixel samples a direction on the same complete
sphere, so the UP corners are filled by the adjoining spherical sky.

SEAM VALIDATION
All 12 neighboring face-edge pairings were checked in Roblox's orientation.
The maximum RGB channel difference across any shared border is 0 (exact match).
The total number of mismatched edge pixels is 0.

The preview images are offline perspective simulations, not Roblox Studio
screenshots. Roblox rendering and camera settings can still affect the result.
