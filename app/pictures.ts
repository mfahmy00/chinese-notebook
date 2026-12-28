// Pictures are kept beside the notebook, in the browser's larger storage: a few hundred would overflow the notebook's own.
import { type Child, h, notify } from "./parts.ts";

export type Picture = { data: string; author?: string; license?: string; link?: string; at?: string };

const SIDE = 640;
const pictures = new Map<string, Picture>();

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("chinese-notebook-pictures", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("pictures");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function write(change: (store: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const work = db.transaction("pictures", "readwrite");
    change(work.objectStore("pictures"));
    work.oncomplete = () => resolve();
    work.onerror = work.onabort = () => reject(work.error);
  });
  db.close();
}

/** Reads every picture into memory once, so pages can show them without waiting. */
export async function loadPictures(): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const cursor = db.transaction("pictures").objectStore("pictures").openCursor();
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return resolve();
      pictures.set(String(row.key), row.value);
      row.continue();
    };
  });
  db.close();
}

export const pictureFor = (id: string) => pictures.get(id);
export const allPictures = () => Object.fromEntries(pictures);

let tell: (id: string, at: string) => void = () => {};
/** Hears about pictures chosen or removed on this device. */
export const onPictureChange = (listener: typeof tell) => { tell = listener; };

/** With `mine` false, the picture came from the account and there is nothing to tell it. */
export async function setPicture(id: string, picture: Picture | undefined, mine = true): Promise<void> {
  const at = mine ? new Date().toISOString() : picture?.at;
  const kept = picture && { ...picture, at };
  await write((store) => { if (kept) store.put(kept, id); else store.delete(id); });
  if (kept) pictures.set(id, kept);
  else pictures.delete(id);
  if (mine) tell(id, at!);
}

export async function forgetPictures(): Promise<void> {
  await write((store) => store.clear());
  pictures.clear();
}

/** Adds pictures from a backup where there is none. A backup is only a file, so each picture is checked to be one. */
export async function restorePictures(saved: unknown, wanted: (id: string) => boolean): Promise<void> {
  if (!saved || typeof saved !== "object") return;
  for (const [id, p] of Object.entries(saved as Record<string, Partial<Picture> | null>)) {
    if (!wanted(id) || pictures.has(id) || typeof p?.data !== "string" || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.data)) continue;
    const words = (value: unknown) => (typeof value === "string" ? value : undefined);
    const link = words(p.link);
    await setPicture(id, { data: p.data, author: words(p.author), license: words(p.license), link: link?.startsWith("https://commons.wikimedia.org/") ? link : undefined });
  }
}

/** Shrinks any photo to a small JPEG, about 60 KB. This also drops the place and time a phone hides in its photos. */
async function shrink(photo: Blob): Promise<string> {
  const url = URL.createObjectURL(photo);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const pen = canvas.getContext("2d")!;
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Found = { thumbnail: string; title: string; author: string; license: string; link: string };

/** Searches Wikimedia Commons, a library of photos that are free to use with credit. */
async function findPhotos(query: string): Promise<Found[]> {
  const address = new URL("https://commons.wikimedia.org/w/api.php");
  address.search = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", origin: "*",
    generator: "search", gsrnamespace: "6", gsrlimit: "9", gsrsearch: `${query} filetype:bitmap`,
    prop: "imageinfo", iiprop: "url|mime|extmetadata", iiurlwidth: "500", iiextmetadatafilter: "Artist|LicenseShortName",
  }).toString();
  // Wikimedia asks apps to say what they are.
  const response = await fetch(address, { headers: { "Api-User-Agent": "chinese-notebook (personal study app)" } });
  if (!response.ok) throw new Error(String(response.status));
  const pages: any[] = (await response.json()).query?.pages ?? [];
  // The author's name arrives as a piece of web page. Only its text is used.
  const asText = (html = "") => new DOMParser().parseFromString(html, "text/html").body.textContent!.trim().slice(0, 80);
  return pages.sort((a, b) => a.index - b.index).flatMap((page) => {
    const info = page.imageinfo?.[0];
    if (!info?.thumburl || !/^image\/(jpeg|png|webp)$/.test(info.mime)) return [];
    return [{
      thumbnail: info.thumburl, link: info.descriptionurl,
      title: String(page.title).replace(/^File:|\.\w+$/g, ""),
      author: asText(info.extmetadata?.Artist?.value), license: asText(info.extmetadata?.LicenseShortName?.value),
    }];
  });
}

