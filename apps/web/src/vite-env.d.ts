interface ImportMetaEnv {
  /** Build version baked in at build time; must equal the server's `FDASH_VERSION` (C3). */
  readonly VITE_FDASH_BUILD?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
