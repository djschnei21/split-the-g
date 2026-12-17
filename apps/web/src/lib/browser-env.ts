export function inviteUrl(code: string, origin = publicOrigin()): string {
  return `${origin.replace(/\/$/u, "")}/join/${code}`;
}

export function publicOrigin(): string {
  const configured = import.meta.env.VITE_PUBLIC_ORIGIN;
  if (typeof configured === "string" && configured.length > 0) return configured.replace(/\/$/u, "");
  return window.location.origin;
}

export function inAppBrowserHint(userAgent: string): string | null {
  if (/Instagram|FBAN|FBAV|Line\/|Twitter|Snapchat/iu.test(userAgent)) {
    return "Open this invite in Safari or Chrome. In-app browsers often block the camera.";
  }
  return null;
}

export function cameraEnvironmentIssue(isSecure = window.isSecureContext, hostname = window.location.hostname): string | null {
  const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  if (isSecure || local) return null;
  return "The camera needs a secure page. Open the invite with HTTPS.";
}
