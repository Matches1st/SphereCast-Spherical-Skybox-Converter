'use client';

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  ArrowUp,
  Compass,
  Eye,
  Grid3X3,
  Layers,
  Maximize2,
  Move,
  RotateCcw,
  SplitSquareHorizontal,
  Tag,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CONVENTIONS, transformFaceImage } from '@/lib/skybox/projection';
import {
  ConventionId,
  CubemapFaces,
  FACE_ORDER,
  FaceName,
  FaceTransform,
  RgbaImage,
} from '@/lib/skybox/types';

export type Preview3DMode = 'cube' | 'sphere' | 'compare_split' | 'before_after';

export interface CameraViewState {
  yawDeg: number;   // -180 .. 180 (0 = FRONT +Z, +90 = LEFT +X)
  pitchDeg: number; // -89.5 .. 89.5 (+89.5 = Zenith UP)
  fov: number;      // 35 .. 110
}

interface Skybox3DViewportProps {
  sourceFaces: CubemapFaces | null;
  sourceEquirect?: RgbaImage | null;
  sourceTransforms: Record<FaceName, FaceTransform>;
  sourceConvention: ConventionId;
  outputFaces: CubemapFaces | null;
  master: RgbaImage | null;
  targetConvention: ConventionId;
  angularWarpK: number;
  viewTargetRequest: { yawDeg: number; pitchDeg: number; nonce: number } | null;
  highlightedJoinId: string | null;
}

const CUBE_EDGES: Array<[number, number, number, number, number, number, string[]]> = [
  // 12 edges in skybox coords (x, y, z) -> paired with possible join IDs
  [-1, 1, 1, 1, 1, 1, ['FRONT.top--UP.right']],
  [-1, -1, 1, 1, -1, 1, ['FRONT.bottom--DOWN.right']],
  [-1, -1, 1, -1, 1, 1, ['FRONT.left--RIGHT.right']],
  [1, -1, 1, 1, 1, 1, ['FRONT.right--LEFT.left']],
  [-1, 1, -1, 1, 1, -1, ['BACK.top--UP.left']],
  [-1, -1, -1, 1, -1, -1, ['BACK.bottom--DOWN.left']],
  [1, -1, -1, 1, 1, -1, ['BACK.left--LEFT.right']],
  [-1, -1, -1, -1, 1, -1, ['BACK.right--RIGHT.left']],
  [1, 1, -1, 1, 1, 1, ['LEFT.top--UP.top']],
  [1, -1, -1, 1, -1, 1, ['LEFT.bottom--DOWN.bottom']],
  [-1, 1, -1, -1, 1, 1, ['RIGHT.top--UP.bottom']],
  [-1, -1, -1, -1, -1, 1, ['RIGHT.bottom--DOWN.top']],
];

