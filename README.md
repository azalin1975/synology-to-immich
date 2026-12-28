# Synology to Immich

Desktop app that copies albums from Synology Photos to Immich, including who they are shared with and photos added by several people.

The app only links photos that are **already in Immich**. It never uploads, changes or deletes photos, and it only reads from Synology.

## How it works

1. Add the servers and everybody who has photos in shared albums under *Instellingen*.
   - A Synology account is needed for everybody who created albums.
   - An Immich API key is needed for everybody with an Immich account. Someone without one, such as an administrator, can use the account of someone else.
2. Choose a person and fetch the albums that person created.
3. Do a *Proefronde* (dry run). This changes nothing and shows whose photos were found and which ones are missing.
4. Choose *Overzetten naar Immich* to create the albums.

The list shows how many photos both albums contain. The details of a dry run explain the difference.

An album can be synchronized again at any time: existing albums are completed instead of created twice, and photos that were added in Immich stay there. If an Immich album with the same name already exists in the account, that album is completed.

Photos are recognized by name and size, then by name and capture time, and otherwise by the SHA-1 checksum of the original file.

Not copied: public links, comments and the conditions of conditional albums (their current photos are copied).

## Install on Ubuntu or Debian

```bash
npm install
npm run dist
sudo apt install ./dist/synology-to-immich_1.0.0_amd64.deb
```

## Development

Requires Node.js 22 or newer.

```bash
npm install
npm test
npm start
```

Ubuntu 24.04 blocks the Electron sandbox for apps that are not installed. If `npm start` reports a `chrome-sandbox` problem, run this once after every `npm install`:

```bash
sudo chown root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

| Folder | Contents |
| --- | --- |
| `src/core` | Synology and Immich clients and the copying itself, without Electron |
| `src/main` | Electron main process, settings and the service used by the interface |
| `src/renderer` | Interface (Dutch), plain JavaScript without a build step |
| `test` | Tests against fake Synology and Immich servers |

## Where data is stored

Settings are in `~/.config/synology-to-immich`. Passwords and API keys are encrypted with the keyring of the operating system. Without a keyring they are only kept until the app closes.
