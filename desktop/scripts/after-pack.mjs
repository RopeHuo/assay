import { adHocSignAfterPack } from "electron-sparkle-updater/builder";

// Staging extraResources/extraFiles/asarUnpack after electron-builder's own
// signing invalidates the bundle signature; re-sign ad-hoc (assay has no
// Developer ID) so the app launches on Apple Silicon and Sparkle's
// generate_appcast accepts the archive. No-op off macOS.
export default adHocSignAfterPack;
