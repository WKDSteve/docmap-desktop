// The grammars the page carries, by the name the engine asks for: the four languages the engine draws a call graph of.
// Apart from parser.js, so that the page's own script knows the names without carrying the parser (it is the worker's).

export const GRAMMARS = /** @type {const} */ (['lua', 'javascript', 'typescript', 'tsx']);
