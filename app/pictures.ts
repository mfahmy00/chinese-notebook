// The notebook says which picture a word has. The pictures themselves are kept beside it, in the browser's larger storage, so they show
// without a connection. A library photo missing here is fetched again; the person's own photos exist only where they were added, unless
// their account keeps a copy.
import type { Notebook, Photo, SavedWord } from "../src/notebook.ts";
import { type Child, h, notify } from "./parts.ts";
import { prefs } from "./prefs.ts";

/** `at` matches the notebook's record of the picture. If they differ, this copy is out of date. */
export type Picture = { data: string; at?: string };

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

/** This device's copy of a word's picture, if it has the right one. */
export function pictureOf(word: SavedWord): Picture | undefined {
  const picture = pictures.get(word.card.id);
  return picture && word.photo && picture.at === word.photo.at ? picture : undefined;
}

export async function setPicture(id: string, picture: Picture | undefined): Promise<void> {
  await write((store) => { if (picture) store.put(picture, id); else store.delete(id); });
  if (picture) pictures.set(id, picture);
  else pictures.delete(id);
}

export async function forgetPictures(): Promise<void> {
  await write((store) => store.clear());
  pictures.clear();
}

/** Frees the space library photos take. They come back by themselves if pictures are turned on again. */
export async function forgetLibraryPhotos(notebook: Notebook): Promise<void> {
  const gone = [...pictures.keys()].filter((id) => !notebook.get(id)?.photo?.own);
  await write((store) => { for (const id of gone) store.delete(id); });
  for (const id of gone) pictures.delete(id);
}

/** Pictures saved before the notebook kept track of them, or restored from an older backup, are written into it. */
export async function adoptPictures(notebook: Notebook): Promise<boolean> {
  let changed = false;
  for (const [id, old] of [...pictures] as [string, Picture & Photo][]) {
    const word = notebook.get(id);
    if (!word || word.photo || word.noPicture) continue;
    const at = old.at ?? new Date().toISOString();
    await setPicture(id, { data: old.data, at });
    notebook.setPhoto(id, old.link ? { at, link: old.link, author: old.author, license: old.license } : { at, own: true });
    changed = true;
  }
  return changed;
}

/** Only the person's own photos go in a backup. The others are remembered by the notebook. */
export const ownPictures = (notebook: Notebook) =>
  Object.fromEntries(notebook.words().flatMap((w) => { const p = w.photo?.own && pictureOf(w); return p ? [[w.card.id, p]] : []; }));

/** Adds photos from a backup where there is none. A backup is only a file, so each photo is checked to be one. */
export async function restorePictures(saved: unknown, notebook: Notebook): Promise<void> {
  if (!saved || typeof saved !== "object") return;
  for (const [id, p] of Object.entries(saved as Record<string, (Picture & Photo) | null>)) {
    const word = notebook.get(id);
    if (!word || pictureOf(word) || typeof p?.data !== "string" || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.data)) continue;
    const text = (value: unknown) => (typeof value === "string" ? value : undefined);
    const link = text(p.link)?.startsWith(LIBRARY) ? p.link : undefined;
    await setPicture(id, { data: p.data, at: text(p.at), ...(link ? { link, author: text(p.author), license: text(p.license) } : {}) } as Picture);
  }
  await adoptPictures(notebook);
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

const LIBRARY = "https://commons.wikimedia.org/";

type Found = { thumbnail: string; title: string; author: string; license: string; link: string };

/** Searches Wikimedia Commons, a library of photos that are free to use with credit. */
const findPhotos = (query: string) => askLibrary({ generator: "search", gsrnamespace: "6", gsrlimit: "9", gsrsearch: `${query} filetype:bitmap` });

async function askLibrary(which: Record<string, string>): Promise<Found[]> {
  const address = new URL("w/api.php", LIBRARY);
  address.search = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", origin: "*", ...which,
    prop: "imageinfo", iiprop: "url|mime|extmetadata", iiurlwidth: "500", iiextmetadatafilter: "Artist|LicenseShortName",
  }).toString();
  // Wikimedia asks apps to say what they are.
  const response = await fetch(address, { headers: { "Api-User-Agent": "chinese-notebook (personal study app)" } });
  if (!response.ok) throw new Error(String(response.status));
  const pages: any[] = (await response.json()).query?.pages ?? [];
  // The author's name arrives as a piece of web page. Only its text is used.
  const asText = (html = "") => new DOMParser().parseFromString(html, "text/html").body.textContent!.trim().slice(0, 80);
  return pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).flatMap((page) => {
    const info = page.imageinfo?.[0];
    if (!info?.thumburl || !/^image\/(jpeg|png|webp)$/.test(info.mime)) return [];
    return [{
      thumbnail: info.thumburl, link: info.descriptionurl,
      title: String(page.title).replace(/^File:|\.\w+$/g, ""),
      author: asText(info.extmetadata?.Artist?.value), license: asText(info.extmetadata?.LicenseShortName?.value),
    }];
  });
}

