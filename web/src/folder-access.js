// How this browser hands a folder to the page. Chrome and Edge have the folder picker: a handle that is kept between
// visits and reads the folder as it is now. Firefox and Safari have none; there the folder comes through an
// `<input webkitdirectory>` (appkit-web/folder-input): one look at its files, read only, gone with the tab.
//
// No DOM of its own: the window comes in by argument, so Node runs this without one.

import { grantAccess, idbKeyValue, permissionOf, pickerSupport, pickFolder } from 'appkit-web/folder';
import { inputFolderSupport, pickFolderByInput } from 'appkit-web/folder-input';

/** @param {any} win @returns {'picker' | 'input' | 'none'} */
export function folderMode(win) {
  if (pickerSupport(win) === 'ok') return 'picker';
  return inputFolderSupport(win.document) ? 'input' : 'none';
}

/** The store of a page whose folders cannot be kept: a folder of an input is no handle IndexedDB could clone. */
function memoryStore() {
  const map = new Map();
  return {
    get: async (/** @type {string} */ key) => map.get(key),
    put: async (/** @type {string} */ key, /** @type {unknown} */ value) => void map.set(key, value),
  };
}

/**
 * What the backend needs to reach folders in this browser.
 * @param {any} win
 * @param {{ pickerId: string, database: string }} names
 */
export function folderAccess(win, { pickerId, database }) {
  const mode = folderMode(win);
  if (mode === 'input') {
    return {
      mode,
      /** A folder is what it was when it was chosen: choosing it again is how a change on disk gets in. */
      snapshot: true,
      kv: memoryStore(),
      /** Must run inside a click, as the picker. */
      pick: async () => {
        const result = await pickFolderByInput(win.document);
        return result.kind === 'picked' ? { kind: 'picked', handle: result.folder } : result;
      },
      permission: { of: async () => 'granted', grant: async () => 'granted' },
    };
  }
  return {
    mode,
    snapshot: false,
    kv: idbKeyValue(win.indexedDB, database),
    pick: () => pickFolder(win, { id: pickerId, mode: 'read' }),
    permission: {
      of: (/** @type {any} */ handle) => permissionOf(handle, 'read'),
      grant: (/** @type {any} */ handle) => grantAccess(handle, 'read'),
    },
  };
}
