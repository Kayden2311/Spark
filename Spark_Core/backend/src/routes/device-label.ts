/** A short label such as "Chrome on Windows" from a User-Agent string; null when nothing is recognisable. */
export function deviceLabel(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  // Order matters: Edge and Opera also say Chrome, Chrome also says Safari.
  const browser = /\bEdg(?:e|A|iOS)?\//u.test(userAgent) ? "Edge"
    : /\bOPR\/|\bOpera\b/u.test(userAgent) ? "Opera"
    : /\bFirefox\/|\bFxiOS\//u.test(userAgent) ? "Firefox"
    : /\bChrome\/|\bCriOS\//u.test(userAgent) ? "Chrome"
    : /\bSafari\//u.test(userAgent) ? "Safari"
    : null;
  const system = /\bWindows\b/u.test(userAgent) ? "Windows"
    : /\b(?:iPhone|iPad|iPod)\b/u.test(userAgent) ? "iOS"
    : /\bAndroid\b/u.test(userAgent) ? "Android"
    : /\bMac OS X\b|\bMacintosh\b/u.test(userAgent) ? "macOS"
    : /\bCrOS\b/u.test(userAgent) ? "ChromeOS"
    : /\bLinux\b/u.test(userAgent) ? "Linux"
    : null;
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system;
}
