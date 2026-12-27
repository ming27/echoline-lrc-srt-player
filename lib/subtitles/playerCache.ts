import type { SubtitleCue, SubtitleFormat } from "./parser";

export type CachedPlayMode = "sequential" | "shuffle" | "singleLoop";

export interface WebSubtitleTrack {
  id: string;
  label: string;
  fileName: string | null;
  format: SubtitleFormat;
  cues: SubtitleCue[];
  isTranslation?: boolean;
}

export interface CachedTrackMeta {
  id: string;
  title: string;
  audioName: string;
  hasAudioBlob: boolean;
  subtitleName: string | null;
  subtitleFormat: SubtitleFormat;
  cues: SubtitleCue[];
  subtitleTracks?: WebSubtitleTrack[];
  activeSubtitleTrackId?: string | null;
}

export interface CachedPlayerSession {
  tracks: CachedTrackMeta[];
  currentTrackIndex: number;
  positionMs: number;
  rate: number;
  playMode: CachedPlayMode;
  loopCount: number;
  loopIntervalSec: number;
  loopKeepAcrossSentences?: boolean;
  lyricsVisible: boolean;
}

const DB_NAME = "echoline-web-player-cache";
const DB_VERSION = 1;
const STORE_AUDIO = "audioBlobs";
const STORE_SESSION = "session";
const SESSION_KEY = "current";

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_AUDIO)) {
        db.createObjectStore(STORE_AUDIO);
      }
      if (!db.objectStoreNames.contains(STORE_SESSION)) {
        db.createObjectStore(STORE_SESSION);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

export async function putAudioBlob(trackId: string, blob: Blob): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIO, "readwrite");
      tx.objectStore(STORE_AUDIO).put(blob, trackId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Graceful fallback when storage quota or private mode blocks IndexedDB
  }
}

export async function getAudioBlob(trackId: string): Promise<Blob | null> {
  try {
    const db = await openCacheDb();
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIO, "readonly");
      const req = tx.objectStore(STORE_AUDIO).get(trackId);
      req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return blob;
  } catch {
    return null;
  }
}

export async function pruneAudioBlobs(keepTrackIds: Set<string>): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIO, "readwrite");
      const store = tx.objectStore(STORE_AUDIO);
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        for (const key of keysReq.result) {
          if (typeof key === "string" && !keepTrackIds.has(key)) {
            store.delete(key);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function savePlayerSession(session: CachedPlayerSession): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SESSION, "readwrite");
      tx.objectStore(STORE_SESSION).put(session, SESSION_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function loadPlayerSession(): Promise<CachedPlayerSession | null> {
  try {
    const db = await openCacheDb();
    const result = await new Promise<CachedPlayerSession | null>((resolve, reject) => {
      const tx = db.transaction(STORE_SESSION, "readonly");
      const req = tx.objectStore(STORE_SESSION).get(SESSION_KEY);
      req.onsuccess = () => resolve((req.result as CachedPlayerSession | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}
