/**
 * Çizim hızını pencereler hâlinde ölçer. Sekme gizliyken ya da sahne dururken oluşan uzun
 * aralar hız düşüşü sayılmaz; ölçüm baştan başlar.
 */
export class FrameMeter {
  private start = 0;
  private last = 0;
  private frames = 0;

  private readonly windowMs: number;
  private readonly gapMs: number;

  constructor(windowMs = 4000, gapMs = 1000) {
    this.windowMs = windowMs;
    this.gapMs = gapMs;
  }

  reset(): void {
    this.start = 0;
  }

  /** Pencere dolduğunda saniyedeki kare sayısını, dolmadıysa null döner. */
  tick(t: number): number | null {
    if (this.start === 0 || t - this.last > this.gapMs) {
      this.start = this.last = t;
      this.frames = 0;
      return null;
    }
    this.last = t;
    this.frames++;
    if (t - this.start < this.windowMs) return null;
    const fps = (this.frames * 1000) / (t - this.start);
    this.start = t;
    this.frames = 0;
    return fps;
  }
}
