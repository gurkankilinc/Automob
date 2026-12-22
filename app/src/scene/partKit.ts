import type { BufferGeometry, Mesh } from "three";
import kitUrl from "../assets/models/automob-kit.glb?url";

/**
 * Blender'da üretilen mekanik parça kiti (kaynak: tools/blender/build_kit.py).
 * GLB yalnızca geometri taşır; malzemeyi `mechanicalChassis.ts` verir. Ölçü ve eksen
 * sözleşmesi üretici betiğin başında yazılıdır.
 */
const PART_NAMES = [
  "wheel_tire", "wheel_alloy", "wheel_dark",
  "brake_rotor", "brake_hat", "brake_caliper",
  "engine_block", "engine_sump", "engine_head", "engine_cover", "engine_gearbox",
  "seat_body",
] as const;

export type KitPart = (typeof PART_NAMES)[number];
export type PartKit = Readonly<Record<KitPart, BufferGeometry>>;

let kit: PartKit | null = null;
let loading: Promise<PartKit> | null = null;

/** Daha önce yüklendiyse kiti hemen verir. Geometriler bütün araçlarca paylaşılır, dispose edilmez. */
export function getPartKit(): PartKit | null {
  return kit;
}

/** Kiti bir kez indirir; hata olursa sonraki araçta yeniden denenir. */
export function loadPartKit(): Promise<PartKit> {
  loading ??= fetchKit().catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}

async function fetchKit(): Promise<PartKit> {
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
  const gltf = await new GLTFLoader().loadAsync(kitUrl);
  const out: Partial<Record<KitPart, BufferGeometry>> = {};
  for (const name of PART_NAMES) {
    const mesh = gltf.scene.getObjectByName(name) as Mesh | undefined;
    if (!mesh?.geometry) throw new Error(`Parça kitinde eksik düğüm: ${name}`);
    out[name] = mesh.geometry;
  }
  kit = out as PartKit;
  return kit;
}
