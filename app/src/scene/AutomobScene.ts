import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import {
  buildCarWireframe, ALL_REGION_IDS, BODY_CONFIGS,
  type BodyType, type RegionId, type OpenablePart,
} from "./carWireframe";
import {
  getRegionDefs, isRearEngine, createGlowTexture, MODE_COLOR, MODE_GLOW,
  type RegionDef, type RegionMode,
} from "./regions";
import { buildXRayShell, isCoreArchetype, type XRayShellResult } from "./xrayShell";
import { buildMechanicalChassis, type MechanicalChassisResult, type MechanicalMatEntry } from "./mechanicalChassis";
import { buildLicensePlatePair, type LicensePlatePair } from "./licensePlate";
import { createContactShadow, loadGarage, type BackdropId, type LoadedGarage } from "./backdrops";
import { FrameMeter } from "../domain/frameMeter";
import type { Prefs } from "../state/prefs";
import { SmartPins } from "./smartPins";
import { PALETTE } from "./palette";

export type ViewName = "yan" | "on" | "ust" | "orbit" | "motorBay";
export type SceneMode = "mechanical" | "body";

interface ViewDef {
  azimuth: number;
  polar: number;
  /** Verilmezse mevcut uzaklık korunur */
  radius?: number;
  /** Verilmezse aracın merkezi hedeflenir */
  target?: "car" | "bay" | THREE.Vector3;
  /** Bu görünüme geçerken kaputu otomatik aç */
  openHood?: boolean;
}

const VIEWS: Record<ViewName, ViewDef> = {
  yan: { azimuth: 0, polar: 1.51, target: "car" },
  on: { azimuth: Math.PI / 2, polar: 1.47, target: "car" },
  ust: { azimuth: -0.6, polar: 0.32, target: "car" },
  orbit: { azimuth: 2.42, polar: 1.24, target: "car" },
  // Kaput açıkken motor bölmesini üstten-önden inceleme modu
  motorBay: { azimuth: 1.02, polar: 0.76, radius: 5.6, target: "bay", openHood: true },
};

interface RegionRuntime {
  def: RegionDef;
  lines: LineSegments2 | null;
  normalMat: LineMaterial | null;
  doneMat: LineMaterial | null;
  suggestMat: LineMaterial | null;
  hoverMat: LineMaterial | null;
  glow: THREE.Sprite;
  hitMeshes: THREE.Mesh[];
}

interface PartRuntime {
  id: OpenablePart;
  label: string;
  group: THREE.Group;
  axis: THREE.Vector3;
  maxAngle: number;
  /** 0 = kapalı, 1 = tam açık (animasyonlu) */
  k: number;
  open: boolean;
}

/** Ayarlar ekranından gelen sahne tercihleri. */
export interface SceneSettings {
  quality: Prefs["quality"];
  shadows: boolean;
  autoRotate: boolean;
  pins: boolean;
  reduced: boolean;
}

const QUALITY_DPR: Record<Prefs["quality"], number> = { oto: 2, yuksek: 2, dengeli: 1.5, dusuk: 1 };

/** Bu hızın altı gözle görülür takılmadır. */
const SLOW_FPS = 22;

export class AutomobScene {
  /** Sahne art arda iki ölçümde yavaş çizildi; `lowered`: otomatik kalite bir kademe düşürüldü. */
  onSlow?: (fps: number, pixelRatio: number, lowered: boolean) => void;
  /** Ekran kartı bağlantısı koptu / geri geldi. */
  onContextLost?: () => void;
  onContextRestored?: () => void;
  /** Pin veya 3B bölge tıklandığında tetiklenir. */
  onRegionSelected?: (id: RegionId) => void;
  /** X-Ray odak değiştiğinde tetiklenir. */
  onFocusChanged?: (id: RegionId | null) => void;
  /** Kaporta modunda 3B panele tıklandığında tetiklenir. */
  onBodyPanelClicked?: (panelId: string) => void;
  /** Kaporta modunda hover etiketi metni sağlar. */
  getPanelTooltip?: (panelId: string) => string;
  /** Açılır parçaya (kaput/kapı/bagaj) tıklanınca — durum zaten değişmiş olur. */
  onPartToggled?: (id: OpenablePart, open: boolean) => void;
  onViewInterrupted?: () => void;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private pins: SmartPins;
  private carGroup: THREE.Group | null = null;
  private carMaterials: LineMaterial[] = [];
  private shellLineMats: { mat: LineMaterial; baseOpacity: number }[] = [];
  private solidMats: MechanicalMatEntry[] = [];
  private xrayShell: XRayShellResult | null = null;
  private mechanicalChassis: MechanicalChassisResult | null = null;
  private licensePlates: LicensePlatePair | null = null;
  private regions = new Map<RegionId, RegionRuntime>();
  private partsRt = new Map<OpenablePart, PartRuntime>();
  private modes = new Map<RegionId, RegionMode>();
  private defs: RegionDef[] = [];
  private doneTex = createGlowTexture(MODE_GLOW.done);
  private suggestTex = createGlowTexture(MODE_GLOW.suggest);
  private raycaster = new THREE.Raycaster();
  private target = new THREE.Vector3(0, 0.72, 0);
  private carTarget = new THREE.Vector3(0, 0.72, 0);
  private bayTarget = new THREE.Vector3(1.6, 0.85, 0);
  private reduced: boolean;
  private settings: SceneSettings;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly meter = new FrameMeter();
  private slowWindows = 0;
  private lastFps: number | null = null;
  /** Otomatik kalitede, yavaş cihazda düşürülmüş sınırlar */
  private autoDpr = QUALITY_DPR.oto;
  private autoShadows = true;
  private backdropId: BackdropId = "studio";
  private warmUps = 0;
  /** İlk kare çizilmeye hazır olunca tamamlanır. */
  readonly ready: Promise<void>;
  private lastInteract = 0;
  private tween: {
    t0: number; dur: number;
    az0: number; pol0: number; az1: number; pol1: number;
    r0: number; r1: number;
    tg0: THREE.Vector3; tg1: THREE.Vector3;
  } | null = null;
  private downAt: { x: number; y: number } | null = null;

  private compGroups = new Map<RegionId, THREE.Group>();
  private wheelMeshGroups: THREE.Group[] = [];
  private sceneMode: SceneMode = "mechanical";
  private focusedRegion: RegionId | null = null;
  private hoveredRegion: RegionId | null = null;
  private hoveredPanelId: string | null = null;
  private autoOpenedCover: OpenablePart | null = null;
  private driveInAnim = { active: true, startTime: 0, duration: 2400, startX: -12.0 };
  private skidMesh: LineSegments2 | null = null;
  private currentWheelR = 0.34;
  private isRearEngine = false;
  private lastFrameTime = 0;
  private running = false;

  private studioEnv: THREE.Texture;
  private studioLook: (on: boolean) => void;
  private garage: LoadedGarage | null = null;
  private backdropRequest = 0;
  private contactShadow = createContactShadow();
  private lastPanelStates: Record<string, { state: string }> = {};
  private vehicleColorHex = "#26466d";
  private plateText = "34 ABC 123";
  private readonly canEdit: boolean;

  public get activeRegion(): RegionId | null { return this.focusedRegion; }

