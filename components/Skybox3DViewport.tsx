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
  sourceTransforms: Record<FaceName, FaceTransform>;
  sourceConvention: ConventionId;
  outputFaces: CubemapFaces | null;
  master: RgbaImage | null;
  targetConvention: ConventionId;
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

function buildFaceQuadGeometry(face: FaceName, convention: ConventionId, radius = 10): THREE.BufferGeometry {
  const b = CONVENTIONS[convention][face];
  // 4 corners in (u, v): TL(-1,1), TR(1,1), BL(-1,-1), BR(1,-1)
  const corners: [number, number][] = [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ];
  const positions = new Float32Array(4 * 3);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    0, 1,
    1, 1,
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
  sourceTransforms,
  sourceConvention,
  outputFaces,
  master,
  targetConvention,
  viewTargetRequest,
  highlightedJoinId,
}: Skybox3DViewportProps) {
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

  const camCurrentRef = useRef({ yawDeg: 0, pitchDeg: 4, fov: 75 });
  const camTargetRef = useRef({ yawDeg: 0, pitchDeg: 4, fov: 75 });
  const requestRenderRef = useRef<() => void>(() => {});
  const syncSceneTexturesRef = useRef<() => void>(() => {});

  const dataRef = useRef({
    sourceFaces,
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
    dataRef.current = {
      sourceFaces,
      sourceTransforms,
      sourceConvention,
      outputFaces,
      master,
      targetConvention,
    };
    syncSceneTexturesRef.current();
    requestRenderRef.current();
  }, [sourceFaces, sourceTransforms, sourceConvention, outputFaces, master, targetConvention]);

  useEffect(() => {
    if (!viewTargetRequest) return;
    camTargetRef.current = {
      ...camTargetRef.current,
      yawDeg: viewTargetRequest.yawDeg,
      pitchDeg: viewTargetRequest.pitchDeg,
    };
    requestRenderRef.current();
  }, [viewTargetRequest]);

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
    cubeScene.background = new THREE.Color(0x0b0e14);
    const outputCubeGroup = new THREE.Group();
    cubeScene.add(outputCubeGroup);

    // Scene 2: Source ("Before") Cube
    const beforeScene = new THREE.Scene();
    beforeScene.background = new THREE.Color(0x0b0e14);
    const beforeCubeGroup = new THREE.Group();
    beforeScene.add(beforeCubeGroup);

    // Scene 3: Equirectangular Sphere
    const sphereScene = new THREE.Scene();
    sphereScene.background = new THREE.Color(0x0b0e14);
    const sphereGeo = new THREE.SphereGeometry(12, 48, 32);
    const sphereUniforms = {
      uEquirectMap: { value: null as THREE.DataTexture | null },
      uShowGrid: { value: 0.0 },
    };
    const sphereMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: sphereUniforms,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vWorldPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uEquirectMap;
        uniform float uShowGrid;
        varying vec3 vWorldPos;
        const float PI = 3.14159265359;
        void main() {
          vec3 d = normalize(vec3(-vWorldPos.x, vWorldPos.y, vWorldPos.z));
          float lambda = atan(d.x, d.z);
          float phi = asin(clamp(d.y, -1.0, 1.0));
          vec2 eqUv = vec2(lambda / (2.0 * PI) + 0.5, 0.5 - phi / PI);
          vec4 col = texture2D(uEquirectMap, eqUv);
          if (uShowGrid > 0.5) {
            float lonDeg = degrees(lambda);
            float latDeg = degrees(phi);
            float gx = abs(mod(lonDeg + 180.0, 30.0) - 15.0);
            float gy = abs(mod(latDeg + 90.0, 30.0) - 15.0);
            if (gx > 14.7 || gy > 14.7) {
              col.rgb = mix(col.rgb, vec3(0.6, 0.68, 1.0), 0.35);
            }
            if (abs(latDeg) < 0.45) {
              col.rgb = mix(col.rgb, vec3(0.95, 0.8, 0.35), 0.55);
            }
          }
          gl_FragColor = vec4(col.rgb, 1.0);
        }
      `,
    });
    const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
    sphereScene.add(sphereMesh);

    // Wireframe & Seam highlight lines (added to both cubeScene and sphereScene via clones)
    const buildEdgeLines = (parentScene: THREE.Scene) => {
      const group = new THREE.Group();
      const lines: { line: THREE.Line; joinIds: string[]; mat: THREE.LineBasicMaterial }[] = [];
      for (const [x0, y0, z0, x1, y1, z1, joinIds] of CUBE_EDGES) {
        const g = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-x0 * 9.85, y0 * 9.85, z0 * 9.85),
          new THREE.Vector3(-x1 * 9.85, y1 * 9.85, z1 * 9.85),
        ]);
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

    const cubeWireOverlay = buildEdgeLines(cubeScene);
    const beforeWireOverlay = buildEdgeLines(beforeScene);

    // Track disposable meshes/textures
    const outputTextures: THREE.DataTexture[] = [];
    const beforeTextures: THREE.DataTexture[] = [];
    let currentEquirectTex: THREE.DataTexture | null = null;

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
        const geo = buildFaceQuadGeometry(face, convention, 10);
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
        sourceTransforms: st,
        sourceConvention: sc,
        outputFaces: of,
        master: m,
        targetConvention: tc,
      } = dataRef.current;

      populateCubeGroup(outputCubeGroup, outputTextures, of, tc);
      populateCubeGroup(beforeCubeGroup, beforeTextures, sf, sc, st);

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
      const visible = wf || sm || Boolean(activeJoin);

      cubeWireOverlay.group.visible = visible;
      beforeWireOverlay.group.visible = visible;
      sphereUniforms.uShowGrid.value = wf ? 1.0 : 0.0;

      for (const overlay of [cubeWireOverlay, beforeWireOverlay]) {
        for (const item of overlay.lines) {
          const isHighlighted = activeJoin ? item.joinIds.includes(activeJoin) : false;
          if (isHighlighted) {
            item.mat.color.setHex(0xf59e0b);
            item.mat.opacity = 1.0;
          } else if (sm) {
            item.mat.color.setHex(0x34d399);
            item.mat.opacity = 0.85;
          } else {
            item.mat.color.setHex(0x818cf8);
            item.mat.opacity = 0.45;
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

      if (renderer.domElement.width !== width || renderer.domElement.height !== height) {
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
      sphereGeo.dispose();
      sphereMat.dispose();
      renderer.dispose();
    };
  }, []);

  // Pointer drag look-around & wheel FOV zoom
  const draggingRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).dataset.splitHandle) return;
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

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const nextFov = Math.max(35, Math.min(110, camTargetRef.current.fov + e.deltaY * 0.04));
    camTargetRef.current.fov = nextFov;
    requestRenderRef.current();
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
      className="rounded-xl border border-white/10 bg-[#121722] overflow-hidden"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-white/10">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B0E14] border border-white/10 max-w-full">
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
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === id
                  ? 'bg-indigo-500 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 transition-colors whitespace-nowrap shrink-0"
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
              className="px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-300 bg-[#0B0E14] border border-white/10 hover:text-white hover:border-white/20 transition-colors whitespace-nowrap shrink-0"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive 3D Canvas Frame */}
      <div
        className="relative w-full h-[460px] sm:h-[520px] bg-[#0B0E14] select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        onKeyDown={handleKeyDown}
        data-testid="skybox-3d-viewport"
        data-view-mode={mode}
        data-yaw={cameraHud.yawDeg}
        data-pitch={cameraHud.pitchDeg}
      >
        <div
          ref={mountRef}
          className="w-full h-full cursor-grab active:cursor-grabbing"
          data-testid="skybox-3d-canvas"
        />

        {/* Semantic 3D Face Labels Overlay (non-blur opaque badges for software WebGL safety) */}
        {showLabels && (mode === 'cube' || mode === 'sphere') && hasContent && (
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
                  className="absolute top-0 left-0 px-2 py-0.5 rounded bg-[#0B0E14]/90 border border-white/15 text-[11px] font-mono font-medium text-slate-200 tracking-wide"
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
            <div className="pointer-events-none absolute top-3 left-3 z-10 px-2.5 py-1 rounded bg-[#0B0E14]/90 border border-white/15 text-xs font-medium text-slate-200">
              3D Cube (6 Output PNGs)
            </div>
            <div className="pointer-events-none absolute top-3 right-3 z-10 px-2.5 py-1 rounded bg-[#0B0E14]/90 border border-white/15 text-xs font-medium text-slate-200">
              3D Sphere (2:1 Master)
            </div>
            <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/30 z-10" />
          </>
        )}

        {/* Before / After Wipe Slider */}
        {mode === 'before_after' && hasContent && (
          <>
            <div className="pointer-events-none absolute top-3 left-3 z-10 px-2.5 py-1 rounded bg-[#0B0E14]/90 border border-white/15 text-xs font-medium text-amber-200">
              Before (Original Source)
            </div>
            <div className="pointer-events-none absolute top-3 right-3 z-10 px-2.5 py-1 rounded bg-[#0B0E14]/90 border border-white/15 text-xs font-medium text-emerald-200">
              After (Spherical Output)
            </div>
            <div
              className="absolute inset-y-0 z-20 flex items-center"
              style={{ left: `${splitRatio * 100}%` }}
            >
              <div className="w-0.5 h-full bg-indigo-400" />
              <input
                type="range"
                aria-label="Before and after split position"
                min={5}
                max={95}
                value={Math.round(splitRatio * 100)}
                data-split-handle="true"
                onChange={(e) => setSplitRatio(Number(e.target.value) / 100)}
                className="absolute -left-24 w-48 opacity-0 cursor-ew-resize h-full"
              />
              <div
                data-split-handle="true"
                className="pointer-events-none -ml-4 w-8 h-8 rounded-full bg-[#121722] border border-indigo-400 flex items-center justify-center text-indigo-300 shadow"
              >
                <SplitSquareHorizontal className="w-4 h-4" />
              </div>
            </div>
          </>
        )}

        {/* Empty / WebGL Context Lost State */}
        {(!hasContent || contextLost) && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#0B0E14]/95 text-center px-6">
            <Compass className="w-8 h-8 text-indigo-400 mb-3" />
            <p className="text-sm font-medium text-white">
              {contextLost
                ? 'WebGL preview paused — restoring graphics context...'
                : 'Load a sample or upload a skybox to inspect the 3D directional environment'}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Drag to look around, scroll to adjust field of view, or inspect zenith and horizon seams.
            </p>
          </div>
        )}

        {/* Bottom HUD Bar (Opaque rgba to avoid backdrop-filter software-WebGL stalls) */}
        <div className="absolute bottom-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#121722]/95 border border-white/10">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowWireframe((v) => !v)}
              aria-pressed={showWireframe}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showWireframe
                  ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/40'
                  : 'text-slate-300 hover:text-white border border-white/10'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              Wireframe & Grid
            </button>
            <button
              type="button"
              onClick={() => setShowSeams((v) => !v)}
              aria-pressed={showSeams}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showSeams
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                  : 'text-slate-300 hover:text-white border border-white/10'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Highlight Seams
            </button>
            <button
              type="button"
              onClick={() => setShowLabels((v) => !v)}
              aria-pressed={showLabels}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showLabels
                  ? 'bg-white/10 text-white border border-white/20'
                  : 'text-slate-300 hover:text-white border border-white/10'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              Face Labels
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-300">
            <span className="hidden sm:inline-flex items-center gap-1 text-slate-400">
              <Move className="w-3.5 h-3.5" />
              Drag / Arrows
            </span>
            <span>Yaw {cameraHud.yawDeg}°</span>
            <span>Pitch {cameraHud.pitchDeg}°</span>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                aria-label="Zoom in (narrow FOV)"
                onClick={() => adjustFov(-10)}
                className="p-1 rounded hover:bg-white/10 text-slate-300 hover:text-white"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <span>FOV {cameraHud.fov}°</span>
              <button
                type="button"
                aria-label="Zoom out (widen FOV)"
                onClick={() => adjustFov(10)}
                className="p-1 rounded hover:bg-white/10 text-slate-300 hover:text-white"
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
                className="p-1 rounded hover:bg-white/10 text-slate-300 hover:text-white"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Honest Simulation Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-white/10 bg-[#0E131D] text-xs text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <Eye className="w-3.5 h-3.5 text-slate-400" />
          Simulated directional preview — both Cube and Sphere sample the exact same direction rays. Import the exported PNGs into a Roblox Studio Sky object for final in-engine lighting verification.
        </span>
        {mode === 'before_after' && (
          <span className="inline-flex items-center gap-1 text-slate-300">
            <Maximize2 className="w-3.5 h-3.5" />
            Drag slider handle to compare source vs. spherical output
          </span>
        )}
      </div>
    </section>
  );
}