export function pictureImage(id: string, alt: string): HTMLElement | null {
  const picture = pictures.get(id);
  return picture ? h("img", { src: picture.data, alt }) : null;
}

async function savePhoto(photo: Found): Promise<Picture> {
  const response = await fetch(photo.thumbnail);
  if (!response.ok) throw new Error(String(response.status));
  return { data: await shrink(await response.blob()), author: photo.author, license: photo.license, link: photo.link };
}

/** Words already given a chance this time, so a word without a good photo isn't searched for on every visit. */
const tried = new Set<string>();

type Wanted = {
  id: string;
  alt: string;
  /** What to look for. Null while the AI is still deciding, empty when no picture would help. */
  query: () => string | null;
  /** False when you removed the picture yourself. */
  automatic: boolean;
  changed: (removed: boolean) => void;
};

/** The picture on a word's page. One is found by itself; you can swap it, use your own photo, or do without. */
export function picturePanel({ id, alt, query, automatic, changed }: Wanted): HTMLElement {
  const panel = h("section", { class: "picture", "aria-label": "Picture" });
  const draw = (...content: Child[]) => panel.replaceChildren(...content.filter((c): c is Node | string => Boolean(c)));

  const keep = async (picture: Picture | undefined) => {
    try {
      await setPicture(id, picture);
    } catch {
      notify("The picture couldn't be saved. This device may be short of space.");
    }
    show();
    changed(!picture);
  };
  const ownPhoto = () => h("label", { class: "link" }, "Use my own photo", h("input", { type: "file", accept: "image/*", change: async (event) => {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    const data = await shrink(file).catch(() => null);
    if (data) await keep({ data });
    else notify("That photo couldn't be opened. Try another one.");
  } }));

  /** Other photos of the same thing, to swap for. */
  const others = async () => {
    const status = h("p", { class: "quiet", role: "status" }, "Looking for photos…");
    const photos = h("div", { class: "photos" });
    draw(status, photos, h("div", { class: "row" }, ownPhoto(), h("button", { type: "button", class: "link", click: () => show() }, "Cancel")));
    try {
      const found = await findPhotos(query() || alt);
      status.textContent = found.length ? "Tap the one that fits." : "No photos found for this one.";
      photos.replaceChildren(...found.map((photo) => h("button", { type: "button", "aria-label": `Use this photo: ${photo.title}`, click: async () => {
        status.textContent = "Saving…";
        await savePhoto(photo).then(keep, () => { status.textContent = "That photo couldn't be saved. Try another one."; });
      } }, h("img", { src: photo.thumbnail, alt: photo.title, loading: "lazy" }))));
    } catch {
      // When the library is too busy, the browser can't tell that apart from having no connection.
      status.textContent = "The photo library is busy or can't be reached. Try again in a minute.";
    }
  };

  /** Finds a first picture quietly. If it can't, the page simply has none. */
  const find = async () => {
    const wanted = query();
    if (wanted === null) {
      document.addEventListener("sorted", () => { if (panel.isConnected && !pictures.has(id)) void find(); }, { once: true });
      return;
    }
    if (!wanted || tried.has(id) || !navigator.onLine) return;
    tried.add(id);
    draw(h("p", { class: "working" }, "Finding a picture…"));
    try {
      const [first] = await findPhotos(wanted);
      if (first && !pictures.has(id)) await setPicture(id, await savePhoto(first));
      changed(false);
    } catch {
      tried.delete(id);
    }
    show();
  };

  function show(): void {
    const picture = pictures.get(id);
    if (!picture) {
      draw(h("div", { class: "row" }, h("button", { type: "button", class: "link", click: () => void others() }, "Add a picture"), ownPhoto()));
      return;
    }
    const credit = [picture.author, picture.license].filter(Boolean).join(", ");
    draw(h("img", { src: picture.data, alt }),
      credit && h("small", {}, "Photo: ", picture.link ? h("a", { href: picture.link, target: "_blank", rel: "noopener" }, credit) : credit),
      h("div", { class: "row" }, h("button", { type: "button", class: "link", click: () => void others() }, "Change picture"), ownPhoto(),
        h("button", { type: "button", class: "link", click: () => void keep(undefined) }, "Remove picture")));
  }
  show();
  if (automatic && !pictures.has(id)) void find();
  return panel;
}
