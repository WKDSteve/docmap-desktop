docmap-desktop as an installer for each platform.

## Install (Windows)

Without administrator rights, for one user. Download, check, start; nothing runs a script from the internet:

1. Download `docmap-desktop_<version>_x64-setup.exe` (the version is the tag without its `v`) and `SHA256SUMS` from
   this page in the browser. The browser marks both as coming from the internet, so Windows checks them as any
   download.
2. Check the setup in a PowerShell session in the download folder (`$f` is the file you downloaded, with the version
   in place of `<version>`; a wrong or missing checksum says WRONG):

   ```powershell
   $f = 'docmap-desktop_<version>_x64-setup.exe'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Start the setup with a double click and answer its wizard. It is not signed: SmartScreen asks first ("Windows
   protected your PC": "More info", then "Run anyway").

With the GitHub CLI, check the attestation of the file too: `gh attestation verify <file> -R WKDSteve/docmap-desktop`.

## Install (Linux x86-64 and macOS)

For the current user, in a terminal (not as root):

```
curl -fsSL https://github.com/WKDSteve/docmap-desktop/releases/download/{tag}/install.sh | sh
```

The Linux script puts the AppImage in `~/.local/bin/docmap-desktop` (it needs FUSE 2, or run it with
`--appimage-extract-and-run`). On macOS (Apple silicon) the same script unpacks the `.app.tar.gz` into `~/Applications`; an Intel Mac stops rather than fetch a
file that would not run. What is checked is that the installer is the file `SHA256SUMS` of this release lists: that proves
it is whole and the one of this release, not who made the release.

## Going back to an older version

Runs of the rules agent are kept in a new form (`.rules-proposals/` of a project): runs from before stay
readable, but an older docmap-desktop shows a run made or resumed with a newer one without its proposals.

## Files

| System | Installer |
| ------ | --------- |
| Windows (x86-64) | `docmap-desktop_<version>_x64-setup.exe` (NSIS, per user) |
| Linux (x86-64) | `docmap-desktop_<version>_amd64.AppImage` |
| macOS (Apple silicon, experimental) | `docmap-desktop_<version>_aarch64.app.tar.gz` (`install.sh` puts `docmap-desktop.app` in `~/Applications`) |

Every installer bundles the engine of `docmap.nvim`. The macOS file is missing when its build failed.

`SHA256SUMS` lists the checksum of every file (installers and scripts):

```
sha256sum -c SHA256SUMS --ignore-missing
```

The installers are not signed yet: Windows shows SmartScreen for the setup, macOS may refuse to open the app until you
allow it (the Linux and macOS script downloads are not stopped by either).
