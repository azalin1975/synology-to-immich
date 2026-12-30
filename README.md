# Synology to Immich

Desktop app that copies albums from Synology Photos to Immich, including who they are shared with and photos added by several people. It can also upload all photos in the Personal Space of a person, and those that are still in the folder of Synology Moments. A check shows per person what is not in Immich yet, and why. The folder of the Shared Space can be checked and completed as a whole.

The app links photos that are already in Immich. Photos that are missing there are copied from Synology only when you ask for it. The app only reads from Synology. It never changes or deletes photos, except that it can move thumbnails that Synology made to the trash of Immich when you ask for it.

## How it works

1. Add the servers and everybody who has photos in shared albums under *Instellingen*.
   - A Synology account is needed for everybody who created albums.
   - An Immich API key is needed for everybody with an Immich account. Someone without one, such as an administrator, can use the account of someone else.
2. Choose a person and fetch the albums that person created.
3. Do a *Proefronde* (dry run). This changes nothing and shows whose photos were found and which ones are missing.
4. Choose *Overzetten naar Immich* to create the albums. Tick *Ontbrekende foto's uit Synology kopiëren naar Immich* to add missing photos as well.

While it runs, the bottom of the window shows which album and photo it is working on and how far it is. *Stoppen* stops it safely.

The list shows how many photos both albums contain. The details of a dry run explain the difference.

An album can be synchronized again at any time: existing albums are completed instead of created twice, and photos that were added in Immich stay there. If an Immich album with the same name already exists in the account, that album is completed.

Only photos from the periods of the chosen albums are read from Immich, so a small album is fast in a large library.

Photos are recognized by name and size, then by name and capture time, and otherwise by the SHA-1 checksum of the original file.

### Missing photos

A missing photo is copied to the Immich library of the person it belongs to, and then added to the album. Photos from the Shared Space go to the person chosen under *Instellingen*. The API key needs the `asset.upload` permission.

A photo is not copied, and the details of the album say why, when:

- it is not certain whose photo it is. The app only knows this for sure after that person has logged in to Synology once, with *Controleren* under *Instellingen*;
- it is in the trash of Immich;
- Synology does not return the complete original file, or Immich refuses it.

Of a Live Photo only the photo is copied, not the video.

### Personal Space

The tab *Persoonlijke ruimte* of a person uploads every photo and video in their Personal Space to their Immich account, also those that are in no album. Folders are not copied, and the Shared Space is not included.

1. Do a *Proefronde* first. It downloads nothing and shows how many photos are missing in Immich and how large they are together. Compare the total with Synology Photos.
2. Choose *Uploaden naar Immich*. Tick *Eerst proberen met 10 foto's* to start small.

Photos that are already in Immich are skipped: those with the same name and size from about the same day, and those with the same name and capture time. Other photos are uploaded, and Immich itself refuses to store the same file twice. The app remembers the checksum of every photo that it uploaded, so a photo that is in Immich under another name or date is not uploaded again in the next run. Photos in the trash of Immich stay there.

Synology makes smaller versions of photos and videos, with names such as `SYNOFILE_THUMB_M.png` and `SYNOPHOTO_THUMB_XL.jpg`. When these ended up in a normal folder, Synology Photos lists them as photos. The app always skips files whose name starts with `SYNOFILE_`, `SYNOPHOTO_`, `SYNOVIDEO_` or `SYNOINDEX_`, in albums and Moments as well.

An upload can be stopped, and a new one continues with what is still missing.

### Moments

Photos from the former Synology Moments may be in a folder that Synology Photos does not show. The tab *Moments* of a person uploads the photos and videos in that folder and its subfolders, in the same way as the Personal Space.

- Fill in the folder as File Station shows it to that person, such as `/home/Moments` or `/home/Drive/Moments`. It has to be in their own home folder (`/home`), because only then it is certain whose photos they are.
- The Synology account needs permission to use File Station.
- Files that Immich does not accept as a photo or video are skipped and counted.
- Synology only knows when these files were last changed. A photo for which that differs more than a day from the date in Immich counts as missing in the first dry run. Immich recognizes it when it is uploaded, and does not store it twice. After that the app recognizes it as well.

### Shared folder

The tab *Gedeelde map* checks whether every file in the folder of the Shared Space (`/photo`) and its subfolders is in Immich, and can upload what is missing. It reads the folder through File Station with the Synology login of the person whose tab it is, so that account needs access to the folder and permission to use File Station. The photos belong to the person chosen under *Gedeelde ruimte* in *Instellingen*.

1. *Controleren* changes nothing. The report shows per folder which files are not in order, and why. *Rapport opslaan* saves it as a spreadsheet file (CSV). Fill in a subfolder, such as `/photo/Kerst 2012`, to start small.
2. *Synchroniseren* uploads what is missing, and adds it to the album of its folder. Photos that are already in Immich can be added to that album as well. Doing it again only adds what is missing.

- The album of a folder is the one with the name of that folder, like the Immich CLI does with `--album`. Folders with the same name in different places therefore share an album. Files directly in `/photo` need no album.
- Before emptying the folder, tick *De inhoud van alle bestanden vergelijken*. The app then reads every file and only counts it as present when exactly that file is in Immich. Without it, files are recognized by name, size and date.
- Files that Immich does not support and folders that Synology refuses to show are in the report. The folders `@eaDir` and `#recycle` are left out, and thumbnails that Synology made are only counted. File Station may hide folders from somebody without access, so compare the total with the properties of the folder in File Station.
- Files in the trash of Immich are reported, but not uploaded again.

