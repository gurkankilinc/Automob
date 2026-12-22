import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { escapeHtml, isSafeImageUrl } from "../src/ui/escapeHtml.ts";

describe("escapeHtml", () => {
  it("escapes dangerous HTML characters", () => {
    const raw = `<script>alert("xss" & '1')</script>`;
    assert.equal(
      escapeHtml(raw),
      "&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;",
    );
  });

  it("preserves safe Turkish text untouched", () => {
    assert.equal(escapeHtml("Şahin Çelik — yağ + 3 filtre"), "Şahin Çelik — yağ + 3 filtre");
  });
});

describe("isSafeImageUrl", () => {
  it("allows uploads, http(s), blob, and raster data URLs", () => {
    assert.equal(isSafeImageUrl("/uploads/abc.png"), true);
    assert.equal(isSafeImageUrl("https://example.com/a.jpg"), true);
    assert.equal(isSafeImageUrl("http://localhost:8080/uploads/a.webp"), true);
    assert.equal(isSafeImageUrl("blob:http://localhost:5173/123"), true);
    assert.equal(isSafeImageUrl("data:image/png;base64,AAAA"), true);
    assert.equal(isSafeImageUrl("  /uploads/trim.png  "), true);
  });

  it("rejects unsafe schemes", () => {
    assert.equal(isSafeImageUrl("javascript:alert(1)"), false);
    assert.equal(isSafeImageUrl("data:text/html,<script>alert(1)</script>"), false);
    assert.equal(isSafeImageUrl("vbscript:msgbox(1)"), false);
    assert.equal(isSafeImageUrl(""), false);
  });
});
