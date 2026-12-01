// Files kept only on this device (IndexedDB): medication photos and
// prescriptions for the safety profile. Nothing here is sent to the server.
const DB = 'boardright-device';
const STORE = 'files';
const MAX_BYTES = 10 * 1024 * 1024;

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbp = null; reject(req.error || new Error('This browser cannot keep files')); };
    });
  }
  return dbp;
}

async function run(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Could not save the file (the device may be full)'));
  });
}

export const putFile = (id, record) => run('readwrite', s => s.put(record, id));
export const getFile = id => run('readonly', s => s.get(id));
export const deleteFile = id => run('readwrite', s => s.delete(id));

export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

// Photos are resized (longest side 1600 px) so a phone photo of 4 MB is
// stored in a few hundred kB and still readable when zoomed.
export async function shrinkImage(file, max = 1600, quality = 0.82) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close && bmp.close();
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', quality));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file; // e.g. HEIC on a browser that cannot read it: keep the original
  }
}

// Store a picked file; returns its description ({ id, name, type, size }).
export async function keepFile(file) {
  const ok = file.type.startsWith('image/') || file.type === 'application/pdf';
  if (!ok) throw new Error(`${file.name}: only photos and PDF files can be added`);
  const blob = await shrinkImage(file);
  if (blob.size > MAX_BYTES) throw new Error(`${file.name} is larger than 10 MB`);
  const meta = { id: newId(), name: file.name || 'photo.jpg', type: blob.type || file.type, size: blob.size };
  await putFile(meta.id, { ...meta, blob, savedAt: new Date().toISOString() });
  return meta;
}

// A File object for sharing (navigator.share with files).
export async function asFile(meta) {
  const rec = await getFile(meta.id);
  if (!rec) return null;
  const ext = rec.type === 'application/pdf' ? '.pdf' : '.jpg';
  const name = /\.[a-z0-9]{2,4}$/i.test(rec.name) ? rec.name.replace(/\.[^.]+$/, ext) : rec.name + ext;
  return new File([rec.blob], name, { type: rec.type });
}
