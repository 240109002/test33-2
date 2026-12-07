// A short, human name for a browser's User-Agent string, e.g. "Chrome on macOS". Only for display.
function describeDevice(ua) {
  const s = String(ua || "");
  if (!s) return { browser: "Unknown browser", os: "unknown system", mobile: false, label: "Unknown device" };
  const browser = /Edg\//.test(s)
    ? "Edge"
    : /OPR\/|Opera/.test(s)
      ? "Opera"
      : /YaBrowser\//.test(s)
        ? "Yandex Browser"
        : /Firefox\/|FxiOS\//.test(s)
          ? "Firefox"
          : /Chrome\/|CriOS\//.test(s)
            ? "Chrome"
            : /Safari\//.test(s)
              ? "Safari"
              : /node|undici|curl|PostmanRuntime/i.test(s)
                ? "App or script"
                : "Browser";
  const os = /iPhone/.test(s)
    ? "iPhone"
    : /iPad/.test(s)
      ? "iPad"
      : /Android/.test(s)
        ? "Android"
        : /Windows/.test(s)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(s)
            ? "macOS"
            : /CrOS/.test(s)
              ? "ChromeOS"
              : /Linux/.test(s)
                ? "Linux"
                : "unknown system";
  const mobile = /Mobi|iPhone|Android(?!.*Tablet)/.test(s) && !/iPad/.test(s);
  return { browser, os, mobile, label: `${browser} on ${os}` };
}

module.exports = { describeDevice };
