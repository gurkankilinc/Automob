import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { BODY_CONFIGS, type BodyCfg, type BodyType, type OpenablePart } from "./carWireframe";
import { PALETTE } from "./palette";
import type { PlateMount } from "./licensePlate";

export const CORE_ARCHETYPES: ReadonlySet<BodyType> = new Set([
  "sedan", "hatchback", "suv", "panelvan", "pickup",
]);

export function isCoreArchetype(body: BodyType): boolean {
  return CORE_ARCHETYPES.has(body);
}

export interface XRayPartRuntime {
  id: OpenablePart;
  label: string;
  group: THREE.Group;
  axis: THREE.Vector3;
  maxAngle: number;
  k: number;
  open: boolean;
}

export interface XRayShaderEntry {
  mat: THREE.ShaderMaterial;
  baseOpacity: number;
}

export interface XRayShellResult {
  group: THREE.Group;
  parts: Map<OpenablePart, XRayPartRuntime>;
  panelMeshes: Map<string, THREE.Mesh>;
  shellLineMats: { mat: LineMaterial; baseOpacity: number }[];
  shaderMats: XRayShaderEntry[];
  lineMaterials: LineMaterial[];
  frontPlate: PlateMount;
  rearPlate: PlateMount;
  setBodyColor: (hex: string) => void;
  dispose: () => void;
}

type Vec3Tuple = [number, number, number];

interface ArchetypeSpec {
  cfg: BodyCfg;
  /** En arka ve en ön tampon uç X koordinatları */
  xRear: number;
  xFront: number;
  /** Ön cam altı (kaput arkası), tavan ön/arka, arka cam altı X konumları */
  windshieldBotX: number;
  roofFrontX: number;
  roofRearX: number;
  rearGlassBotX: number;
  /** Burun ucu / kaput yüksekliği / kemer / tavan yüksekliği */
  noseY: number;
  hoodFrontY: number;
  cowlY: number;
  beltRearY: number;
  roofY: number;
  roofCrown: number;
  tailDeckY: number;
  rearBumperTopY: number;
  /** Plan görünüm yumuşatmaları */
  noseTaper: number;
  tailTaper: number;
  tumblehome: number;
  sideFlare: number;
  hasOpenBed?: boolean;
  bedFloorY?: number;
  hasRoofRails?: boolean;
  hasSpoiler?: boolean;
  /** Kapı kesim X konumları (önden arkaya): [ön-kapı-ön, B-sütunu, arka-kapı-arka] */
  doorFrontX: number;
  doorMidX: number;
  doorRearX: number;
  /** Ön/arka tampon kesim X koordinatları */
  frontBumperCutX: number;
  rearBumperCutX: number;
  /** Tekerlek kemeri yarıçapı (lastikten biraz büyük) */
  archPad: number;
}

function getArchetypeSpec(body: BodyType): ArchetypeSpec {
  const cfg = BODY_CONFIGS[body];
  switch (body) {
    case "hatchback":
      return {
        cfg,
        xRear: -1.96,
        xFront: 2.14,
        windshieldBotX: 0.98,
        roofFrontX: 0.42,
        roofRearX: -1.42,
        rearGlassBotX: -1.88,
        noseY: 0.72,
        hoodFrontY: 0.84,
        cowlY: 0.99,
        beltRearY: 1.03,
        roofY: 1.41,
        roofCrown: 0.045,
        tailDeckY: 1.02,
        rearBumperTopY: 0.82,
        noseTaper: 0.8,
        tailTaper: 0.85,
        tumblehome: 0.16,
        sideFlare: 0.04,
        hasSpoiler: true,
        doorFrontX: 0.94,
        doorMidX: -0.02,
        doorRearX: -0.92,
        frontBumperCutX: 1.82,
        rearBumperCutX: -1.66,
        archPad: 0.075,
      };
    case "suv":
      return {
        cfg,
        xRear: -2.14,
        xFront: 2.26,
        windshieldBotX: 1.12,
        roofFrontX: 0.54,
        roofRearX: -1.68,
        rearGlassBotX: -2.06,
        noseY: 0.92,
        hoodFrontY: 1.06,
        cowlY: 1.18,
        beltRearY: 1.21,
        roofY: 1.65,
        roofCrown: 0.04,
        tailDeckY: 1.2,
        rearBumperTopY: 0.94,
        noseTaper: 0.85,
        tailTaper: 0.9,
        tumblehome: 0.14,
        sideFlare: 0.055,
        hasRoofRails: true,
        hasSpoiler: true,
        doorFrontX: 1.06,
        doorMidX: 0.04,
        doorRearX: -0.98,
        frontBumperCutX: 1.9,
        rearBumperCutX: -1.8,
        archPad: 0.095,
      };
    case "panelvan":
      return {
        cfg,
        xRear: -2.46,
        xFront: 2.32,
        windshieldBotX: 1.38,
        roofFrontX: 0.72,
        roofRearX: -2.26,
        rearGlassBotX: -2.42,
        noseY: 0.84,
        hoodFrontY: 1.06,
        cowlY: 1.24,
        beltRearY: 1.26,
        roofY: 1.95,
        roofCrown: 0.035,
        tailDeckY: 1.26,
        rearBumperTopY: 0.86,
        noseTaper: 0.86,
        tailTaper: 0.94,
        tumblehome: 0.11,
        sideFlare: 0.03,
        hasRoofRails: true,
        doorFrontX: 1.22,
        doorMidX: 0.16,
        doorRearX: -0.98,
        frontBumperCutX: 1.98,
        rearBumperCutX: -2.14,
        archPad: 0.085,
      };
    case "pickup":
      return {
        cfg,
        xRear: -2.56,
        xFront: 2.36,
        windshieldBotX: 1.18,
        roofFrontX: 0.62,
        roofRearX: -0.62,
        rearGlassBotX: -0.78,
        noseY: 0.94,
        hoodFrontY: 1.1,
        cowlY: 1.22,
        beltRearY: 1.2,
        roofY: 1.72,
        roofCrown: 0.04,
        tailDeckY: 1.16,
        rearBumperTopY: 0.88,
        noseTaper: 0.86,
        tailTaper: 0.93,
        tumblehome: 0.14,
        sideFlare: 0.06,
        hasOpenBed: true,
        bedFloorY: 0.78,
        hasRoofRails: true,
        doorFrontX: 1.1,
        doorMidX: 0.12,
        doorRearX: -0.76,
        frontBumperCutX: 2.02,
        rearBumperCutX: -2.2,
        archPad: 0.095,
      };
    case "sedan":
    default:
      return {
        cfg,
        xRear: -2.22,
        xFront: 2.22,
        windshieldBotX: 1.04,
        roofFrontX: 0.46,
        roofRearX: -0.52,
        rearGlassBotX: -1.16,
        noseY: 0.72,
        hoodFrontY: 0.86,
        cowlY: 1.0,
        beltRearY: 1.03,
        roofY: 1.42,
        roofCrown: 0.048,
        tailDeckY: 0.99,
        rearBumperTopY: 0.8,
        noseTaper: 0.8,
        tailTaper: 0.84,
        tumblehome: 0.17,
        sideFlare: 0.045,
        doorFrontX: 0.96,
        doorMidX: 0.02,
        doorRearX: -0.9,
        frontBumperCutX: 1.88,
        rearBumperCutX: -1.9,
        archPad: 0.08,
      };
  }
}

