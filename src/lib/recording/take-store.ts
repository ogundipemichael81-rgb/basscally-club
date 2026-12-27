import type { PracticeMode } from "@/lib/metronome/practice-player";
import type { Feel } from "@/lib/metronome/tempo";

/** One recording, with what is needed to play it back in time. Kept in this browser only. */
export type Take = {
  id: string;
  /** The member and the drop, so people sharing a device do not see each other's takes. */
  owner: string;
  createdAt: number;
  audio: ArrayBuffer;
  type: string;
  /** Where the first beat is in the recording. */
  startSeconds: number;
  seconds: number;
  /** Loudest point, 0 to 1. */
  peak: number;
  mode: PracticeMode;
  /** False when the microphone did not hear the click, so playing it back adds the click. */
  clickIn?: boolean;
  /** Track position of the first beat. */
  position: number;
  speed: number;
  bpm: number;
  feel: Feel;
};

export const TAKES_KEPT = 5;
const STORE = "takes";

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("basscally-takes", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" }).createIndex("owner", "owner");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    opening = null;
    throw error;
  });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const transaction = (await open()).transaction(STORE, mode);
  return new Promise((resolve, reject) => {
    const request = work(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  });
}

/** Newest first. */
export async function listTakes(owner: string): Promise<Take[]> {
  const takes = await run<Take[]>("readonly", (store) => store.index("owner").getAll(owner));
  return takes.sort((a, b) => b.createdAt - a.createdAt);
}

/** Saves a take and drops the oldest beyond the number kept. */
export async function addTake(take: Take): Promise<Take[]> {
  await run("readwrite", (store) => store.put(take));
  const takes = await listTakes(take.owner);
  for (const old of takes.slice(TAKES_KEPT)) await deleteTake(old.id);
  return takes.slice(0, TAKES_KEPT);
}

export async function deleteTake(id: string): Promise<void> {
  await run("readwrite", (store) => store.delete(id));
}
