/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Build timestamp baked by CI (Dockerfile ARG); 'dev' when unset. */
  readonly VITE_BUILD_STAMP?: string
  /** Short git commit of the build, baked by CI; 'dev' when unset. */
  readonly VITE_BUILD_SHA?: string
}
