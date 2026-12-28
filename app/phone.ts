/** Safari on an iPhone or iPad. iPads call themselves Macs, but Macs have no touch screen. */
export const onApplePhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

/** True when opened from the Home Screen instead of in a browser tab. */
export const onHomeScreen = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

/** Stores the app on the device, so it opens without a connection. Nothing breaks where this isn't supported. */
export function keepOffline(): void {
  if (import.meta.env.PROD && "serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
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
