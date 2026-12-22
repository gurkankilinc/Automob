import * as THREE from "three";
import type { BodyCfg, RegionId } from "./carWireframe";
import { getPartKit, loadPartKit, type PartKit } from "./partKit";

export interface MechanicalMatEntry {
  mat: THREE.MeshStandardMaterial;
  region: RegionId | null;
  baseOpacity: number;
  baseEmissive: THREE.Color;
}

export interface MechanicalChassisResult {
  group: THREE.Group;
  wheelMeshGroups: THREE.Group[];
  solidMats: MechanicalMatEntry[];
  dispose: () => void;
}

/** Helisel helezon yay eğrisi — gerçek 3B amortisör yayı geometrisi için. */
class HelixCurve extends THREE.Curve<THREE.Vector3> {
  constructor(
    private radius: number,
    private height: number,
    private turns: number,
  ) {
    super();
  }
  getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const a = t * Math.PI * 2 * this.turns;
    return target.set(
      Math.cos(a) * this.radius,
      t * this.height,
      Math.sin(a) * this.radius,
    );
  }
}

/**
 * Tek ortak, yüksek detaylı, parametrik mekanik şasi:
 * - Hiçbir dairesel parça (tekerlek, disk, kasnak, helezon yay) non-uniform ölçeklenmez.
 * - Her kasa arketipinin (Sedan, Hatchback, SUV, Panelvan, Pick-up) aks mesafesine
 *   ve iz genişliğine rijit alt montajlarla otomatik hizalanır.
 * - Motor, tekerlek, fren ve koltuklar önce basit geometriyle kurulur; Blender parça kiti
 *   (bkz. partKit.ts) yüklenince yerlerine geçer. Kit yüklenemezse basit geometri kalır.
 */
