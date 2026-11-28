import type { EnhancementSettings } from "@/types/enhancement";

const DATABASE = "forge-studio";
const STORE = "gameplay-drafts";
const TAB_KEY = "forge-gameplay-draft";
const RETENTION_MS = 24 * 60 * 60 * 1000;

interface StudioDraft {
  file: File;
  settings: EnhancementSettings;
  expiresAt: number;
}

let pendingDatabase: Promise<IDBDatabase> | undefined;

function openDatabase() {
  pendingDatabase ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE).createIndex("expiresAt", "expiresAt");
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        pendingDatabase = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    pendingDatabase = undefined;
    throw error;
  });
  return pendingDatabase;
}

export async function restoreStudioDraft(): Promise<StudioDraft | undefined> {
  const key = sessionStorage.getItem(TAB_KEY);
  const db = await openDatabase();
  const store = db.transaction(STORE, "readwrite").objectStore(STORE);
  const now = Date.now();
  const expired = store.index("expiresAt").openCursor(IDBKeyRange.upperBound(now));
  expired.onsuccess = () => {
    const cursor = expired.result;
    if (!cursor) return;
    cursor.delete();
    cursor.continue();
  };
  if (!key) return;
  return new Promise((resolve, reject) => {
    const request = store.get(key);
    request.onsuccess = () => {
      const draft = request.result as StudioDraft | undefined;
      resolve(draft && draft.expiresAt > now ? draft : undefined);
    };
    request.onerror = () => reject(request.error);
  });
}

export async function saveStudioDraft(file: File | null, settings: EnhancementSettings) {
  let key = sessionStorage.getItem(TAB_KEY);
  if (file && !key) {
    key = crypto.randomUUID();
    sessionStorage.setItem(TAB_KEY, key);
  }
  if (!key) return;

  const db = await openDatabase();
  const transaction = db.transaction(STORE, "readwrite");
  const store = transaction.objectStore(STORE);
  if (file) store.put({ file, settings, expiresAt: Date.now() + RETENTION_MS } satisfies StudioDraft, key);
  else store.delete(key);

  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}
