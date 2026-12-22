import * as THREE from "three";

export interface PlateMount {
  position: THREE.Vector3;
  /** X ekseninden öne/arkaya hafif eğim (radyan, Z ekseni etrafında). */
  tiltZ?: number;
}

export interface LicensePlatePair {
  group: THREE.Group;
  setPlateText: (plateText: string) => void;
  dispose: () => void;
}

const PLATE_W = 0.52;
const PLATE_H = 0.115;
const FRAME_D = 0.012;

function drawPlateCanvas(canvas: HTMLCanvasElement, plateText: string): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Dış çerçeve (siyah plastik plaka tutucu kenarı)
  ctx.fillStyle = "#0f172a";
  roundRect(ctx, 0, 0, w, h, 14);
  ctx.fill();

  // Metalik plaka zemini
  const grad = ctx.createLinearGradient(0, 6, 0, h - 6);
  grad.addColorStop(0, "#f8fafc");
  grad.addColorStop(0.55, "#e2e8f0");
  grad.addColorStop(1, "#cbd5e1");
  ctx.fillStyle = grad;
  roundRect(ctx, 6, 6, w - 12, h - 12, 9);
  ctx.fill();

  // İç kabartma çizgisi
  ctx.strokeStyle = "rgba(15, 23, 42, 0.35)";
  ctx.lineWidth = 2.5;
  roundRect(ctx, 10, 10, w - 20, h - 20, 7);
  ctx.stroke();

  // Sol mavi TR şeridi
  const stripW = 58;
  ctx.save();
  roundRect(ctx, 6, 6, w - 12, h - 12, 9);
  ctx.clip();
  const blueGrad = ctx.createLinearGradient(6, 0, 6 + stripW, h);
  blueGrad.addColorStop(0, "#1d4ed8");
  blueGrad.addColorStop(1, "#0b3b8c");
  ctx.fillStyle = blueGrad;
  ctx.fillRect(6, 6, stripW, h - 12);
  ctx.restore();

  // TR yazısı
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 32px 'Chakra Petch', 'Arial Narrow', Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText("TR", 6 + stripW / 2, h - 16);

  // Vida noktaları
  ctx.fillStyle = "rgba(30, 41, 59, 0.42)";
  for (const [sx, sy] of [[84, 24], [w - 26, 24], [84, h - 24], [w - 26, h - 24]]) {
    ctx.beginPath();
    ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Plaka metni
  const clean = (plateText || "34 ABC 123").trim().toUpperCase().replace(/\s+/g, " ");
  const textAreaLeft = 6 + stripW + 14;
  const textAreaRight = w - 20;
  const maxTextW = textAreaRight - textAreaLeft;
  let fontSize = 72;
  ctx.fillStyle = "#0b1220";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  do {
    ctx.font = `700 ${fontSize}px 'JetBrains Mono', 'Chakra Petch', 'Arial Narrow', monospace`;
    if (ctx.measureText(clean).width <= maxTextW) break;
    fontSize -= 2;
  } while (fontSize > 34);

  const cx = (textAreaLeft + textAreaRight) / 2;
  ctx.fillText(clean, cx, h / 2 + 3);
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function createLicensePlateTexture(plateText: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  drawPlateCanvas(canvas, plateText);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Ön (+X) ve arka (-X) tampon üzerine monte edilmiş gerçek 3B Türk plaka çifti.
 * Müşteri değiştiğinde tüm aracı yeniden kurmadan `setPlateText()` ile anında güncellenir.
 */
export function buildLicensePlatePair(
  front: PlateMount,
  rear: PlateMount,
  initialPlate: string,
): LicensePlatePair {
  const group = new THREE.Group();
  let currentText = initialPlate;
  let texture = createLicensePlateTexture(initialPlate);

  const frameGeo = new THREE.BoxGeometry(FRAME_D, PLATE_H + 0.014, PLATE_W + 0.016);
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.35,
    roughness: 0.55,
  });

  const faceGeo = new THREE.PlaneGeometry(PLATE_W, PLATE_H);
  const faceMat = new THREE.MeshStandardMaterial({
    map: texture,
    metalness: 0.15,
    roughness: 0.35,
    emissive: new THREE.Color(0x111827),
    emissiveIntensity: 0.18,
  });

  const buildOne = (mount: PlateMount, isFront: boolean): THREE.Group => {
    const holder = new THREE.Group();
    holder.position.copy(mount.position);
    if (mount.tiltZ) holder.rotation.z = mount.tiltZ;

    const frame = new THREE.Mesh(frameGeo, frameMat);
    holder.add(frame);

    const face = new THREE.Mesh(faceGeo, faceMat);
    // PlaneGeometry varsayılan olarak +Z yönüne bakar:
    // Ön (+X): +PI/2 ile +X'e döner; Arka (-X): -PI/2 ile -X'e döner.
    face.rotation.y = isFront ? Math.PI / 2 : -Math.PI / 2;
    face.position.x = (isFront ? 1 : -1) * (FRAME_D / 2 + 0.0015);
    holder.add(face);
    return holder;
  };

  group.add(buildOne(front, true));
  group.add(buildOne(rear, false));

  const setPlateText = (plateText: string): void => {
    const next = (plateText || "").trim();
    if (next === currentText) return;
    currentText = next;
    const oldTex = texture;
    texture = createLicensePlateTexture(next);
    faceMat.map = texture;
    faceMat.needsUpdate = true;
    oldTex.dispose();
  };

  // Yazı tipi tuvalden sonra inebilir: gelince plakayı doğru yazıyla yeniden çiz
  let disposed = false;
  void Promise.all([
    document.fonts.load("700 72px 'JetBrains Mono'", initialPlate),
    document.fonts.load("800 32px 'Chakra Petch'", "TR"),
  ]).then(() => {
    if (disposed) return;
    drawPlateCanvas(texture.image as HTMLCanvasElement, currentText);
    texture.needsUpdate = true;
  }).catch(() => { /* yedek yazı tipiyle kalır */ });

  const dispose = (): void => {
    disposed = true;
    frameGeo.dispose();
    faceGeo.dispose();
    frameMat.dispose();
    faceMat.dispose();
    texture.dispose();
  };

  return { group, setPlateText, dispose };
}
