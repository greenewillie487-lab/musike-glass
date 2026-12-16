import {byOrder,portable,restorePersonal,usePersonal} from "../stores/personal";
import { getLang, getT, isLang, useI18n } from "../i18n";
import { usePlayer } from "../player/player";
import { cleanAppearance, currentAppearance, useAppearance, type Appearance } from "../stores/appearance";
import { useLibrary } from "../stores/library";
import { useUi, type ThemeMode } from "../stores/ui";
import { api, saveFile, type ImportResult } from "./api";
import type { Library } from "./types";

/**
 * Portable backup of a Zidon instance: the library plus a few preferences.
 * Version 1 is read by every Zidon from this release on; bump `version` only for breaking changes.
 */
export interface Backup {
  format: "zidon-backup" | "musike-backup";
  version: 1;
  exportedAt: string;
  app: string;
  library: Library;
  personal?:ReturnType<typeof portable>;
  settings?: {
    theme?: ThemeMode;
    lang?: string;
    appearance?: Partial<Appearance>;
    preferVideo?: boolean;
    quality?: "sd" | "hd";
    autoRadio?: boolean;
    volume?: number;
  };
}

export async function createBackup(): Promise<Backup> {
  const library = await api.library();
  const p = usePlayer.getState();
  return {
    format: "zidon-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    app: `Zidon ${__APP_VERSION__}`,
    personal:portable(),
    library: { favorites: library.favorites, playlists: library.playlists.map(p=>({...p,tracks:byOrder(p.tracks,usePersonal.getState().order[p.id])})), history: library.history },
    settings: {
      theme: useUi.getState().themeMode,
      lang: getLang(),
      appearance: currentAppearance(),
      preferVideo: p.preferVideo,
      quality: p.quality,
      autoRadio: p.autoRadio,
      volume: p.volume,
    },
  };
}

/** Saves the backup as a file: a download in browsers, "Save as" on desktop, the share sheet on Android. */
export function downloadBackup(backup: Backup): Promise<void> {
  return saveFile(`zidon-backup-${backup.exportedAt.slice(0, 10)}.zidon.json`, JSON.stringify(backup, null, 2));
}

export async function readBackup(file: File): Promise<Backup> {
  let data: Partial<Backup>;
  try {
    data = JSON.parse(await file.text()) as Partial<Backup>;
  } catch {
    throw new Error(getT().backup.unreadable);
  }
  if ((data?.format !== "musike-backup" && data?.format !== "zidon-backup") || !data.library)
    throw new Error(getT().backup.notBackup);
  if (typeof data.version !== "number" || data.version > 1) {
    throw new Error(getT().backup.newer);
  }
  const { favorites, history, playlists } = data.library;
  if (!Array.isArray(favorites) || !Array.isArray(history) || !Array.isArray(playlists) ||
      playlists.some(p => !p || typeof p.name !== "string" || !Array.isArray(p.tracks)) ||
      !Number.isFinite(Date.parse(data.exportedAt ?? ""))) throw new Error(getT().backup.notBackup);
  return data as Backup;
}

export function summarize(backup: Backup) {
  const lib = backup.library;
  const playlists = Array.isArray(lib.playlists) ? lib.playlists : [];
  return {
    playlists: playlists.length,
    playlistTracks: playlists.reduce((n, p) => n + (Array.isArray(p.tracks) ? p.tracks.length : 0), 0),
    favorites: Array.isArray(lib.favorites) ? lib.favorites.length : 0,
    history: Array.isArray(lib.history) ? lib.history.length : 0,
    exportedAt: new Date(backup.exportedAt),
  };
}

export async function restoreBackup(backup: Backup, mode: "merge" | "replace", applySettings: boolean): Promise<ImportResult> {
  const result = await api.importLibrary(backup, mode);
  restorePersonal(backup.personal,mode==="replace");
  const s = backup.settings;
  if (applySettings && s) {
    const player = usePlayer.getState();
    if (s.theme === "dark" || s.theme === "light" || s.theme === "system") useUi.getState().setTheme(s.theme);
    if (isLang(s.lang)) useI18n.getState().setLang(s.lang);
    if (s.appearance && typeof s.appearance === "object") useAppearance.getState().set(cleanAppearance(s.appearance));
    if (typeof s.autoRadio === "boolean") player.setAutoRadio(s.autoRadio);
    if (typeof s.volume === "number") player.setVolume(s.volume);
    if (s.quality === "sd" || s.quality === "hd") player.setQuality(s.quality);
    if (typeof s.preferVideo === "boolean") player.setPreferVideo(s.preferVideo);
  }
  await useLibrary.getState().load();
  return result;
}