/** A word's picture for a list or a quiz. One not kept on this device is shown straight from the library. */
export function pictureImage(word: SavedWord, alt: string): HTMLElement | null {
  if (!prefs().pictures || !word.photo) return null;
  const src = pictureOf(word)?.data ?? word.photo.source;
  return src ? h("img", { src, alt, loading: "lazy" }) : null;
}

async function fetchPhoto(source: string): Promise<string> {
  const response = await fetch(source);
  if (!response.ok) throw new Error(String(response.status));
  return shrink(await response.blob());
}

/** Words already given a chance this time, so a word without a good photo isn't searched for on every visit. */
const tried = new Set<string>();

type Wanted = {
  word: SavedWord;
  alt: string;
  /** What to look for. Null while the AI is still deciding, empty when no picture would help. */
  query: () => string | null;
  /** Records the choice in the notebook. Null means no picture. */
  choose: (photo: Photo | null) => void;
};

/** The picture on a word's page. One is found by itself; you can swap it, use your own photo, or do without. */
export function picturePanel({ word, alt, query, choose }: Wanted): HTMLElement | null {
  if (!prefs().pictures) return null;
  const { id } = word.card;
  const panel = h("section", { class: "picture", "aria-label": "Picture" });
  const draw = (...content: Child[]) => panel.replaceChildren(...content.filter((c): c is Node | string => Boolean(c)));

  const keep = async (data: string, about: Omit<Photo, "at">) => {
    const at = new Date().toISOString();
    try {
      await setPicture(id, { data, at });
    } catch {
      return notify("The picture couldn't be saved. This device may be short of space.");
    }
    choose({ ...about, at });
    show();
  };
  const useFound = async (found: Found) => keep(await fetchPhoto(found.thumbnail), { source: found.thumbnail, link: found.link, author: found.author, license: found.license });
  const remove = async () => {
    await setPicture(id, undefined).catch(() => {});
    choose(null);
    show();
  };
  const ownPhoto = () => h("label", { class: "link" }, "Use my own photo", h("input", { type: "file", accept: "image/*", change: async (event) => {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    const data = await shrink(file).catch(() => null);
    if (data) await keep(data, { own: true });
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
        await useFound(photo).catch(() => { status.textContent = "That photo couldn't be saved. Try another one."; });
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
      document.addEventListener("sorted", () => { if (panel.isConnected && !word.photo) void find(); }, { once: true });
      return;
    }
    if (!wanted || tried.has(id) || !navigator.onLine) return;
    tried.add(id);
    draw(h("p", { class: "working" }, "Finding a picture…"));
    try {
      const [first] = await findPhotos(wanted);
      if (first && !word.photo) await useFound(first);
    } catch {
      tried.delete(id);
    }
    show();
  };

  /** Fetches the library photo chosen on another device, or cleared from this one to save space. */
  const fetchAgain = async (photo: Photo) => {
    try {
      const source = photo.source ?? (await askLibrary({ titles: decodeURIComponent(photo.link!.split("/wiki/")[1]) }))[0]?.thumbnail;
      if (!source) return;
      await setPicture(id, { data: await fetchPhoto(source), at: photo.at });
      if (panel.isConnected && word.photo === photo) show();
    } catch {
      // The page keeps showing it straight from the library, if that works.
    }
  };

  function show(): void {
    const { photo } = word;
    const change = (label: string) => h("button", { type: "button", class: "link", click: () => void others() }, label);
    if (!photo) {
      draw(h("div", { class: "row" }, change("Add a picture"), ownPhoto()));
      return;
    }
    const image = pictureImage(word, alt);
    const credit = [photo.author, photo.license].filter(Boolean).join(", ");
    draw(image ?? (photo.own ? h("p", { class: "quiet" }, "Your own photo is on the device where you added it.") : null),
      credit && h("small", {}, "Photo: ", photo.link?.startsWith(LIBRARY) ? h("a", { href: photo.link, target: "_blank", rel: "noopener" }, credit) : credit),
      h("div", { class: "row" }, change("Change picture"), ownPhoto(), h("button", { type: "button", class: "link", click: () => void remove() }, "Remove picture")));
    if (!pictureOf(word) && photo.link?.startsWith(LIBRARY) && navigator.onLine) void fetchAgain(photo);
  }
  show();
  if (!word.photo && !word.noPicture) void find();
  return panel;
}
