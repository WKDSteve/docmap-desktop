// The title of the window (native) and of the tab (web): the application first, then what is open, in the order every
// app of the family has it, "docmap - <project>". Two windows on two projects are told apart by it.

/**
 * @param {string | null | undefined} project   the name of the open project; none: the application alone
 * @param {string | null | undefined} workspace named only when there is more than one, see the caller
 * @returns {string}
 */
export function windowTitle(project, workspace) {
  return ["docmap", project, workspace].filter(Boolean).join(" - ");
}
