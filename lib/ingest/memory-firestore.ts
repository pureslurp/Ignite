type Doc = Record<string, unknown>;

export interface MemoryFirestore {
  put(path: string, data: Doc): void;
  get(path: string): Doc | undefined;
  has(path: string): boolean;
  collection(name: string): MemoryCollection;
  batch(): MemoryBatch;
}

interface MemoryRef {
  path: string;
  id: string;
  get(): Promise<{
    id: string;
    exists: boolean;
    data: () => Doc | undefined;
  }>;
  set(data: Doc, opts?: { merge?: boolean }): Promise<void>;
  delete(): Promise<void>;
  collection(name: string): MemoryCollection;
}

interface MemoryQuery {
  where(field: string, op: string, value: unknown): MemoryQuery;
  limit(n: number): { get(): Promise<MemorySnap> };
  get(): Promise<MemorySnap>;
}

interface MemorySnap {
  docs: Array<{ id: string; exists: boolean; data: () => Doc }>;
  empty: boolean;
  size: number;
}

interface MemoryCollection {
  doc(id: string): MemoryRef;
  get(): Promise<MemorySnap>;
  where(field: string, op: string, value: unknown): MemoryQuery;
}

interface MemoryBatch {
  set(target: MemoryRef, data: Doc, opts?: { merge?: boolean }): void;
  delete(target: MemoryRef): void;
  commit(): Promise<void>;
}

/** In-memory subset of the admin Firestore calls the ingest writers use. */
export function createMemoryFirestore(): MemoryFirestore {
  const store = new Map<string, Doc>();

  function ref(path: string): MemoryRef {
    const id = path.split("/").pop() ?? "";
    return {
      path,
      id,
      async get() {
        const data = store.get(path);
        return {
          id,
          exists: data !== undefined,
          data: () => (data ? { ...data } : undefined),
        };
      },
      async set(data, opts) {
        if (opts?.merge && store.has(path)) {
          store.set(path, { ...store.get(path), ...data });
        } else {
          store.set(path, { ...data });
        }
      },
      async delete() {
        store.delete(path);
      },
      collection(name: string) {
        return col(`${path}/${name}`);
      },
    };
  }

  function docsIn(path: string) {
    const prefix = `${path}/`;
    const docs = [];
    for (const [key, data] of store) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (rest.includes("/")) continue;
      docs.push({
        id: rest,
        exists: true,
        data: () => ({ ...data }),
      });
    }
    return docs;
  }

  function snap(docs: MemorySnap["docs"]): MemorySnap {
    return { docs, empty: docs.length === 0, size: docs.length };
  }

  function query(
    path: string,
    filters: Array<(data: Doc) => boolean>
  ): MemoryQuery {
    const run = (limit?: number) => {
      const matched = docsIn(path).filter((doc) =>
        filters.every((filter) => filter(doc.data()))
      );
      return snap(limit == null ? matched : matched.slice(0, limit));
    };
    return {
      where(field, op, value) {
        const next = [
          ...filters,
          (data: Doc) => {
            const left = data[field];
            if (op === "==") return left === value;
            if ((op === ">=" || op === "<=") && typeof left === "string" && typeof value === "string") {
              return op === ">=" ? left >= value : left <= value;
            }
            return false;
          },
        ];
        return query(path, next);
      },
      limit(n) {
        return { get: async () => run(n) };
      },
      get: async () => run(),
    };
  }

  function col(path: string): MemoryCollection {
    return {
      doc(id: string) {
        return ref(`${path}/${id}`);
      },
      get: async () => snap(docsIn(path)),
      where(field, op, value) {
        return query(path, []).where(field, op, value);
      },
    };
  }

  return {
    put(path, data) {
      store.set(path, { ...data });
    },
    get(path) {
      const data = store.get(path);
      return data ? { ...data } : undefined;
    },
    has(path) {
      return store.has(path);
    },
    collection(name: string) {
      return col(name);
    },
    batch() {
      const ops: Array<() => Promise<void>> = [];
      return {
        set(target, data, opts) {
          ops.push(() => target.set(data, opts));
        },
        delete(target) {
          ops.push(() => target.delete());
        },
        async commit() {
          for (const op of ops) await op();
        },
      };
    },
  };
}
