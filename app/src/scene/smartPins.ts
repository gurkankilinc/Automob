import * as THREE from "three";
import { ALL_REGION_IDS, type RegionId } from "./carWireframe";
import { MODE_COLOR, type RegionDef, type RegionMode } from "./regions";
import { PALETTE } from "./palette";
import { REGION_LABELS } from "../data/catalog";

interface PinNode {
  id: RegionId;
  btn: HTMLButtonElement;
  titleEl: HTMLElement;
  subEl: HTMLElement;
  ax: number;
  ay: number;
  px: number;
  py: number;
  visible: boolean;
  far: boolean;
}

const MIN_DIST = 66;
const MARGIN_X = 42;
const MARGIN_TOP = 64;
const MARGIN_BOTTOM = 64;

/**
 * Ekran üzeri akıllı pin (hotspot) katmanı:
 * - 7 bölgenin tamamını 3B `pinAnchor` noktasına sabitler
 * - Yakın pinleri 2B kuvvet itmesiyle (force-repulsion) ayırır
 * - Arka yüzde kalan pinleri soluklaştırır
 * - İtilen/aktif pinler için 2D overlay tuvaline kılavuz çizgisi çizer
 */
export class SmartPins {
  onPinHover?: (id: RegionId | null) => void;
  onPinClick?: (id: RegionId) => void;

  private ctx: CanvasRenderingContext2D;
  private layer: HTMLDivElement;
  private bodyTip: HTMLDivElement;
  private pins = new Map<RegionId, PinNode>();
  private subTexts = new Map<RegionId, string>();
  private v = new THREE.Vector3();
  private carCenter = new THREE.Vector3(0, 0.72, 0);

  constructor(
    private container: HTMLElement,
    private overlay: HTMLCanvasElement,
  ) {
    this.ctx = overlay.getContext("2d")!;

    let layer = container.querySelector<HTMLDivElement>(".pin-layer");
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "pin-layer";
      container.appendChild(layer);
    }
    this.layer = layer;
    this.layer.innerHTML = "";

