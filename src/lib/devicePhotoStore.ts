/**
 * Strictly local on-device photo storage (IndexedDB).
 * Direct P2P photos are NEVER uploaded to Firestore or any server — they live
 * only on this device and can be exported/transferred inside the user's
 * downloaded Device Data bundle.
 */

export interface LocalStoredPhoto {
  id: string;
  citizenDocId: string;
  threadId: string;
  senderCitizenDocId: string;
  senderUsername: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  receivedAtIso: string;
  isMine: boolean;
  blob: Blob;
}

export interface ExportedDevicePhoto {
  id: string;
  threadId: string;
  senderCitizenDocId: string;
  senderUsername: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  receivedAtIso: string;
  isMine: boolean;
  dataUrl: string;
}

const DB_NAME = 'civic_local_device_photos_v1';
const STORE_NAME = 'photos';
const DB_VERSION = 1;

function openPhotoDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'storageKey' });
        store.createIndex('citizenDocId', 'citizenDocId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open photo DB'));
  });
}

function makeStorageKey(citizenDocId: string, photoId: string): string {
  return `${citizenDocId.trim().toUpperCase()}::${photoId}`;
}

export async function saveLocalDevicePhoto(photo: LocalStoredPhoto): Promise<void> {
  try {
    const db = await openPhotoDb();
    const cz = photo.citizenDocId.trim().toUpperCase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({
        ...photo,
        citizenDocId: cz,
        storageKey: makeStorageKey(cz, photo.id),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // non-fatal on restricted/private browsers
  }
}

export async function loadLocalDevicePhotosForCitizen(
  citizenDocId: string
): Promise<LocalStoredPhoto[]> {
  try {
    const db = await openPhotoDb();
    const cz = citizenDocId.trim().toUpperCase();
    const rows = await new Promise<LocalStoredPhoto[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const idx = tx.objectStore(STORE_NAME).index('citizenDocId');
      const req = idx.getAll(cz);
      req.onsuccess = () => resolve((req.result as LocalStoredPhoto[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    rows.sort((a, b) => (a.receivedAtIso || '').localeCompare(b.receivedAtIso || ''));
    return rows;
  } catch {
    return [];
  }
}

export async function clearLocalDevicePhotosForCitizen(citizenDocId: string): Promise<void> {
  try {
    const db = await openPhotoDb();
    const cz = citizenDocId.trim().toUpperCase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const idx = store.index('citizenDocId');
      const req = idx.openCursor(cz);
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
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

export async function deleteLocalDevicePhotosForThread(
  citizenDocId: string,
  threadId: string
): Promise<void> {
  try {
    const db = await openPhotoDb();
    const cz = citizenDocId.trim().toUpperCase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const idx = store.index('citizenDocId');
      const req = idx.openCursor(cz);
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const val = cursor.value as LocalStoredPhoto;
          if (val.threadId === threadId) {
            cursor.delete();
          }
          cursor.continue();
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

export async function deleteLocalDevicePhotoById(photoId: string): Promise<void> {
  try {
    const db = await openPhotoDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(photoId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Read failed'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string, fallbackMime: string): Blob {
  const [meta, b64] = dataUrl.split(',');
  const mimeMatch = /^data:([^;]+);base64$/i.exec(meta || '');
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime || 'image/jpeg';
  const binary = atob(b64 || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function exportLocalDevicePhotosAsBase64(
  citizenDocId: string
): Promise<ExportedDevicePhoto[]> {
  const photos = await loadLocalDevicePhotosForCitizen(citizenDocId);
  const out: ExportedDevicePhoto[] = [];
  for (const p of photos) {
    try {
      const dataUrl = await blobToDataUrl(p.blob);
      if (!dataUrl.startsWith('data:image/')) continue;
      out.push({
        id: p.id,
        threadId: p.threadId,
        senderCitizenDocId: p.senderCitizenDocId,
        senderUsername: p.senderUsername,
        fileName: p.fileName,
        mimeType: p.mimeType,
        sizeBytes: p.sizeBytes,
        receivedAtIso: p.receivedAtIso,
        isMine: p.isMine,
        dataUrl,
      });
    } catch {
      // skip unreadable blob
    }
  }
  return out;
}

export async function importLocalDevicePhotosFromBase64(
  citizenDocId: string,
  photos: ExportedDevicePhoto[]
): Promise<number> {
  let count = 0;
  for (const p of photos) {
    if (!p?.id || !p?.threadId || !p?.dataUrl?.startsWith('data:image/')) continue;
    try {
      const blob = dataUrlToBlob(p.dataUrl, p.mimeType);
      await saveLocalDevicePhoto({
        id: p.id,
        citizenDocId,
        threadId: p.threadId,
        senderCitizenDocId: p.senderCitizenDocId || '',
        senderUsername: p.senderUsername || '',
        fileName: p.fileName || 'photo.jpg',
        mimeType: blob.type || p.mimeType || 'image/jpeg',
        sizeBytes: blob.size,
        receivedAtIso: p.receivedAtIso || new Date().toISOString(),
        isMine: Boolean(p.isMine),
        blob,
      });
      count += 1;
    } catch {
      // skip invalid entry
    }
  }
  return count;
}