export function buildMechanicalChassis(
  cfg: BodyCfg,
  getCompGroup: (region: RegionId) => THREE.Group,
): MechanicalChassisResult {
  const group = new THREE.Group();
  const wheelMeshGroups: THREE.Group[] = [];
  const solidMats: MechanicalMatEntry[] = [];
  const disposables: { dispose: () => void }[] = [];
  /** Kit gelince çalışacak değişimler — her biri kendi yer tutucularını kaldırır. */
  const kitSwaps: ((kit: PartKit) => void)[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };

  const makeMat = (
    region: RegionId | null,
    params: THREE.MeshStandardMaterialParameters,
  ): THREE.MeshStandardMaterial => {
    const opacity = params.opacity ?? 1.0;
    const mat = new THREE.MeshStandardMaterial({
      ...params,
      transparent: true,
      opacity,
    });
    solidMats.push({
      mat,
      region,
      baseOpacity: opacity,
      baseEmissive: mat.emissive.clone(),
    });
    disposables.push(mat);
    return mat;
  };

  const addLocal = (
    parent: THREE.Group,
    obj: THREE.Object3D,
    wx: number,
    wy: number,
    wz: number,
  ): void => {
    obj.position.set(wx - parent.position.x, wy - parent.position.y, wz - parent.position.z);
    parent.add(obj);
  };

  const kitMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, scale = 1): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.scale.setScalar(scale);
    return m;
  };

  const makeTube = (
    pts: [number, number, number][],
    radius: number,
    mat: THREE.Material,
    tubularSegments = 20,
    radialSegments = 8,
  ): THREE.Mesh => {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    const geo = trackGeo(new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false));
    return new THREE.Mesh(geo, mat);
  };

  const e = cfg.engine;
  const emx = (e.x0 + e.x1) / 2;
  const eLen = e.x1 - e.x0;
  const eH = e.y1 - e.y0;
  const midX = (cfg.frontX + cfg.rearX) / 2;
  const frameZ = cfg.bodyHalfW - 0.28;
  const L = cfg.lift;

  // ==================== 1. ŞASİ TAŞIYICI İSKELET & AKTARMA ====================
  const steelMat = makeMat(null, { color: 0x1e293b, metalness: 0.78, roughness: 0.42, opacity: 0.88 });
  const darkMetalMat = makeMat(null, { color: 0x334155, metalness: 0.82, roughness: 0.34, opacity: 0.9 });

  const railLen = cfg.frontX - cfg.rearX + 0.96;
  const railGeo = trackGeo(new THREE.BoxGeometry(railLen, 0.085, 0.08));
  for (const s of [-1, 1] as const) {
    const rail = new THREE.Mesh(railGeo, steelMat);
    rail.position.set(midX, cfg.sillY - 0.02, s * frameZ);
    rail.castShadow = true;
    group.add(rail);
  }
  const crossGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.075, frameZ * 2));
  for (const cx of [cfg.frontX - 0.16, midX + 0.2, midX - 0.35, cfg.rearX + 0.16]) {
    const cross = new THREE.Mesh(crossGeo, steelMat);
    cross.position.set(cx, cfg.sillY - 0.02, 0);
    group.add(cross);
  }
  // Şaft ve arka diferansiyel
  const shaftLen = Math.max(0.4, Math.abs(e.x0 - cfg.rearX) - 0.1);
  const shaftGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.028, shaftLen, 12));
  const shaft = new THREE.Mesh(shaftGeo, darkMetalMat);
  shaft.rotation.z = Math.PI / 2;
  shaft.position.set((e.x0 + cfg.rearX) / 2, cfg.sillY - 0.04, 0);
  group.add(shaft);
  const diffGeo = trackGeo(new THREE.SphereGeometry(0.095, 14, 12));
  const diff = new THREE.Mesh(diffGeo, darkMetalMat);
  diff.position.set(cfg.rearX, cfg.wheelY - 0.06, 0);
  group.add(diff);

  // Yakıt deposu
  const tankGeo = trackGeo(new THREE.BoxGeometry(0.56, 0.16, 0.68));
  const tank = new THREE.Mesh(tankGeo, steelMat);
  tank.position.set(cfg.rearX + 0.42, cfg.sillY + 0.02, 0.12);
  group.add(tank);

  // ==================== 2. MOTOR & SOĞUTMA (motor) ====================
  const motorGroup = getCompGroup("motor");
  const aluBlockMat = makeMat("motor", { color: 0x4b6488, metalness: 0.82, roughness: 0.28, opacity: 0.96 });
  const valveCoverMat = makeMat("motor", { color: 0x2563eb, metalness: 0.68, roughness: 0.26, opacity: 0.98 });
  const radMat = makeMat("motor", { color: 0x64748b, metalness: 0.78, roughness: 0.36, opacity: 0.95 });
  const hoseMat = makeMat("motor", { color: 0x1e293b, metalness: 0.12, roughness: 0.72, opacity: 0.95 });
  const tankCoolantMat = makeMat("motor", { color: 0xe2e8f0, metalness: 0.08, roughness: 0.35, opacity: 0.72 });
  const motorMetalMat = makeMat("motor", { color: 0x94a3b8, metalness: 0.88, roughness: 0.22, opacity: 0.96 });
  const motorGoldMat = makeMat("motor", { color: 0xf59e0b, metalness: 0.75, roughness: 0.28, opacity: 0.96 });

  // Motor bloğu + karter
  const blockMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(eLen * 0.96, eH * 0.82, e.halfZ * 1.48)),
    aluBlockMat,
  );
  blockMesh.castShadow = true;
  addLocal(motorGroup, blockMesh, emx, e.y0 + eH * 0.46, 0);

  const sumpMat = makeMat("motor", { color: 0x1e293b, metalness: 0.7, roughness: 0.45 });
  const sumpMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(eLen * 0.82, 0.13, e.halfZ * 1.15)),
    sumpMat,
  );
  addLocal(motorGroup, sumpMesh, emx, e.y0 - 0.04, 0);

  // Yağ filtresi
  const oilFilter = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.046, 0.046, 0.11, 14)), motorGoldMat);
  addLocal(motorGroup, oilFilter, e.x1 - 0.12, e.y0 - 0.05, e.halfZ * 0.68);

  // Silindir kapağı & DOHC külbütör kapağı (kaburgalı)
  const headMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(eLen * 0.88, 0.1, e.halfZ * 1.24)),
    motorMetalMat,
  );
  addLocal(motorGroup, headMesh, emx, e.y1 - 0.02, 0);

  const coverMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(eLen * 0.82, 0.075, e.halfZ * 0.95)),
    valveCoverMat,
  );
  addLocal(motorGroup, coverMesh, emx, e.y1 + 0.065, 0);

  // Yağ kapağı
  const oilCap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 0.032, 12)), hoseMat);
  addLocal(motorGroup, oilCap, e.x0 + 0.14, e.y1 + 0.115, 0.09);

  // Emme manifoldu: plenum + 4 kıvrımlı runner borusu
  const plenum = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.048, 0.048, eLen * 0.72, 14)), motorMetalMat);
  plenum.rotation.z = Math.PI / 2;
  addLocal(motorGroup, plenum, emx, e.y1 + 0.095, -e.halfZ * 0.68);
  const runners: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const rx = e.x0 + 0.1 + (i / 3) * (eLen - 0.2);
    const runner = makeTube(
      [
        [rx, e.y1 + 0.095, -e.halfZ * 0.68],
        [rx, e.y1 + 0.16, -e.halfZ * 0.42],
        [rx, e.y1 + 0.03, -e.halfZ * 0.22],
      ],
      0.022,
      motorMetalMat,
      12,
      8,
    );
    runner.position.sub(motorGroup.position);
    motorGroup.add(runner);
    runners.push(runner);
  }

  // Şanzıman gövdesi (konik — geniş ucu motora bakar)
  const gbox = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.11, 0.16, 0.44, 14)),
    motorMetalMat,
  );
  gbox.rotation.z = Math.PI / 2;
  addLocal(motorGroup, gbox, e.x0 - 0.22, e.y0 + 0.08, 0);

  kitSwaps.push((kit) => {
    motorGroup.remove(blockMesh, sumpMesh, headMesh, coverMesh, plenum, gbox, ...runners);
    const pieces: [THREE.BufferGeometry, THREE.Material][] = [
      [kit.engine_block, aluBlockMat],
      [kit.engine_sump, sumpMat],
      [kit.engine_head, motorMetalMat],
      [kit.engine_cover, valveCoverMat],
      [kit.engine_gearbox, motorMetalMat],
    ];
    for (const [geo, mat] of pieces) {
      const m = kitMesh(geo, mat, eLen / 0.55); // kit 0,55 m nominal uzunlukta modellendi
      m.castShadow = true;
      addLocal(motorGroup, m, emx, e.y1, 0);
    }
  });

  // Ön kasnak & V kayışı takımı
  const pulleyX = e.x1 + 0.015;
  const pulleys: [number, number, number][] = [
    [e.y0 + 0.1, 0, 0.082],
    [e.y1 - 0.03, -0.14, 0.056],
    [e.y1 - 0.05, 0.17, 0.048],
    [e.y0 + 0.16, -0.19, 0.052],
  ];
  for (const [py, pz, pr] of pulleys) {
    const pMesh = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(pr, pr, 0.034, 16)), motorMetalMat);
    pMesh.rotation.z = Math.PI / 2;
    addLocal(motorGroup, pMesh, pulleyX, py, pz);
  }
  const beltPts: [number, number, number][] = [
    [pulleyX, e.y0 + 0.02, 0.03],
    [pulleyX, e.y1 - 0.05, 0.21],
    [pulleyX, e.y1 + 0.02, -0.14],
    [pulleyX, e.y0 + 0.16, -0.24],
    [pulleyX, e.y0 + 0.02, 0.03],
  ];
  const belt = makeTube(beltPts, 0.012, hoseMat, 26, 6);
  belt.position.sub(motorGroup.position);
  motorGroup.add(belt);

  // Radyatör çekirdeği + fan kanatları + üst hortum + genleşme kabı
  const radX = Math.min(cfg.frontX + 0.42, e.x1 + 0.25);
  const radCore = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.055, eH + 0.08, e.halfZ * 1.9)),
    radMat,
  );
  addLocal(motorGroup, radCore, radX, (e.y0 + e.y1) / 2, 0);

  const fanShroud = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.15, 0.014, 8, 22)),
    hoseMat,
  );
  fanShroud.rotation.y = Math.PI / 2;
  addLocal(motorGroup, fanShroud, radX - 0.05, (e.y0 + e.y1) / 2, 0);
  const bladeGeo = trackGeo(new THREE.BoxGeometry(0.012, 0.14, 0.032));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const blade = new THREE.Mesh(bladeGeo, hoseMat);
    blade.position.set(
      radX - 0.05 - motorGroup.position.x,
      (e.y0 + e.y1) / 2 + Math.cos(a) * 0.075 - motorGroup.position.y,
      Math.sin(a) * 0.075 - motorGroup.position.z,
    );
    blade.rotation.x = a;
    motorGroup.add(blade);
  }
  const upperHose = makeTube(
    [
      [e.x1 - 0.04, e.y1 - 0.01, 0.13],
      [e.x1 + 0.12, e.y1 + 0.05, 0.18],
      [radX - 0.02, e.y1 - 0.02, 0.21],
    ],
    0.022,
    hoseMat,
    14,
    8,
  );
  upperHose.position.sub(motorGroup.position);
  motorGroup.add(upperHose);

  const coolantTank = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.082, 14, 12)), tankCoolantMat);
  addLocal(motorGroup, coolantTank, e.x1 + 0.06, e.y0 + 0.27, e.halfZ + 0.2);

  // ==================== 3. LASTİK & JANT (lastik) ====================
  const lastikGroup = getCompGroup("lastik");
  const wR = cfg.wheelR;
  const wW = wR * 0.62;
  const rimR = wR * 0.65;
  const tireMat = makeMat("lastik", { color: 0x0e131b, metalness: 0.06, roughness: 0.9, opacity: 0.98 });
  const alloyMat = makeMat("lastik", { color: 0xcbd5e1, metalness: 0.88, roughness: 0.2, opacity: 0.98 });
  const rimDarkMat = makeMat("lastik", { color: 0x1e293b, metalness: 0.72, roughness: 0.35, opacity: 0.96 });

  // LatheGeometry ile yuvarlatılmış yanaklı gerçekçi lastik kesiti
  const tireProfile: THREE.Vector2[] = [
    new THREE.Vector2(rimR * 0.98, -wW * 0.44),
    new THREE.Vector2(wR * 0.84, -wW * 0.5),
    new THREE.Vector2(wR * 0.96, -wW * 0.46),
    new THREE.Vector2(wR, -wW * 0.36),
    new THREE.Vector2(wR, wW * 0.36),
    new THREE.Vector2(wR * 0.96, wW * 0.46),
    new THREE.Vector2(wR * 0.84, wW * 0.5),
    new THREE.Vector2(rimR * 0.98, wW * 0.44),
    new THREE.Vector2(rimR * 0.96, -wW * 0.44),
  ];
  const tireGeo = trackGeo(new THREE.LatheGeometry(tireProfile, 30));
  const barrelGeo = trackGeo(new THREE.CylinderGeometry(rimR * 0.98, rimR * 0.98, wW * 0.86, 26, 1, true));
  const lipGeo = trackGeo(new THREE.TorusGeometry(rimR * 0.97, 0.014, 10, 28));
  const hubGeo = trackGeo(new THREE.CylinderGeometry(wR * 0.19, wR * 0.21, 0.07, 16));
  const lugGeo = trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 6));
  const spokeGeo = trackGeo(new THREE.BoxGeometry(rimR * 0.78, 0.022, 0.024));

  const wheelPositions: { x: number; z: number; front: boolean; side: -1 | 1 }[] = [
    { x: cfg.frontX, z: -cfg.bodyHalfW + 0.04, front: true, side: -1 },
    { x: cfg.frontX, z: cfg.bodyHalfW - 0.04, front: true, side: 1 },
    { x: cfg.rearX, z: -cfg.bodyHalfW + 0.04, front: false, side: -1 },
    { x: cfg.rearX, z: cfg.bodyHalfW - 0.04, front: false, side: 1 },
  ];

  // ==================== 4. FREN SİSTEMİ (fren) ====================
  const brakeGroup = getCompGroup("fren");
  const rotorMat = makeMat("fren", { color: 0xa8b3c2, metalness: 0.92, roughness: 0.24, opacity: 0.98 });
  const caliperMat = makeMat("fren", { color: 0xef4444, metalness: 0.58, roughness: 0.28, opacity: 0.98 });
  const rearRotorMat = makeMat(null, { color: 0x94a3b8, metalness: 0.88, roughness: 0.28, opacity: 0.92 });
  const hatMat = makeMat("fren", { color: 0x475569, metalness: 0.82, roughness: 0.34, opacity: 0.96 });
  const boosterMat = makeMat("fren", { color: 0x1e293b, metalness: 0.4, roughness: 0.5, opacity: 0.95 });
  const reservoirMat = makeMat("fren", { color: 0xe2e8f0, metalness: 0.08, roughness: 0.35, opacity: 0.72 });
  const rotorGeo = trackGeo(new THREE.CylinderGeometry(wR * 0.54, wR * 0.54, 0.024, 28));
  const rotorHatGeo = trackGeo(new THREE.CylinderGeometry(wR * 0.26, wR * 0.28, 0.04, 16));
  const caliperGeo = trackGeo(new THREE.BoxGeometry(0.09, 0.135, 0.072));

  for (const w of wheelPositions) {
    const wCenterZ = w.z - w.side * (wW * 0.42);
    const wGroup = new THREE.Group();
    // Tekerlek dönme ekseni Z olduğundan LatheGeometry'yi X etrafında PI/2 döndürüyoruz.
    wGroup.rotation.x = Math.PI / 2;

    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    const barrel = new THREE.Mesh(barrelGeo, rimDarkMat);
    wGroup.add(tire, barrel);

    const outY = w.side * (wW * 0.34);
    const lip = new THREE.Mesh(lipGeo, alloyMat);
    lip.rotation.x = Math.PI / 2;
    lip.position.y = outY * 1.18;
    wGroup.add(lip);

    const hub = new THREE.Mesh(hubGeo, alloyMat);
    hub.position.y = outY * 0.82;
    wGroup.add(hub);

    // 5 çift-Y alaşım jant kolu + 5 bijon
    for (let i = 0; i < 5; i++) {
      const baseAngle = (i / 5) * Math.PI * 2;
      for (const delta of [-0.14, 0.14]) {
        const a = baseAngle + delta;
        const spoke = new THREE.Mesh(spokeGeo, alloyMat);
        const rMid = rimR * 0.54;
        spoke.position.set(Math.cos(a) * rMid, outY * 0.96, Math.sin(a) * rMid);
        spoke.rotation.y = -a;
        wGroup.add(spoke);
      }
      const lug = new THREE.Mesh(lugGeo, rimDarkMat);
      lug.position.set(Math.cos(baseAngle) * wR * 0.125, outY * 1.0, Math.sin(baseAngle) * wR * 0.125);
      wGroup.add(lug);
    }

    addLocal(lastikGroup, wGroup, w.x, cfg.wheelY, wCenterZ);
    wheelMeshGroups.push(wGroup);

    // Fren diski ve kaliper (önler 'fren' bölgesine bağlı ve vurgulanabilir!)
    const targetGrp = w.front ? brakeGroup : group;
    const dGroup = new THREE.Group();
    const rMesh = new THREE.Mesh(rotorGeo, w.front ? rotorMat : rearRotorMat);
    rMesh.rotation.x = Math.PI / 2;
    const hMesh = new THREE.Mesh(rotorHatGeo, w.front ? hatMat : darkMetalMat);
    hMesh.rotation.x = Math.PI / 2;
    const cal = new THREE.Mesh(caliperGeo, w.front ? caliperMat : steelMat);
    cal.position.set((w.front ? 1 : -1) * wR * 0.36, wR * 0.24, 0);
    dGroup.add(rMesh, hMesh, cal);
    dGroup.position.set(
      w.x - targetGrp.position.x,
      cfg.wheelY - targetGrp.position.y,
      wCenterZ - w.side * 0.02 - targetGrp.position.z,
    );
    targetGrp.add(dGroup);

    kitSwaps.push((kit) => {
      wGroup.clear();
      const pieces: [THREE.BufferGeometry, THREE.Material][] = [
        [kit.wheel_tire, tireMat],
        [kit.wheel_alloy, alloyMat],
        [kit.wheel_dark, rimDarkMat],
      ];
      for (const [geo, mat] of pieces) {
        const m = kitMesh(geo, mat, wR);
        // Dış yüz +Y'dedir; sol tekerlekte aynalama yerine çevrilir (yüzey yönü bozulmaz)
        if (w.side < 0) m.rotation.x = Math.PI;
        m.castShadow = geo === kit.wheel_tire;
        wGroup.add(m);
      }

      dGroup.clear();
      const rotor = kitMesh(kit.brake_rotor, w.front ? rotorMat : rearRotorMat, wR);
      const hat = kitMesh(kit.brake_hat, w.front ? hatMat : darkMetalMat, wR);
      if (w.side < 0) hat.rotation.y = Math.PI;
      const caliper = kitMesh(kit.brake_caliper, w.front ? caliperMat : steelMat, wR);
      if (!w.front) caliper.rotation.y = Math.PI; // arka kaliper diskin arka tarafında
      dGroup.add(rotor, hat, caliper);
    });
  }

  // Fren servosu (booster) + merkez silindir + hidrolik kabı (motor bölmesi arka duvar)
  const booster = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.115, 0.115, 0.08, 18)), boosterMat);
  booster.rotation.z = Math.PI / 2;
  addLocal(brakeGroup, booster, e.x0 - 0.18, e.y1 - 0.05, 0.24);
  const masterCyl = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.14, 12)), rotorMat);
  masterCyl.rotation.z = Math.PI / 2;
  addLocal(brakeGroup, masterCyl, e.x0 - 0.08, e.y1 - 0.05, 0.24);
  const brakeFluid = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.044, 0.044, 0.09, 12)), reservoirMat);
  addLocal(brakeGroup, brakeFluid, e.x0 - 0.07, e.y1 + 0.02, 0.24);

  // ==================== 5. AMORTİSÖR & SÜSPANSİYON (amortisor) ====================
  const shockGroup = getCompGroup("amortisor");
  const springMat = makeMat("amortisor", { color: 0xf59e0b, metalness: 0.78, roughness: 0.24, opacity: 0.98 });
  const shockBodyMat = makeMat("amortisor", { color: 0x334155, metalness: 0.85, roughness: 0.28, opacity: 0.98 });
  const shockChromeMat = makeMat("amortisor", { color: 0xe2e8f0, metalness: 0.95, roughness: 0.14, opacity: 0.98 });
  const armMat = makeMat("amortisor", { color: 0x475569, metalness: 0.76, roughness: 0.36, opacity: 0.95 });

  const helixGeo = trackGeo(new THREE.TubeGeometry(new HelixCurve(0.068, 0.28, 6.2), 68, 0.012, 8, false));
  const shockTubeGeo = trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 0.24, 12));
  const pistonGeo = trackGeo(new THREE.CylinderGeometry(0.016, 0.016, 0.28, 10));
  const mountGeo = trackGeo(new THREE.CylinderGeometry(0.085, 0.095, 0.045, 14));

  for (const ax of [cfg.frontX, cfg.rearX]) {
    for (const s of [-1, 1] as const) {
      const sz = s * (cfg.bodyHalfW - 0.2);
      const baseY = cfg.wheelY + 0.06;

      const coilover = new THREE.Group();
      const tube = new THREE.Mesh(shockTubeGeo, shockBodyMat);
      tube.position.y = 0.12;
      const rod = new THREE.Mesh(pistonGeo, shockChromeMat);
      rod.position.y = 0.28;
      const helix = new THREE.Mesh(helixGeo, springMat);
      helix.position.y = 0.12;
      const topMount = new THREE.Mesh(mountGeo, shockBodyMat);
      topMount.position.y = 0.42;
      coilover.add(tube, rod, helix, topMount);
      addLocal(shockGroup, coilover, ax, baseY, sz);

      // Alt salıncak (A-kolu)
      const arm = makeTube(
        [
          [ax - 0.18, cfg.wheelY - 0.1, s * frameZ],
          [ax, cfg.wheelY - 0.09, s * (cfg.bodyHalfW - 0.16)],
          [ax + 0.16, cfg.wheelY - 0.1, s * frameZ],
        ],
        0.018,
        armMat,
        14,
        6,
      );
      arm.position.sub(shockGroup.position);
      shockGroup.add(arm);
    }

    // Viraj denge çubuğu (sway bar)
    const sway = makeTube(
      [
        [ax - 0.15, cfg.wheelY - 0.12, -frameZ],
        [ax - 0.15, cfg.wheelY - 0.12, frameZ],
      ],
      0.015,
      springMat,
      10,
      6,
    );
    sway.position.sub(shockGroup.position);
    shockGroup.add(sway);
  }

  // ==================== 6. ELEKTRİK & AKÜ (elektrik) ====================
  const elecGroup = getCompGroup("elektrik");
  const battMat = makeMat("elektrik", { color: 0x1e293b, metalness: 0.2, roughness: 0.45, opacity: 0.98 });
  const battTopMat = makeMat("elektrik", { color: 0x334155, metalness: 0.35, roughness: 0.4, opacity: 0.98 });
  const altMat = makeMat("elektrik", { color: 0x94a3b8, metalness: 0.88, roughness: 0.22, opacity: 0.96 });
  const redCableMat = makeMat("elektrik", { color: 0xef4444, metalness: 0.15, roughness: 0.55, opacity: 0.96 });
  const blueTermMat = makeMat("elektrik", { color: 0x3b82f6, metalness: 0.4, roughness: 0.35, opacity: 0.96 });

  const bx = e.x0 + 0.13;
  const by = e.y0 + 0.24;
  const bz = -(e.halfZ + 0.2);
  addLocal(elecGroup, new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.2, 0.22)), battMat), bx, by, bz);
  addLocal(elecGroup, new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.29, 0.032, 0.23)), battTopMat), bx, by + 0.11, bz);
  const posTerm = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.018, 0.02, 0.04, 10)), redCableMat);
  addLocal(elecGroup, posTerm, bx - 0.06, by + 0.145, bz - 0.06);
  const negTerm = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.018, 0.02, 0.04, 10)), blueTermMat);
  addLocal(elecGroup, negTerm, bx + 0.06, by + 0.145, bz + 0.06);

  // Alternatör
  const alt = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.066, 0.066, 0.12, 16)), altMat);
  alt.rotation.z = Math.PI / 2;
  addLocal(elecGroup, alt, e.x1 - 0.02, e.y0 + 0.28, 0.26);

  // Ateşleme bobinleri (4 adet)
  for (let i = 0; i < 4; i++) {
    const cx = e.x0 + 0.1 + (i / 3) * (eLen - 0.2);
    const coil = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.044, 0.045, 0.065)), redCableMat);
    addLocal(elecGroup, coil, cx, e.y1 + 0.105, 0);
  }

  // Sigorta kutusu
  addLocal(elecGroup, new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.11, 0.14)), battMat), e.x0 - 0.05, e.y0 + 0.34, -(e.halfZ + 0.04));

  // Aküden alternatöre kırmızı kablo
  const battCable = makeTube(
    [
      [bx - 0.06, by + 0.15, bz - 0.06],
      [e.x0 + 0.02, e.y1 + 0.02, -e.halfZ],
      [e.x1 - 0.02, e.y0 + 0.34, 0.24],
    ],
    0.01,
    redCableMat,
    18,
    6,
  );
  battCable.position.sub(elecGroup.position);
  elecGroup.add(battCable);

  // ==================== 7. KLİMA SİSTEMİ (klima) ====================
  const acGroup = getCompGroup("klima");
  const acMat = makeMat("klima", { color: 0x38bdf8, metalness: 0.72, roughness: 0.26, opacity: 0.94 });
  const acAluMat = makeMat("klima", { color: 0xcbd5e1, metalness: 0.9, roughness: 0.2, opacity: 0.96 });

  const condX = radX + 0.055;
  addLocal(acGroup, new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.028, eH * 0.88, e.halfZ * 1.56)), acMat), condX, (e.y0 + e.y1) / 2 - 0.02, 0);
  const compressor = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.072, 0.072, 0.16, 16)), acAluMat);
  compressor.rotation.z = Math.PI / 2;
  addLocal(acGroup, compressor, e.x1 - 0.04, e.y0 + 0.12, -0.28);
  const drier = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.16, 12)), acAluMat);
  addLocal(acGroup, drier, condX - 0.04, e.y0 + 0.16, e.halfZ * 0.72);
  const acLine = makeTube(
    [
      [condX, e.y0 + 0.12, -e.halfZ * 0.65],
      [e.x1 + 0.12, e.y0 + 0.1, -0.34],
      [e.x1 - 0.04, e.y0 + 0.12, -0.28],
    ],
    0.012,
    acAluMat,
    14,
    6,
  );
  acLine.position.sub(acGroup.position);
  acGroup.add(acLine);

  // ==================== 8. EGZOZ SİSTEMİ (egzoz) ====================
  const exhGroup = getCompGroup("egzoz");
  const exhMat = makeMat("egzoz", { color: 0xb8a285, metalness: 0.88, roughness: 0.28, opacity: 0.96 });
  const tipMat = makeMat("egzoz", { color: 0xe2e8f0, metalness: 0.96, roughness: 0.12, opacity: 0.98 });
  const ey = cfg.sillY - 0.1;

  // Egzoz boru hattı (katalitik konvertörden arka susturucuya)
  const exhaustPipe = makeTube(
    [
      [e.x0 + 0.08, e.y0, -0.22],
      [e.x0 - 0.25, ey + 0.02, -0.26],
      [midX, ey, -0.28],
      [cfg.rearX - 0.15, ey, -0.32],
    ],
    0.03,
    exhMat,
    24,
    10,
  );
  exhaustPipe.position.sub(exhGroup.position);
  exhGroup.add(exhaustPipe);

  // Katalitik konvertör
  const cat = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 0.34, 14)), exhMat);
  cat.rotation.z = Math.PI / 2;
  addLocal(exhGroup, cat, e.x0 - 0.45, ey + 0.02, -0.26);

  // Arka susturucu (silindirik oval)
  const muffler = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.088, 0.088, 0.44, 18)), exhMat);
  muffler.rotation.z = Math.PI / 2;
  addLocal(exhGroup, muffler, cfg.rearX - 0.38, ey, -0.32);

  // Çift krom egzoz ucu
  const tailX = cfg.profile[0][0] - 0.02;
  for (const dz of [-0.04, 0.04]) {
    const tip = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.22, 14, 1, true)), tipMat);
    tip.rotation.z = Math.PI / 2;
    addLocal(exhGroup, tip, tailX + 0.09, ey, -0.32 + dz);
  }

  // ==================== 9. HAFİF ŞEFFAF KABİN SİLÜETİ ====================
  const interiorMat = makeMat(null, { color: 0x334155, metalness: 0.25, roughness: 0.72, opacity: 0.32 });
  const dashMat = makeMat(null, { color: 0x1e293b, metalness: 0.35, roughness: 0.62, opacity: 0.38 });

  const makeSeat = (sx: number, sz: number): void => {
    const sg = new THREE.Group();
    sg.position.set(sx, 0.52 + L, sz);
    const cush = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.09, 0.4)), interiorMat);
    cush.position.set(0.16, 0, 0);
    const back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.1, 0.5, 0.38)), interiorMat);
    back.position.set(-0.06, 0.26, 0);
    back.rotation.z = 0.14; // sırtlık arkaya (-X) yatar
    const head = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.14, 0.2)), interiorMat);
    head.position.set(-0.11, 0.57, 0);
    sg.add(cush, back, head);
    group.add(sg);
    kitSwaps.push((kit) => {
      sg.clear();
      sg.add(kitMesh(kit.seat_body, interiorMat));
    });
  };
  makeSeat(0.1, -0.34);
  makeSeat(0.1, 0.34);
  makeSeat(-0.7, -0.34);
  makeSeat(-0.7, 0.34);

  const dash = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.26, (cfg.bodyHalfW - 0.14) * 2)), dashMat);
  dash.position.set(0.95, 0.82 + L, 0);
  group.add(dash);

  const steering = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.13, 0.016, 8, 22)), dashMat);
  steering.position.set(0.72, 0.88 + L, -0.34);
  steering.rotation.order = "YXZ";
  steering.rotation.y = Math.PI / 2;
  steering.rotation.z = -0.35;
  group.add(steering);

  let disposed = false;
  const applyKit = (kit: PartKit): void => {
    for (const swap of kitSwaps) swap(kit);
  };
  const cached = getPartKit();
  if (cached) {
    applyKit(cached);
  } else {
    loadPartKit().then(
      (kit) => {
        if (!disposed) applyKit(kit);
      },
      (err: unknown) => console.warn("3B parça kiti yüklenemedi, basit geometriyle sürüyor:", err),
    );
  }

  const dispose = (): void => {
    disposed = true;
    for (const d of disposables) d.dispose();
  };

  return { group, wheelMeshGroups, solidMats, dispose };
}
