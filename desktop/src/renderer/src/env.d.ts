import type { AssayApi } from "../../preload/index";

declare global {
  interface Window {
    assayApi: AssayApi;
  }
}

export {};
