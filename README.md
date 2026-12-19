# Stylish Folders

![Stylish Folders](docs/screenshots/cover.png)

Stylish Folders shows your vault as a colored, collapsible hierarchy of folders. Every folder becomes a card with its own color, its notes and quick-create buttons, so a Zettelkasten-style vault (or any folder-based system) is easy to read at a glance.

On first run the plugin looks at your vault. If it has no folders yet, it creates a starting hierarchy (`Mind` → `Art` / `Logic` → `Lv-1`, `Lv-2`, `Lv-3`). If the vault already has folders, it simply shows them all, without colors, under the vault name: add colors, labels and structure whenever you like. You can edit the hierarchy freely and save it as a reusable template.

![A vault with existing folders, shown without colors](docs/screenshots/vault-folders.png)

## Features

- **Hierarchy view** – a tab (or sidebar) that shows the folders of the hierarchy as nested, color-coded cards with the notes they contain.
- **Custom folders and colors** – add subfolders or sibling folders at any depth, give each one a name, an optional label and a primary color. Backgrounds, borders and text tags are derived automatically as lighter or darker variants of that color.
- **Made for big vaults** – folders are read from the vault only when you open them, so a vault with thousands of folders and files stays fast. Folders with more than 200 files list the first 200 and a *Show all* button. *Expand all folders* only opens folders that have already been loaded.
- **Colors** – a palette of preset colors or your own `#rrggbb`. Each folder has its own color, so you can tell branches apart at a glance.
- **Collapse everything** – every folder and subfolder can be collapsed. Use the toolbar buttons or the context menu to collapse or expand a whole branch. The state is remembered.
- **Sync with the vault** – folders you create, delete or move in the normal file explorer are picked up when you press the refresh button (or run the *Sync folders with the vault* command).
  - New folders appear in the view with no description and a neutral grey "colorless" style marked **Add color to folder**. Click it to choose a color later.
  - Folders deleted from the vault disappear from the view.
  - Folders you move or rename in the file explorer are followed live and keep their color, label and collapsed state.
  - Hidden folders (starting with a dot) and names Obsidian cannot use are ignored. Only the folders under the root of the hierarchy are scanned.

![Colors in the hierarchy](docs/screenshots/colors.png)
- **Folder templates (JSON)** – save the whole hierarchy, or just one branch, as a template. Templates contain only folder names, labels and colors (never files). Apply a template, insert one inside a folder, import or export JSON files, and reuse them in a new vault.
- **`Temp_Files` safety net** – when a hierarchy change leaves files in a folder that no longer exists, the plugin looks for a folder with the same name in the new hierarchy and moves the files there. If there is no unambiguous match, the files go to a `Temp_Files` folder, so nothing is lost.
- **Drag and drop** – drag a file or a folder onto another folder (or onto the vault name, to move it to the top level) just like in the normal file explorer. Name collisions never overwrite anything, and a folder cannot be moved into itself. Drag and drop needs a mouse or a stylus; touch screens are not supported yet.

![Dragging a note into another folder](docs/screenshots/drag-and-drop.png)

- **Select several files** – Ctrl/Cmd-click adds or removes a file, Shift-click selects a range, and the ☑ button in the path bar turns on a mode where every click adds or removes a file (handy on touch screens). Dragging one selected file moves the whole selection.

![Five files selected](docs/screenshots/multi-select.png)

- **File menu (right-click)** – works on one file or on the whole selection: cut, copy and paste (paste is also in the folder menu), move to… (search for any folder of the vault), rename (the extension can be changed too), copy path (one file), merge, move to trash and delete permanently.
  - *Move to trash* follows Obsidian's own *Deleted files* setting (system trash, `.trash` folder or permanent). *Delete permanently* always asks first.
  - *Merge* (two or more text files with the same extension, e.g. Markdown): first choose the order, then either merge into the first file (the other files are removed) or create a merged copy and keep the sources untouched.

![File menu](docs/screenshots/file-menu.png)
- **Search** – a search box filters every file of the vault by name or path (all words must match). Click a result to open it.
- **Path bar** – shows the location of the last folder or file you clicked as clickable breadcrumbs, with a button that copies the path to the clipboard.

![Path bar](docs/screenshots/path-bar.png)

- **Quick creation** – in every card: new Markdown note, note from template, Excalidraw drawing, canvas, code file. Each type of file has its own icon, and code files get small shortcut buttons (see *Optional integrations*).

![Overview of a card](docs/screenshots/overview.png)

## Usage

1. Click the **layout grid** icon in the ribbon, or run **Open navigator** from the command palette. **Open navigator in the sidebar** opens it in the left sidebar.
2. Use the `⋯` menu on any folder (or right-click its header) to edit the name and color, add subfolders, collapse its branch, save it as a template or remove it from the hierarchy.

