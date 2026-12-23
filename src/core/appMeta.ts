declare const __APP_VERSION__: string | undefined;

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.15.3';

export interface StorageConfig {
  idbDbName: string;
  workspacePrefsStorageKey: string;
  metaArchiveStorageKey: string;
  workspaceSlotsStorageKey: string;
}

function toStorageSeriesVersion(normalizedVer: string): string {
  const match = /^(\d+)\.(\d+)(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(normalizedVer);
  return match ? `${match[1]}.${match[2]}` : normalizedVer;
}

/**
 * Resolves unified storage keys and IndexedDB database names for EvoSlab.
 * `localStorage` keys use the `major.minor` series (`v0.1` for `0.1.0`/`0.1.2`)
 * so patch updates share preferences and MAP-Elites archives seamlessly.
 */
export function createStorageConfig(version: string): StorageConfig {
  const normalizedVer = version.trim().replace(/^v/i, '') || '0.1';
  const seriesVer = toStorageSeriesVersion(normalizedVer);
  const verSeg = `v${seriesVer}`;

  return {
    idbDbName: 'evoslab_v01_db',
    workspacePrefsStorageKey: `evoslab:${verSeg}:workspace-prefs`,
    metaArchiveStorageKey: `evoslab:${verSeg}:meta-archive`,
    workspaceSlotsStorageKey: `evoslab:${verSeg}:saved-slots`,
  };
}

const ACTIVE_STORAGE = createStorageConfig(APP_VERSION);

export const IDB_DB_NAME = ACTIVE_STORAGE.idbDbName;
export const WORKSPACE_PREFS_STORAGE_KEY = ACTIVE_STORAGE.workspacePrefsStorageKey;
export const META_ARCHIVE_STORAGE_KEY = ACTIVE_STORAGE.metaArchiveStorageKey;
export const WORKSPACE_SLOTS_STORAGE_KEY = ACTIVE_STORAGE.workspaceSlotsStorageKey;
