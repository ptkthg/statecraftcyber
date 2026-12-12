import { describe, expect, it } from "vitest";
import { sanitizeContent } from "@/lib/news-feeds";

describe("sanitizeContent (HTML de feeds de terceiros)", () => {
  it.each([
    ["img onerror", '<p>a</p><img src=x onerror=alert(1)>'],
    ["svg onload", "<svg/onload=alert(1)>"],
    ["javascript: com entidade", '<a href="java&#115;cript:alert(1)">x</a>'],
    ["javascript: simples", '<a href="javascript:alert(1)">x</a>'],
    ["script", "<script>alert(1)</script>"],
    ["iframe", '<iframe src="https://evil.test"></iframe>'],
    ["style com expression", '<p style="background:url(javascript:alert(1))">x</p>'],
    ["form", '<form action="https://evil.test"><input name=a></form>'],
    ["data: em img", '<img src="data:text/html;base64,PHNjcmlwdD4=">'],
  ])("remove %s", (_name, html) => {
    const out = sanitizeContent(html).toLowerCase();
    expect(out).not.toMatch(/onerror|onload|javascript:|<script|<svg|<iframe|<form|<input|data:|style=/);
  });

  it("mantém texto formatado e força rel/target nos links", () => {
    const out = sanitizeContent('<p>Texto <strong>forte</strong> <a href="https://exemplo.com/a" onclick="x()">link</a></p>');
    expect(out).toContain("<strong>forte</strong>");
    expect(out).toContain('href="https://exemplo.com/a"');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
    expect(out).toContain('target="_blank"');
    expect(out).not.toContain("onclick");
  });

  it("mantém imagens http(s) com carregamento tardio", () => {
    const out = sanitizeContent('<img src="https://exemplo.com/a.png" alt="foto">');
    expect(out).toContain('src="https://exemplo.com/a.png"');
    expect(out).toContain('loading="lazy"');
  });
});
