"use client";

import { useEffect, useRef } from "react";
import {
  AgXToneMapping,
  AnimationClip,
  AnimationMixer,
  Color,
  DirectionalLight,
  EquirectangularReflectionMapping,
  FogExp2,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Texture,
  WebGLRenderer,
  type Material,
  type Object3D,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

const FPS = 60;
const DURATION = 8;
const ASSET = "/model-lab/liquid-metal.glb";
const STUDIO = "/model-lab/liquid-metal-studio.hdr";

function disposeModel(model: Object3D) {
  const materials = new Set<Material>();
  const textures = new Set<Texture>();

  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    if (Array.isArray(object.material)) object.material.forEach((material) => materials.add(material));
    else materials.add(object.material);
  });

  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof Texture) textures.add(value);
    }
    material.dispose();
  }
  textures.forEach((texture) => texture.dispose());
}

function createLighting(scene: Scene) {
  scene.background = new Color("#0b1017");
  scene.fog = new FogExp2("#0b1017", 0.025);
  scene.add(new HemisphereLight("#d3e4ff", "#090c12", 0.3));

  const key = new DirectionalLight("#e8f3ff", 1.55);
  key.position.set(-2.8, 7, 2.5);
  key.castShadow = true;
  key.shadow.camera.left = -4;
  key.shadow.camera.right = 4;
  key.shadow.camera.top = 4;
  key.shadow.camera.bottom = -4;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 16;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 27;
  key.shadow.intensity = 0.48;
  key.shadow.bias = -0.00008;
  key.shadow.normalBias = 0.022;
  scene.add(key);

  const fill = new DirectionalLight("#839eb8", 0.55);
  fill.position.set(4, 2, -3);
  scene.add(fill);
  return key;
}

function configureMaterials(model: Object3D) {
  model.updateMatrixWorld(true);
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const floor = object.name.toLowerCase().includes("floor") ||
      materials.some((material) => material.name.toLowerCase().includes("floor"));
    object.castShadow = !floor;
    object.receiveShadow = true;

    for (const material of materials) {
      if (material instanceof MeshStandardMaterial && floor) material.envMapIntensity = 0.22;
    }
  });
}

interface LiquidMetalSceneProps {
  playing: boolean;
  startTime: number;
  onReady: () => void;
  onTime: (seconds: number) => void;
  onError: () => void;
}

export default function LiquidMetalScene({ playing, startTime, onReady, onTime, onError }: LiquidMetalSceneProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const setPlaybackRef = useRef<((playing: boolean) => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let renderer: WebGLRenderer;

    try {
      const context = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "low-power" });
      if (!context) {
        onError();
        return;
      }
      renderer = new WebGLRenderer({ canvas, context });
    } catch {
      onError();
      return;
    }

    const scene = new Scene();
    const key = createLighting(scene);
    renderer.toneMapping = AgXToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;

    let model: Object3D | undefined;
    let camera: PerspectiveCamera | undefined;
    let mixer: AnimationMixer | undefined;
    let environment: ReturnType<PMREMGenerator["fromEquirectangular"]> | undefined;
    let canceled = false;
    let request = 0;
    let lastFrame = -1;
    let position = startTime;
    let started = 0;
    const observer = new ResizeObserver(() => size());

    function size() {
      if (!canvas || !camera) return;
      const { width, height } = canvas.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5, 1680 / width));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      draw(position);
    }

    function draw(time: number) {
      if (!camera || !mixer || canceled) return;
      const frame = Math.floor(((time + DURATION) % DURATION) * FPS);
      mixer.setTime(frame / FPS);
      renderer.render(scene, camera);
      lastFrame = frame;
      onTime(frame / FPS);
    }

    function tick(now: number) {
      position = (now - started) / 1000 % DURATION;
      const frame = Math.floor(position * FPS);
      if (frame !== lastFrame) draw(position);
      request = window.requestAnimationFrame(tick);
    }

    setPlaybackRef.current = (active) => {
      if (!camera || !mixer) return;
      if (active && request === 0) {
        started = performance.now() - position * 1000;
        request = window.requestAnimationFrame(tick);
      } else if (!active && request !== 0) {
        window.cancelAnimationFrame(request);
        request = 0;
      }
    };

    function handleContextLoss(event: Event) {
      event.preventDefault();
      onError();
    }

    canvas.addEventListener("webglcontextlost", handleContextLoss);
    observer.observe(canvas);

    async function load() {
      const [asset, hdr] = await Promise.allSettled([
        new GLTFLoader().loadAsync(ASSET),
        new HDRLoader().loadAsync(STUDIO),
      ]);
      if (canceled || asset.status === "rejected") {
        if (asset.status === "fulfilled") disposeModel(asset.value.scene);
        if (hdr.status === "fulfilled") hdr.value.dispose();
        if (!canceled) onError();
        return;
      }

      model = asset.value.scene;
      const shot = asset.value.cameras.find((candidate) => candidate instanceof PerspectiveCamera);
      const tracks = asset.value.animations
        .filter((candidate) => Math.abs(candidate.duration - DURATION) < 0.005)
        .flatMap((candidate) => candidate.tracks);
      if (!(shot instanceof PerspectiveCamera) || tracks.length === 0) {
        if (hdr.status === "fulfilled") hdr.value.dispose();
        onError();
        return;
      }

      try {
        const pmrem = new PMREMGenerator(renderer);
        try {
          if (hdr.status === "fulfilled") {
            hdr.value.mapping = EquirectangularReflectionMapping;
            environment = pmrem.fromEquirectangular(hdr.value);
          } else {
            const room = new RoomEnvironment();
            try {
              environment = pmrem.fromScene(room, 0.06);
            } finally {
              room.dispose();
            }
          }
        } finally {
          if (hdr.status === "fulfilled") hdr.value.dispose();
          pmrem.dispose();
        }

        scene.environment = environment.texture;
        scene.environmentIntensity = 0.9;
        camera = shot;
        configureMaterials(model);
        scene.add(model);
        mixer = new AnimationMixer(model);
        mixer.clipAction(new AnimationClip("Liquid metal", DURATION, tracks)).play();
        size();
        onReady();
      } catch {
        onError();
      }
    }

    void load();
    return () => {
      canceled = true;
      window.cancelAnimationFrame(request);
      observer.disconnect();
      setPlaybackRef.current = null;
      canvas.removeEventListener("webglcontextlost", handleContextLoss);
      mixer?.stopAllAction();
      if (model) {
        mixer?.uncacheRoot(model);
        disposeModel(model);
      }
      key.shadow.dispose();
      environment?.dispose();
      renderer.dispose();
    };
  }, [onError, onReady, onTime, startTime]);

  useEffect(() => {
    setPlaybackRef.current?.(playing);
  }, [playing]);

  return <canvas ref={canvasRef} aria-hidden="true" />;
}
