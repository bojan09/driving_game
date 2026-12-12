/**
 * Browser persistence. IndexedDB first (larger quota, async, survives longer
 * than localStorage on most browsers); localStorage as a fallback.
 * Saves can also be exported/imported as JSON files — the only protection
 * against browsers clearing site data.
 */
import { migrateSave, newSave, type SaveData } from "./schema";

const DB_NAME = "solenne-bay";
const STORE = "saves";
const KEY = "slot-1";
const LS_KEY = "solenne-bay:slot-1";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB unavailable"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(): Promise<unknown> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(KEY);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbPut(value: SaveData): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadSave(): Promise<SaveData | null> {
  try {
    const raw = await idbGet();
    const save = migrateSave(raw);
    if (save) return save;
  } catch {
    /* fall through to localStorage */
  }
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? migrateSave(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export async function writeSave(save: SaveData): Promise<void> {
  const data: SaveData = { ...save, updatedAt: Date.now() };
  try {
    await idbPut(data);
  } catch {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(data));
    } catch {
      /* storage full or disabled: nothing more we can do */
    }
  }
}

export async function deleteSave(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    /* ignore */
  }
  try {
    localStorage.removeItem(LS_KEY);
  } catch {
    /* ignore */
  }
}

/** Ask the browser not to evict our storage (best effort; may be ignored). */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export function exportSaveFile(save: SaveData) {
  const blob = new Blob([JSON.stringify(save, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `solenne-bay-save-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importSaveFile(file: File): Promise<SaveData | null> {
  if (file.size > 2_000_000) return null;
  try {
    return migrateSave(JSON.parse(await file.text()));
  } catch {
    return null;
  }
}

export { newSave };
