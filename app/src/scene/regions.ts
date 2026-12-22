import * as THREE from "three";
import type { BodyCfg, RegionId } from "./carWireframe";
import { PALETTE } from "./palette";

/** Bölge durumu: kapalı / işlem yapıldı (dolu koyu sarı) / öneri (amber, kesikli, nabız) */
export type RegionMode = "off" | "done" | "suggest";

export interface RegionDef {
  id: RegionId;
  anchor: THREE.Vector3;
  /** Ekran üzeri akıllı pinlerin takip ettiği 3B nokta */
  pinAnchor: THREE.Vector3;
  /** Yerinde X-Ray odaklanmada kameranın yaklaşacağı hedef yarıçap */
  focusRadius: number;
  glowScale: number;
  hits: { center: THREE.Vector3; radius: number }[];
  /** Zaman çizelgesinden bölgeye uçuş için kamera açısı */
  view: { azimuth: number; polar: number };
}

/** Motor aks ortasının gerisindeyse (otobüs) motor bölmesi arkadadır. */
export function isRearEngine(cfg: BodyCfg): boolean {
  return cfg.engine.x0 + cfg.engine.x1 < cfg.frontX + cfg.rearX;
}

/** Kasa konfigürasyonundan bölge tanımlarını türetir. */
export function getRegionDefs(cfg: BodyCfg): RegionDef[] {
  // Motor bölmesindeki bölgelere bakış, arkadan motorluda önden arkaya aynalanır
  const bay = isRearEngine(cfg) ? -1 : 1;
  const e = cfg.engine;
  const emx = (e.x0 + e.x1) / 2;
  const wR = cfg.wheelR;
  const noseX = cfg.profile[cfg.profile.length - 1][0];
  const radX = Math.min(noseX - 0.1, e.x1 + 0.24);

  return [
    {
      id: "motor",
      anchor: new THREE.Vector3(emx + 0.05, e.y1 - 0.12, 0),
      pinAnchor: new THREE.Vector3(emx + 0.06, e.y1 + 0.06, 0),
      focusRadius: 4.8,
      glowScale: 1.9,
      hits: [
        { center: new THREE.Vector3(emx, (e.y0 + e.y1) / 2, 0), radius: 0.36 },
        // soğutma suyu deposu
        { center: new THREE.Vector3(e.x1 + 0.1, e.y0 + 0.2, e.halfZ + 0.2), radius: 0.2 },
      ],
      view: { azimuth: 0.85 * bay, polar: 1.12 },
    },
    {
      id: "fren",
      anchor: new THREE.Vector3((cfg.frontX + cfg.rearX) / 2, cfg.wheelY, 0),
      pinAnchor: new THREE.Vector3(cfg.frontX, cfg.wheelY + 0.06, cfg.bodyHalfW * 0.92),
      focusRadius: 4.8,
      glowScale: 1.6,
      hits: [
        { center: new THREE.Vector3(cfg.frontX, cfg.wheelY, cfg.bodyHalfW), radius: wR + 0.12 },
        { center: new THREE.Vector3(cfg.frontX, cfg.wheelY, -cfg.bodyHalfW), radius: wR + 0.12 },
        // fren hidroliği deposu
        { center: new THREE.Vector3(e.x0 - 0.1, e.y1 - 0.02, 0.24), radius: 0.18 },
      ],
      view: { azimuth: 0.5, polar: 1.35 },
    },
    {
      id: "amortisor",
      anchor: new THREE.Vector3((cfg.frontX + cfg.rearX) / 2, cfg.wheelY + 0.28, 0),
      pinAnchor: new THREE.Vector3(cfg.rearX, cfg.wheelY + 0.34, cfg.bodyHalfW * 0.78),
      focusRadius: 5.0,
      glowScale: 1.6,
      hits: [
        { center: new THREE.Vector3(cfg.rearX, cfg.wheelY + 0.2, 0.55), radius: 0.42 },
        { center: new THREE.Vector3(cfg.rearX, cfg.wheelY + 0.2, -0.55), radius: 0.42 },
        // ön kule takozları (strut kuleleri)
        { center: new THREE.Vector3(cfg.frontX - 0.05, e.y1 + 0.04, cfg.bodyHalfW - 0.18), radius: 0.24 },
        { center: new THREE.Vector3(cfg.frontX - 0.05, e.y1 + 0.04, -(cfg.bodyHalfW - 0.18)), radius: 0.24 },
      ],
      view: { azimuth: -0.6, polar: 1.25 },
    },
    {
      id: "lastik",
      anchor: new THREE.Vector3((cfg.frontX + cfg.rearX) / 2, cfg.wheelY, 0),
      pinAnchor: new THREE.Vector3(cfg.rearX, cfg.wheelY - 0.04, -(cfg.bodyHalfW + 0.05)),
      focusRadius: 5.2,
      glowScale: 1.5,
      hits: [
        { center: new THREE.Vector3(cfg.frontX, cfg.wheelY, cfg.bodyHalfW + wR * 0.6), radius: wR * 0.8 },
        { center: new THREE.Vector3(cfg.frontX, cfg.wheelY, -(cfg.bodyHalfW + wR * 0.6)), radius: wR * 0.8 },
        { center: new THREE.Vector3(cfg.rearX, cfg.wheelY, cfg.bodyHalfW), radius: wR + 0.12 },
        { center: new THREE.Vector3(cfg.rearX, cfg.wheelY, -cfg.bodyHalfW), radius: wR + 0.12 },
      ],
      view: { azimuth: -2.6, polar: 1.32 },
    },
    {
      id: "elektrik",
      anchor: new THREE.Vector3(e.x0 + 0.13, e.y0 + 0.25, -(e.halfZ + 0.2)),
      pinAnchor: new THREE.Vector3(e.x0 + 0.13, e.y0 + 0.32, -(e.halfZ + 0.2)),
      focusRadius: 4.5,
      glowScale: 1.3,
      hits: [
        { center: new THREE.Vector3(e.x0 + 0.13, e.y0 + 0.25, -(e.halfZ + 0.2)), radius: 0.24 }, // akü
        { center: new THREE.Vector3(e.x0 - 0.06, e.y0 + 0.36, -(e.halfZ + 0.11)), radius: 0.2 }, // sigorta kutusu
        { center: new THREE.Vector3(e.x1 + 0.02, e.y0 + 0.28, 0.3), radius: 0.18 }, // alternatör
      ],
      view: { azimuth: 2.29 * bay, polar: 1.12 },
    },
    {
      id: "egzoz",
      anchor: new THREE.Vector3(cfg.rearX - 0.375, cfg.sillY - 0.15, -0.34),
      pinAnchor: new THREE.Vector3(cfg.rearX - 0.38, cfg.sillY - 0.1, -0.34),
      focusRadius: 4.9,
      glowScale: 1.3,
      hits: [
        { center: new THREE.Vector3(cfg.rearX - 0.375, cfg.sillY - 0.15, -0.34), radius: 0.28 },
      ],
      view: { azimuth: -2.4, polar: 1.36 },
    },
    {
      id: "klima",
      anchor: new THREE.Vector3(radX - 0.075, (e.y0 + e.y1) / 2, 0),
      pinAnchor: new THREE.Vector3(radX - 0.05, (e.y0 + e.y1) / 2 + 0.04, 0.22),
      focusRadius: 4.6,
      glowScale: 1.4,
      hits: [
        { center: new THREE.Vector3(radX - 0.075, (e.y0 + e.y1) / 2, 0), radius: 0.2 }, // kondenser
        { center: new THREE.Vector3(e.x1 + 0.02, e.y0 + 0.12, -0.32), radius: 0.18 }, // kompresör
      ],
      view: { azimuth: 0.85 * bay, polar: 1.12 },
    },
  ];
}

export const MODE_COLOR: Record<Exclude<RegionMode, "off">, number> = {
  done: PALETTE.changed,
  suggest: PALETTE.fault,
};

export const MODE_GLOW: Record<Exclude<RegionMode, "off">, string> = {
  done: "201,138,11",
  suggest: "232,161,61",
};

/** Bölge parlaması için radyal degrade dokusu. */
export function createGlowTexture(glowRgb: string): THREE.CanvasTexture {
  const size = 128;
  const cv = document.createElement("canvas");
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, `rgba(${glowRgb},0.55)`);
  g.addColorStop(0.5, `rgba(${glowRgb},0.16)`);
  g.addColorStop(1, `rgba(${glowRgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(cv);
}
