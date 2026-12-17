/// <reference lib="webworker" />
import { precacheAndRoute } from "workbox-precaching";

declare const self: ServiceWorkerGlobalScope;

// Shell only: HTML, JS, CSS, icons, and the manifest. No runtime routes.
precacheAndRoute(self.__WB_MANIFEST);