function createDataTexture(img: RgbaImage): THREE.DataTexture {
  const tex = new THREE.DataTexture(img.data, img.width, img.height, THREE.RGBAFormat);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace; // shader/basic un-tonemapped direct sRGB passthrough
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createEquirectTexture(img: RgbaImage): THREE.DataTexture {
  const tex = new THREE.DataTexture(img.data, img.width, img.height, THREE.RGBAFormat);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function buildFaceQuadGeometry(
  face: FaceName,
  convention: ConventionId,
  texW = 1024,
  texH = 1024,
  radius = 10
): THREE.BufferGeometry {
  const b = CONVENTIONS[convention][face];
  // 4 corners in (u, v): TL(-1,1), TR(1,1), BL(-1,-1), BR(1,-1)
  const corners: [number, number][] = [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ];
  const positions = new Float32Array(4 * 3);
  // Align quad edges directly to corner texel centers so adjacent cube borders meet cleanly without crease
  const u0 = 0.5 / Math.max(1, texW);
  const u1 = (Math.max(1, texW) - 0.5) / Math.max(1, texW);
  const v0 = 0.5 / Math.max(1, texH);
  const v1 = (Math.max(1, texH) - 0.5) / Math.max(1, texH);
  const uvs = new Float32Array([
    u0, v0,
    u1, v0,
    u0, v1,
    u1, v1,
  ]);

  corners.forEach(([u, v], idx) => {
    const x = b.fx + u * b.rx + v * b.ux;
    const y = b.fy + u * b.ry + v * b.uy;
    const z = b.fz + u * b.rz + v * b.uz;
    // Mirror X in Three.js world space so looking at +Z and turning right moves toward +X (LEFT)
    positions[idx * 3] = -x * radius;
    positions[idx * 3 + 1] = y * radius;
    positions[idx * 3 + 2] = z * radius;
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 2, 1, 1, 2, 3]);
  return geo;
}

export default function Skybox3DViewport({
  sourceFaces,
  sourceEquirect = null,
  sourceTransforms,
  sourceConvention,
  outputFaces,
  master,
  targetConvention,
  angularWarpK,
  viewTargetRequest,
  highlightedJoinId,
}: Skybox3DViewportProps) {
  const viewportFrameRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<Preview3DMode>('cube');
  const [showWireframe, setShowWireframe] = useState(false);
  const [showSeams, setShowSeams] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [cameraHud, setCameraHud] = useState<CameraViewState>({
    yawDeg: 0,
    pitchDeg: 4,
    fov: 75,
  });
  const [contextLost, setContextLost] = useState(false);
  const [labelPositions, setLabelPositions] = useState<
    Record<FaceName, { x: number; y: number; visible: boolean }>
  >({
    FRONT: { x: 0, y: 0, visible: false },
    BACK: { x: 0, y: 0, visible: false },
    LEFT: { x: 0, y: 0, visible: false },
    RIGHT: { x: 0, y: 0, visible: false },
    UP: { x: 0, y: 0, visible: false },
    DOWN: { x: 0, y: 0, visible: false },
  });

  // Mutable refs for Three.js loop without tearing down WebGL context
  const modeRef = useRef(mode);
  const showWireframeRef = useRef(showWireframe);
  const showSeamsRef = useRef(showSeams);
  const showLabelsRef = useRef(showLabels);
  const splitRatioRef = useRef(splitRatio);
  const highlightedJoinRef = useRef(highlightedJoinId);
  const angularWarpKRef = useRef(angularWarpK);

  const camCurrentRef = useRef({ yawDeg: 0, pitchDeg: 4, fov: 75 });
  const camTargetRef = useRef({ yawDeg: 0, pitchDeg: 4, fov: 75 });
  const requestRenderRef = useRef<() => void>(() => {});
  const syncSceneTexturesRef = useRef<() => void>(() => {});

  const dataRef = useRef({
    sourceFaces,
    sourceEquirect,
    sourceTransforms,
    sourceConvention,
    outputFaces,
    master,
    targetConvention,
  });

  useEffect(() => {
    modeRef.current = mode;
    requestRenderRef.current();
  }, [mode]);

  useEffect(() => {
    showWireframeRef.current = showWireframe;
    requestRenderRef.current();
  }, [showWireframe]);

  useEffect(() => {
    showSeamsRef.current = showSeams;
    requestRenderRef.current();
  }, [showSeams]);

  useEffect(() => {
    showLabelsRef.current = showLabels;
    requestRenderRef.current();
  }, [showLabels]);

  useEffect(() => {
    splitRatioRef.current = splitRatio;
    requestRenderRef.current();
  }, [splitRatio]);

  useEffect(() => {
    highlightedJoinRef.current = highlightedJoinId;
    requestRenderRef.current();
  }, [highlightedJoinId]);

  useEffect(() => {
    angularWarpKRef.current = angularWarpK;
    requestRenderRef.current();
  }, [angularWarpK]);

  useEffect(() => {
    dataRef.current = {
      sourceFaces,
      sourceEquirect,
      sourceTransforms,
      sourceConvention,
      outputFaces,
      master,
      targetConvention,
    };
    syncSceneTexturesRef.current();
    requestRenderRef.current();
  }, [sourceFaces, sourceEquirect, sourceTransforms, sourceConvention, outputFaces, master, targetConvention]);

  useEffect(() => {
    if (!viewTargetRequest) return;
    camTargetRef.current = {
      ...camTargetRef.current,
      yawDeg: viewTargetRequest.yawDeg,
      pitchDeg: viewTargetRequest.pitchDeg,
    };
    requestRenderRef.current();
  }, [viewTargetRequest]);

  // Native non-passive wheel listener so scrolling over the 3D viewport zooms FOV and NEVER scrolls the page
  useEffect(() => {
    const frameEl = viewportFrameRef.current;
    if (!frameEl) return;
    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const nextFov = Math.max(35, Math.min(110, camTargetRef.current.fov + e.deltaY * 0.04));
      camTargetRef.current.fov = nextFov;
      requestRenderRef.current();
    };
    frameEl.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => {
      frameEl.removeEventListener('wheel', handleNativeWheel);
    };
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // direct passthrough with NoColorSpace textures
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setScissorTest(true);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
      syncSceneTexturesRef.current();
      requestRenderRef.current();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 100);
    camera.position.set(0, 0, 0);

    // Scene 1: Output Cube
    const cubeScene = new THREE.Scene();
    cubeScene.background = new THREE.Color(0x161b26);
    const outputCubeGroup = new THREE.Group();
    cubeScene.add(outputCubeGroup);

    // Scene 2: Source ("Before") Cube + optional Equirectangular fallback sphere
    const beforeScene = new THREE.Scene();
    beforeScene.background = new THREE.Color(0x161b26);
    const beforeCubeGroup = new THREE.Group();
    beforeScene.add(beforeCubeGroup);

    // Scene 3: Equirectangular Sphere (dense segments for smooth circular zenith)
    const sphereScene = new THREE.Scene();
    sphereScene.background = new THREE.Color(0x161b26);
    const sphereGeo = new THREE.SphereGeometry(12, 96, 64);
    const sphereVertexShader = `
        varying vec3 vWorldPos;
        void main() {
          vWorldPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `;
    const sphereFragmentShader = `
        uniform sampler2D uEquirectMap;
        uniform float uShowGrid;
        uniform float uAngularWarpK;
        varying vec3 vWorldPos;
        const float PI = 3.14159265359;
        void main() {
          vec3 d = normalize(vec3(-vWorldPos.x, vWorldPos.y, vWorldPos.z));
          float lambda = atan(d.x, d.z);
          float phiOut = asin(clamp(d.y, -1.0, 1.0));
          float k = clamp(uAngularWarpK, -0.7, 0.7);
          float phiSrc = clamp(phiOut + 0.5 * k * sin(2.0 * phiOut), -PI * 0.5, PI * 0.5);
          vec2 eqUv = vec2(lambda / (2.0 * PI) + 0.5, 0.5 - phiSrc / PI);
          vec4 col = texture2D(uEquirectMap, eqUv);
          if (uShowGrid > 0.5) {
            float lonDeg = degrees(lambda);
            float latDeg = degrees(phiOut);
            float gx = abs(mod(lonDeg + 180.0, 15.0) - 7.5);
            float gy = abs(mod(latDeg + 90.0, 15.0) - 7.5);
            if (gx > 7.18 || gy > 7.18) {
              col.rgb = mix(col.rgb, vec3(0.78, 0.86, 1.0), 0.65);
            }
            if (abs(latDeg) < 0.7) {
              col.rgb = mix(col.rgb, vec3(0.98, 0.82, 0.35), 0.75);
            }
          }
          gl_FragColor = vec4(col.rgb, 1.0);
        }
      `;

    const beforeSphereUniforms = {
      uEquirectMap: { value: null as THREE.DataTexture | null },
      uShowGrid: { value: 0.0 },
      uAngularWarpK: { value: 0.0 },
    };
    const beforeSphereMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: beforeSphereUniforms,
      vertexShader: sphereVertexShader,
      fragmentShader: sphereFragmentShader,
    });
    const beforeSphereMesh = new THREE.Mesh(sphereGeo, beforeSphereMat);
    beforeSphereMesh.visible = false;
    beforeScene.add(beforeSphereMesh);

    const sphereUniforms = {
      uEquirectMap: { value: null as THREE.DataTexture | null },
      uShowGrid: { value: 0.0 },
      uAngularWarpK: { value: angularWarpKRef.current },
    };
    const sphereMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: sphereUniforms,
      vertexShader: sphereVertexShader,
      fragmentShader: sphereFragmentShader,
    });
    const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
    sphereScene.add(sphereMesh);

    // Wireframe & Seam highlight lines (cube straight edges + subdivided spherical seam arcs)
    const buildEdgeLines = (parentScene: THREE.Scene, spherical = false) => {
      const group = new THREE.Group();
      const lines: { line: THREE.Line; joinIds: string[]; mat: THREE.LineBasicMaterial }[] = [];
      const radius = spherical ? 11.7 : 9.85;
      const segs = spherical ? 24 : 1;
      for (const [x0, y0, z0, x1, y1, z1, joinIds] of CUBE_EDGES) {
        const pts: THREE.Vector3[] = [];
        for (let s = 0; s <= segs; s++) {
          const t = s / segs;
          const x = x0 + (x1 - x0) * t;
          const y = y0 + (y1 - y0) * t;
          const z = z0 + (z1 - z0) * t;
          const v = new THREE.Vector3(-x, y, z);
          if (spherical) v.normalize().multiplyScalar(radius);
          else v.multiplyScalar(radius);
          pts.push(v);
        }
        const g = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({
          color: 0x818cf8,
          transparent: true,
          opacity: 0.75,
        });
        const line = new THREE.Line(g, mat);
        group.add(line);
        lines.push({ line, joinIds, mat });
      }
      parentScene.add(group);
      return { group, lines };
    };

    const cubeWireOverlay = buildEdgeLines(cubeScene, false);
    const beforeWireOverlay = buildEdgeLines(beforeScene, false);
    const sphereWireOverlay = buildEdgeLines(sphereScene, true);

    // Track disposable meshes/textures
    const outputTextures: THREE.DataTexture[] = [];
    const beforeTextures: THREE.DataTexture[] = [];
    let currentEquirectTex: THREE.DataTexture | null = null;
    let beforeEquirectTex: THREE.DataTexture | null = null;

    const clearGroup = (group: THREE.Group, texList: THREE.DataTexture[]) => {
      while (group.children.length > 0) {
        const child = group.children[0] as THREE.Mesh;
        group.remove(child);
        child.geometry?.dispose();
        if (child.material && !Array.isArray(child.material)) {
          child.material.dispose();
        }
      }
      while (texList.length > 0) {
        texList.pop()?.dispose();
      }
    };

    const populateCubeGroup = (
      group: THREE.Group,
      texList: THREE.DataTexture[],
      faces: CubemapFaces | null,
      convention: ConventionId,
      transforms?: Record<FaceName, FaceTransform>
    ) => {
      clearGroup(group, texList);
      if (!faces) return;
      for (const face of FACE_ORDER) {
        const raw = faces[face];
        const img = transforms ? transformFaceImage(raw, transforms[face]) : raw;
        const tex = createDataTexture(img);
        texList.push(tex);
        const geo = buildFaceQuadGeometry(face, convention, img.width, img.height, 10);
        const mat = new THREE.MeshBasicMaterial({
          map: tex,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        group.add(mesh);
      }
    };

    syncSceneTexturesRef.current = () => {
      const {
        sourceFaces: sf,
        sourceEquirect: se,
        sourceTransforms: st,
        sourceConvention: sc,
        outputFaces: of,
        master: m,
        targetConvention: tc,
      } = dataRef.current;

      populateCubeGroup(outputCubeGroup, outputTextures, of, tc);
      populateCubeGroup(beforeCubeGroup, beforeTextures, sf, sc, st);

      if (beforeEquirectTex) {
        beforeEquirectTex.dispose();
        beforeEquirectTex = null;
      }
      if (!sf && se) {
        beforeCubeGroup.visible = false;
        beforeEquirectTex = createEquirectTexture(se);
        beforeSphereUniforms.uEquirectMap.value = beforeEquirectTex;
        beforeSphereMesh.visible = true;
      } else {
        beforeCubeGroup.visible = true;
        beforeSphereUniforms.uEquirectMap.value = null;
        beforeSphereMesh.visible = false;
      }

      if (currentEquirectTex) {
        currentEquirectTex.dispose();
        currentEquirectTex = null;
      }
      if (m) {
        currentEquirectTex = createEquirectTexture(m);
        sphereUniforms.uEquirectMap.value = currentEquirectTex;
      } else {
        sphereUniforms.uEquirectMap.value = null;
      }
    };

    syncSceneTexturesRef.current();

    const updateOverlayVisuals = () => {
      const wf = showWireframeRef.current;
      const sm = showSeamsRef.current;
      const activeJoin = highlightedJoinRef.current;
      const showCubeOverlay = wf || sm || Boolean(activeJoin);
      const showSphereOverlay = wf || sm || Boolean(activeJoin);

      cubeWireOverlay.group.visible = showCubeOverlay;
      beforeWireOverlay.group.visible = showCubeOverlay && beforeCubeGroup.visible;
      sphereWireOverlay.group.visible = showSphereOverlay;
      beforeSphereUniforms.uShowGrid.value = wf ? 1.0 : 0.0;
      sphereUniforms.uShowGrid.value = wf ? 1.0 : 0.0;
      sphereUniforms.uAngularWarpK.value = angularWarpKRef.current;

      for (const overlay of [cubeWireOverlay, beforeWireOverlay, sphereWireOverlay]) {
        for (const item of overlay.lines) {
          const isHighlighted = activeJoin ? item.joinIds.includes(activeJoin) : false;
          if (isHighlighted) {
            item.mat.color.setHex(0xf59e0b);
            item.mat.opacity = 1.0;
          } else if (sm) {
            item.mat.color.setHex(0x10b981);
            item.mat.opacity = 0.9;
          } else {
            item.mat.color.setHex(0x6366f1);
            item.mat.opacity = 0.5;
          }
        }
      }
    };

    const _lookTarget = new THREE.Vector3();
    const _projVec = new THREE.Vector3();

    const updateCameraTransform = (dt: number) => {
      const cur = camCurrentRef.current;
      const tgt = camTargetRef.current;

      // Shortest yaw wrap
      let dYaw = ((tgt.yawDeg - cur.yawDeg + 540) % 360) - 180;
      const k = 12;
      const alpha = isSoftwareGl ? 1 : 1 - Math.exp(-k * Math.min(dt, 0.1));

      if (Math.abs(dYaw) < 0.03 && Math.abs(tgt.pitchDeg - cur.pitchDeg) < 0.03 && Math.abs(tgt.fov - cur.fov) < 0.03) {
        cur.yawDeg = tgt.yawDeg;
        cur.pitchDeg = tgt.pitchDeg;
        cur.fov = tgt.fov;
      } else {
        cur.yawDeg += dYaw * alpha;
        cur.pitchDeg += (tgt.pitchDeg - cur.pitchDeg) * alpha;
        cur.fov += (tgt.fov - cur.fov) * alpha;
      }

      const yawRad = THREE.MathUtils.degToRad(cur.yawDeg);
      const pitchRad = THREE.MathUtils.degToRad(cur.pitchDeg);
      const cosP = Math.cos(pitchRad);
      const skyX = Math.sin(yawRad) * cosP;
      const skyY = Math.sin(pitchRad);
      const skyZ = Math.cos(yawRad) * cosP;

      _lookTarget.set(-skyX, skyY, skyZ);
      camera.fov = cur.fov;
      camera.lookAt(_lookTarget);
      camera.updateMatrixWorld();

      return (
        Math.abs(dYaw) > 0.05 ||
        Math.abs(tgt.pitchDeg - cur.pitchDeg) > 0.05 ||
        Math.abs(tgt.fov - cur.fov) > 0.05
      );
    };

    const computeLabelPositions = (width: number, height: number) => {
      if (!showLabelsRef.current) return;
      const tc = dataRef.current.targetConvention;
      const bases = CONVENTIONS[tc];
      const next = {} as Record<FaceName, { x: number; y: number; visible: boolean }>;

      for (const face of FACE_ORDER) {
        const b = bases[face];
        _projVec.set(-b.fx * 9, b.fy * 9, b.fz * 9);
        // Check if in front of camera
        _lookTarget.set(0, 0, -1).applyQuaternion(camera.quaternion);
        const dot = _lookTarget.dot(_projVec);
        if (dot <= 0.1) {
          next[face] = { x: 0, y: 0, visible: false };
          continue;
        }
        _projVec.project(camera);
        const x = ((_projVec.x + 1) * 0.5) * width;
        const y = ((-_projVec.y + 1) * 0.5) * height;
        const inside = x > 32 && x < width - 32 && y > 32 && y < height - 32;
        next[face] = { x, y, visible: inside };
      }
      setLabelPositions(next);
    };

    let disposed = false;
    let frameId = 0;
    let timerId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();
    let lastHudSync = 0;

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            timerId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            timerId = window.setTimeout(cb, 80);
          }
        };
        timerId = window.setTimeout(poll, 5);
      } else {
        timerId = window.setTimeout(cb, 80);
      }
    }

    function drawFrame() {
      if (disposed) return false;
      const width = container?.clientWidth ?? 800;
      const height = container?.clientHeight ?? 480;
      if (width === 0 || height === 0) return false;

      const dpr = renderer.getPixelRatio();
      const targetBufW = Math.floor(width * dpr);
      const targetBufH = Math.floor(height * dpr);
      if (renderer.domElement.width !== targetBufW || renderer.domElement.height !== targetBufH) {
        renderer.setSize(width, height, false);
      }

      const now = performance.now();
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      const animating = updateCameraTransform(dt);
      updateOverlayVisuals();

      const curMode = modeRef.current;

      if (curMode === 'cube') {
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setViewport(0, 0, width, height);
        renderer.setScissor(0, 0, width, height);
        renderer.render(cubeScene, camera);
        computeLabelPositions(width, height);
      } else if (curMode === 'sphere') {
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setViewport(0, 0, width, height);
        renderer.setScissor(0, 0, width, height);
        renderer.render(sphereScene, camera);
        computeLabelPositions(width, height);
      } else if (curMode === 'compare_split') {
        const halfW = Math.max(1, Math.floor(width / 2));
        camera.aspect = halfW / height;
        camera.updateProjectionMatrix();

        renderer.setViewport(0, 0, halfW, height);
        renderer.setScissor(0, 0, halfW, height);
        renderer.render(cubeScene, camera);
        computeLabelPositions(halfW, height);

        renderer.setViewport(halfW, 0, width - halfW, height);
        renderer.setScissor(halfW, 0, width - halfW, height);
        renderer.render(sphereScene, camera);
      } else if (curMode === 'before_after') {
        const splitX = Math.max(1, Math.min(width - 1, Math.round(width * splitRatioRef.current)));
        camera.aspect = width / height;
        camera.updateProjectionMatrix();

        // Left: Original Source ("Before")
        renderer.setViewport(0, 0, width, height);
        renderer.setScissor(0, 0, splitX, height);
        renderer.render(beforeScene, camera);

        // Right: Converted Output ("After")
        renderer.setViewport(0, 0, width, height);
        renderer.setScissor(splitX, 0, width - splitX, height);
        renderer.render(cubeScene, camera);
        computeLabelPositions(width, height);
      }

      if (now - lastHudSync > 90 || !animating) {
        lastHudSync = now;
        setCameraHud({
          yawDeg: Math.round(((camCurrentRef.current.yawDeg + 540) % 360) - 180),
          pitchDeg: Number(camCurrentRef.current.pitchDeg.toFixed(1)),
          fov: Math.round(camCurrentRef.current.fov),
        });
      }

      return animating;
    }

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const keepGoing = drawFrame();
        const done = () => {
          if (disposed) return;
          renderBusy = false;
          if (renderDirty || keepGoing) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    requestRenderRef.current = requestRender;
    requestRender();

    const resizeObserver = new ResizeObserver(() => requestRender());
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(timerId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      clearGroup(outputCubeGroup, outputTextures);
      clearGroup(beforeCubeGroup, beforeTextures);
      currentEquirectTex?.dispose();
      beforeEquirectTex?.dispose();
      sphereGeo.dispose();
      beforeSphereMat.dispose();
      sphereMat.dispose();
      renderer.dispose();
    };
  }, []);

  // Before / After split divider dragging (direct pointer tracking against viewport frame)
  const splitDraggingRef = useRef(false);

  const updateSplitFromClientX = (clientX: number) => {
    const frame = viewportFrameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    if (rect.width <= 0) return;
    const raw = (clientX - rect.left) / rect.width;
    const clamped = Math.max(0.05, Math.min(0.95, raw));
    splitRatioRef.current = clamped;
    setSplitRatio(clamped);
    requestRenderRef.current();
  };

  const handleSplitPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    splitDraggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSplitFromClientX(e.clientX);
  };

  const handleSplitPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!splitDraggingRef.current) return;
    e.stopPropagation();
    updateSplitFromClientX(e.clientX);
  };

  const handleSplitPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!splitDraggingRef.current) return;
    e.stopPropagation();
    splitDraggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleSplitKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    let next: number | null = null;
    if (e.key === 'ArrowLeft') next = Math.max(0.05, splitRatioRef.current - step);
    else if (e.key === 'ArrowRight') next = Math.min(0.95, splitRatioRef.current + step);
    else if (e.key === 'Home') next = 0.05;
    else if (e.key === 'End') next = 0.95;
    if (next !== null) {
      e.preventDefault();
      e.stopPropagation();
      splitRatioRef.current = next;
      setSplitRatio(next);
      requestRenderRef.current();
    }
  };

  // Pointer drag look-around & wheel FOV zoom
  const draggingRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target || target.closest('button, input, select, a, [data-split-handle], [data-hud-bar]')) {
      return;
    }
    draggingRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current.active) return;
    const dx = e.clientX - draggingRef.current.lastX;
    const dy = e.clientY - draggingRef.current.lastY;
    draggingRef.current.lastX = e.clientX;
    draggingRef.current.lastY = e.clientY;

    const sensitivity = (camTargetRef.current.fov / 75) * 0.25;
    camTargetRef.current.yawDeg -= dx * sensitivity;
    camTargetRef.current.pitchDeg = Math.max(
      -89.5,
      Math.min(89.5, camTargetRef.current.pitchDeg + dy * sensitivity)
    );
    // Cancel smoothing lag on direct drag
    camCurrentRef.current.yawDeg = camTargetRef.current.yawDeg;
    camCurrentRef.current.pitchDeg = camTargetRef.current.pitchDeg;
    requestRenderRef.current();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = 6;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      camTargetRef.current.yawDeg -= step;
      requestRenderRef.current();
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      camTargetRef.current.yawDeg += step;
      requestRenderRef.current();
    } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
      camTargetRef.current.pitchDeg = Math.min(89.5, camTargetRef.current.pitchDeg + step);
      requestRenderRef.current();
    } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
      camTargetRef.current.pitchDeg = Math.max(-89.5, camTargetRef.current.pitchDeg - step);
      requestRenderRef.current();
    }
  };

  const jumpPreset = (yawDeg: number, pitchDeg: number) => {
    camTargetRef.current = { ...camTargetRef.current, yawDeg, pitchDeg };
    requestRenderRef.current();
  };

  const adjustFov = (delta: number) => {
    camTargetRef.current.fov = Math.max(35, Math.min(110, camTargetRef.current.fov + delta));
    requestRenderRef.current();
  };

  const hasContent = Boolean(outputFaces && master);

  return (
    <section
      aria-label="Interactive 3D Skybox Viewport"
      className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50/70">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200 max-w-full">
          {(
            [
              ['cube', '3D Cube'],
              ['sphere', '3D Sphere'],
              ['compare_split', 'Cube vs Sphere'],
              ['before_after', 'Before / After'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7] ${
                mode === id
                  ? 'bg-[#4F6EF7] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Camera View Presets + Prominent Look Straight Up */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => jumpPreset(0, 89.5)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-[#4F6EF7] border border-indigo-200 hover:bg-indigo-100 transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7]"
          >
            <ArrowUp className="w-3.5 h-3.5" />
            Look Straight Up (Zenith)
          </button>
          {(
            [
              ['Front', 0, 0],
              ['Left', 90, 0],
              ['Back', 180, 0],
              ['Right', -90, 0],
              ['Down', 0, -89.5],
            ] as const
          ).map(([label, y, p]) => (
            <button
              key={label}
              type="button"
              onClick={() => jumpPreset(y, p)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:text-slate-900 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7]"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive 3D Canvas Frame */}
      <div
        ref={viewportFrameRef}
        className="relative w-full h-[460px] sm:h-[520px] bg-[#161B26] select-none overscroll-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7]"
        tabIndex={0}
        onKeyDown={handleKeyDown}
        data-testid="skybox-3d-viewport"
        data-view-mode={mode}
        data-yaw={cameraHud.yawDeg}
        data-pitch={cameraHud.pitchDeg}
        data-fov={cameraHud.fov}
        data-warp={angularWarpK}
      >
        <div
          ref={mountRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="w-full h-full cursor-grab active:cursor-grabbing touch-none"
          data-testid="skybox-3d-canvas"
        />

        {/* Semantic 3D Face Labels Overlay (works in all 4 modes; opaque styling for WebGL safety) */}
        {showLabels && hasContent && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
            {FACE_ORDER.map((face) => {
              const pos = labelPositions[face];
              if (!pos?.visible) return null;
              return (
                <div
                  key={face}
                  style={{
                    transform: `translate(${Math.round(pos.x)}px, ${Math.round(pos.y)}px) translate(-50%, -50%)`,
                  }}
                  className="absolute top-0 left-0 px-2 py-0.5 rounded-md bg-white/95 border border-slate-200 text-[11px] font-mono font-semibold text-slate-800 shadow-sm tracking-wide"
                >
                  {face}
                </div>
              );
            })}
          </div>
        )}

        {/* Compare Split Labels */}
        {mode === 'compare_split' && hasContent && (
          <>
            <div className="pointer-events-none absolute top-3 left-3 z-10 px-2.5 py-1 rounded-lg bg-white/95 border border-slate-200 text-xs font-semibold text-slate-800 shadow-sm">
              3D Cube (6 Output PNGs)
            </div>
            <div className="pointer-events-none absolute top-3 right-3 z-10 px-2.5 py-1 rounded-lg bg-white/95 border border-slate-200 text-xs font-semibold text-slate-800 shadow-sm">
              3D Sphere (2:1 Master)
            </div>
            <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/70 z-10" />
          </>
        )}

        {/* Before / After Wipe Slider */}
        {mode === 'before_after' && hasContent && (
          <>
            <div className="pointer-events-none absolute top-3 left-3 z-10 px-2.5 py-1 rounded-lg bg-white/95 border border-amber-200 text-xs font-semibold text-amber-800 shadow-sm">
              Before (Original Source)
            </div>
            <div className="pointer-events-none absolute top-3 right-3 z-10 px-2.5 py-1 rounded-lg bg-white/95 border border-emerald-200 text-xs font-semibold text-emerald-800 shadow-sm">
              After (Spherical Output)
            </div>
            <div
              role="slider"
              tabIndex={0}
              aria-label="Before and after split position"
              aria-valuemin={5}
              aria-valuemax={95}
              aria-valuenow={Math.round(splitRatio * 100)}
              data-split-handle="true"
              onPointerDown={handleSplitPointerDown}
              onPointerMove={handleSplitPointerMove}
              onPointerUp={handleSplitPointerUp}
              onPointerCancel={handleSplitPointerUp}
              onKeyDown={handleSplitKeyDown}
              className="absolute inset-y-0 -translate-x-1/2 w-8 z-20 flex items-center justify-center cursor-ew-resize touch-none group focus:outline-none"
              style={{ left: `${splitRatio * 100}%` }}
            >
              <div className="w-0.5 h-full bg-white shadow-[0_0_6px_rgba(0,0,0,0.45)] pointer-events-none" />
              <div className="absolute w-9 h-9 rounded-full bg-white border-2 border-[#4F6EF7] flex items-center justify-center text-[#4F6EF7] shadow-lg transition-transform group-hover:scale-105 group-active:scale-95 group-focus-visible:ring-2 group-focus-visible:ring-[#4F6EF7] group-focus-visible:ring-offset-2 pointer-events-none">
                <SplitSquareHorizontal className="w-4 h-4" />
              </div>
            </div>
          </>
        )}

        {/* Empty / WebGL Context Lost State */}
        {(!hasContent || contextLost) && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#F1F5FB] text-center px-6">
            <Compass className="w-9 h-9 text-[#4F6EF7] mb-3" />
            <p className="text-sm font-semibold text-slate-800">
              {contextLost
                ? 'WebGL preview paused — restoring graphics context...'
                : 'Load a sample or add your skybox images to explore the 3D view'}
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-md">
              Drag to look around, use your mouse wheel to zoom in and out without scrolling the page, or click Look Straight Up to check the sky dome.
            </p>
          </div>
        )}

        {/* Bottom HUD Bar (Opaque rgba — never backdrop-blur — for smooth WebGL) */}
        <div
          data-hud-bar="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-3 right-3 z-30 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/95 border border-slate-200 shadow-md"
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowWireframe((v) => !v)}
              aria-pressed={showWireframe}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7] ${
                showWireframe
                  ? 'bg-indigo-50 text-[#4F6EF7] border border-indigo-300'
                  : 'text-slate-600 hover:text-slate-900 bg-slate-50 border border-slate-200 hover:border-slate-300'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              Wireframe & Grid
            </button>
            <button
              type="button"
              onClick={() => setShowSeams((v) => !v)}
              aria-pressed={showSeams}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7] ${
                showSeams
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-300'
                  : 'text-slate-600 hover:text-slate-900 bg-slate-50 border border-slate-200 hover:border-slate-300'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Highlight Seams
            </button>
            <button
              type="button"
              onClick={() => setShowLabels((v) => !v)}
              aria-pressed={showLabels}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7] ${
                showLabels
                  ? 'bg-slate-900 text-white border border-slate-900'
                  : 'text-slate-600 hover:text-slate-900 bg-slate-50 border border-slate-200 hover:border-slate-300'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              Face Labels
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-600">
            <span className="hidden sm:inline-flex items-center gap-1 text-slate-400 font-sans">
              <Move className="w-3.5 h-3.5" />
              Drag · Wheel zooms view
            </span>
            <span>Yaw {cameraHud.yawDeg}°</span>
            <span>Pitch {cameraHud.pitchDeg}°</span>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                aria-label="Zoom in (narrow FOV)"
                onClick={() => adjustFov(-10)}
                className="p-1 rounded-md hover:bg-slate-100 text-slate-600 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7]"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <span>FOV {cameraHud.fov}°</span>
              <button
                type="button"
                aria-label="Zoom out (widen FOV)"
                onClick={() => adjustFov(10)}
                className="p-1 rounded-md hover:bg-slate-100 text-slate-600 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7]"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Reset camera view"
                onClick={() => {
                  camTargetRef.current = { yawDeg: 0, pitchDeg: 4, fov: 75 };
                  requestRenderRef.current();
                }}
                className="p-1 rounded-md hover:bg-slate-100 text-slate-600 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4F6EF7]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Honest Simulation Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-200 bg-slate-50 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <Eye className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          Simulated directional preview — both Cube and Sphere sample the same direction rays. Import the exported PNGs into Roblox Studio for final lighting verification.
        </span>
        {mode === 'before_after' && (
          <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
            <Maximize2 className="w-3.5 h-3.5" />
            Drag slider handle to compare before vs. after
          </span>
        )}
      </div>
    </section>
  );
}
