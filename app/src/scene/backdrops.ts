import * as THREE from "three";
import servis8k from "../assets/backdrops/servis-8k.webp?url";
import servis4k from "../assets/backdrops/servis-4k.webp?url";
import servisLight from "../assets/backdrops/servis-light.hdr?url";
import servisThumb from "../assets/backdrops/servis-thumb.webp?url";
import tamirhane8k from "../assets/backdrops/tamirhane-8k.webp?url";
import tamirhane4k from "../assets/backdrops/tamirhane-4k.webp?url";
import tamirhaneLight from "../assets/backdrops/tamirhane-light.hdr?url";
import tamirhaneThumb from "../assets/backdrops/tamirhane-thumb.webp?url";

/**
 * Sahne ortamları. "studio" mevcut koyu ızgaradır; diğerleri gerçek tamirhanelerde çekilmiş
 * 360° fotoğraflardır (Poly Haven, CC0). Dosyaları tools/backdrops/prepare.py üretir.
 */
export type BackdropId = "studio" | "servis" | "tamirhane";

interface GarageDef {
  label: string;
  thumb: string;
  large: string;
  small: string;
  light: string;
  /** Fotoğrafın çekildiği yükseklik (m). Büyütmek mekânı genişletir; dar yerde araç ve kamera sığsın diye artırılır. */
  cameraHeight: number;
  /** Duvarların uzaklığı (m); kamera hep içeride kalmalı. */
  radius: number;
  /** Açılış görünümünde aracın arkasına gelen yön. */
  rotation: number;
  /** Fotoğrafın parlaklığı: çizgiler ve etiketler okunaklı kalsın diye kısılır. */
  dim: number;
  lightIntensity: number;
}

export const GARAGES: Record<Exclude<BackdropId, "studio">, GarageDef> = {
  servis: {
    label: "Modern servis",
    thumb: servisThumb, large: servis8k, small: servis4k, light: servisLight,
    cameraHeight: 1.8, radius: 24, rotation: 1.48, dim: 0.6, lightIntensity: 0.9,
  },
  tamirhane: {
    label: "Eski tamirhane",
    thumb: tamirhaneThumb, large: tamirhane8k, small: tamirhane4k, light: tamirhaneLight,
    cameraHeight: 3, radius: 20, rotation: -2.8, dim: 0.62, lightIntensity: 0.9,
  },
};

const STORAGE_KEY = "automob_backdrop";

/** Kullanıcının seçimi; hiç seçim yapmadıysa modern servis. */
export function storedBackdrop(): BackdropId {
  const v = localStorage.getItem(STORAGE_KEY);
  return v === "studio" || v === "tamirhane" ? v : "servis";
}

export function storeBackdrop(id: BackdropId): void {
  localStorage.setItem(STORAGE_KEY, id);
}

export interface LoadedGarage {
  mesh: THREE.Mesh;
  environment: THREE.Texture;
  def: GarageDef;
  dispose: () => void;
}

/** Fotoğrafı zemine oturan bir mekâna, HDR'ı da araç aydınlatmasına çevirir. */
export async function loadGarage(id: Exclude<BackdropId, "studio">, renderer: THREE.WebGLRenderer): Promise<LoadedGarage> {
  const def = GARAGES[id];
  // 8K doku ~180 MB ekran belleği ister: telefon ve küçük ekranda 4K yeterli
  const small = renderer.capabilities.maxTextureSize < 8192 || Math.min(screen.width, screen.height) < 820;
  const [{ GroundedSkybox }, { RGBELoader }] = await Promise.all([
    import("three/addons/objects/GroundedSkybox.js"),
    import("three/addons/loaders/RGBELoader.js"),
  ]);
  const [photo, hdr] = await Promise.all([
    new THREE.TextureLoader().loadAsync(small ? def.small : def.large),
    new RGBELoader().loadAsync(def.light),
  ]);

  photo.colorSpace = THREE.SRGBColorSpace;
  photo.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const mesh = new GroundedSkybox(photo, def.cameraHeight, def.radius);
  mesh.position.y = def.cameraHeight;
  mesh.rotation.y = def.rotation;
  const mat = mesh.material as THREE.MeshBasicMaterial;
  mat.color.setScalar(def.dim);
  mat.toneMapped = false; // fotoğraf zaten ton eşlenmiş
  mesh.renderOrder = -10;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromEquirectangular(hdr);
  pmrem.dispose();
  hdr.dispose();

  return {
    mesh,
    environment: target.texture,
    def,
    dispose: () => {
      mesh.geometry.dispose();
      mat.dispose();
      photo.dispose();
      target.dispose();
    },
  };
}

/** Aracın altındaki yumuşak temas gölgesi — fotoğraf zemininde havada durmasın. */
export function createContactShadow(): THREE.Mesh {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(128, 128);
  const edge = (v: number) => {
    const t = Math.min(1, Math.max(0, (1 - Math.abs(v)) / 0.42));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      img.data[(y * 128 + x) * 4 + 3] = 255 * edge((x + 0.5) / 64 - 1) * edge((y + 0.5) / 64 - 1);
    }
  }
  ctx.putImageData(img, 0, 0);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity: 0.78, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.004;
  mesh.renderOrder = -5;
  return mesh;
}