function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

function smoothstep(t: number): number {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Plan görünüm genişlik katsayısı — burun ve arka köşeleri akıcı biçimde yuvarlar. */
function planWidthFactor(spec: ArchetypeSpec, x: number): number {
  const frontZone = 0.56;
  const rearZone = 0.48;
  if (x > spec.xFront - frontZone) {
    const t = clamp01((x - (spec.xFront - frontZone)) / frontZone);
    return lerp(1.0, spec.noseTaper, Math.pow(t, 1.8));
  }
  if (x < spec.xRear + rearZone) {
    const t = clamp01(((spec.xRear + rearZone) - x) / rearZone);
    return lerp(1.0, spec.tailTaper, Math.pow(t, 1.9));
  }
  return 1.0;
}

/** Tekerlek kemeri kesintisi (sill alt yüksekliğini yarım daire kemer boyunca kaldırır). */
function wheelArchY(spec: ArchetypeSpec, x: number): number {
  const r = spec.cfg.wheelR + spec.archPad;
  let y = spec.cfg.sillY;
  // Burun ve arka tampon alt uçları hafifçe yukarı kıvrılır
  if (x > spec.xFront - 0.32) {
    y += smoothstep((x - (spec.xFront - 0.32)) / 0.32) * 0.1;
  } else if (x < spec.xRear + 0.34) {
    y += smoothstep(((spec.xRear + 0.34) - x) / 0.34) * 0.12;
  }
  for (const cx of [spec.cfg.frontX, spec.cfg.rearX]) {
    const dx = x - cx;
    if (Math.abs(dx) < r) {
      const arch = spec.cfg.wheelY + Math.sqrt(Math.max(0, r * r - dx * dx)) * 0.98;
      if (arch > y) y = arch;
    }
  }
  return y;
}

/** Çamurluk üstündeki kaslı dış çıkıntı (fender flare). */
function fenderFlareZ(spec: ArchetypeSpec, x: number): number {
  const r = spec.cfg.wheelR + spec.archPad + 0.22;
  let flare = 0;
  for (const cx of [spec.cfg.frontX, spec.cfg.rearX]) {
    const dx = Math.abs(x - cx);
    if (dx < r) {
      const f = Math.cos((dx / r) * (Math.PI / 2));
      flare = Math.max(flare, f * f * spec.sideFlare);
    }
  }
  return flare;
}

/** Gövde omuz / kaput / bagaj hattı yüksekliği. */
function beltYAt(spec: ArchetypeSpec, x: number): number {
  if (x >= spec.windshieldBotX) {
    const t = clamp01((x - spec.windshieldBotX) / Math.max(0.01, spec.xFront - spec.windshieldBotX));
    // Hafif kavisli kaput inişi, en uçta burun yuvarlaması
    const hoodT = clamp01(t / 0.88);
    let y = lerp(spec.cowlY, spec.hoodFrontY, Math.pow(hoodT, 1.35));
    if (t > 0.86) {
      y = lerp(y, spec.noseY, smoothstep((t - 0.86) / 0.14));
    }
    return y;
  }
  if (x >= spec.rearGlassBotX) {
    const t = clamp01((spec.windshieldBotX - x) / Math.max(0.01, spec.windshieldBotX - spec.rearGlassBotX));
    return lerp(spec.cowlY, spec.beltRearY, t);
  }
  // Arka bagaj / kasa bölümü
  if (spec.hasOpenBed) {
    const t = clamp01((spec.rearGlassBotX - x) / Math.max(0.01, spec.rearGlassBotX - spec.xRear));
    return lerp(spec.beltRearY, spec.tailDeckY, smoothstep(t));
  }
  const t = clamp01((spec.rearGlassBotX - x) / Math.max(0.01, spec.rearGlassBotX - spec.xRear));
  let y = lerp(spec.beltRearY, spec.tailDeckY, Math.pow(t, 0.85));
  if (t > 0.82) {
    y = lerp(y, spec.rearBumperTopY, smoothstep((t - 0.82) / 0.18));
  }
  return y;
}

/** Sera / kabin tavan profili yüksekliği (kabin dışında null). */
function roofYAt(spec: ArchetypeSpec, x: number): number | null {
  if (x > spec.windshieldBotX + 0.001 || x < spec.rearGlassBotX - 0.001) return null;
  if (x > spec.roofFrontX) {
    const t = clamp01((spec.windshieldBotX - x) / Math.max(0.01, spec.windshieldBotX - spec.roofFrontX));
    return lerp(spec.cowlY, spec.roofY - 0.03, Math.sin(t * Math.PI * 0.5));
  }
  if (x >= spec.roofRearX) {
    const t = clamp01((spec.roofFrontX - x) / Math.max(0.01, spec.roofFrontX - spec.roofRearX));
    // Hafif sportif tavan kavisi
    const arch = Math.sin(t * Math.PI) * 0.032;
    return spec.roofY + arch;
  }
  const t = clamp01((x - spec.rearGlassBotX) / Math.max(0.01, spec.roofRearX - spec.rearGlassBotX));
  return lerp(beltYAt(spec, spec.rearGlassBotX), spec.roofY - 0.035, Math.sin(t * Math.PI * 0.5));
}

function halfWidthAtBelt(spec: ArchetypeSpec, x: number): number {
  return spec.cfg.bodyHalfW * planWidthFactor(spec, x) + fenderFlareZ(spec, x) * 0.45;
}

function greenhouseHalfWidthAt(spec: ArchetypeSpec, x: number): number {
  const beltW = halfWidthAtBelt(spec, x);
  const ry = roofYAt(spec, x);
  if (ry === null) return beltW;
  const by = beltYAt(spec, x);
  const hFrac = clamp01((ry - by) / Math.max(0.08, spec.roofY - by));
  return beltW - spec.tumblehome * Math.pow(hFrac, 0.92);
}

/** Kaput/bagaj/tavan üst yüzeyinde (x, v ∈ [-1, 1]) nokta üretir. */
function evalDeckPoint(spec: ArchetypeSpec, x: number, v: number, offset = 0): Vec3Tuple {
  const hw = halfWidthAtBelt(spec, x) * 0.94;
  const z = v * hw;
  const baseY = beltYAt(spec, x);
  // Merkezde yumuşak kubbe + hafif kaput çizgisi
  const crown = (1 - v * v) * (x >= spec.windshieldBotX ? 0.036 : 0.022);
  const dome =
    x >= spec.windshieldBotX + 0.08 && x <= spec.xFront - 0.2 && Math.abs(v) < 0.48
      ? Math.cos((v / 0.48) * Math.PI * 0.5) * 0.018
      : 0;
  return [x, baseY + crown + dome + offset, z];
}

/** Yan gövde yüzeyinde (x, u ∈ [0=alt eşik/kemer, 1=kemer omuzu], side = -1 sol / +1 sağ). */
function evalSidePoint(spec: ArchetypeSpec, x: number, u: number, side: -1 | 1, offset = 0): Vec3Tuple {
  const yBot = Math.min(wheelArchY(spec, x), beltYAt(spec, x) - 0.04);
  const yTop = beltYAt(spec, x);
  const y = lerp(yBot, yTop, u);
  const plan = planWidthFactor(spec, x);
  const baseW = spec.cfg.bodyHalfW * plan;
  const flare = fenderFlareZ(spec, x);
  // Altta hafif içeri kıvrım (rocker tuck), ortada dolgun profil, omuzda hafif eğim
  const bulge = Math.sin(u * Math.PI) * 0.048 + flare * (1 - u * 0.55);
  const tuck = (1 - smoothstep(u / 0.25)) * -0.055;
  const shoulder = smoothstep((u - 0.72) / 0.28) * -0.045;
  const z = side * (baseW + bulge + tuck + shoulder + offset);
  return [x, y, z];
}

/** Sera / cam yüzeyi üzerinde (x, u ∈ [0=kemer, 1=tavan kenarı], side = -1 sol / +1 sağ). */
function evalGlassSidePoint(spec: ArchetypeSpec, x: number, u: number, side: -1 | 1, offset = 0): Vec3Tuple {
  const by = beltYAt(spec, x);
  const ry = roofYAt(spec, x) ?? by;
  const y = lerp(by, ry, u);
  const zBelt = halfWidthAtBelt(spec, x) * 0.94;
  const zRoof = greenhouseHalfWidthAt(spec, x);
  const z = side * (lerp(zBelt, zRoof, Math.pow(u, 0.95)) + offset);
  return [x, y, z];
}

/** Tavan yüzeyinde (x, v ∈ [-1, 1]). */
function evalRoofPoint(spec: ArchetypeSpec, x: number, v: number, offset = 0): Vec3Tuple {
  const ry = roofYAt(spec, x) ?? spec.roofY;
  const hw = greenhouseHalfWidthAt(spec, x);
  const z = v * hw;
  const crown = (1 - v * v) * spec.roofCrown;
  return [x, ry + crown + offset, z];
}

/** Arka kapağı dik olan kasalar (hatchback, SUV, panelvan): bagaj güvertesi yok, kapak cam + sac tek parça. */
function hasTailgate(spec: ArchetypeSpec): boolean {
  return !spec.hasOpenBed && spec.rearGlassBotX - spec.xRear < 0.2;
}

/** Dik arka kapak yüzeyi: t ∈ [0 = tampon üstü, 0.4 = cam altı, 1 = tavan arkası], v ∈ [-1, 1]. */
function evalTailgatePoint(spec: ArchetypeSpec, t: number, v: number, offset = 0): Vec3Tuple {
  const split = 0.4;
  let x: number;
  let y: number;
  let hw: number;
  if (t <= split) {
    const k = t / split;
    x = lerp(spec.xRear, spec.rearGlassBotX, k);
    y = lerp(spec.rearBumperTopY + 0.04, spec.beltRearY, k);
    hw = halfWidthAtBelt(spec, x) * 0.9;
  } else {
    const k = (t - split) / (1 - split);
    x = lerp(spec.rearGlassBotX, spec.roofRearX, k);
    y = roofYAt(spec, x) ?? spec.roofY;
    hw = lerp(halfWidthAtBelt(spec, spec.rearGlassBotX), greenhouseHalfWidthAt(spec, spec.roofRearX), k) * 0.9;
  }
  return [x - (1 - v * v) * 0.02 - offset, y + offset * 0.4, v * hw];
}

/**
 * Parametrik (u, v) yaması üretir ve merkezdeki normal yönünü `expectedNormal`
 * ile karşılaştırıp gerekiyorsa sargı yönünü (winding) otomatik düzeltir.
 */
function buildPatchGeometry(
  evalFn: (u: number, v: number) => Vec3Tuple,
  nu: number,
  nv: number,
  expectedNormal: THREE.Vector3,
): THREE.BufferGeometry {
  const positions: number[] = [];
  for (let i = 0; i <= nu; i++) {
    const u = i / nu;
    for (let j = 0; j <= nv; j++) {
      const v = j / nv;
      const p = evalFn(u, v);
      positions.push(p[0], p[1], p[2]);
    }
  }

  // Sargı yönü testi (orta nokta civarında)
  const midI = Math.floor(nu / 2);
  const midJ = Math.floor(nv / 2);
  const p00 = new THREE.Vector3(...evalFn(midI / nu, midJ / nv));
  const p10 = new THREE.Vector3(...evalFn((midI + 1) / nu, midJ / nv));
  const p01 = new THREE.Vector3(...evalFn(midI / nu, (midJ + 1) / nv));
  const n = new THREE.Vector3().subVectors(p10, p00).cross(new THREE.Vector3().subVectors(p01, p00));
  const flip = n.dot(expectedNormal) < 0;

  const indices: number[] = [];
  const rowStride = nv + 1;
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const a = i * rowStride + j;
      const b = (i + 1) * rowStride + j;
      const c = (i + 1) * rowStride + (j + 1);
      const d = i * rowStride + (j + 1);
      if (flip) {
        indices.push(a, d, b, b, d, c);
      } else {
        indices.push(a, b, d, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Kapalı ön/arka tampon kavisli yüzeyi. */
function buildBumperGeometry(spec: ArchetypeSpec, isFront: boolean, offset = 0): THREE.BufferGeometry {
  const xTip = isFront ? spec.xFront : spec.xRear;
  const xSide = isFront ? spec.frontBumperCutX : spec.rearBumperCutX;
  const topY = isFront ? spec.noseY : spec.rearBumperTopY;
  const botY = wheelArchY(spec, xTip) - 0.02;
  const dir = isFront ? 1 : -1;

  return buildPatchGeometry(
    (u, v) => {
      // v: 0..1 sol(-1) -> sağ(+1)
      const s = v * 2 - 1;
      const curve = Math.pow(Math.abs(s), 2.1);
      const xBase = lerp(xTip, xSide, curve * 0.72) + dir * offset;
      // U: 0=alt, 1=üst — hafif öne bombeli tampon profili
      const y = lerp(botY, topY + 0.04, u);
      const bulge = Math.sin(u * Math.PI) * 0.045 * (1 - curve * 0.5) * dir;
      const hw = halfWidthAtBelt(spec, lerp(xTip, xSide, curve * 0.65));
      const z = s * (hw + offset * 0.6);
      return [xBase + bulge, y, z];
    },
    10,
    22,
    new THREE.Vector3(dir, 0, 0),
  );
}

/** Custom GLSL Fresnel X-Ray koyu cam shader materyali. */
function createXRayGlassMaterial(
  bodyColor: THREE.Color,
  opts: { baseAlpha: number; rimAlpha: number; rimPower: number; rimMixGold: number; baseOpacity?: number },
): THREE.ShaderMaterial {
  const rimCol = bodyColor.clone().lerp(new THREE.Color(PALETTE.schema), opts.rimMixGold);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: {
      uBodyColor: { value: bodyColor.clone() },
      uRimColor: { value: rimCol },
      uBaseAlpha: { value: opts.baseAlpha },
      uRimAlpha: { value: opts.rimAlpha },
      uRimPower: { value: opts.rimPower },
      uOpacity: { value: opts.baseOpacity ?? 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      varying float vHeight;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - worldPos.xyz);
        vHeight = worldPos.y;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBodyColor;
      uniform vec3 uRimColor;
      uniform float uBaseAlpha;
      uniform float uRimAlpha;
      uniform float uRimPower;
      uniform float uOpacity;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      varying float vHeight;
      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(vViewDirW);
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, uRimPower);
        float topSheen = smoothstep(0.55, 1.75, vHeight) * 0.12;
        vec3 darkGlass = mix(vec3(0.05, 0.075, 0.12), uBodyColor, 0.45);
        vec3 col = mix(darkGlass, uRimColor, clamp(fresnel * 0.88 + topSheen, 0.0, 1.0));
        float alpha = (uBaseAlpha + fresnel * uRimAlpha + topSheen * 0.25) * uOpacity;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.82));
      }
    `,
  });
}

function sampleCurve(fn: (t: number) => Vec3Tuple, steps: number, out: number[]): void {
  let prev = fn(0);
  for (let i = 1; i <= steps; i++) {
    const next = fn(i / steps);
    out.push(prev[0], prev[1], prev[2], next[0], next[1], next[2]);
    prev = next;
  }
}

function addSeg(a: Vec3Tuple, b: Vec3Tuple, out: number[]): void {
  out.push(a[0], a[1], a[2], b[0], b[1], b[2]);
}

function addPolyline(pts: Vec3Tuple[], out: number[], close = false): void {
  for (let i = 0; i < pts.length - 1; i++) addSeg(pts[i], pts[i + 1], out);
  if (close && pts.length > 2) addSeg(pts[pts.length - 1], pts[0], out);
}

/** Kaporta paneli sınır çizgisi (Lines2 değil hafif LineSegments — hızlı ve net kenar). */
function createPanelEdgeOverlay(geo: THREE.BufferGeometry): THREE.LineSegments {
  const edges = new THREE.EdgesGeometry(geo, 22);
  const mat = new THREE.LineBasicMaterial({
    color: 0x0f172a,
    transparent: true,
    opacity: 0.48,
  });
  const lines = new THREE.LineSegments(edges, mat);
  lines.renderOrder = 2;
  return lines;
}

/**
 * 5 ana arketip için akıcı parametrik X-Ray araç kabuğu, otomatik CAD sarı teknik çizgiler,
 * Fresnel koyu cam shader ve kabuğa birebir oturan 13 kıvrımlı kaporta paneli üretir.
 */
export function buildXRayShell(
  body: BodyType,
  viewportEl: HTMLElement,
  initialColorHex = "#26466d",
): XRayShellResult {
  const spec = getArchetypeSpec(body);
  const group = new THREE.Group();
  const shellLineMats: { mat: LineMaterial; baseOpacity: number }[] = [];
  const lineMaterials: LineMaterial[] = [];
  const shaderMats: XRayShaderEntry[] = [];
  const parts = new Map<OpenablePart, XRayPartRuntime>();
  const panelMeshes = new Map<string, THREE.Mesh>();
  const disposables: { dispose: () => void }[] = [];

  const bodyColor = new THREE.Color(initialColorHex);
  const bodyShellMat = createXRayGlassMaterial(bodyColor, {
    baseAlpha: 0.16,
    rimAlpha: 0.66,
    rimPower: 2.05,
    rimMixGold: 0.38,
    baseOpacity: 1.0,
  });
  const glassCanopyMat = createXRayGlassMaterial(new THREE.Color("#1e293b"), {
    baseAlpha: 0.28,
    rimAlpha: 0.42,
    rimPower: 2.4,
    rimMixGold: 0.22,
    baseOpacity: 1.0,
  });
  shaderMats.push({ mat: bodyShellMat, baseOpacity: 1.0 });
  shaderMats.push({ mat: glassCanopyMat, baseOpacity: 1.0 });
  disposables.push(bodyShellMat, glassCanopyMat);

  const makeLine = (
    positions: number[],
    color: number,
    widthPx: number,
    opacity: number,
  ): { obj: LineSegments2; mat: LineMaterial } => {
    const geo = new LineSegmentsGeometry();
    geo.setPositions(positions.length > 0 ? positions : [0, 0, 0, 0, 0, 0]);
    const mat = new LineMaterial({
      color,
      linewidth: widthPx,
      transparent: true,
      opacity,
    });
    mat.resolution.set(viewportEl.clientWidth || 1, viewportEl.clientHeight || 1);
    const obj = new LineSegments2(geo, mat);
    obj.computeLineDistances();
    obj.visible = positions.length > 0;
    lineMaterials.push(mat);
    disposables.push(geo, mat);
    return { obj, mat };
  };

  const addShellMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = group): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 1;
    parent.add(m);
    disposables.push(geo);
    return m;
  };

  // ==================== 1. AKICI X-RAY DIŞ KABUK ====================

  // Sol (-Z) ve Sağ (+Z) yan gövde panelleri (burun-arka arası tek parça akıcı yüzey)
  for (const side of [-1, 1] as const) {
    const sideGeo = buildPatchGeometry(
      (u, v) => evalSidePoint(spec, lerp(spec.xRear, spec.xFront, u), v, side),
      56,
      14,
      new THREE.Vector3(0, 0, side),
    );
    addShellMesh(sideGeo, bodyShellMat);
  }

  // Ön ve arka kavisli tampon kabukları
  addShellMesh(buildBumperGeometry(spec, true), bodyShellMat);
  addShellMesh(buildBumperGeometry(spec, false), bodyShellMat);

  // Sabit üst arka omuzlar (pick-up kasa tabanı/duvarları veya hatchback/suv tavanı)
  const fixedRearDeckGeo = buildPatchGeometry(
    (u, v) => evalDeckPoint(spec, lerp(spec.xRear, spec.rearGlassBotX, u), v * 2 - 1),
    14,
    18,
    new THREE.Vector3(0, 1, 0),
  );
  if (!spec.hasOpenBed) {
    addShellMesh(fixedRearDeckGeo, bodyShellMat);
  } else {
    // Pick-up açık kasa tabanı ve ön duvarı
    const floorY = spec.bedFloorY ?? 0.78;
    const bedLen = spec.rearGlassBotX - spec.xRear - 0.08;
    const bedW = spec.cfg.bodyHalfW * 1.72;
    const bedFloorGeo = new THREE.BoxGeometry(bedLen, 0.05, bedW);
    const bedMesh = addShellMesh(bedFloorGeo, bodyShellMat);
    bedMesh.position.set((spec.xRear + spec.rearGlassBotX) / 2, floorY, 0);
    const frontWallGeo = new THREE.BoxGeometry(0.05, spec.beltRearY - floorY, bedW);
    const wallMesh = addShellMesh(frontWallGeo, bodyShellMat);
    wallMesh.position.set(spec.rearGlassBotX - 0.04, (spec.beltRearY + floorY) / 2, 0);
    fixedRearDeckGeo.dispose();
  }

  // Sabit tavan X-Ray camı
  const roofGeo = buildPatchGeometry(
    (u, v) => evalRoofPoint(spec, lerp(spec.roofRearX, spec.roofFrontX, u), v * 2 - 1),
    18,
    18,
    new THREE.Vector3(0, 1, 0),
  );
  addShellMesh(roofGeo, bodyShellMat);

  // Ön cam (raked windshield)
  const wsGeo = buildPatchGeometry(
    (u, v) => {
      const s = v * 2 - 1;
      const x = lerp(spec.roofFrontX, spec.windshieldBotX, u);
      const y = roofYAt(spec, x) ?? spec.roofY;
      const hw = lerp(greenhouseHalfWidthAt(spec, spec.roofFrontX), halfWidthAtBelt(spec, spec.windshieldBotX) * 0.94, u);
      const crown = (1 - s * s) * 0.036;
      return [x + (1 - s * s) * 0.025, y + crown, s * hw];
    },
    12,
    18,
    new THREE.Vector3(0.6, 0.8, 0),
  );
  addShellMesh(wsGeo, glassCanopyMat);

  // Arka cam (rear backlight)
  const rgGeo = buildPatchGeometry(
    (u, v) => {
      const s = v * 2 - 1;
      const x = lerp(spec.rearGlassBotX, spec.roofRearX, u);
      const y = roofYAt(spec, x) ?? spec.roofY;
      const hw = lerp(halfWidthAtBelt(spec, spec.rearGlassBotX) * 0.92, greenhouseHalfWidthAt(spec, spec.roofRearX), u);
      const crown = (1 - s * s) * 0.028;
      return [x - (1 - s * s) * 0.015, y + crown, s * hw];
    },
    12,
    18,
    new THREE.Vector3(-0.6, 0.8, 0),
  );
  addShellMesh(rgGeo, glassCanopyMat);

  // Yan camlar (sera yan yüzeyi)
  for (const side of [-1, 1] as const) {
    const sgGeo = buildPatchGeometry(
      (u, v) => evalGlassSidePoint(spec, lerp(spec.rearGlassBotX, spec.windshieldBotX, u), v, side),
      28,
      8,
      new THREE.Vector3(0, 0.3, side),
    );
    addShellMesh(sgGeo, glassCanopyMat);
  }

  // ==================== 2. AÇILIR PARÇALAR (MENTEŞELİ) ====================

  const makePartGroup = (
    id: OpenablePart,
    label: string,
    pivot: Vec3Tuple,
    axis: Vec3Tuple,
    maxAngle: number,
  ): XRayPartRuntime => {
    const pg = new THREE.Group();
    pg.position.set(pivot[0], pivot[1], pivot[2]);
    group.add(pg);
    const rt: XRayPartRuntime = {
      id,
      label,
      group: pg,
      axis: new THREE.Vector3(...axis).normalize(),
      maxAngle,
      k: 0,
      open: false,
    };
    parts.set(id, rt);
    return rt;
  };

  // Kaput (pivot ön cam tabanı cowl)
  const hoodPivot: Vec3Tuple = [spec.windshieldBotX, spec.cowlY, 0];
  const hoodRt = makePartGroup("hood", "Kaput", hoodPivot, [0, 0, 1], 0.82);
  const hoodPatchGeo = buildPatchGeometry(
    (u, v) => {
      const p = evalDeckPoint(spec, lerp(spec.windshieldBotX, spec.xFront - 0.14, u), (v * 2 - 1) * 0.88, 0.008);
      return [p[0] - hoodPivot[0], p[1] - hoodPivot[1], p[2] - hoodPivot[2]];
    },
    16,
    18,
    new THREE.Vector3(0, 1, 0),
  );
  addShellMesh(hoodPatchGeo, bodyShellMat, hoodRt.group);

  // Bagaj / arka kapak (pivot arka üst kenar)
  const tailgate = hasTailgate(spec);
  const trunkPivot: Vec3Tuple = spec.hasOpenBed
    ? [spec.xRear + 0.04, spec.bedFloorY ?? 0.78, 0]
    : tailgate
      ? [spec.roofRearX, roofYAt(spec, spec.roofRearX - 0.001) ?? spec.roofY, 0]
      : [spec.rearGlassBotX, beltYAt(spec, spec.rearGlassBotX), 0];
  const toTrunk = (p: Vec3Tuple): Vec3Tuple => [p[0] - trunkPivot[0], p[1] - trunkPivot[1], p[2] - trunkPivot[2]];
  /** Bagaj/arka kapak yüzeyi, menteşe grubunun uzayında. */
  const buildTrunkPatch = (inset: number, offset: number): THREE.BufferGeometry =>
    tailgate
      ? buildPatchGeometry(
        (u, v) => toTrunk(evalTailgatePoint(spec, u, v * 2 - 1, offset)),
        20,
        16,
        new THREE.Vector3(-1, 0.2, 0),
      )
      : buildPatchGeometry(
        (u, v) => toTrunk(evalDeckPoint(spec, lerp(spec.xRear + inset, spec.rearGlassBotX, u), (v * 2 - 1) * 0.86, offset)),
        12,
        16,
        new THREE.Vector3(0, 1, 0),
      );
  const trunkRt = makePartGroup(
    "trunk",
    spec.hasOpenBed ? "Kasa Kapağı" : "Bagaj",
    trunkPivot,
    [0, 0, 1],
    spec.hasOpenBed ? 1.15 : tailgate ? -1.25 : -0.68,
  );
  if (!spec.hasOpenBed) {
    addShellMesh(buildTrunkPatch(0.06, 0.008), bodyShellMat, trunkRt.group);
    const trunkLines: number[] = [];
    if (tailgate) {
      for (const sv of [-1, 1]) sampleCurve((t) => toTrunk(evalTailgatePoint(spec, t, sv, 0.011)), 20, trunkLines);
      for (const tt of [0, 0.4, 1]) {
        sampleCurve((t) => toTrunk(evalTailgatePoint(spec, tt, t * 2 - 1, 0.011)), 12, trunkLines);
      }
    } else {
      for (const sv of [-0.86, 0.86]) {
        sampleCurve((t) => toTrunk(evalDeckPoint(spec, lerp(spec.xRear + 0.06, spec.rearGlassBotX, t), sv, 0.011)), 10, trunkLines);
      }
      sampleCurve((t) => toTrunk(evalDeckPoint(spec, spec.xRear + 0.06, lerp(-0.86, 0.86, t), 0.011)), 12, trunkLines);
    }
    const ct = makeLine(trunkLines, PALETTE.schema, 1.4, 0.82);
    shellLineMats.push({ mat: ct.mat, baseOpacity: 0.82 });
    trunkRt.group.add(ct.obj);
  } else {
    const bedW = spec.cfg.bodyHalfW * 1.72;
    const h = spec.tailDeckY - (spec.bedFloorY ?? 0.78);
    const tgGeo = new THREE.BoxGeometry(0.05, h, bedW);
    tgGeo.translate(0.02, h / 2, 0);
    addShellMesh(tgGeo, bodyShellMat, trunkRt.group);
    const tgLines: number[] = [];
    addPolyline(
      [[0.02, 0, -bedW / 2], [0.02, h, -bedW / 2], [0.02, h, bedW / 2], [0.02, 0, bedW / 2]],
      tgLines,
      true,
    );
    const ctg = makeLine(tgLines, PALETTE.schema, 1.5, 0.85);
    shellLineMats.push({ mat: ctg.mat, baseOpacity: 0.85 });
    trunkRt.group.add(ctg.obj);
  }

  // 4 Kapı (pivot ön kenarda; sol = -Z, sağ = +Z)
  const buildDoorRuntime = (
    id: OpenablePart,
    label: string,
    xHinge: number,
    xEnd: number,
    side: -1 | 1,
  ): XRayPartRuntime => {
    const yBase = spec.cfg.sillY + 0.04;
    const zHinge = side * halfWidthAtBelt(spec, xHinge);
    const pivot: Vec3Tuple = [xHinge, yBase, zHinge];
    const maxAngle = side === 1 ? 1.02 : -1.02;
    const rt = makePartGroup(id, label, pivot, [0, 1, 0], maxAngle);

    // Mekanik modda Kapaklar menüsünden açılınca kapı çerçevesi de görünür şekilde açılsın
    const toLocal = (p: Vec3Tuple): Vec3Tuple => [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]];
    const doorPatchGeo = buildPatchGeometry(
      (u, v) => toLocal(evalSidePoint(spec, lerp(xEnd, xHinge, u), v, side, 0.01)),
      10,
      8,
      new THREE.Vector3(0, 0, side),
    );
    addShellMesh(doorPatchGeo, bodyShellMat, rt.group);

    const doorLines: number[] = [];
    sampleCurve((t) => toLocal(evalSidePoint(spec, lerp(xEnd, xHinge, t), 1, side, 0.013)), 8, doorLines);
    sampleCurve((t) => toLocal(evalSidePoint(spec, lerp(xEnd, xHinge, t), 0.04, side, 0.013)), 8, doorLines);
    sampleCurve((t) => toLocal(evalSidePoint(spec, xEnd, t, side, 0.013)), 6, doorLines);
    sampleCurve((t) => toLocal(evalSidePoint(spec, xHinge, t, side, 0.013)), 6, doorLines);
    const cd = makeLine(doorLines, PALETTE.schema, 1.35, 0.72);
    shellLineMats.push({ mat: cd.mat, baseOpacity: 0.72 });
    rt.group.add(cd.obj);
    return rt;
  };

  const doorFLRt = buildDoorRuntime("doorFL", "Sol Ön Kapı", spec.doorFrontX, spec.doorMidX, -1);
  const doorFRRt = buildDoorRuntime("doorFR", "Sağ Ön Kapı", spec.doorFrontX, spec.doorMidX, 1);
  const doorRLRt = buildDoorRuntime("doorRL", "Sol Arka Kapı", spec.doorMidX, spec.doorRearX, -1);
  const doorRRRt = buildDoorRuntime("doorRR", "Sağ Arka Kapı", spec.doorMidX, spec.doorRearX, 1);

  // ==================== 3. JİLET GİBİ CAD SARI ÇİZGİLER ====================

  const cls1: number[] = [];
  const cls2: number[] = [];
  const cls3: number[] = [];

  // Ana yan silüet ve omuz çizgileri
  for (const side of [-1, 1] as const) {
    // Alt etek + tekerlek kemerleri (dış kenar)
    sampleCurve((t) => evalSidePoint(spec, lerp(spec.xRear, spec.xFront, t), 0, side, 0.004), 68, cls1);
    // Kemer / omuz karakter çizgisi
    sampleCurve((t) => evalSidePoint(spec, lerp(spec.xRear, spec.xFront, t), 1, side, 0.005), 56, cls1);
    // Yan orta kıvrım (swage line)
    sampleCurve((t) => evalSidePoint(spec, lerp(spec.xRear + 0.14, spec.xFront - 0.14, t), 0.62, side, 0.004), 40, cls3);
    // Tavan kenar kavisi (ön cam tabanı -> tavan -> arka cam tabanı)
    sampleCurve((t) => evalGlassSidePoint(spec, lerp(spec.rearGlassBotX, spec.windshieldBotX, t), 1, side, 0.005), 36, cls1);

    // Ön ve arka çamurluk kemer çerçevesi (çift çizgi derinliği)
    for (const cx of [spec.cfg.frontX, spec.cfg.rearX]) {
      const r = spec.cfg.wheelR + spec.archPad;
      sampleCurve((t) => {
        const a = Math.PI * (1 - t);
        const ax = cx + r * Math.cos(a);
        const ay = spec.cfg.wheelY + r * Math.sin(a) * 0.98;
        const az = side * (spec.cfg.bodyHalfW * planWidthFactor(spec, ax) + fenderFlareZ(spec, ax) + 0.008);
        return [ax, ay, az];
      }, 22, cls1);
    }

    // Kapı aralık çizgileri (curved shut-lines)
    for (const dx of [spec.doorFrontX, spec.doorMidX, spec.doorRearX]) {
      sampleCurve((t) => evalSidePoint(spec, dx, t, side, 0.007), 8, cls2);
      if (dx >= spec.rearGlassBotX && dx <= spec.windshieldBotX) {
        sampleCurve((t) => evalGlassSidePoint(spec, dx, t, side, 0.007), 6, cls2);
      }
    }

    // A ve C sütunları + yan cam çerçevesi
    sampleCurve((t) => evalGlassSidePoint(spec, lerp(spec.windshieldBotX, spec.roofFrontX, t), t, side, 0.006), 10, cls2);
    sampleCurve((t) => evalGlassSidePoint(spec, lerp(spec.rearGlassBotX, spec.roofRearX, t), t, side, 0.006), 10, cls2);

    // Kapı kolları (ön ve arka)
    for (const hx of [spec.doorMidX + 0.14, spec.doorRearX + 0.18]) {
      const hy = beltYAt(spec, hx) - 0.11;
      const hz = side * (halfWidthAtBelt(spec, hx) + 0.02);
      addSeg([hx, hy, hz], [hx + 0.15, hy, hz], cls2);
    }

    // Yan aynalar (akıcı küçük kapsül konturu)
    const mx = spec.doorFrontX - 0.06;
    const my = beltYAt(spec, mx) + 0.06;
    const mz0 = side * halfWidthAtBelt(spec, mx);
    const mz1 = side * (halfWidthAtBelt(spec, mx) + 0.19);
    addPolyline(
      [
        [mx, my - 0.03, mz0],
        [mx - 0.04, my - 0.01, mz1],
        [mx - 0.11, my + 0.03, mz1 * 0.99],
        [mx - 0.08, my + 0.06, mz0],
      ],
      cls2,
      true,
    );

    // SUV / Panelvan / Pick-up tavan rayları
    if (spec.hasRoofRails) {
      const rz = side * greenhouseHalfWidthAt(spec, spec.roofFrontX) * 0.84;
      sampleCurve((t) => {
        const rx = lerp(spec.roofRearX + 0.12, spec.roofFrontX - 0.12, t);
        const ry = (roofYAt(spec, rx) ?? spec.roofY) + spec.roofCrown * 0.45 + 0.032;
        return [rx, ry, rz];
      }, 14, cls2);
    }
  }

  // Merkez omurga çizgisi (burun -> tavan -> arka)
  sampleCurve((t) => evalRoofPoint(spec, lerp(spec.roofRearX, spec.roofFrontX, t), 0, 0.005), 18, cls1);
  sampleCurve((t) => {
    const x = lerp(spec.roofFrontX, spec.windshieldBotX, t);
    const y = (roofYAt(spec, x) ?? spec.roofY) + 0.042;
    return [x + 0.025, y, 0];
  }, 12, cls2);
  sampleCurve((t) => {
    const x = lerp(spec.rearGlassBotX, spec.roofRearX, t);
    const y = (roofYAt(spec, x) ?? spec.roofY) + 0.032;
    return [x - 0.015, y, 0];
  }, 12, cls2);

  // Ön ve arka cam yatay çerçeveleri
  for (const xEdge of [spec.windshieldBotX, spec.roofFrontX, spec.roofRearX, spec.rearGlassBotX]) {
    const isTop = xEdge === spec.roofFrontX || xEdge === spec.roofRearX;
    const hw = isTop ? greenhouseHalfWidthAt(spec, xEdge) : halfWidthAtBelt(spec, xEdge) * 0.94;
    const y = roofYAt(spec, xEdge) ?? beltYAt(spec, xEdge);
    const crown = isTop ? spec.roofCrown : 0.032;
    sampleCurve((t) => {
      const s = t * 2 - 1;
      return [xEdge + (1 - s * s) * (isTop ? 0.01 : 0.02), y + (1 - s * s) * crown, s * hw];
    }, 16, cls1);
  }

  // Tavan enine CAD kaburgaları (ince blueprint dokusu)
  for (let i = 1; i <= 4; i++) {
    const rx = lerp(spec.roofRearX, spec.roofFrontX, i / 5);
    sampleCurve((t) => evalRoofPoint(spec, rx, t * 2 - 1, 0.003), 14, cls3);
  }

  // Kaput çizgileri (kaput grubuna eklenir -> kaput açılınca birlikte kalkar)
  const hoodLines: number[] = [];
  const toHood = (p: Vec3Tuple): Vec3Tuple => [p[0] - hoodPivot[0], p[1] - hoodPivot[1], p[2] - hoodPivot[2]];
  for (const sv of [-0.88, 0.88]) {
    sampleCurve((t) => toHood(evalDeckPoint(spec, lerp(spec.windshieldBotX, spec.xFront - 0.14, t), sv, 0.011)), 16, hoodLines);
  }
  sampleCurve((t) => toHood(evalDeckPoint(spec, spec.xFront - 0.14, lerp(-0.88, 0.88, t), 0.011)), 16, hoodLines);
  sampleCurve((t) => toHood(evalDeckPoint(spec, spec.windshieldBotX, lerp(-0.88, 0.88, t), 0.011)), 14, hoodLines);
  for (const sv of [-0.32, 0, 0.32]) {
    sampleCurve((t) => toHood(evalDeckPoint(spec, lerp(spec.windshieldBotX + 0.05, spec.xFront - 0.18, t), sv, 0.011)), 12, hoodLines);
  }

  // Ön panjur + keskin LED farlar + alt hava girişi
  const gx = spec.xFront + 0.016;
  const gBot = spec.cfg.sillY + 0.16;
  const gTop = spec.noseY - 0.06;
  const gHW = spec.cfg.bodyHalfW * spec.noseTaper * 0.44;
  addPolyline(
    [[gx, gBot, -gHW], [gx, gBot, gHW], [gx, gTop, gHW * 0.92], [gx, gTop, -gHW * 0.92]],
    cls1,
    true,
  );
  for (let i = 1; i <= 3; i++) {
    const gy = lerp(gBot, gTop, i / 4);
    addSeg([gx, gy, -gHW * 0.94], [gx, gy, gHW * 0.94], cls3);
  }
  for (const side of [-1, 1] as const) {
    const hz0 = side * (gHW + 0.05);
    const hz1 = side * (spec.cfg.bodyHalfW * spec.noseTaper * 0.96);
    const hy0 = gTop - 0.02;
    const hy1 = spec.hoodFrontY - 0.06;
    addPolyline(
      [
        [gx - 0.01, hy0, hz0],
        [gx - 0.08, hy0 + 0.03, hz1],
        [gx - 0.14, hy1 + 0.02, hz1 * 0.98],
        [gx - 0.01, hy1 - 0.02, hz0 * 1.02],
      ],
      cls1,
      true,
    );
    // DRL ışık imzası
    addSeg([gx, hy0 + 0.02, hz0 * 1.03], [gx - 0.075, hy0 + 0.045, hz1 * 0.96], cls1);
  }

  // Arka stop barı + tampon alt çizgisi
  const rx = spec.xRear - 0.015;
  const ry0 = spec.rearBumperTopY + 0.02;
  const ry1 = spec.tailDeckY - 0.04;
  const rHW = spec.cfg.bodyHalfW * spec.tailTaper * 0.9;
  addPolyline(
    [[rx, ry0, -rHW], [rx, ry0, rHW], [rx, ry1, rHW * 0.94], [rx, ry1, -rHW * 0.94]],
    cls1,
    true,
  );
  addSeg([rx, (ry0 + ry1) / 2, -rHW * 0.95], [rx, (ry0 + ry1) / 2, rHW * 0.95], cls2);

  // Pick-up kasa üst ray çizgileri
  if (spec.hasOpenBed) {
    for (const side of [-1, 1] as const) {
      sampleCurve((t) => evalDeckPoint(spec, lerp(spec.xRear, spec.rearGlassBotX, t), side * 0.88, 0.008), 16, cls1);
    }
  }

  // Spoiler (hatchback / suv)
  if (spec.hasSpoiler) {
    const sx = spec.roofRearX - 0.09;
    const sy = (roofYAt(spec, spec.roofRearX) ?? spec.roofY) + 0.01;
    const shw = greenhouseHalfWidthAt(spec, spec.roofRearX) * 0.92;
    addPolyline([[spec.roofRearX, sy, -shw], [sx, sy + 0.02, -shw], [sx, sy + 0.02, shw], [spec.roofRearX, sy, shw]], cls1, true);
  }

  // CAD çizgilerini sahneye ekle
  const c1 = makeLine(cls1, PALETTE.schema, 2.0, 0.94);
  const c2 = makeLine(cls2, PALETTE.schema, 1.3, 0.56);
  const c3 = makeLine(cls3, PALETTE.schema, 0.9, 0.24);
  const ch = makeLine(hoodLines, PALETTE.schema, 1.6, 0.88);
  shellLineMats.push(
    { mat: c1.mat, baseOpacity: 0.94 },
    { mat: c2.mat, baseOpacity: 0.56 },
    { mat: c3.mat, baseOpacity: 0.24 },
    { mat: ch.mat, baseOpacity: 0.88 },
  );
  group.add(c1.obj, c2.obj, c3.obj);
  hoodRt.group.add(ch.obj);

  // ==================== 4. 13 KIVRIMLI KAPORTA PANELİ ====================

  const makePanel = (
    panelId: string,
    geo: THREE.BufferGeometry,
    parent: THREE.Object3D = group,
  ): void => {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      // Mat: parlak yüzey ışığı yansıtınca durum rengi (kırmızı/bej) seçilmez oluyor
      metalness: 0.1,
      roughness: 0.78,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.panelId = panelId;
    mesh.renderOrder = 2;
    mesh.add(createPanelEdgeOverlay(geo));
    parent.add(mesh);
    panelMeshes.set(panelId, mesh);
    disposables.push(geo, mat);
  };

  // Ön ve arka tampon
  makePanel("on-tampon", buildBumperGeometry(spec, true, 0.014));
  makePanel("arka-tampon", buildBumperGeometry(spec, false, 0.014));

  // Kaput (hood menteşe grubuna bağlı!)
  const kaputGeo = buildPatchGeometry(
    (u, v) => {
      const p = evalDeckPoint(spec, lerp(spec.windshieldBotX, spec.xFront - 0.14, u), (v * 2 - 1) * 0.86, 0.016);
      return [p[0] - hoodPivot[0], p[1] - hoodPivot[1], p[2] - hoodPivot[2]];
    },
    14,
    16,
    new THREE.Vector3(0, 1, 0),
  );
  makePanel("kaput", kaputGeo, hoodRt.group);

  // Tavan
  const tavanGeo = buildPatchGeometry(
    (u, v) => evalRoofPoint(spec, lerp(spec.roofRearX, spec.roofFrontX, u), (v * 2 - 1) * 0.94, 0.015),
    14,
    16,
    new THREE.Vector3(0, 1, 0),
  );
  makePanel("tavan", tavanGeo);

  // Bagaj / Kasa kapağı (trunk menteşe grubuna bağlı!)
  if (spec.hasOpenBed) {
    const bedW = spec.cfg.bodyHalfW * 1.72;
    const h = spec.tailDeckY - (spec.bedFloorY ?? 0.78);
    const tailGeo = new THREE.BoxGeometry(0.06, h, bedW);
    tailGeo.translate(0.02, h / 2, 0);
    makePanel("bagaj", tailGeo, trunkRt.group);
  } else {
    makePanel("bagaj", buildTrunkPatch(0.08, 0.016), trunkRt.group);
  }

  // Yardımcı: yan panel (çamurluk / kapı) kıvrımlı yaması
  const makeSidePanel = (
    panelId: string,
    x0: number,
    x1: number,
    side: -1 | 1,
    rt?: XRayPartRuntime,
  ): void => {
    const px = rt ? rt.group.position.x : 0;
    const py = rt ? rt.group.position.y : 0;
    const pz = rt ? rt.group.position.z : 0;
    const geo = buildPatchGeometry(
      (u, v) => {
        const p = evalSidePoint(spec, lerp(x0, x1, u), v, side, 0.018);
        return [p[0] - px, p[1] - py, p[2] - pz];
      },
      14,
      10,
      new THREE.Vector3(0, 0, side),
    );
    makePanel(panelId, geo, rt ? rt.group : group);
  };

  // Sol (-Z) ve Sağ (+Z) ön çamurluklar
  makeSidePanel("sol-on-camurluk", spec.doorFrontX, spec.frontBumperCutX, -1);
  makeSidePanel("sag-on-camurluk", spec.doorFrontX, spec.frontBumperCutX, 1);

  // Sol (-Z) ve Sağ (+Z) ön kapılar
  makeSidePanel("sol-on-kapi", spec.doorMidX, spec.doorFrontX, -1, doorFLRt);
  makeSidePanel("sag-on-kapi", spec.doorMidX, spec.doorFrontX, 1, doorFRRt);

  // Sol (-Z) ve Sağ (+Z) arka kapılar
  makeSidePanel("sol-arka-kapi", spec.doorRearX, spec.doorMidX, -1, doorRLRt);
  makeSidePanel("sag-arka-kapi", spec.doorRearX, spec.doorMidX, 1, doorRRRt);

  // Sol (-Z) ve Sağ (+Z) arka çamurluklar
  makeSidePanel("sol-arka-camurluk", spec.rearBumperCutX, spec.doorRearX, -1);
  makeSidePanel("sag-arka-camurluk", spec.rearBumperCutX, spec.doorRearX, 1);

  // ==================== 5. PLAKA MONTAJ NOKTALARI ====================

  const plateFrontY = spec.cfg.sillY + 0.24;
  const plateRearY = spec.cfg.sillY + 0.26;
  const frontPlate: PlateMount = {
    position: new THREE.Vector3(spec.xFront + 0.048, plateFrontY, 0),
    tiltZ: -0.04,
  };
  const rearPlate: PlateMount = {
    position: new THREE.Vector3(spec.xRear - 0.048, plateRearY, 0),
    tiltZ: 0.04,
  };

  const setBodyColor = (hex: string): void => {
    const col = new THREE.Color(hex);
    bodyShellMat.uniforms.uBodyColor.value.copy(col);
    bodyShellMat.uniforms.uRimColor.value.copy(col).lerp(new THREE.Color(PALETTE.schema), 0.36);
  };

  const dispose = (): void => {
    for (const d of disposables) d.dispose();
    for (const mesh of panelMeshes.values()) {
      mesh.traverse((c) => {
        if (c instanceof THREE.LineSegments) {
          c.geometry.dispose();
          (c.material as THREE.Material).dispose();
        }
      });
    }
  };

  return {
    group,
    parts,
    panelMeshes,
    shellLineMats,
    shaderMats,
    lineMaterials,
    frontPlate,
    rearPlate,
    setBodyColor,
    dispose,
  };
}