### Check

The tab *Controle* of a person checks whether all albums that person created, the Personal Space and the folder of Moments are completely in Immich. It changes nothing. The report shows per album and folder which photos are not in order, and why. *Rapport opslaan* saves it as a spreadsheet file (CSV).

- It normally downloads nothing: photos are recognized by name, size and date. A photo that has another name in Immich is therefore reported as not found, unless the app downloaded it before. Tick *Ook de inhoud vergelijken* to compare the checksum of the photos that are not found, which takes longer.
- A Live Photo is reported when its video is not in Immich.
- The Shared Space is only checked as far as its photos are in an album. The tab *Gedeelde map* checks all of it. With whom albums are shared is not checked.

### Clean up thumbnails

Earlier versions of the app also uploaded the smaller versions that Synology makes, such as `SYNOFILE_THUMB_M.jpg`. The tab *Opruimen* of a person removes them from the Immich account of that person.

1. *Zoeken* shows which names were found and how often. This changes nothing.
2. *Naar prullenbak* moves exactly those files to the trash of Immich, where they can be restored until Immich empties it.

- Files are recognized by their name only, with the same rule that uploads use to skip them.
- The API key also needs the `asset.delete` permission.
- Nothing is removed when the trash of Immich is turned off, because Immich would then delete the files permanently.
- Files in an external library of Immich are left alone, because Immich could delete them outside Immich as well.

Not copied with albums: public links, comments and the conditions of conditional albums (their current photos are copied).

## Install on Ubuntu or Debian

Download the `.deb` file of the latest [release](https://github.com/azalin1975/synology-to-immich/releases/latest) and install it:

```bash
sudo apt install ./synology-to-immich_*_amd64.deb
```

### Updates

The app looks for a newer [release](https://github.com/azalin1975/synology-to-immich/releases) when it starts, and with *Zoeken naar updates* under *Over dit programma*. Nothing is downloaded until you choose *Downloaden*. The app then checks the package against the SHA-256 checksum of GitHub, installs it with `apt-get` and starts again. Ubuntu asks for your password for this.

## Development

Requires Node.js 22 or newer.

```bash
npm install
npm test
npm start
npm run dist # builds the .deb file in dist
```

Ubuntu 24.04 blocks the Electron sandbox for apps that are not installed. If `npm start` reports a `chrome-sandbox` problem, run this once after every `npm install`:

```bash
sudo chown root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

### Publish a new version

Merge a pull request. GitHub Actions then tests the code, builds the package and publishes it as a release, one patch version higher than the last one. For a bigger step, such as 1.1.0, set that `version` in `package.json` in the pull request.

| Folder | Contents |
| --- | --- |
| `src/core` | Synology and Immich clients and the copying itself, without Electron |
| `src/main` | Electron main process, settings and the service used by the interface |
| `src/renderer` | Interface (Dutch), plain JavaScript without a build step |
| `scripts` | Chooses the version of a release |
| `test` | Tests against fake Synology and Immich servers |

The agreements about the structure of the code are in [AGENTS.md](AGENTS.md).

## Where data is stored

Settings are in `~/.config/synology-to-immich`. Passwords and API keys are encrypted with the keyring of the operating system. Without a keyring they are only kept until the app closes. `photo-checksums.json` contains the checksums of photos that were downloaded before. It can be removed safely.

### Export and import

*Exporteren* and *Importeren* under *Instellingen* save the settings to a file and read them again, as a backup or for another computer.

- The file contains the servers, the people and which albums were copied before, so the same albums are completed on the other computer.
- Passwords and API keys are only included when you choose a password for the file. The whole file is then encrypted (AES-256-GCM, with a key that scrypt derives from the password). Without that password it cannot be opened.
- Importing replaces the servers and all people in the app. What the app remembers about copied albums is completed, not replaced.
- Accounts with two-step verification need a new code once after importing.

## Sources and credits

Consulted while making this app:

- [synmich](https://github.com/t3ksin/synmich) by Jeffrey Schnyder (MIT). The way this app logs in to Synology, chooses API versions, and reads albums and original photos from Synology Photos is based on it. Synology does not document that API.
- [Immich](https://github.com/immich-app/immich) by the Immich contributors (AGPL-3.0). Its API specification and source code were read to learn how the server behaves.
- [File Station API Guide](https://cndl.synology.cn/download/Document/Software/DeveloperGuide/Package/FileStation/All/enu/Synology_File_Station_API_Guide.pdf) by Synology, for reading the folder of Moments and the shared folder.
- [synology-api](https://github.com/N4S4/synology-api) by Renato Visaggio (MIT), for finding the name of a folder in Synology Photos.

Included in the package:

- [Electron](https://github.com/electron/electron) by the Electron contributors and GitHub (MIT), which contains Chromium and Node.js.
- [Instrument Sans](https://github.com/Instrument/instrument-sans) by The Instrument Sans Project Authors (SIL Open Font License 1.1), packaged by [Fontsource](https://github.com/fontsource/font-files).

The license texts and details are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). This app is not affiliated with Synology or Immich.

## License

Copyright (C) 2026 Alex van Niel. This program is free software under version 3 of the [GNU General Public License](LICENSE). It comes without any warranty.