  constructor(
    private container: HTMLElement,
    glCanvas: HTMLCanvasElement,
    overlayCanvas: HTMLCanvasElement,
    body: BodyType,
    opts: { canEdit: boolean; driveIn: boolean; settings: SceneSettings },
  ) {
    this.canEdit = opts.canEdit;
    this.settings = opts.settings;
    this.reduced = opts.settings.reduced;
    this.renderer = new THREE.WebGLRenderer({
      canvas: glCanvas, antialias: true, alpha: true, preserveDrawingBuffer: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
    this.applySpherical(VIEWS.orbit.azimuth, VIEWS.orbit.polar, 7.2);

    this.controls = new OrbitControls(this.camera, glCanvas);
    this.controls.target.copy(this.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 2.2;
    this.controls.maxDistance = 11;
    this.controls.minPolarAngle = 0.25;
    this.controls.maxPolarAngle = 1.6;
    this.controls.enablePan = false;
    this.controls.autoRotateSpeed = 0.38;
    this.controls.addEventListener("start", () => {
      this.lastInteract = performance.now();
      this.tween = null;
      this.onViewInterrupted?.();
      glCanvas.classList.add("dragging");
    });
    this.controls.addEventListener("end", () => {
      this.lastInteract = performance.now();
      glCanvas.classList.remove("dragging");
    });

    // Yansıyacak bir ortam olmadan metal yüzeyler neredeyse siyah kalıyor
    this.studioEnv = this.createStudioEnv();

    const ambLight = new THREE.AmbientLight(0xdbeafe, 0.3);
    const dirLight1 = new THREE.DirectionalLight(0xfff8e7, 1.85);
    dirLight1.position.set(6, 11, 8);
    dirLight1.castShadow = this.settings.shadows;
    this.keyLight = dirLight1;
    dirLight1.shadow.mapSize.width = 1024;
    dirLight1.shadow.mapSize.height = 1024;

    const dirLight2 = new THREE.DirectionalLight(0x60a5fa, 1.15);
    dirLight2.position.set(-8, 6, -7);
    const fillLight = new THREE.DirectionalLight(0xfef3c7, 0.65);
    fillLight.position.set(3, 2, -9);
    const hemiLight = new THREE.HemisphereLight(0xe2e8f0, 0x0f172a, 0.45);
    this.scene.add(ambLight, dirLight1, dirLight2, fillLight, hemiLight);

    const grid = new THREE.GridHelper(8, 10, PALETTE.gridCenter, PALETTE.grid);
    const gm = grid.material as THREE.LineBasicMaterial;
    gm.transparent = true;
    gm.opacity = 0.55;
    this.scene.add(grid);

    // Zemin Gölge Düzlemi (Shadow Receiver)
    const shadowGeo = new THREE.PlaneGeometry(10, 10);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.4 });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -0.01;
    shadowMesh.receiveShadow = true;
    this.scene.add(shadowMesh);

    this.contactShadow.visible = false;
    this.scene.add(this.contactShadow);

    // Stüdyoda ışığı sahne lambaları, tamirhanede fotoğrafın kendi ışığı verir
    this.studioLook = (on) => {
      grid.visible = on;
      ambLight.intensity = on ? 0.3 : 0.1;
      dirLight1.intensity = on ? 1.85 : 1.1;
      dirLight1.position.set(on ? 6 : 1.5, 11, on ? 8 : 2.5);
      dirLight2.intensity = on ? 1.15 : 0.1;
      fillLight.intensity = on ? 0.65 : 0.15;
      hemiLight.intensity = on ? 0.45 : 0.2;
      this.contactShadow.visible = !on;
    };
    this.applyBackdrop();

    this.pins = new SmartPins(container, overlayCanvas);
    this.pins.onPinHover = (id) => this.setHoveredRegion(id);
    this.pins.onPinClick = (id) => this.selectRegion(id);
    this.buildCar(body, opts.driveIn);

    glCanvas.addEventListener("pointerdown", (e) => {
      this.downAt = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    });
    glCanvas.addEventListener("pointercancel", () => {
      this.downAt = null;
    });
    glCanvas.addEventListener("pointermove", (e) => this.onPointerMove(e, glCanvas));
    glCanvas.addEventListener("pointerleave", () => {
      this.setHoveredRegion(null);
      this.setHoveredPanel(null);
      this.pins.setBodyHoverLabel(null);
      glCanvas.style.cursor = "";
    });
    glCanvas.addEventListener("pointerup", (e) => {
      if (!this.downAt || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y);
      this.downAt = null;
      if (moved < 6) this.pick(e);
    });

    glCanvas.addEventListener("webglcontextlost", () => this.onContextLost?.());
    glCanvas.addEventListener("webglcontextrestored", () => {
      // Geometri ve fotoğrafları three.js kendisi yeniden yükler; yansıma haritaları yalnızca ekran kartındaydı
      this.studioEnv = this.createStudioEnv();
      this.applyBackdrop();
      if (this.backdropId !== "studio") this.setBackdrop(this.backdropId).catch((e) => console.warn("Ortam yenilenemedi:", e));
      this.onContextRestored?.();
    });

    new ResizeObserver(() => this.resize()).observe(container);
    this.ready = this.warmUp();
    this.resize();
  }

  /**
   * Gölgelendiricileri arka planda derler. İlk çizimde derlenirlerse arayüz birkaç kez bir
   * saniyeyi aşan sürelerle donuyordu. Bu sırada yalnızca sahne bekler, düğmeler çalışır.
   */
  private async warmUp(): Promise<void> {
    this.warmUps++;
    const started = performance.now();
    try {
      await Promise.race([
        this.renderer.compileAsync(this.scene, this.camera),
        new Promise((r) => window.setTimeout(r, 6000)),
      ]);
    } catch (e) {
      console.warn("Sahne önden hazırlanamadı:", e); // ilk çizim kendisi derler
    } finally {
      this.warmUps--;
      this.lastFrameTime = 0;
      const waited = performance.now() - started;
      this.driveInAnim.startTime += waited;
      if (this.tween) this.tween.t0 += waited;
    }
  }

  private createStudioEnv(): THREE.Texture {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const texture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    return texture;
  }

  public applySettings(s: SceneSettings): void {
    if (s.quality !== this.settings.quality) {
      this.autoDpr = QUALITY_DPR.oto;
      this.autoShadows = true;
    }
    this.settings = s;
    this.reduced = s.reduced;
    this.applyQuality();
  }

  private pixelRatio(): number {
    const limit = this.settings.quality === "oto" ? this.autoDpr : QUALITY_DPR[this.settings.quality];
    return Math.min(window.devicePixelRatio || 1, limit);
  }

  private applyQuality(): void {
    this.keyLight.castShadow = this.settings.shadows && (this.settings.quality !== "oto" || this.autoShadows);
    this.meter.reset();
    this.slowWindows = 0;
    this.resize();
  }

  /** Ayarlar → Sorun kayıtları'ndaki sistem bilgisi. */
  public stats(): { fps: number | null; pixelRatio: number; gpu: string } {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      fps: this.lastFps,
      pixelRatio: this.pixelRatio(),
      gpu: String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "bilinmiyor"),
    };
  }

  private watchSpeed(t: number): void {
    const fps = this.meter.tick(t);
    if (fps === null) return;
    this.lastFps = fps;
    this.slowWindows = fps < SLOW_FPS ? this.slowWindows + 1 : 0;
    if (this.slowWindows < 2) return;
    const dpr = this.pixelRatio();
    let lowered = false;
    if (this.settings.quality === "oto") {
      if (dpr > 1) {
        this.autoDpr = Math.max(1, dpr - 0.5);
        lowered = true;
      } else if (this.keyLight.castShadow) {
        this.autoShadows = false;
        lowered = true;
      }
    }
    if (lowered) this.applyQuality();
    this.slowWindows = 0;
    this.onSlow?.(fps, dpr, lowered);
  }

  /** Sahne gizliyken (Müşteriler sekmesi) çizim döngüsü durur, görünür olunca sürer. */
  private setRunning(on: boolean): void {
    if (this.running === on) return;
    this.running = on;
    this.lastFrameTime = 0;
    this.renderer.setAnimationLoop(on ? (t) => this.frame(t) : null);
  }

  // ---------- Arka plan (stüdyo / gerçek tamirhane) ----------

  /** Ortamı değiştirir. false: bu arada başka ortam seçildi. Dosya yüklenemezse hata fırlatır, eskisi kalır. */
  public async setBackdrop(id: BackdropId): Promise<boolean> {
    const request = ++this.backdropRequest;
    const next = id === "studio" ? null : await loadGarage(id, this.renderer);
    if (request !== this.backdropRequest) {
      next?.dispose();
      return false;
    }
    const prev = this.garage;
    this.garage = next;
    this.backdropId = id;
    if (next) this.scene.add(next.mesh);
    this.applyBackdrop();
    const warm = this.warmUp();
    if (prev) {
      this.scene.remove(prev.mesh);
      prev.dispose();
    }
    await warm;
    return true;
  }

  /** `forceStudio`: rapor görseli her zaman sade stüdyoda çekilir. */
  private applyBackdrop(forceStudio = false): void {
    const garage = forceStudio ? null : this.garage;
    if (this.garage) this.garage.mesh.visible = garage !== null;
    this.scene.environment = garage?.environment ?? this.studioEnv;
    this.scene.environmentIntensity = garage?.def.lightIntensity ?? 0.7;
    this.scene.environmentRotation.set(0, garage?.def.rotation ?? 0, 0);
    this.studioLook(garage === null);
  }

  // ---------- Mod Ayrımı, Hover ve Yerinde X-Ray Odaklanma ----------

  public setSceneMode(mode: SceneMode): void {
    if (this.sceneMode === mode) return;
    this.sceneMode = mode;
    if (mode === "body") {
      this.setHoveredRegion(null);
      this.focusRegion(null, { resetCamera: false });
    } else {
      this.setHoveredPanel(null);
      this.pins.setBodyHoverLabel(null);
    }
    for (const mesh of this.panelMeshes.values()) {
      mesh.visible = mode === "body";
    }
  }

  public getSceneMode(): SceneMode {
    return this.sceneMode;
  }

  public selectRegion(id: RegionId): void {
    this.focusRegion(id);
    this.onRegionSelected?.(id);
  }

  public focusRegion(id: RegionId | null, opts?: { resetCamera?: boolean }): void {
    const changed = this.focusedRegion !== id;
    this.focusedRegion = id;
    if (id !== null) {
      const def = this.defs.find((d) => d.id === id);
      if (def) {
        if (id === "motor" || id === "elektrik" || id === "klima") {
          const engineCover: OpenablePart = this.isRearEngine ? "trunk" : "hood";
          if (this.hasPart(engineCover) && !this.isPartOpen(engineCover)) {
            this.setPartOpen(engineCover, true);
            this.autoOpenedCover = engineCover;
            this.onPartToggled?.(engineCover, true);
          }
        } else if (this.autoOpenedCover && this.isPartOpen(this.autoOpenedCover)) {
          const toClose = this.autoOpenedCover;
          this.autoOpenedCover = null;
          this.setPartOpen(toClose, false);
          this.onPartToggled?.(toClose, false);
        }
        const targetVec = this.carTarget.clone().lerp(def.pinAnchor, 0.55);
        this.startTween({
          azimuth: def.view.azimuth,
          polar: def.view.polar,
          radius: def.focusRadius,
          target: targetVec,
        });
      }
    } else {
      if (this.autoOpenedCover && this.isPartOpen(this.autoOpenedCover)) {
        const toClose = this.autoOpenedCover;
        this.autoOpenedCover = null;
        this.setPartOpen(toClose, false);
        this.onPartToggled?.(toClose, false);
      }
      if (opts?.resetCamera !== false) {
        this.startTween({ ...VIEWS.orbit, radius: 7.4 });
      }
    }
    this.refreshAllRegionVisuals();
    if (changed) this.onFocusChanged?.(this.focusedRegion);
  }

  private setHoveredRegion(id: RegionId | null): void {
    if (this.hoveredRegion === id) return;
    const prev = this.hoveredRegion;
    this.hoveredRegion = id;
    if (prev) this.applyRegionVisual(prev, this.getMode(prev));
    if (id) this.applyRegionVisual(id, this.getMode(id));
  }

  private setHoveredPanel(panelId: string | null): void {
    if (this.hoveredPanelId === panelId) return;
    const prev = this.hoveredPanelId;
    this.hoveredPanelId = panelId;
    if (prev) {
      const m = this.panelMeshes.get(prev)?.material as THREE.MeshStandardMaterial | undefined;
      if (m) m.emissive.setHex(0x000000);
    }
    if (panelId) {
      const m = this.panelMeshes.get(panelId)?.material as THREE.MeshStandardMaterial | undefined;
      if (m) m.emissive.setHex(0x3a2a00);
    }
  }

  private getCompGroup(id: RegionId, parentGroup: THREE.Group): THREE.Group {
    let cg = this.compGroups.get(id);
    if (!cg) {
      cg = new THREE.Group();
      const def = this.defs.find((d) => d.id === id);
      if (def) {
        cg.position.copy(def.anchor);
      }
      this.compGroups.set(id, cg);
      parentGroup.add(cg);
    }
    return cg;
  }

  // ---------- Dış API ----------

  private panelMeshes = new Map<string, THREE.Mesh>();

  public setPanelStateColors(panelStates: Record<string, { state: string }>): void {
    this.lastPanelStates = panelStates;
    const origColor = new THREE.Color(this.vehicleColorHex).lerp(new THREE.Color(0x475569), 0.38);
    const COLOR_MAP: Record<string, number> = {
      degisen: 0xEF4444,        // Kırmızı
      boyali: 0xD2B48C,         // Hafif Açık Kahverengi (Tan / Light Brown)
      "lokal-boyali": 0xF59E0B, // Amber / Sarı
      orijinal: origColor.getHex(),
    };

    for (const [panelId, mesh] of this.panelMeshes) {
      const info = panelStates[panelId];
      const st = info?.state ?? "orijinal";
      const hex = COLOR_MAP[st] ?? COLOR_MAP.orijinal;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.color.setHex(hex);
      mat.opacity = st === "orijinal" ? 0.42 : 0.86;
      mat.needsUpdate = true;
    }
  }

  getMode(id: RegionId): RegionMode {
    return this.modes.get(id) ?? "off";
  }

  private applyRegionVisual(id: RegionId, mode: RegionMode): void {
    const rt = this.regions.get(id);
    if (!rt) return;
    const isHighlighted = this.hoveredRegion === id || this.focusedRegion === id;
    if (rt.lines && rt.doneMat && rt.suggestMat && rt.hoverMat && rt.normalMat) {
      if (mode === "done") {
        rt.lines.material = rt.doneMat;
      } else if (mode === "suggest") {
        rt.lines.material = rt.suggestMat;
      } else if (isHighlighted) {
        rt.lines.material = rt.hoverMat;
      } else {
        rt.lines.material = rt.normalMat;
      }
    }
    const showGlow = mode !== "off" || isHighlighted;
    rt.glow.visible = showGlow;
    if (showGlow) {
      const m = rt.glow.material as THREE.SpriteMaterial;
      m.map = mode === "suggest" ? this.suggestTex : this.doneTex;
      m.opacity = isHighlighted ? 0.72 : 0.5;
      m.needsUpdate = true;
    }
  }

  private refreshAllRegionVisuals(): void {
    for (const id of this.regions.keys()) {
      this.applyRegionVisual(id, this.getMode(id));
    }
  }

  setRegionMode(id: RegionId, mode: RegionMode): void {
    this.modes.set(id, mode);
    this.applyRegionVisual(id, mode);
  }

  setBodyType(body: BodyType): void {
    const savedModes = new Map(this.modes);
    this.hoveredRegion = null;
    this.hoveredPanelId = null;
    this.pins.setBodyHoverLabel(null);
    // Önce odak kapanır: odağın kendiliğinden açtığı kaput yeni kasada açık kalmasın
    this.focusRegion(null, { resetCamera: false });
    const savedOpen = new Map<OpenablePart, boolean>();
    for (const [id, rt] of this.partsRt) savedOpen.set(id, rt.open);
    this.disposeCar();
    this.buildCar(body, false);
    for (const [id, m] of savedModes) this.setRegionMode(id, m);
    for (const [id, open] of savedOpen) if (open) this.setPartOpen(id, true);
    this.setPanelStateColors(this.lastPanelStates);
    this.lastInteract = performance.now();
  }

  /** Araç gövde rengini (X-Ray cam tonu ve orijinal kaporta tonu) günceller. */
  setVehicleColor(hex: string): void {
    this.vehicleColorHex = hex;
    this.xrayShell?.setBodyColor(hex);
    this.setPanelStateColors(this.lastPanelStates);
  }

  /** Ön ve arka 3B plaka metnini günceller. */
  setPlateText(plate: string): void {
    this.plateText = plate;
    this.licensePlates?.setPlateText(plate);
  }

  // ---- Açılır parçalar ----

  hasPart(id: OpenablePart): boolean {
    return this.partsRt.has(id);
  }

  isPartOpen(id: OpenablePart): boolean {
    return this.partsRt.get(id)?.open ?? false;
  }

  setPartOpen(id: OpenablePart, open: boolean): void {
    const rt = this.partsRt.get(id);
    if (!rt || rt.open === open) return;
    if (!open && this.autoOpenedCover === id) this.autoOpenedCover = null;
    rt.open = open;
    this.lastInteract = performance.now();
  }

  togglePart(id: OpenablePart): boolean {
    const rt = this.partsRt.get(id);
    if (!rt) return false;
    this.setPartOpen(id, !rt.open);
    return rt.open;
  }

  setAllParts(open: boolean): void {
    for (const id of this.partsRt.keys()) this.setPartOpen(id, open);
  }

  setLabelText(id: RegionId, sub: string): void {
    this.pins.setLabelText(id, sub);
  }

  setView(name: ViewName): void {
    const v = VIEWS[name];
    if (v.openHood) {
      const engineCover: OpenablePart = this.isRearEngine ? "trunk" : "hood";
      this.setPartOpen(engineCover, true);
    }
    if (name === "motorBay" && this.isRearEngine) {
      this.startTween({ ...v, azimuth: -v.azimuth });
      return;
    }
    this.startTween(v);
  }

  /** Zaman çizelgesinden bölgeye kamera uçuşu. */
  flyToRegion(id: RegionId): void {
    this.focusRegion(id);
  }

  /**
   * Rapor için sabit 3/4 açıdan anlık görüntü: verilen bölgeleri vurgulayıp
   * koyu zemini pişirir, PNG data URL döndürür, sonra sahneyi eski hâline getirir.
   */
  captureReport(modes: ReadonlyMap<RegionId, RegionMode>): string {
    const prevModes = new Map(this.modes);
    const prevFocused = this.focusedRegion;
    const prevHovered = this.hoveredRegion;
    const prevPos = this.camera.position.clone();
    const prevTarget = this.target.clone();
    const prevCarX = this.carGroup?.position.x ?? 0;
    const prevCarRotZ = this.carGroup?.rotation.z ?? 0;
    const prevPanelVis = new Map<string, boolean>();

    if (this.carGroup) {
      this.carGroup.position.x = 0;
      this.carGroup.rotation.z = 0;
    }
    for (const [pid, mesh] of this.panelMeshes) {
      prevPanelVis.set(pid, mesh.visible);
      mesh.visible = false;
    }

    this.focusedRegion = null;
    this.hoveredRegion = null;
    for (const s of this.shellLineMats) s.mat.opacity = s.baseOpacity;
    if (this.xrayShell) {
      for (const sm of this.xrayShell.shaderMats) {
        sm.mat.uniforms.uOpacity.value = sm.baseOpacity;
      }
    }
    for (const s of this.solidMats) {
      s.mat.opacity = s.baseOpacity;
      this.applySolidEmissive(s, s.region ? modes.get(s.region) ?? "off" : "off", false, 0.85);
    }

    this.target.copy(this.carTarget);
    const reportRadius = this.camera.aspect < 1.1 ? 10.6 : this.camera.aspect < 1.45 ? 9.1 : 8.2;
    this.applySpherical(VIEWS.orbit.azimuth, VIEWS.orbit.polar, reportRadius);
    for (const id of ALL_REGION_IDS) {
      this.applyRegionVisual(id, modes.get(id) ?? "off");
    }
    this.applyBackdrop(true);
    this.renderer.setClearColor(PALETTE.stageBg, 1);
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL("image/png");

    // geri al
    this.renderer.setClearColor(0x000000, 0);
    this.applyBackdrop();
    this.focusedRegion = prevFocused;
    this.hoveredRegion = prevHovered;
    for (const id of ALL_REGION_IDS) {
      this.applyRegionVisual(id, prevModes.get(id) ?? "off");
    }
    for (const [pid, vis] of prevPanelVis) {
      const m = this.panelMeshes.get(pid);
      if (m) m.visible = vis;
    }
    if (this.carGroup) {
      this.carGroup.position.x = prevCarX;
      this.carGroup.rotation.z = prevCarRotZ;
    }
    this.target.copy(prevTarget);
    this.camera.position.copy(prevPos);
    this.camera.lookAt(this.target);
    this.controls.target.copy(this.target);
    this.controls.update();
    return url;
  }

  /** Üst araç çubuklarının yüksekliğine göre etiket üst boşluğunu günceller. */
  public syncOverlayLayout(): void {
    const partsBox = this.container.querySelector<HTMLElement>("#parts-box");
    const topLeft =
      partsBox && !partsBox.hidden && partsBox.offsetHeight > 0
        ? partsBox.offsetTop + partsBox.offsetHeight + 12
        : 14;
    this.container.style.setProperty("--hud-top-left", `${topLeft}px`);
  }

  // ---------- Kurulum ----------

  private startTween(v: ViewDef): void {
    this.lastInteract = performance.now();
    const tg1 =
      v.target instanceof THREE.Vector3
        ? v.target
        : v.target === "bay"
          ? this.bayTarget
          : this.carTarget;
    const r1 = v.radius ?? this.radius();
    if (this.reduced) {
      this.target.copy(tg1);
      this.controls.target.copy(tg1);
      this.applySpherical(v.azimuth, v.polar, r1);
      this.controls.update();
      return;
    }
    const az0 = this.controls.getAzimuthalAngle();
    const pol0 = this.controls.getPolarAngle();
    let d = v.azimuth - az0;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.tween = {
      t0: performance.now(), dur: 750,
      az0, pol0, az1: az0 + d, pol1: v.polar,
      r0: this.radius(), r1,
      tg0: this.target.clone(), tg1: tg1.clone(),
    };
  }

  private radius(): number {
    return this.camera.position.distanceTo(this.target);
  }

  private applySpherical(azimuth: number, polar: number, radius: number): void {
    this.camera.position.set(
      this.target.x + radius * Math.sin(polar) * Math.sin(azimuth),
      this.target.y + radius * Math.cos(polar),
      this.target.z + radius * Math.sin(polar) * Math.cos(azimuth),
    );
    this.camera.lookAt(this.target);
  }

  private makeLineMaterial(color: number, widthPx: number, opacity: number, dashed: boolean): LineMaterial {
    const mat = new LineMaterial({ color, linewidth: widthPx, transparent: true, opacity, dashed });
    if (dashed) {
      mat.dashSize = 0.09;
      mat.gapSize = 0.06;
    }
    mat.resolution.set(this.container.clientWidth || 1, this.container.clientHeight || 1);
    this.carMaterials.push(mat);
    return mat;
  }

  private makeLines(
    positions: number[], color: number, widthPx: number, opacity: number, dashed: boolean,
  ): { obj: LineSegments2; mat: LineMaterial } {
    const geo = new LineSegmentsGeometry();
    geo.setPositions(positions.length > 0 ? positions : [0, 0, 0, 0, 0, 0]);
    const mat = this.makeLineMaterial(color, widthPx, opacity, dashed);
    const obj = new LineSegments2(geo, mat);
    obj.computeLineDistances();
    obj.visible = positions.length > 0;
    return { obj, mat };
  }

  private buildCar(body: BodyType, animateDriveIn = false): void {
    const cfg = BODY_CONFIGS[body];
    this.defs = getRegionDefs(cfg);
    this.currentWheelR = cfg.wheelR;
    const xs = cfg.profile.map((p) => p[0]);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    this.contactShadow.scale.set(x1 - x0 + 0.7, cfg.bodyHalfW * 2 + 0.7, 1);
    this.contactShadow.userData.centerX = (x0 + x1) / 2;
    this.isRearEngine = isRearEngine(cfg);
    const group = new THREE.Group();

    this.compGroups.clear();
    this.shellLineMats = [];
    this.solidMats = [];
    this.wheelMeshGroups = [];
    this.partsRt.clear();
    this.panelMeshes.clear();
    this.driveInAnim = {
      active: animateDriveIn && !this.reduced,
      startTime: performance.now(),
      duration: 2400,
      startX: -12.0,
    };
    if (this.driveInAnim.active) {
      group.position.x = -12.0;
    }

    // Skid marks on floor
    const skidPos = [
      -5.0, 0.005, -cfg.bodyHalfW, 0.1, 0.005, -cfg.bodyHalfW,
      -5.0, 0.005, cfg.bodyHalfW, 0.1, 0.005, cfg.bodyHalfW,
    ];
    const skidGeo = new LineSegmentsGeometry();
    skidGeo.setPositions(skidPos);
    const skidMat = new LineMaterial({
      color: 0x1e293b, linewidth: 3.5, transparent: true, opacity: 0,
    });
    skidMat.resolution.set(this.container.clientWidth || 1, this.container.clientHeight || 1);
    this.carMaterials.push(skidMat);
    const skidMesh = new LineSegments2(skidGeo, skidMat);
    skidMesh.computeLineDistances();
    group.add(skidMesh);
    this.skidMesh = skidMesh;

    // Motor bölmesi kamera hedefi (kaput açık inceleme modu için)
    const e = cfg.engine;
    this.bayTarget.set((e.x0 + e.x1) / 2 + 0.1, e.y1 + 0.05, 0);

    // 5 ana arketip: akıcı X-Ray kabuk + otomatik CAD çizgiler + yüksek detaylı ortak mekanik şasi + 3B plaka
    if (isCoreArchetype(body)) {
      const shell = buildXRayShell(body, this.container, this.vehicleColorHex);
      this.xrayShell = shell;
      group.add(shell.group);
      this.carMaterials.push(...shell.lineMaterials);
      this.shellLineMats.push(...shell.shellLineMats);
      for (const [id, rt] of shell.parts) {
        this.partsRt.set(id, rt);
      }
      for (const [panelId, mesh] of shell.panelMeshes) {
        mesh.visible = this.sceneMode === "body";
        this.panelMeshes.set(panelId, mesh);
      }

      // Bakım bölgeleri (temiz hit küreleri + parlama sprite'ı; köşeli wireframe yok)
      for (const def of this.defs) {
        const glow = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: this.doneTex,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            opacity: 0.55,
          }),
        );
        glow.scale.set(def.glowScale * 0.85, def.glowScale * 0.85, 1);
        glow.visible = false;

        const hitMeshes = def.hits.map((hd) => {
          const m = new THREE.Mesh(
            new THREE.SphereGeometry(hd.radius, 8, 8),
            new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
          );
          m.position.copy(hd.center).sub(def.anchor);
          m.userData.region = def.id;
          return m;
        });

        const compGroup = this.getCompGroup(def.id, group);
        compGroup.add(glow, ...hitMeshes);

        this.regions.set(def.id, {
          def,
          lines: null,
          normalMat: null,
          doneMat: null,
          suggestMat: null,
          hoverMat: null,
          glow,
          hitMeshes,
        });
        if (!this.modes.has(def.id)) this.modes.set(def.id, "off");
      }

      // Ortak yüksek detaylı mekanik şasi
      const chassis = buildMechanicalChassis(cfg, (region) => this.getCompGroup(region, group));
      this.mechanicalChassis = chassis;
      group.add(chassis.group);
      this.wheelMeshGroups.push(...chassis.wheelMeshGroups);
      this.solidMats.push(...chassis.solidMats);

      // 3B Türk plakası (ön ve arka tampon)
      const plates = buildLicensePlatePair(shell.frontPlate, shell.rearPlate, this.plateText);
      this.licensePlates = plates;
      group.add(plates.group);

      this.scene.add(group);
      this.carGroup = group;
      return;
    }

    // Legacy kasa tipleri (minibus/kamyon/otobus/tir/motor) için geriye dönük uyumluluk
    const car = buildCarWireframe(body);
    const clsStyle: Record<1 | 2 | 3, { w: number; a: number }> = {
      1: { w: 2.0, a: 1.0 },
      2: { w: 1.3, a: 0.6 },
      3: { w: 1.0, a: 0.32 },
    };

    for (const c of [1, 2, 3] as const) {
      const { obj, mat } = this.makeLines(car.cls[c], PALETTE.schema, clsStyle[c].w, clsStyle[c].a, false);
      this.shellLineMats.push({ mat, baseOpacity: clsStyle[c].a });
      group.add(obj);
    }

    for (const zone of ["hood", "doors", "trunk", "body"] as const) {
      for (const c of [1, 2, 3] as const) {
        const { obj, mat } = this.makeLines(car.paint[zone][c], PALETTE.schema, clsStyle[c].w, clsStyle[c].a, false);
        this.shellLineMats.push({ mat, baseOpacity: clsStyle[c].a });
        group.add(obj);
      }
    }

    for (const def of Object.values(car.parts)) {
      if (!def) continue;
      const pg = new THREE.Group();
      pg.position.set(def.pivot[0], def.pivot[1], def.pivot[2]);
      for (const c of [1, 2, 3] as const) {
        const { obj, mat } = this.makeLines(def.cls[c], PALETTE.schema, clsStyle[c].w, clsStyle[c].a, false);
        this.shellLineMats.push({ mat, baseOpacity: clsStyle[c].a });
        pg.add(obj);
      }

      group.add(pg);
      this.partsRt.set(def.id, {
        id: def.id,
        label: def.label,
        group: pg,
        axis: new THREE.Vector3(...def.axis).normalize(),
        maxAngle: def.maxAngle,
        k: 0,
        open: false,
      });
    }

    for (const def of this.defs) {
      const positions = car.regions[def.id];
      const normal = this.makeLines(positions, PALETTE.schema, 1.4, 0.55, false);
      const doneMat = this.makeLineMaterial(MODE_COLOR.done, 2.4, 0.95, false);
      const suggestMat = this.makeLineMaterial(MODE_COLOR.suggest, 2.4, 0.95, true);
      const hoverMat = this.makeLineMaterial(0xffe066, 2.8, 1.0, false);

      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.doneTex,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          opacity: 0.85,
        }),
      );
      glow.position.copy(def.anchor);
      glow.scale.set(def.glowScale, def.glowScale, 1);
      glow.visible = false;

      const hitMeshes = def.hits.map((hd) => {
        const m = new THREE.Mesh(
          new THREE.SphereGeometry(hd.radius, 8, 8),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
        );
        m.position.copy(hd.center);
        m.userData.region = def.id;
        return m;
      });

      const compGroup = this.getCompGroup(def.id, group);
      normal.obj.position.sub(def.anchor);
      glow.position.sub(def.anchor);
      for (const hm of hitMeshes) hm.position.sub(def.anchor);

      compGroup.add(normal.obj, glow, ...hitMeshes);

      this.regions.set(def.id, {
        def,
        lines: normal.obj,
        normalMat: normal.mat,
        doneMat,
        suggestMat,
        hoverMat,
        glow,
        hitMeshes,
      });
      if (!this.modes.has(def.id)) this.modes.set(def.id, "off");
    }

    this.buildVolumetricSolidMeshes(body, car, group);

    group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o.userData.panelId || o.userData.region) return;
      const mat = o.material;
      if (mat instanceof THREE.MeshStandardMaterial) {
        mat.transparent = true;
        const reg = this.findOwnerRegion(o);
        this.solidMats.push({ mat, region: reg, baseOpacity: mat.opacity, baseEmissive: mat.emissive.clone() });
      }
    });

    this.scene.add(group);
    this.carGroup = group;
  }

  private findOwnerRegion(obj: THREE.Object3D): RegionId | null {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      for (const [rId, cg] of this.compGroups) {
        if (cur === cg) return rId;
      }
      cur = cur.parent;
    }
    return null;
  }

  private buildVolumetricSolidMeshes(body: BodyType, car: ReturnType<typeof buildCarWireframe>, group: THREE.Group): void {
    const cfg = car.cfg;
    const L = cfg.lift;
    const e = cfg.engine;

    // 1. MOTOR (Solid Metallic Blue Engine Block + Head + Radiator)
    const motorGroup = this.getCompGroup("motor", group);
    const mAnchor = motorGroup.position.clone();

    const engineGeo = new THREE.BoxGeometry(e.x1 - e.x0, e.y1 - e.y0, e.halfZ * 1.8);
    const engineMat = new THREE.MeshStandardMaterial({
      color: 0x2563eb, metalness: 0.75, roughness: 0.2, transparent: true, opacity: 0.92,
    });
    const engineMesh = new THREE.Mesh(engineGeo, engineMat);
    engineMesh.castShadow = true;
    engineMesh.position.set((e.x0 + e.x1) / 2 - mAnchor.x, (e.y0 + e.y1) / 2 - mAnchor.y, 0 - mAnchor.z);
    motorGroup.add(engineMesh);

    const headGeo = new THREE.BoxGeometry((e.x1 - e.x0) * 0.85, 0.12, e.halfZ * 1.4);
    const headMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.85, roughness: 0.25 });
    const headMesh = new THREE.Mesh(headGeo, headMat);
    headMesh.castShadow = true;
    headMesh.position.set((e.x0 + e.x1) / 2 - mAnchor.x, e.y1 + 0.06 - mAnchor.y, 0 - mAnchor.z);
    motorGroup.add(headMesh);

    const radX = Math.min(cfg.frontX - 0.1, e.x1 + 0.22);
    const radGeo = new THREE.BoxGeometry(0.08, e.y1 - e.y0 + 0.1, e.halfZ * 1.8);
    const radMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.5, roughness: 0.5 });
    const radMesh = new THREE.Mesh(radGeo, radMat);
    radMesh.position.set(radX - mAnchor.x, (e.y0 + e.y1) / 2 - mAnchor.y, 0 - mAnchor.z);
    motorGroup.add(radMesh);

    // 2. ŞANZIMAN (Solid Titanium Gearbox Casing)
    const gboxGeo = new THREE.BoxGeometry(0.55, 0.38, e.halfZ * 1.2);
    const gboxMat = new THREE.MeshStandardMaterial({
      color: 0x64748b, metalness: 0.8, roughness: 0.3, transparent: true, opacity: 0.9,
    });
    const gboxMesh = new THREE.Mesh(gboxGeo, gboxMat);
    gboxMesh.position.set(e.x0 - 0.28 - mAnchor.x, e.y0 + 0.08 - mAnchor.y, 0 - mAnchor.z);
    motorGroup.add(gboxMesh);

    // 3. ŞASİ (Solid Steel Subframe Rails & Crossmembers)
    const railLen = Math.abs(cfg.frontX - cfg.rearX) + 1.0;
    const railGeo = new THREE.BoxGeometry(railLen, 0.12, 0.12);
    const chassisMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.85, roughness: 0.4 });

    const railL = new THREE.Mesh(railGeo, chassisMat);
    railL.position.set((cfg.frontX + cfg.rearX) / 2, cfg.sillY - 0.04, -(cfg.bodyHalfW - 0.16));
    const railR = new THREE.Mesh(railGeo, chassisMat);
    railR.position.set((cfg.frontX + cfg.rearX) / 2, cfg.sillY - 0.04, +(cfg.bodyHalfW - 0.16));
    group.add(railL, railR);

    for (const xPos of [cfg.frontX - 0.2, (cfg.frontX + cfg.rearX) / 2, cfg.rearX + 0.2]) {
      const crossGeo = new THREE.BoxGeometry(0.12, 0.1, (cfg.bodyHalfW - 0.16) * 2);
      const crossMesh = new THREE.Mesh(crossGeo, chassisMat);
      crossMesh.position.set(xPos, cfg.sillY - 0.04, 0);
      group.add(crossMesh);
    }

    // 4. AMORTİSÖRLER & SÜSPANSİYON
    const shockGroup = this.getCompGroup("amortisor", group);
    const sAnchor = shockGroup.position.clone();
    const strutGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.42, 12);
    const strutMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.9, roughness: 0.2 });
    const coilGeo = new THREE.TorusGeometry(0.07, 0.015, 8, 16);
    const coilMat = new THREE.MeshStandardMaterial({ color: 0xef4444, metalness: 0.7, roughness: 0.3 });

    for (const sx of [cfg.frontX, cfg.rearX]) {
      for (const sz of [-cfg.bodyHalfW + 0.12, cfg.bodyHalfW - 0.12]) {
        const strut = new THREE.Mesh(strutGeo, strutMat);
        strut.position.set(sx - sAnchor.x, cfg.wheelY + 0.22 - sAnchor.y, sz - sAnchor.z);
        const coil = new THREE.Mesh(coilGeo, coilMat);
        coil.rotation.x = Math.PI / 2;
        coil.position.set(sx - sAnchor.x, cfg.wheelY + 0.22 - sAnchor.y, sz - sAnchor.z);
        shockGroup.add(strut, coil);
      }
    }

    // 5. AKÜ & ELEKTRİK SİSTEMİ
    const elecGroup = this.getCompGroup("elektrik", group);
    const elAnchor = elecGroup.position.clone();
    const battGeo = new THREE.BoxGeometry(0.28, 0.22, 0.32);
    const battMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 });
    const battMesh = new THREE.Mesh(battGeo, battMat);
    battMesh.position.set(e.x0 + 0.13 - elAnchor.x, e.y0 + 0.25 - elAnchor.y, -(e.halfZ + 0.2) - elAnchor.z);
    const termGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.04, 8);
    const termMatR = new THREE.MeshStandardMaterial({ color: 0xef4444 });
    const termMatB = new THREE.MeshStandardMaterial({ color: 0x3b82f6 });
    const termR = new THREE.Mesh(termGeo, termMatR);
    termR.position.set(e.x0 + 0.08 - elAnchor.x, e.y0 + 0.38 - elAnchor.y, -(e.halfZ + 0.28) - elAnchor.z);
    const termB = new THREE.Mesh(termGeo, termMatB);
    termB.position.set(e.x0 + 0.18 - elAnchor.x, e.y0 + 0.38 - elAnchor.y, -(e.halfZ + 0.12) - elAnchor.z);
    elecGroup.add(battMesh, termR, termB);

    // 6. KLİMA KONDENSERİ & KOMPRESÖR
    const acGroup = this.getCompGroup("klima", group);
    const acAnchor = acGroup.position.clone();
    const compGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.22, 12);
    const compMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.9, roughness: 0.2 });
    const compMesh = new THREE.Mesh(compGeo, compMat);
    compMesh.rotation.z = Math.PI / 2;
    compMesh.position.set(e.x1 + 0.02 - acAnchor.x, e.y0 + 0.12 - acAnchor.y, -0.32 - acAnchor.z);
    acGroup.add(compMesh);

    // 7. EGZOZ SİSTEMİ
    const exhGroup = this.getCompGroup("egzoz", group);
    const exAnchor = exhGroup.position.clone();
    const pipeGeo = new THREE.CylinderGeometry(0.035, 0.035, Math.abs(cfg.frontX - cfg.rearX), 12);
    const pipeMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.85, roughness: 0.3 });
    const pipeMesh = new THREE.Mesh(pipeGeo, pipeMat);
    pipeMesh.rotation.z = Math.PI / 2;
    pipeMesh.position.set((cfg.frontX + cfg.rearX) / 2 - exAnchor.x, cfg.sillY - 0.1 - exAnchor.y, -0.34 - exAnchor.z);

    const mufGeo = new THREE.BoxGeometry(0.48, 0.2, 0.32);
    const mufMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.9, roughness: 0.25 });
    const mufMesh = new THREE.Mesh(mufGeo, mufMat);
    mufMesh.position.set(cfg.rearX - 0.375 - exAnchor.x, cfg.sillY - 0.12 - exAnchor.y, -0.34 - exAnchor.z);
    exhGroup.add(pipeMesh, mufMesh);

    // 8. KABİN İÇİ & KOLTUKLAR (Kasa tipine göre özel: Motosiklet/Otobüs/Tır/Otomobil)
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75 });

    if (body === "motor") {
      // Motosiklet: Tekerlekler Z=0 üzerinde 2 adet inline; sele + yakıt deposu
      const seatGroup = new THREE.Group();
      seatGroup.position.set(-0.2, 0.62 + L, 0);
      const seatMesh = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.22), seatMat);
      const tankMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.26), chassisMat);
      tankMesh.position.set(0.45, 0.1, 0);
      seatGroup.add(seatMesh, tankMesh);
      group.add(seatGroup);
    } else {
      const cabOffset =
        body === "otobus" || body === "tir" || body === "kamyon"
          ? Math.max(...cfg.window.map((p) => p[0])) - 0.93
          : 0;

      // Vites
      const bootGeo = new THREE.ConeGeometry(0.075, 0.06, 6);
      const bootMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.85 });
      const bootMesh = new THREE.Mesh(bootGeo, bootMat);
      bootMesh.position.set(0.58 + cabOffset, cfg.sillY + 0.07 + L, 0);

      const leverGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.18, 12);
      const leverMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.1 });
      const leverMesh = new THREE.Mesh(leverGeo, leverMat);
      leverMesh.position.set(0.56 + cabOffset, cfg.sillY + 0.16 + L, 0);
      leverMesh.rotation.z = -0.15;

      const knobGeo = new THREE.SphereGeometry(0.042, 16, 16);
      const knobMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 });
      const knobMesh = new THREE.Mesh(knobGeo, knobMat);
      knobMesh.position.set(0.545 + cabOffset, cfg.sillY + 0.245 + L, 0);
      group.add(bootMesh, leverMesh, knobMesh);

      // Direksiyon
      const wheelGroup = new THREE.Group();
      wheelGroup.position.set(0.72 + cabOffset, 0.88 + L, -0.34);
      wheelGroup.rotation.z = -0.42;

      const rimGeo = new THREE.TorusGeometry(0.135, 0.018, 12, 24);
      const stMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 });
      const rimMesh = new THREE.Mesh(rimGeo, stMat);

      const hubGeo = new THREE.CylinderGeometry(0.038, 0.038, 0.03, 16);
      const hubMesh = new THREE.Mesh(hubGeo, stMat);
      hubMesh.rotation.x = Math.PI / 2;

      const colGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.24, 12);
      const colMesh = new THREE.Mesh(colGeo, stMat);
      colMesh.position.set(0.1, -0.06, 0);
      colMesh.rotation.z = 0.5;

      wheelGroup.add(rimMesh, hubMesh, colMesh);
      group.add(wheelGroup);

      // Koltuk Düzeni
      const makeSeat = (cx: number, cz: number) => {
        const sGroup = new THREE.Group();
        sGroup.position.set(cx, 0.52 + L, cz);
        const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.1, 0.42), seatMat);
        cushion.position.set(0.18, 0, 0);
        const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.54, 0.42), seatMat);
        backrest.position.set(-0.06, 0.27, 0);
        backrest.rotation.z = 0.12; // sırtlık arkaya (-X) yatar
        const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.2), seatMat);
        headrest.position.set(-0.1, 0.6, 0);
        sGroup.add(cushion, backrest, headrest);
        group.add(sGroup);
      };

      if (body === "otobus") {
        // Otobüs: Koridor boyunca çoklu yolcu koltukları
        for (let sx = -2.4; sx <= 1.4; sx += 0.65) {
          makeSeat(sx, -0.44);
          makeSeat(sx, 0.44);
        }
      } else if (body === "tir") {
        // Tır: Çekici kupa içinde sadece 2 ön koltuk (Sürücü & Yolcu)
        makeSeat(1.0, -0.38);
        makeSeat(1.0, 0.38);
      } else {
        // Otomobil / Minibüs / Kamyon koltukları (4 koltuk)
        makeSeat(0.1, -0.34);
        makeSeat(0.1, 0.34);
        makeSeat(-0.72, -0.34);
        makeSeat(-0.72, 0.34);
      }

      // Torpido
      const dashX = 0.98 + cabOffset;
      const dashGeo = new THREE.BoxGeometry(0.24, 0.28, (cfg.bodyHalfW - 0.1) * 2);
      const dashMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 });
      const dashMesh = new THREE.Mesh(dashGeo, dashMat);
      dashMesh.position.set(dashX, 0.83 + L, 0);
      group.add(dashMesh);
    }

    // Tır dorse kaldırıldı (çıplak çekici)


    // 9. TEKERLEKLER & FREN DİSKLERİ
    const brakeGroup = this.getCompGroup("fren", group);
    const lastikGroup = this.getCompGroup("lastik", group);
    const bAnchor = brakeGroup.position.clone();
    const lAnchor = lastikGroup.position.clone();

    const wheelXList = body === "motor"
      ? [{ x: cfg.frontX, z: 0 }, { x: cfg.rearX, z: 0 }]
      : [
        { x: cfg.frontX, z: cfg.bodyHalfW },
        { x: cfg.frontX, z: -cfg.bodyHalfW },
        { x: cfg.rearX, z: cfg.bodyHalfW },
        { x: cfg.rearX, z: -cfg.bodyHalfW },
      ];
    const wW = cfg.wheelR * 0.62;
    const tireGeo = new THREE.CylinderGeometry(cfg.wheelR, cfg.wheelR, wW, 28, 1, true);
    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x0b1220, roughness: 0.95, metalness: 0.05, side: THREE.DoubleSide,
    });
    const barrelGeo = new THREE.CylinderGeometry(cfg.wheelR * 0.64, cfg.wheelR * 0.64, wW * 0.86, 20, 1, true);
    const barrelMat = new THREE.MeshStandardMaterial({
      color: 0x1b2432, metalness: 0.65, roughness: 0.45, side: THREE.DoubleSide,
    });
    const discGeo = new THREE.CylinderGeometry(cfg.wheelR * 0.57, cfg.wheelR * 0.57, 0.024, 24);
    const discMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.92, roughness: 0.2 });
    const calGeo = new THREE.BoxGeometry(0.1, 0.12, 0.08);
    const calMat = new THREE.MeshStandardMaterial({ color: 0xef4444, metalness: 0.6, roughness: 0.3 });

    for (const w of wheelXList) {
      const side = w.z > 0 ? 1 : w.z < 0 ? -1 : 0;
      const wGroup = new THREE.Group();
      wGroup.position.set(w.x - lAnchor.x, cfg.wheelY - lAnchor.y, w.z - (side * wW) / 2 - lAnchor.z);
      wGroup.rotation.x = Math.PI / 2;

      const tire = new THREE.Mesh(tireGeo, tireMat);
      const barrel = new THREE.Mesh(barrelGeo, barrelMat);
      wGroup.add(tire, barrel);
      lastikGroup.add(wGroup);
      this.wheelMeshGroups.push(wGroup);

      const dGroup = new THREE.Group();
      dGroup.position.set(w.x - bAnchor.x, cfg.wheelY - bAnchor.y, w.z - (side * wW) / 2 - bAnchor.z);
      dGroup.rotation.x = Math.PI / 2;
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.position.y = (side || 1) * wW * 0.08;
      const cal = new THREE.Mesh(calGeo, calMat);
      cal.position.set(0.08, (side || 1) * wW * 0.08, 0.04);
      dGroup.add(disc, cal);
      brakeGroup.add(dGroup);
    }

    // 10. KAPORTA HACMİ (Solid Volumetric Panels — motosiklette kaporta paneli yok)
    this.panelMeshes.clear();
    if (body === "motor") return;

    const makePanelMesh = (
      id: string, geo: THREE.BufferGeometry, parent: THREE.Group, pos?: [number, number, number], rotZ = 0,
    ) => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x475569, metalness: 0.1, roughness: 0.78, transparent: true, opacity: 0.65,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = this.sceneMode === "body";
      mesh.userData.panelId = id;
      if (pos) mesh.position.set(pos[0], pos[1], pos[2]);
      if (rotZ !== 0) mesh.rotation.z = rotZ;
      parent.add(mesh);
      this.panelMeshes.set(id, mesh);
    };

    const hoodDef = this.partsRt.get("hood");
    if (hoodDef) {
      const p0 = cfg.profile[cfg.hoodIdx[0]];
      const p1 = cfg.profile[cfg.hoodIdx[cfg.hoodIdx.length - 1]];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const len = Math.hypot(dx, dy);
      const hW = cfg.bodyHalfW * 0.82;
      const hGeo = new THREE.BoxGeometry(len, 0.04, hW * 2);
      makePanelMesh("kaput", hGeo, hoodDef.group, [dx / 2, dy / 2 + 0.01, 0], Math.atan2(dy, dx));
    }

    const trunkDef = this.partsRt.get("trunk");
    if (trunkDef) {
      const p0 = cfg.profile[cfg.tailIdx[0]];
      const p1 = cfg.profile[cfg.tailIdx[cfg.tailIdx.length - 1]];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const len = Math.hypot(dx, dy);
      const tW = cfg.bodyHalfW * 0.84;
      const tGeo = new THREE.BoxGeometry(len, 0.04, tW * 2);
      makePanelMesh("bagaj", tGeo, trunkDef.group, [dx / 2, dy / 2 + 0.01, 0], Math.atan2(p0[1] - p1[1], p0[0] - p1[0]));
    }

    const winXMax = Math.max(...cfg.window.map((p) => p[0]));
    const frontDoorLen = Math.abs(cfg.doorSeams[0] - winXMax);
    const rearDoorLen = Math.abs(cfg.doorSeams[1] - cfg.doorSeams[0]);
    const doorH = cfg.beltY - (cfg.sillY + 0.03);

    const doorFL = this.partsRt.get("doorFL");
    if (doorFL && frontDoorLen > 0.1) {
      const dGeo = new THREE.BoxGeometry(frontDoorLen, doorH, 0.05);
      makePanelMesh("sol-on-kapi", dGeo, doorFL.group, [car.parts.doorFL!.hit.center[0], doorH / 2, 0]);
    }

    const doorFR = this.partsRt.get("doorFR");
    if (doorFR && frontDoorLen > 0.1) {
      const dGeo = new THREE.BoxGeometry(frontDoorLen, doorH, 0.05);
      makePanelMesh("sag-on-kapi", dGeo, doorFR.group, [car.parts.doorFR!.hit.center[0], doorH / 2, 0]);
    }

    const doorRL = this.partsRt.get("doorRL");
    if (doorRL && rearDoorLen > 0.35) {
      const dGeo = new THREE.BoxGeometry(rearDoorLen, doorH, 0.05);
      makePanelMesh("sol-arka-kapi", dGeo, doorRL.group, [car.parts.doorRL!.hit.center[0], doorH / 2, 0]);
    }

    const doorRR = this.partsRt.get("doorRR");
    if (doorRR && rearDoorLen > 0.35) {
      const dGeo = new THREE.BoxGeometry(rearDoorLen, doorH, 0.05);
      makePanelMesh("sag-arka-kapi", dGeo, doorRR.group, [car.parts.doorRR!.hit.center[0], doorH / 2, 0]);
    }

    const roofWinMaxY = Math.max(...cfg.window.map((p) => p[1])) + 0.02;
    const roofWinMinX = Math.min(...cfg.window.map((p) => p[0]));
    const roofWinMaxX = Math.max(...cfg.window.map((p) => p[0]));
    const roofCenterX = (roofWinMinX + roofWinMaxX) / 2;
    const roofLenX = Math.max(roofWinMaxX - roofWinMinX + 0.18, 0.5);
    const roofGeo = new THREE.BoxGeometry(roofLenX, 0.04, cfg.glassZ * 2);
    makePanelMesh("tavan", roofGeo, group, [roofCenterX, roofWinMaxY, 0]);

    const noseX = cfg.profile[cfg.profile.length - 1][0];
    const rearX = cfg.profile[0][0];
    const frontBumperGeo = new THREE.BoxGeometry(0.3, 0.4, cfg.bodyHalfW * 2);
    makePanelMesh("on-tampon", frontBumperGeo, group, [noseX - 0.15, cfg.sillY + 0.15, 0]);

    const rearBumperGeo = new THREE.BoxGeometry(0.3, 0.4, cfg.bodyHalfW * 2);
    makePanelMesh("arka-tampon", rearBumperGeo, group, [rearX + 0.15, cfg.sillY + 0.15, 0]);

    const fenderFrontGeo = new THREE.BoxGeometry(0.6, 0.45, 0.06);
    makePanelMesh("sol-on-camurluk", fenderFrontGeo, group, [cfg.frontX, cfg.sillY + 0.25, -cfg.bodyHalfW]);
    makePanelMesh("sag-on-camurluk", fenderFrontGeo, group, [cfg.frontX, cfg.sillY + 0.25, cfg.bodyHalfW]);

    const fenderRearGeo = new THREE.BoxGeometry(0.6, 0.45, 0.06);
    makePanelMesh("sol-arka-camurluk", fenderRearGeo, group, [cfg.rearX, cfg.sillY + 0.25, -cfg.bodyHalfW]);
    makePanelMesh("sag-arka-camurluk", fenderRearGeo, group, [cfg.rearX, cfg.sillY + 0.25, cfg.bodyHalfW]);
  }

  private disposeCar(): void {
    if (!this.carGroup) return;
    if (this.xrayShell || this.mechanicalChassis || this.licensePlates) {
      // V2 modülleri kendi geometri/materyal/dokularını güvenle temizler
      this.xrayShell?.dispose();
      this.mechanicalChassis?.dispose();
      this.licensePlates?.dispose();
      this.xrayShell = null;
      this.mechanicalChassis = null;
      this.licensePlates = null;
      if (this.skidMesh) this.skidMesh.geometry.dispose();
      for (const rt of this.regions.values()) {
        rt.glow.material.dispose();
        for (const hm of rt.hitMeshes) {
          hm.geometry.dispose();
          (hm.material as THREE.Material).dispose();
        }
      }
    } else {
      this.carGroup.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof LineSegments2) o.geometry.dispose();
        if (o instanceof THREE.Sprite) o.material.dispose();
        if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
      });
    }
    for (const m of this.carMaterials) m.dispose();
    this.carMaterials = [];
    this.scene.remove(this.carGroup);
    this.carGroup = null;
    this.autoOpenedCover = null;
    this.skidMesh = null;
    this.regions.clear();
    this.partsRt.clear();
    this.panelMeshes.clear();
    this.compGroups.clear();
    this.shellLineMats = [];
    this.solidMats = [];
    this.wheelMeshGroups = [];
  }

  private setNdcFromEvent(e: PointerEvent): THREE.Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
  }

  private onPointerMove(e: PointerEvent, glCanvas: HTMLCanvasElement): void {
    if (this.downAt && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) >= 4) {
      this.setHoveredRegion(null);
      this.setHoveredPanel(null);
      this.pins.setBodyHoverLabel(null);
      return;
    }

    this.raycaster.setFromCamera(this.setNdcFromEvent(e), this.camera);

    if (this.sceneMode === "body") {
      const panels = [...this.panelMeshes.values()].filter((m) => m.visible);
      const hit = this.raycaster.intersectObjects(panels, false)[0];
      if (hit) {
        const panelId = hit.object.userData.panelId as string;
        this.setHoveredPanel(panelId);
        const rect = this.container.getBoundingClientRect();
        this.pins.setBodyHoverLabel(
          this.getPanelTooltip?.(panelId) ?? panelId,
          e.clientX - rect.left,
          e.clientY - rect.top,
        );
        glCanvas.style.cursor = this.canEdit ? "pointer" : "";
      } else {
        this.setHoveredPanel(null);
        this.pins.setBodyHoverLabel(null);
        glCanvas.style.cursor = "";
      }
      return;
    }

    const regionMeshes = [...this.regions.values()].flatMap((r) => r.hitMeshes);
    const regionHit = this.raycaster.intersectObjects(regionMeshes, false)[0];
    if (regionHit) {
      const rId = regionHit.object.userData.region as RegionId;
      this.setHoveredRegion(rId);
      glCanvas.style.cursor = "pointer";
    } else {
      this.setHoveredRegion(null);
      glCanvas.style.cursor = "";
    }
  }

  private pick(e: PointerEvent): void {
    this.raycaster.setFromCamera(this.setNdcFromEvent(e), this.camera);

    if (this.sceneMode === "body") {
      const panels = [...this.panelMeshes.values()].filter((m) => m.visible);
      const hit = this.raycaster.intersectObjects(panels, false)[0];
      if (hit && this.canEdit) {
        const panelId = hit.object.userData.panelId as string;
        this.onBodyPanelClicked?.(panelId);
      }
      return;
    }

    const regionMeshes = [...this.regions.values()].flatMap((r) => r.hitMeshes);
    const regionHit = this.raycaster.intersectObjects(regionMeshes, false)[0];
    if (regionHit) {
      const rId = regionHit.object.userData.region as RegionId;
      this.selectRegion(rId);
      return;
    }

    if (this.focusedRegion !== null) {
      this.focusRegion(null);
    }
  }

  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) {
      this.setRunning(false);
      return;
    }
    const dpr = this.pixelRatio();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    for (const m of this.carMaterials) m.resolution.set(w, h);
    this.pins.resize(w, h, dpr);
    this.syncOverlayLayout();
    // Boyut değişimi tuvali temizler; sonraki kareye kadar boş görünmesin
    if (this.warmUps === 0) this.renderer.render(this.scene, this.camera);
    this.setRunning(true);
  }

  /** Mekanik parçanın bölge durumuna göre ışıması. */
  private applySolidEmissive(s: MechanicalMatEntry, mode: RegionMode, highlighted: boolean, pulse: number): void {
    if (highlighted) {
      s.mat.emissive.setHex(0x6b4f00);
      s.mat.emissiveIntensity = 0.72;
    } else if (mode === "done") {
      s.mat.emissive.setHex(0x6a4300);
      s.mat.emissiveIntensity = 0.52;
    } else if (mode === "suggest") {
      s.mat.emissive.setHex(0x804f0a);
      s.mat.emissiveIntensity = 0.45 * pulse;
    } else {
      s.mat.emissive.copy(s.baseEmissive);
      s.mat.emissiveIntensity = 0;
    }
  }

  private frame(t: number): void {
    if (this.warmUps > 0) return;
    this.watchSpeed(t);
    const dt = this.lastFrameTime > 0 ? Math.min((t - this.lastFrameTime) / 1000, 0.05) : 1 / 60;
    this.lastFrameTime = t;

    if (this.tween) {
      const k = Math.min(1, (t - this.tween.t0) / this.tween.dur);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      this.target.lerpVectors(this.tween.tg0, this.tween.tg1, e);
      this.controls.target.copy(this.target);
      this.applySpherical(
        this.tween.az0 + (this.tween.az1 - this.tween.az0) * e,
        this.tween.pol0 + (this.tween.pol1 - this.tween.pol0) * e,
        this.tween.r0 + (this.tween.r1 - this.tween.r0) * e,
      );
      if (k >= 1) this.tween = null;
    }

    // 1. Araba giriş (Drive-In) animasyonu
    if (this.driveInAnim.active && this.carGroup) {
      const elapsed = (t - this.driveInAnim.startTime) / this.driveInAnim.duration;
      if (elapsed >= 1) {
        this.driveInAnim.active = false;
        this.carGroup.position.x = 0;
        this.carGroup.rotation.z = 0;
        if (this.skidMesh) (this.skidMesh.material as LineMaterial).opacity = 0;
      } else {
        const e = 1 - Math.pow(1 - elapsed, 3.5);
        const currX = this.driveInAnim.startX * (1 - e);
        const deltaX = currX - this.carGroup.position.x;
        this.carGroup.position.x = currX;

        for (const wg of this.wheelMeshGroups) {
          wg.rotateY(-deltaX / Math.max(this.currentWheelR, 0.1));
        }

        if (this.skidMesh && elapsed > 0.35) {
          (this.skidMesh.material as LineMaterial).opacity = Math.sin(((elapsed - 0.35) / 0.65) * Math.PI) * 0.6;
        }

        if (elapsed > 0.5) {
          this.carGroup.rotation.z = Math.sin((elapsed - 0.5) * Math.PI * 2) * -0.018 * (1 - elapsed);
        }
      }
    }

    this.contactShadow.position.x = (this.contactShadow.userData.centerX as number) + (this.carGroup?.position.x ?? 0);

    // 2. Yerinde X-Ray odaklanma ve Kaporta mod geçişi (parçalar yerinden kopmaz)
    const xSmooth = this.reduced ? 1 : 1 - Math.exp(-8 * dt);
    const hasFocus = this.focusedRegion !== null;
    const isBodyMode = this.sceneMode === "body";
    const shellGoal = isBodyMode ? 0.36 : hasFocus ? 0.18 : 1.0;
    for (const s of this.shellLineMats) {
      const targetOp = s.baseOpacity * shellGoal;
      s.mat.opacity += (targetOp - s.mat.opacity) * xSmooth;
    }
    if (this.xrayShell) {
      const glassGoal = isBodyMode ? 0.18 : hasFocus ? 0.22 : 1.0;
      for (const sm of this.xrayShell.shaderMats) {
        const cur = sm.mat.uniforms.uOpacity.value as number;
        sm.mat.uniforms.uOpacity.value = cur + (sm.baseOpacity * glassGoal - cur) * xSmooth;
      }
    }
    const pulse = this.reduced ? 0.85 : 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(t / 350));
    for (const s of this.solidMats) {
      const mode = s.region ? this.modes.get(s.region) ?? "off" : "off";
      const isFocusedOrHover = s.region !== null && (s.region === this.focusedRegion || s.region === this.hoveredRegion);
      const active = !hasFocus || isFocusedOrHover;
      const mult = isBodyMode ? 0.36 : active ? 1.0 : s.region === null ? 0.14 : 0.18;
      const targetOp = s.baseOpacity * mult;
      s.mat.opacity += (targetOp - s.mat.opacity) * xSmooth;

      this.applySolidEmissive(s, isBodyMode ? "off" : mode, isFocusedOrHover && !isBodyMode, pulse);
    }
    for (const [rId, rt] of this.regions) {
      if (!rt.normalMat) continue;
      const active = !hasFocus || rId === this.focusedRegion || rId === this.hoveredRegion;
      const targetOp = active ? 0.55 : 0.18;
      rt.normalMat.opacity += (targetOp - rt.normalMat.opacity) * xSmooth;
    }

    // Açılır parçaların menteşe animasyonu
    const partSmooth = 1 - Math.exp(-9 * dt);
    for (const rt of this.partsRt.values()) {
      const goal = rt.open ? 1 : 0;
      if (Math.abs(rt.k - goal) > 0.0015) {
        rt.k += (goal - rt.k) * (this.reduced ? 1 : partSmooth);
        if (Math.abs(rt.k - goal) <= 0.0015) rt.k = goal;
        const s = rt.k * rt.k * (3 - 2 * rt.k); // smoothstep
        rt.group.setRotationFromAxisAngle(rt.axis, rt.maxAngle * s);
      }
    }

    this.controls.autoRotate =
      this.settings.autoRotate &&
      !this.reduced &&
      !this.tween &&
      !this.focusedRegion &&
      !this.hoveredRegion &&
      t - this.lastInteract > 4000;
    this.controls.update();

    // öneri durumundaki bölgelerde nabız
    for (const rt of this.regions.values()) {
      if ((this.modes.get(rt.def.id) ?? "off") !== "suggest") continue;
      const a = this.reduced ? 0.85 : 0.6 + 0.35 * (0.5 + 0.5 * Math.sin(t / 350));
      if (rt.suggestMat) rt.suggestMat.opacity = a;
      (rt.glow.material as THREE.SpriteMaterial).opacity = this.reduced ? 0.6 : a * 0.68;
    }

    this.renderer.render(this.scene, this.camera);
    this.pins.update(this.camera, this.defs, this.modes, {
      visible: this.settings.pins && this.sceneMode === "mechanical",
      focused: this.focusedRegion,
      hovered: this.hoveredRegion,
    });
  }
}