![Folder menu](docs/screenshots/folder-menu.png)

![Editing a folder](docs/screenshots/edit-folder.png)

3. Use the toolbar at the top of the view:

| Button | Action |
| --- | --- |
| 📁 | Create the folders of the hierarchy that do not exist yet |
| 🌳 | Manage folder templates (save, apply, import, export, delete) |
| ⏫ / ⏬ | Collapse / expand all folders |
| 🔄 | Refresh the view and sync folders with the vault |

### Commands

- Open navigator
- Open navigator in the sidebar
- Manage folder templates
- Sync folders with the vault
- Collapse all folders
- Expand all folders
- Show all vault folders in the hierarchy

No hotkeys are assigned by default. You can set your own in *Settings → Hotkeys*.

### Settings

- **Note templates folder** – the folder that holds your note templates (default: `Templates`). Its Markdown notes are offered by the *Template* button of each card.
- **Show all vault folders** – replaces the hierarchy with the real folders of the vault (without colors). Files are not touched.

## Folder templates

![Folder templates window](docs/screenshots/templates.png)

Templates are JSON files stored in the plugin's own folder: `.obsidian/plugins/stylishfolders/templates/` (the configuration folder name may differ in your vault). To reuse them in another vault, install the plugin there and copy that folder, or use **Export** and **Import JSON** in the templates dialog.

A template looks like this:

```json
{
  "stylishTemplate": 1,
  "name": "My template",
  "tree": {
    "name": "Projects",
    "color": "#14b8a6",
    "children": [
      { "name": "Active", "color": "#22c55e", "children": [] },
      { "name": "Archive", "label": "Finished work", "color": null, "children": [] }
    ]
  }
}
```

`color` is a `#rrggbb` value, or `null` for a colorless folder. `label` is optional. Templates are validated when loaded (name rules, depth and size sanity limits). A template contains the folders the plugin has loaded so far, so open a branch at least once before saving it.

## Where the data is

- The hierarchy, colors, collapsed state and settings are stored in the plugin's own `data.json` (`.obsidian/plugins/stylishfolders/`).
- Templates are JSON files in the plugin's `templates` folder.
- Your notes are never copied: the plugin only reads and moves the files that are already in your vault.

## Important notes

- **The plugin changes your files.** Applying a template, removing a folder from the hierarchy or renaming a folder from the plugin renames or moves real folders and files in your vault. Obsidian updates links automatically when files are moved. Folders left empty are deleted through Obsidian's own trash setting (*Settings → Files and links → Deleted files*). Applying a template, removing a folder from the hierarchy and replacing the hierarchy with the vault folders ask for confirmation first.
- Dragging a file or folder moves it for real (Obsidian updates links). Folder sync never deletes folders or files: it only updates what the plugin *shows*.
- Not part of the hierarchy: anything outside the root folder, and subfolders you have not synced yet.

## Optional integrations

Code files in a card show two small buttons that work with other community plugins, if you have them installed and enabled:

- **VSCode Editor** (`vscode-editor`) – opens the file with that plugin's editor.
- **Terminal** (`terminal`) – runs one of that plugin's "open terminal" commands.

To detect these plugins the buttons read Obsidian's internal `app.plugins` and `app.commands` objects, which are not part of the official API. Nothing breaks if they are missing: the buttons simply show a notice.

## Privacy and disclosures

- No network requests, no accounts, no payments, no ads and no telemetry.
- All data stays in your vault: the hierarchy, collapsed state and settings are stored in the plugin's `data.json`, and templates in the plugin's `templates` folder.
- Template import reads only the JSON file you choose. Export creates a normal file download.
- Works on desktop and mobile.

## Installation

### From the community plugins directory

Open *Settings → Community plugins → Browse*, search for **Stylish Folders**, then install and enable it.

### Manual installation

1. Download `main.js`, `manifest.json` and `styles.css` from the latest release.
2. Put them in `<your vault>/.obsidian/plugins/stylishfolders/`.
3. Reload Obsidian and enable the plugin in *Settings → Community plugins*.

## Development

The plugin is plain JavaScript with no build step. If you want to modify the plugin for whatever you need, edit main.js and styles.css, then reload Obsidian.
Folder templates are saved in .json format inside a local folder inside your currently installed version of the plugin, you can move/copy your personalized .json's inside an outside folder if you want to save a copy of them or edit them directly with an IDE to apply whatever changes you want.

## ⚠️ Disclaimer

This plugin is still under development: it may have errors and it will change over time.

## License

[MIT](LICENSE) – made by [Panny-Absurdit45](https://github.com/Panny-Absurdit45).
