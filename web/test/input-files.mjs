// The flat file list an `<input webkitdirectory>` hands over for a folder `top`, for the tests in Node.

const encoder = new TextEncoder();

/**
 * @param {string} top the name of the chosen folder
 * @param {Record<string, string>} files path below it -> text
 */
export function inputFiles(top, files) {
  return Object.entries(files).map(([path, text]) => {
    const bytes = encoder.encode(text);
    return {
      webkitRelativePath: `${top}/${path}`,
      size: bytes.length,
      lastModified: 1_700_000_000_000,
      arrayBuffer: async () => bytes.slice().buffer,
    };
  });
}
