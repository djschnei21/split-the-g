import { isValidRoomCode, normalizeRoomCode } from "@split-the-g/shared";

export type Route =
  | { name: "home" }
  | { name: "join"; code: string }
  | { name: "room"; code: string }
  | { name: "unknown" };

export function matchPath(pathname: string): Route {
  if (pathname === "/") return { name: "home" };
  const join = /^\/join\/([^/]+)$/u.exec(pathname);
  if (join?.[1]) {
    const code = acceptedCode(join[1]);
    return code ? { name: "join", code } : { name: "unknown" };
  }
  const room = /^\/room\/([^/]+)$/u.exec(pathname);
  if (room?.[1]) {
    const code = acceptedCode(room[1]);
    return code ? { name: "room", code } : { name: "unknown" };
  }
  return { name: "unknown" };
}

function acceptedCode(segment: string): string | null {
  const code = normalizeRoomCode(decodeURIComponent(segment));
  return isValidRoomCode(code) ? code : null;
}

export function navigate(path: string, replace = false): void {
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin) return;
  const next = `${url.pathname}`;
  if (replace) history.replaceState(null, "", next);
  else history.pushState(null, "", next);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
