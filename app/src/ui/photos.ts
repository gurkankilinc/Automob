import { openLightbox } from "./lightbox";
import { isSafeImageUrl } from "./escapeHtml";

/** Küçük fotoğraf şeridi — tıklayınca tam ekran önizleme açar. */
export function renderThumbs(urls: string[], max = 4): HTMLElement {
  const safeUrls = urls.filter(isSafeImageUrl);
  const strip = document.createElement("div");
  strip.className = "photo-thumbs";
  const shown = safeUrls.slice(0, max);
  shown.forEach((url, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mini-thumb";
    btn.setAttribute("aria-label", `Fotoğraf ${i + 1} önizle`);
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    btn.appendChild(img);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openLightbox(safeUrls, i);
    });
    if (i === max - 1 && safeUrls.length > max) {
      const more = document.createElement("span");
      more.className = "thumb-more";
      more.textContent = `+${safeUrls.length - max + 1}`;
      btn.appendChild(more);
    }
    strip.appendChild(btn);
  });
  return strip;
}
