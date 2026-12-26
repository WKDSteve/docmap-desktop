**This is not a release.** It is the newest state of `main`, rebuilt after every green CI run and replaced each time. Nothing here is signed or tested by hand; use a release for anything that matters.

**Windows:** download, check, start; nothing runs a script from the internet. For the current user, no administrator rights:

1. Download `docmap-desktop-windows-x86_64-setup.exe` (the NSIS setup, with the engine inside) and `SHA256SUMS` from this page in the browser. The browser marks both as coming from the internet, so Windows checks them as any download.
2. Check the setup in a PowerShell session in the download folder (a wrong or missing checksum says WRONG):

   ```powershell
   $f = 'docmap-desktop-windows-x86_64-setup.exe'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Start the setup with a double click and answer its wizard. It is not signed: SmartScreen asks first ("Windows protected your PC": "More info", then "Run anyway").

With the GitHub CLI, check the attestation too: `gh attestation verify .\docmap-desktop-windows-x86_64-setup.exe -R WKDSteve/docmap-desktop`. To update to the newest rolling build, run a newer setup the same way.

**Linux x86-64 (not macOS)**, in a terminal: the script takes the AppImage, checks it against `SHA256SUMS` and puts it in place:

```
curl -fsSL https://github.com/WKDSteve/docmap-desktop/releases/download/latest/install.sh | sh
```

Or take the files yourself:

- **Linux:** `docmap-desktop-linux-x86_64.AppImage`, with the engine inside. `chmod +x` it and run it; it needs FUSE 2 (`libfuse2`), or run it with `--appimage-extract-and-run`.
- `SHA256SUMS` holds the checksums of all files.

- **macOS (Apple silicon, experimental, unsigned):** `docmap-desktop-macos-aarch64.app.tar.gz`, the app with the engine inside. `install.sh` installs it on a Mac into `~/Applications` (it checks the archive against `SHA256SUMS` first); the app is not signed, so a copy downloaded in a browser needs a right click, then Open. The file is missing from a run whose macOS build failed.

**Going back to an older version:** Runs of the rules agent are kept in a new form (`.rules-proposals/` of a project): runs from before stay readable, but an older docmap-desktop shows a run made or resumed with a newer one without its proposals.

The installers are named by their platform, not by a version: `docmap-desktop --version` prints only the version number, the window's **Help → About** names the engine and the build.