    let tip = container.querySelector<HTMLDivElement>(".body-hover-tip");
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "body-hover-tip";
      tip.hidden = true;
      container.appendChild(tip);
    }
    this.bodyTip = tip;

    for (const id of ALL_REGION_IDS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "smart-pin mode-off";
      btn.dataset.region = id;
      btn.setAttribute("aria-label", REGION_LABELS[id]);
      btn.innerHTML =
        `<span class="pin-dot"><span class="pin-core"></span></span>` +
        `<span class="pin-pill"><span class="pin-title"></span><span class="pin-sub"></span></span>`;

      const titleEl = btn.querySelector<HTMLElement>(".pin-title")!;
      const subEl = btn.querySelector<HTMLElement>(".pin-sub")!;
      titleEl.textContent = REGION_LABELS[id];

      btn.addEventListener("pointerenter", () => this.onPinHover?.(id));
      btn.addEventListener("pointerleave", () => this.onPinHover?.(null));
      // Klavyeyle gezinirken de bölge vurgulansın (fare tıklamasının odağı vurguyu takılı bırakmasın)
      btn.addEventListener("focus", () => {
        if (btn.matches(":focus-visible")) this.onPinHover?.(id);
      });
      btn.addEventListener("blur", () => this.onPinHover?.(null));
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onPinClick?.(id);
      });

      this.layer.appendChild(btn);
      this.pins.set(id, {
        id,
        btn,
        titleEl,
        subEl,
        ax: 0,
        ay: 0,
        px: 0,
        py: 0,
        visible: false,
        far: false,
      });
    }
  }

  setLabelText(id: RegionId, sub: string): void {
    this.subTexts.set(id, sub);
    const pin = this.pins.get(id);
    if (!pin) return;
    pin.titleEl.textContent = REGION_LABELS[id];
    const clean = sub === REGION_LABELS[id] ? "" : sub;
    pin.subEl.textContent = clean;
    pin.subEl.hidden = clean.length === 0;
    pin.btn.setAttribute("aria-label", clean ? `${REGION_LABELS[id]}: ${clean}` : REGION_LABELS[id]);
  }

  setBodyHoverLabel(text: string | null, x = 0, y = 0): void {
    if (!text) {
      this.bodyTip.hidden = true;
      return;
    }
    this.bodyTip.textContent = text;
    this.bodyTip.hidden = false;
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const clampedX = Math.min(Math.max(x + 14, 16), Math.max(16, w - 180));
    const clampedY = Math.min(Math.max(y - 14, 44), Math.max(44, h - 44));
    this.bodyTip.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;
  }

  resize(width: number, height: number, dpr: number): void {
    this.overlay.width = Math.round(width * dpr);
    this.overlay.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  update(
    camera: THREE.Camera,
    defs: ReadonlyArray<RegionDef>,
    modes: ReadonlyMap<RegionId, RegionMode>,
    opts: { visible: boolean; focused: RegionId | null; hovered: RegionId | null },
  ): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    this.layer.hidden = !opts.visible;
    if (!opts.visible || w <= 0 || h <= 0) {
      return;
    }
    this.layer.classList.toggle("pins-compact", w < 540);

    const centerDist = camera.position.distanceTo(this.carCenter);
    const activeNodes: PinNode[] = [];

    for (const def of defs) {
      const node = this.pins.get(def.id);
      if (!node) continue;
      this.v.copy(def.pinAnchor).project(camera);
      if (this.v.z > 1 || this.v.z < -1) {
        node.visible = false;
        node.btn.hidden = true;
        continue;
      }

      const ax = ((this.v.x + 1) / 2) * w;
      const ay = ((1 - this.v.y) / 2) * h;
      const d = camera.position.distanceTo(def.pinAnchor);

      node.visible = true;
      node.btn.hidden = false;
      node.ax = ax;
      node.ay = ay;
      node.px = ax;
      node.py = ay;
      node.far = d > centerDist + 0.15;
      activeNodes.push(node);
    }

    // 2B Çakışma İtmesi (Force-Repulsion)
    const minX = MARGIN_X;
    const maxX = Math.max(minX, w - MARGIN_X);
    const minY = MARGIN_TOP;
    const maxY = Math.max(minY, h - MARGIN_BOTTOM);

    for (let iter = 0; iter < 4; iter++) {
      for (let i = 0; i < activeNodes.length; i++) {
        for (let j = i + 1; j < activeNodes.length; j++) {
          const a = activeNodes[i];
          const b = activeNodes[j];
          let dx = b.px - a.px;
          let dy = b.py - a.py;
          let dist = Math.hypot(dx, dy);
          if (dist < 0.01) {
            dx = 0.5;
            dy = (i % 2 === 0 ? 1 : -1) * 0.86;
            dist = 1;
          }
          if (dist < MIN_DIST) {
            const push = (MIN_DIST - dist) * 0.5;
            const nx = dx / dist;
            const ny = dy / dist;
            a.px -= nx * push;
            a.py -= ny * push;
            b.px += nx * push;
            b.py += ny * push;
          }
        }
      }
      for (const n of activeNodes) {
        n.px = Math.min(Math.max(n.px, minX), maxX);
        n.py = Math.min(Math.max(n.py, minY), maxY);
      }
    }

    for (const node of activeNodes) {
      const mode = modes.get(node.id) ?? "off";
      const isFocused = opts.focused === node.id;
      const isHovered = opts.hovered === node.id;
      const isActive = isFocused || isHovered || mode !== "off";

      node.btn.style.transform = `translate3d(${node.px.toFixed(1)}px, ${node.py.toFixed(1)}px, 0)`;
      node.btn.classList.toggle("mode-off", mode === "off");
      node.btn.classList.toggle("mode-done", mode === "done");
      node.btn.classList.toggle("mode-suggest", mode === "suggest");
      node.btn.classList.toggle("is-focused", isFocused);
      node.btn.classList.toggle("is-hovered", isHovered);
      node.btn.classList.toggle("is-far", node.far && !isFocused && !isHovered);
      node.btn.classList.toggle("flip-left", node.px > w * 0.56);
      node.btn.setAttribute("aria-pressed", isFocused ? "true" : "false");

      const displaced = Math.hypot(node.px - node.ax, node.py - node.ay) > 6;
      if (displaced || isActive) {
        const strokeColor =
          mode === "off"
            ? isFocused || isHovered
              ? "rgba(245, 201, 62, 0.8)"
              : PALETTE.leader
            : `#${MODE_COLOR[mode].toString(16).padStart(6, "0")}`;

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isFocused || isHovered ? 1.5 : 1.1;
        ctx.beginPath();
        ctx.moveTo(node.ax, node.ay);
        ctx.lineTo(node.px, node.py);
        ctx.stroke();

        ctx.fillStyle =
          mode === "off"
            ? `#${PALETTE.schema.toString(16).padStart(6, "0")}`
            : `#${MODE_COLOR[mode].toString(16).padStart(6, "0")}`;
        ctx.beginPath();
        ctx.arc(node.ax, node.ay, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
