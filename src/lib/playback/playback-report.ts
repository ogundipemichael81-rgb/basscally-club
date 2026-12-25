import { z } from "zod";

export const playbackReportSchema = z.object({
  stage: z.enum(["link", "start", "playing"]),
  code: z.string().regex(/^[A-Za-z0-9_]{1,40}$/),
  recovered: z.boolean(),
  positionSeconds: z.number().finite().min(0).max(86_400),
});

/** "Safari on iPhone": enough to spot a pattern, without storing the full browser string. */
export function describeBrowser(userAgent: string | null): string {
  const ua = userAgent ?? "";
  const device = /iPhone/.test(ua) ? "iPhone"
    : /iPad/.test(ua) ? "iPad"
    : /Android/.test(ua) ? "Android"
    : /Macintosh/.test(ua) ? "Mac"
    : /Windows/.test(ua) ? "Windows"
    : "other device";
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? "Edge"
    : /SamsungBrowser\//.test(ua) ? "Samsung Internet"
    : /(Firefox|FxiOS)\//.test(ua) ? "Firefox"
    : /(Chrome|CriOS)\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : "Other browser";
  return `${browser} on ${device}`;
}
