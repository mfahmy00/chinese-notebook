/** Safari on an iPhone or iPad. iPads call themselves Macs, but Macs have no touch screen. */
export const onApplePhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

/** True when opened from the Home Screen instead of in a browser tab. */
export const onHomeScreen = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

const canStore = import.meta.env.PROD && "serviceWorker" in navigator;

/** Stores the app on the device, so it opens without a connection. Nothing breaks where this isn't supported. */
export function keepOffline(): void {
  if (canStore) navigator.serviceWorker.register("./sw.js").catch(() => {});
}

/**
 * Moves to a new version by itself once it has been downloaded. It waits until nothing is being read, typed or answered.
 * An app on the Home Screen can stay open for days, so it also looks for one each time it is returned to.
 */
export function followUpdates(isIdle: () => boolean): void {
  if (!canStore) return;
  const { serviceWorker } = navigator;
  let waiting = false;
  const move = () => {
    if (!waiting || !isIdle()) return;
    waiting = false;
    location.reload();
  };
  // The stored app says so when it has just replaced an older version. On a first visit there is none, and it says nothing.
  serviceWorker.addEventListener("message", (event) => {
    event.ports[0]?.postMessage("understood");
    waiting = true;
    move();
  });
  serviceWorker.startMessages();
  addEventListener("hashchange", move);
  setInterval(() => void serviceWorker.getRegistration().then((r) => r?.waiting?.postMessage("take over")).catch(() => {}), 3000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    move();
    void serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
  });
}

/**
 * Hands a file to the user. Home Screen apps on Apple devices can't download files reliably, so there it opens the share sheet,
 * where "Save to Files" keeps it. Returns false if the file couldn't be handed over.
 */
export async function giveFile(name: string, text: string, type = "application/json"): Promise<boolean> {
  const file = new File([text], name, { type });
  if (onApplePhone && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      // Closing the share sheet is a choice, not a failure.
      return error instanceof DOMException && error.name === "AbortError";
    }
  }
  if (onApplePhone && onHomeScreen) return false;
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
