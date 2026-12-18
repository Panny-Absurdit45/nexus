'use strict';

const {
    Plugin: ObsidianPlugin, ItemView, Notice, TFolder, TFile, Menu, Modal,
    TextComponent, PluginSettingTab, Setting, normalizePath
} = require('obsidian');

const VIEW_TYPE_NEXUS = 'nexus-hierarchy-view';
const TEMP_FOLDER = 'Temp_Files';
const MAX_DEPTH = 8;      // root is depth 0, so 9 folder levels in total
const MAX_NODES = 300;
const DEFAULT_COLOR = '#8b5cf6';
const DEFAULT_TEMPLATES_FOLDER = 'Templates';
const VIRTUAL_ROOT_NAME = 'Vault';
const MAX_SEARCH_RESULTS = 60;
const COLOR_PRESETS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#0ea5e9', '#6366f1', '#a855f7', '#ec4899', '#78716c'];

// Starting hierarchy (the "Default" template): Mind -> Art / Logic -> Lv-1..3
const DEFAULT_TREE = {
    name: 'Mind',
    color: '#a855f7',
    children: [
        {
            name: 'Art',
            color: '#ef4444',
            children: [
                { name: 'Lv-1', label: 'Transitory arts', color: '#ef4444', children: [] },
                { name: 'Lv-2', label: 'Connected arts', color: '#ef4444', children: [] },
                { name: 'Lv-3', label: 'Permanent arts', color: '#ef4444', children: [] }
            ]
        },
        {
            name: 'Logic',
            color: '#0ea5e9',
            children: [
                { name: 'Lv-1', label: 'Transitory notes', color: '#0ea5e9', children: [] },
                { name: 'Lv-2', label: 'Literary notes', color: '#0ea5e9', children: [] },
                { name: 'Lv-3', label: 'Permanent notes', color: '#0ea5e9', children: [] }
            ]
        }
    ]
};

/* ------------------------------------------------------------------ */
/* Helpers: colors, names, tree                                        */
/* ------------------------------------------------------------------ */

function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
}

function normHex(c, fallback) {
    return (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c.trim())) ? c.trim().toLowerCase() : fallback;
}

function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgba(hex, alpha) {
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function perceivedLightness(hex) {
    const { r, g, b } = hexToRgb(hex);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function darken(hex, amount) {
    const { r, g, b } = hexToRgb(hex);
    const f = (v) => Math.max(0, Math.round(v * (1 - amount))).toString(16).padStart(2, '0');
    return `#${f(r)}${f(g)}${f(b)}`;
}

// Primary color -> derived variants: tinted background and border for the box, a light tint for
// the text tag, and a readable text color on top of the primary. A folder without a color
// ("colorless") gets neutral values taken from the active Obsidian theme.
function colorVars(hex) {
    if (!hex) {
        return {
            '--nx-color': 'var(--background-modifier-border-hover)',
            '--nx-on': 'var(--text-normal)',
            '--nx-bg': 'var(--background-secondary)',
            '--nx-border': 'var(--background-modifier-border)',
            '--nx-tag-bg': 'var(--background-modifier-hover)',
            '--nx-tag-text': 'var(--text-muted)',
            '--nx-shadow': 'transparent'
        };
    }
    const light = perceivedLightness(hex) > 0.62;
    return {
        '--nx-color': hex,
        '--nx-on': light ? '#1f1f1f' : '#ffffff',
        '--nx-bg': rgba(hex, 0.04),
        '--nx-border': rgba(hex, 0.25),
        '--nx-tag-bg': rgba(hex, 0.15),
        '--nx-tag-text': light ? darken(hex, 0.5) : hex,
        '--nx-shadow': rgba(hex, 0.2)
    };
}

// Dynamic colors are passed to the stylesheet as CSS custom properties; all actual styling lives in styles.css.
function applyVars(el, vars) {
    if (typeof el.setCssProps === 'function') {
        el.setCssProps(vars);
    } else {
        for (const key of Object.keys(vars)) el.style.setProperty(key, vars[key]);
    }
}

function validateFolderName(rawName, isRoot) {
    const name = (rawName || '').trim();
    if (!name) return 'The name cannot be empty.';
    if (name.length > 60) return 'The name is too long (60 characters max).';
    if (/[\\/:*?"<>|]/.test(name)) return 'The name cannot contain \\ / : * ? " < > |';
    if (name.startsWith('.')) return 'The name cannot start with a dot.';
    if (isRoot && name.toLowerCase() === TEMP_FOLDER.toLowerCase()) return `"${TEMP_FOLDER}" is a reserved name.`;
    return null;
}

function validateFileName(rawName) {
    const name = (rawName || '').trim();
    if (!name) return 'The name cannot be empty.';
    if (name.length > 120) return 'The name is too long (120 characters max).';
    if (/[\\/:*?"<>|]/.test(name)) return 'The name cannot contain \\ / : * ? " < > |';
    if (name.startsWith('.')) return 'The name cannot start with a dot.';
    return null;
}

function sanitizeNode(raw, depth, ctx, isRoot) {
    if (!raw || typeof raw !== 'object') return null;
    if (depth > MAX_DEPTH || ctx.count >= MAX_NODES) return null;
    const isVirtual = isRoot && raw.virtual === true;
    const name = isVirtual ? VIRTUAL_ROOT_NAME : (typeof raw.name === 'string' ? raw.name.trim() : '');
    if (!isVirtual && validateFolderName(name, isRoot)) return null;
    ctx.count++;
    // A missing or invalid color means "colorless" (null), shown in neutral tones.
    const node = { name, color: normHex(raw.color, null) };
    if (isVirtual) node.virtual = true;
    if (typeof raw.label === 'string' && raw.label.trim()) node.label = raw.label.trim().slice(0, 80);
    node.children = [];
    const seen = new Set();
    if (Array.isArray(raw.children)) {
        for (const c of raw.children) {
            const child = sanitizeNode(c, depth + 1, ctx, false);
            if (child && !seen.has(child.name.toLowerCase())) {
                seen.add(child.name.toLowerCase());
                node.children.push(child);
            }
        }
    }
    return node;
}

function flatten(node, parentPath = '', parent = null, depth = 0, out = []) {
    const path = node.virtual ? '' : joinPath(parentPath, node.name);
    out.push({ node, path, parent, depth });
    for (const c of node.children) flatten(c, path, node, depth + 1, out);
    return out;
}

function treeHeight(node) {
    return 1 + node.children.reduce((m, c) => Math.max(m, treeHeight(c)), 0);
}

function parentOf(path) {
    return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
}

function joinPath(base, name) {
    return base ? `${base}/${name}` : name;
}

function fileSafe(name) {
    const s = (name || '').replace(/[\\/:*?"<>|]/g, '_').trim();
    return s || 'template';
}

// Moves every key equal to oldPath, or below it, to the same position under newPath.
function migrateKeys(map, oldPath, newPath) {
    const moved = {};
    for (const key of Object.keys(map)) {
        if (key === oldPath || key.startsWith(oldPath + '/')) {
            moved[newPath + key.slice(oldPath.length)] = true;
            delete map[key];
        }
    }
    Object.assign(map, moved);
}

function plural(n, one, many) {
    return `${n} ${n === 1 ? one : many}`;
}

/* ------------------------------------------------------------------ */
/* Modals                                                              */
/* ------------------------------------------------------------------ */

class NexusInputModal extends Modal {
    constructor(app, title, defaultValue, placeholder, onSubmit, buttonText, validate) {
        super(app);
        this.title = title;
        this.defaultValue = defaultValue;
        this.placeholder = placeholder;
        this.onSubmit = onSubmit;
        this.buttonText = buttonText || 'Create';
        this.validate = validate;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        this.titleEl.setText(this.title);

        const inputContainer = contentEl.createDiv({ cls: 'nexus-modal-input-container' });
        const input = new TextComponent(inputContainer);
        input.setValue(this.defaultValue);
        input.setPlaceholder(this.placeholder);
        input.inputEl.addClass('nexus-modal-input');
        input.inputEl.focus();
        input.inputEl.select();

        const errorEl = contentEl.createDiv({ cls: 'nexus-modal-error' });

        const btnContainer = contentEl.createDiv({ cls: 'nexus-modal-btn-container' });
        const submitBtn = btnContainer.createEl('button', { cls: 'mod-cta nexus-btn', text: this.buttonText });
        const cancelBtn = btnContainer.createEl('button', { cls: 'nexus-btn nexus-btn-secondary', text: 'Cancel' });

        const submit = () => {
            const val = input.getValue().trim();
            if (!val) {
                this.close();
                return;
            }
            const err = this.validate ? this.validate(val) : null;
            if (err) {
                errorEl.setText(err);
                return;
            }
            this.close();
            this.onSubmit(val);
        };

        submitBtn.addEventListener('click', submit);
        cancelBtn.addEventListener('click', () => this.close());

        input.inputEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            }
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

class NexusConfirmModal extends Modal {
    constructor(app, title, message, confirmText, onConfirm) {
        super(app);
        this.title = title;
        this.message = message;
        this.confirmText = confirmText;
        this.onConfirm = onConfirm;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        this.titleEl.setText(this.title);
        contentEl.createDiv({ cls: 'nexus-modal-hint', text: this.message });
        const btnContainer = contentEl.createDiv({ cls: 'nexus-modal-btn-container' });
        const okBtn = btnContainer.createEl('button', { cls: 'mod-cta nexus-btn', text: this.confirmText });
        const cancelBtn = btnContainer.createEl('button', { cls: 'nexus-btn nexus-btn-secondary', text: 'Cancel' });
        okBtn.addEventListener('click', () => {
            this.close();
            this.onConfirm();
        });
        cancelBtn.addEventListener('click', () => this.close());
    }

    onClose() {
        this.contentEl.empty();
    }
}

// Create / edit a folder of the hierarchy: name, label and primary color (or none)
class NexusNodeModal extends Modal {
    constructor(app, opts) {
        super(app);
        this.opts = opts;
        this.data = {
            name: opts.initial.name || '',
            label: opts.initial.label || '',
            color: normHex(opts.initial.color, null)
        };
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        this.titleEl.setText(this.opts.title);

        contentEl.createDiv({ cls: 'nexus-modal-label', text: 'Folder name' });
        const nameInput = contentEl.createEl('input', { type: 'text', cls: 'nexus-modal-input' });
        nameInput.value = this.data.name;
        nameInput.placeholder = 'For example: Projects';
        if (this.opts.lockName) nameInput.disabled = true;

        contentEl.createDiv({ cls: 'nexus-modal-label', text: 'Label (optional, shown under the name in cards)' });
        const labelInput = contentEl.createEl('input', { type: 'text', cls: 'nexus-modal-input' });
        labelInput.value = this.data.label;
        labelInput.placeholder = 'For example: Ideas in progress';

        contentEl.createDiv({ cls: 'nexus-modal-label', text: 'Primary color' });
        const swatchRow = contentEl.createDiv({ cls: 'nexus-swatch-row' });
        const colorInput = swatchRow.createEl('input', { type: 'color', cls: 'nexus-color-input' });
        colorInput.value = this.data.color || DEFAULT_COLOR;
        const swatches = [];

        const preview = contentEl.createDiv({ cls: 'nexus-modal-preview' });
        const previewPill = preview.createDiv({ cls: 'nexus-preview-pill' });
        const previewTag = preview.createDiv({ cls: 'nexus-preview-tag' });

        const refreshPreview = () => {
            applyVars(preview, colorVars(this.data.color));
            const shown = nameInput.value.trim() || 'Folder';
            previewPill.setText(shown);
            previewTag.setText(this.data.color ? shown : 'Add color to folder');
            swatches.forEach(s => s.el.toggleClass('is-selected', s.color === this.data.color));
        };

        const noneEl = swatchRow.createDiv({ cls: 'nexus-swatch nexus-swatch-none', title: 'No color' });
        noneEl.addEventListener('click', () => {
            this.data.color = null;
            refreshPreview();
        });
        swatches.push({ el: noneEl, color: null });

        COLOR_PRESETS.forEach(color => {
            const el = swatchRow.createDiv({ cls: 'nexus-swatch', title: color });
            el.setCssProps({ '--swatch': color });
            el.addEventListener('click', () => {
                this.data.color = color;
                colorInput.value = color;
                refreshPreview();
            });
            swatches.push({ el, color });
        });

        colorInput.addEventListener('input', () => {
            this.data.color = normHex(colorInput.value, this.data.color);
            refreshPreview();
        });
        nameInput.addEventListener('input', refreshPreview);
        refreshPreview();

        const errorEl = contentEl.createDiv({ cls: 'nexus-modal-error' });

        const btnContainer = contentEl.createDiv({ cls: 'nexus-modal-btn-container' });
        const submitBtn = btnContainer.createEl('button', { cls: 'mod-cta nexus-btn', text: this.opts.submitText || 'Save' });
        const cancelBtn = btnContainer.createEl('button', { cls: 'nexus-btn nexus-btn-secondary', text: 'Cancel' });

        const submit = () => {
            const name = nameInput.value.trim();
            const err = this.opts.validate(name);
            if (err) {
                errorEl.setText(err);
                return;
            }
            const payload = { name, label: labelInput.value.trim(), color: this.data.color };
            this.close();
            this.opts.onSubmit(payload);
        };

        submitBtn.addEventListener('click', submit);
        cancelBtn.addEventListener('click', () => this.close());
        [nameInput, labelInput].forEach(inp => inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                submit();
            }
        }));
        nameInput.focus();
        nameInput.select();
    }

    onClose() {
        this.contentEl.empty();
    }
}

// List of folder-tree templates (JSON). "manage" mode: apply / export / delete, save the current
// tree, import. "insert" mode: pick a template to graft into a folder.
class NexusTemplatesModal extends Modal {
    constructor(app, plugin, opts) {
        super(app);
        this.plugin = plugin;
        this.mode = (opts && opts.mode) || 'manage';
        this.onPick = opts && opts.onPick;
    }

    async onOpen() {
        this.modalEl.addClass('nexus-templates-modal');
        await this.renderList();
    }

    async renderList() {
        const { contentEl } = this;
        contentEl.empty();
        const insert = this.mode === 'insert';
        this.titleEl.setText(insert ? 'Insert a folder template' : 'Folder templates');
        contentEl.createDiv({
            cls: 'nexus-modal-hint',
            text: insert
                ? 'The template folders are added inside the selected folder (folders that already exist with the same name are merged).'
                : 'A template only stores folders, names and colors, never files. Templates are JSON files in the plugin\'s "templates" folder: copy that folder to another vault, or use export and import, to reuse them.'
        });

        const list = contentEl.createDiv({ cls: 'nexus-tpl-list' });
        const templates = await this.plugin.listTemplates();

        templates.forEach(t => {
            const row = list.createDiv({ cls: 'nexus-tpl-row' });
            const info = row.createDiv({ cls: 'nexus-tpl-info' });
            info.createDiv({ cls: 'nexus-tpl-name', text: t.name });
            info.createDiv({
                cls: 'nexus-tpl-meta',
                text: `${plural(flatten(t.tree).length, 'folder', 'folders')} · root "${t.tree.name}"${t.builtin ? ' · built-in' : ''}`
            });
            const actions = row.createDiv({ cls: 'nexus-tpl-actions' });

            if (insert) {
                const btn = actions.createEl('button', { cls: 'mod-cta nexus-btn', text: 'Insert' });
                btn.addEventListener('click', () => {
                    this.close();
                    this.onPick(t);
                });
                return;
            }

            const applyBtn = actions.createEl('button', { cls: 'mod-cta nexus-btn', text: 'Apply' });
            applyBtn.addEventListener('click', () => {
                this.close();
                new NexusConfirmModal(
                    this.app,
                    `Apply "${t.name}"?`,
                    `The current hierarchy is replaced. Files in folders that no longer exist are moved to the folder with the same name if there is one, otherwise to "${TEMP_FOLDER}". Old folders left empty are deleted.`,
                    'Apply',
                    () => this.plugin.applyTemplate(t.tree)
                ).open();
            });

            const exportBtn = actions.createEl('button', { cls: 'nexus-btn nexus-btn-secondary', text: 'Export', title: 'Download the JSON file' });
            exportBtn.addEventListener('click', () => this.plugin.exportTemplate(t));

            if (!t.builtin) {
                const delBtn = actions.createEl('button', { cls: 'nexus-btn nexus-btn-secondary', text: '🗑', title: 'Delete template' });
                delBtn.addEventListener('click', async () => {
                    await this.plugin.deleteTemplate(t.file);
                    new Notice(`Template "${t.name}" deleted.`);
                    await this.renderList();
                });
            }
        });

        if (!insert) {
            const footer = contentEl.createDiv({ cls: 'nexus-modal-btn-container' });
            const saveBtn = footer.createEl('button', { cls: 'nexus-btn', text: '💾 Save current hierarchy' });
            saveBtn.addEventListener('click', () => {
                new NexusInputModal(
                    this.app,
                    'Save hierarchy as template',
                    this.plugin.tree.name,
                    'Template name...',
                    async (name) => {
                        await this.plugin.saveTemplate(name, this.plugin.tree);
                        await this.renderList();
                    },
                    'Save'
                ).open();
            });
            const importBtn = footer.createEl('button', { cls: 'nexus-btn nexus-btn-secondary', text: '📥 Import JSON' });
            importBtn.addEventListener('click', () => {
                this.plugin.importTemplateFile(async () => { await this.renderList(); });
            });
        }
    }

    onClose() {
        this.contentEl.empty();
    }
}

/* ------------------------------------------------------------------ */
/* View                                                                */
/* ------------------------------------------------------------------ */

class NexusView extends ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.plugin = plugin;
        this.selected = null;   // { path, kind: 'folder' | 'file' }
        this.query = '';
        this.dragged = null;    // { kind: 'folder' | 'file', path }
    }

    getViewType() {
        return VIEW_TYPE_NEXUS;
    }

    getDisplayText() {
        return 'Nexus Hierarchy Navigator';
    }

    getIcon() {
        return 'layout-grid';
    }

    async onOpen() {
        // Re-render when files change (a short delay merges bursts of events)
        this.registerEvent(this.app.vault.on('create', () => this.requestRender()));
        this.registerEvent(this.app.vault.on('delete', () => this.requestRender()));
        this.registerEvent(this.app.vault.on('rename', () => this.requestRender()));
        this.render();
    }

    async onClose() {
        window.clearTimeout(this._renderTimer);
    }

    requestRender() {
        window.clearTimeout(this._renderTimer);
        this._renderTimer = window.setTimeout(() => this.render(), 80);
    }

    render() {
        // Draw inside contentEl: emptying containerEl would also delete the tab header.
        const container = this.contentEl;
        container.addClass('nexus-view-content');
        const prev = container.querySelector('.nexus-container');
        const scroll = prev ? prev.scrollTop : 0;
        const hadFocus = !!this.searchInput && activeDocument.activeElement === this.searchInput;
        container.empty();

        this.plugin.markKnown();

        const mainWrapper = container.createDiv({ cls: 'nexus-container' });

        const header = mainWrapper.createDiv({ cls: 'nexus-header' });
        header.createEl('h3', { text: '🧠 Nexus hierarchy', cls: 'nexus-title' });

        const actions = header.createDiv({ cls: 'nexus-actions' });

        const initBtn = actions.createEl('button', {
            cls: 'nexus-btn nexus-btn-secondary',
            text: '📁',
            title: 'Create the missing folders of the hierarchy'
        });
        initBtn.addEventListener('click', async () => {
            await this.plugin.ensureTreeFolders(this.plugin.tree);
            this.render();
            new Notice('Folder structure checked.');
        });

        const treesBtn = actions.createEl('button', {
            cls: 'nexus-btn nexus-btn-secondary',
            text: '🌳',
            title: 'Folder templates (save, apply, import, export)'
        });
        treesBtn.addEventListener('click', () => new NexusTemplatesModal(this.app, this.plugin, { mode: 'manage' }).open());

        const collapseBtn = actions.createEl('button', {
            cls: 'nexus-btn nexus-btn-secondary',
            text: '⏫',
            title: 'Collapse all folders'
        });
        collapseBtn.addEventListener('click', () => this.plugin.setAllCollapsed(true));

        const expandBtn = actions.createEl('button', {
            cls: 'nexus-btn nexus-btn-secondary',
            text: '⏬',
            title: 'Expand all folders'
        });
        expandBtn.addEventListener('click', () => this.plugin.setAllCollapsed(false));

        const refreshBtn = actions.createEl('button', {
            cls: 'nexus-btn',
            text: '🔄',
            title: 'Refresh view and sync folders with the vault'
        });
        refreshBtn.addEventListener('click', async () => {
            const result = await this.plugin.syncWithVault();
            this.plugin.notifySync(result);
            this.render();
        });

        this.pathEl = mainWrapper.createDiv({ cls: 'nexus-pathbar' });
        this.renderPathBar();
        this.renderSearchBar(mainWrapper);
        this.bodyEl = mainWrapper.createDiv({ cls: 'nexus-body' });
        this.renderBody();

        mainWrapper.scrollTop = scroll;
        if (hadFocus) {
            const end = this.searchInput.value.length;
            this.searchInput.focus();
            this.searchInput.setSelectionRange(end, end);
        }
    }

    // The tree, or the search results while the search box is not empty
    renderBody() {
        if (!this.bodyEl) return;
        this.bodyEl.empty();
        if (this.query.trim()) {
            this.renderSearchResults(this.bodyEl);
            return;
        }
        const treeRoot = this.bodyEl.createDiv({ cls: 'nexus-tree-root' });
        const root = this.plugin.tree;
        this.renderNode(treeRoot, root, root.virtual ? '' : root.name, 0, null);
        this.renderTempFolder(treeRoot);
    }

    /* ---------------- Selection, path bar, search ---------------- */

    // The selected folder or file is the "current location" shown in the path bar
    select(path, kind) {
        this.selected = { path, kind };
        this.renderPathBar();
        for (const el of this.contentEl.querySelectorAll('[data-path]')) {
            const isFolder = el.classList.contains('nexus-node');
            el.toggleClass('is-selected', el.dataset.path === path && isFolder === (kind === 'folder'));
        }
    }

    renderPathBar() {
        if (!this.pathEl) return;
        const el = this.pathEl;
        el.empty();
        const tree = this.plugin.tree;
        const path = this.selected ? this.selected.path : (tree.virtual ? '' : tree.name);
        const isFile = !!this.selected && this.selected.kind === 'file';

        const crumbs = el.createDiv({ cls: 'nexus-path-crumbs', title: path || '/' });
        const home = crumbs.createSpan({ cls: 'nexus-crumb', text: this.app.vault.getName(), title: 'Vault root' });
        home.addEventListener('click', () => this.select('', 'folder'));
        let acc = '';
        const parts = path.split('/').filter(Boolean);
        parts.forEach((part, i) => {
            acc = joinPath(acc, part);
            const target = acc;
            const last = i === parts.length - 1;
            crumbs.createSpan({ cls: 'nexus-crumb-sep', text: '/' });
            const crumb = crumbs.createSpan({ cls: `nexus-crumb${last && isFile ? ' is-file' : ''}`, text: part });
            if (!(last && isFile)) crumb.addEventListener('click', () => this.select(target, 'folder'));
        });

        const btn = el.createEl('button', { cls: 'nexus-btn nexus-btn-secondary nexus-copy-btn', text: '📋', title: 'Copy path to clipboard' });
        btn.addEventListener('click', () => this.copyPath(path));
    }

    async copyPath(path) {
        const text = path || '/';
        try {
            await navigator.clipboard.writeText(text);
            new Notice(`Path copied: ${text}`);
        } catch {
            new Notice('Could not copy the path to the clipboard.');
        }
    }

    renderSearchBar(parent) {
        const bar = parent.createDiv({ cls: 'nexus-searchbar' });
        const input = bar.createEl('input', { type: 'search', cls: 'nexus-search-input' });
        input.placeholder = 'Search files by name…';
        input.value = this.query;
        this.searchInput = input;
        const clear = bar.createEl('button', { cls: 'nexus-btn nexus-btn-secondary nexus-search-clear', text: '✕', title: 'Clear search' });

        const apply = (value) => {
            this.query = value;
            window.clearTimeout(this._searchTimer);
            this._searchTimer = window.setTimeout(() => this.renderBody(), 120);
        };
        input.addEventListener('input', () => apply(input.value));
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                input.value = '';
                apply('');
            }
        });
        clear.addEventListener('click', () => {
            input.value = '';
            apply('');
            input.focus();
        });
    }

    renderSearchResults(parentEl) {
        const terms = this.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const all = this.app.vault.getFiles().filter(f => {
            const hay = f.path.toLowerCase();
            return terms.every(t => hay.includes(t));
        });
        const rank = (f) => {
            const name = f.basename.toLowerCase();
            return terms.every(t => name.includes(t)) ? (name.startsWith(terms[0]) ? 0 : 1) : 2;
        };
        all.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
        const shown = all.slice(0, MAX_SEARCH_RESULTS);

        const box = parentEl.createDiv({ cls: 'nexus-search-results' });
        if (shown.length === 0) {
            box.createDiv({ cls: 'nexus-empty-text', text: 'No files match your search.' });
            return;
        }
        box.createDiv({
            cls: 'nexus-modal-hint',
            text: all.length > shown.length
                ? `Showing the first ${shown.length} of ${all.length} files.`
                : plural(all.length, 'file', 'files')
        });
        shown.forEach(file => {
            const item = box.createDiv({ cls: 'nexus-file-item nexus-result-item' });
            item.dataset.path = file.path;
            if (this.selected && this.selected.kind === 'file' && this.selected.path === file.path) item.addClass('is-selected');
            const nameSpan = item.createSpan({ cls: 'nexus-file-name' });
            nameSpan.createSpan({ cls: 'nexus-file-icon', text: this.fileIcon(file) });
            nameSpan.createSpan({ text: file.basename });
            item.createSpan({ cls: 'nexus-result-path', text: parentOf(file.path) || '/' });
            nameSpan.addEventListener('click', () => {
                this.select(file.path, 'file');
                this.openFileInWorkspace(file);
            });
        });
    }

    fileIcon(file) {
        if (file.name.endsWith('.excalidraw.md') || file.extension === 'excalidraw') return '✏️';
        if (file.extension === 'canvas') return '🎨';
        if (['py', 'js', 'ts', 'html', 'css', 'json', 'cpp', 'sh', 'sql', 'c'].includes(file.extension)) return '💻';
        return '📄';
    }

    /* ---------------- Drag and drop ---------------- */

    bindDragSource(el, kind, path) {
        el.draggable = true;
        el.addEventListener('dragstart', (e) => {
            e.stopPropagation();
            this.dragged = { kind, path };
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', path);
            }
            el.addClass('is-dragging');
        });
        el.addEventListener('dragend', () => {
            this.dragged = null;
            el.removeClass('is-dragging');
            this.clearDropMarks();
        });
    }

    // dest is a folder path ('' = vault root). The innermost folder always handles the event,
    // so dropping on a card that cannot accept the item never moves it to an outer folder.
    bindDropTarget(el, dest, allowFolders) {
        el.addEventListener('dragover', (e) => {
            if (!this.dragged) return;
            e.stopPropagation();
            if (!this.canDrop(dest, allowFolders)) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
            this.clearDropMarks();
            el.addClass('is-drop-target');
        });
        el.addEventListener('dragleave', (e) => {
            if (!el.contains(e.relatedTarget)) el.removeClass('is-drop-target');
        });
        el.addEventListener('drop', (e) => {
            if (!this.dragged) return;
            e.stopPropagation();
            if (!this.canDrop(dest, allowFolders)) return;
            e.preventDefault();
            this.handleDrop(dest);
        });
    }

    clearDropMarks() {
        for (const el of this.contentEl.querySelectorAll('.is-drop-target')) el.removeClass('is-drop-target');
    }

    canDrop(dest, allowFolders) {
        const d = this.dragged;
        if (!d) return false;
        if (d.kind === 'file') return parentOf(d.path) !== dest;
        if (!allowFolders) return false;
        return dest !== d.path && !dest.startsWith(d.path + '/') && parentOf(d.path) !== dest;
    }

    async handleDrop(dest) {
        const d = this.dragged;
        this.dragged = null;
        this.clearDropMarks();
        if (!d) return;
        if (this.selected && (this.selected.path === d.path || this.selected.path.startsWith(d.path + '/'))) this.selected = null;

        if (d.kind === 'file') {
            const file = this.app.vault.getAbstractFileByPath(d.path);
            if (!(file instanceof TFile)) return;
            try {
                await this.plugin.ensureFolderPathExists(dest);
                await this.plugin.moveFileTo(file, dest);
                new Notice(`Moved ${file.name} to ${dest || '/'}.`);
            } catch (err) {
                new Notice(`Could not move the file: ${err.message}`);
            }
        } else if (await this.plugin.moveFolder(d.path, dest)) {
            new Notice(`Moved "${d.path.split('/').pop()}" to ${dest || '/'}.`);
        }
        this.requestRender();
    }

    // Recursive rendering: every folder of the hierarchy is a collapsible node
    renderNode(parentEl, node, path, depth, parentNode) {
        const entry = { node, path, parent: parentNode, depth };
        const collapsed = this.plugin.isCollapsed(path);
        const hasChildren = node.children.length > 0;
        const level = Math.min(depth, 2);

        const wrap = parentEl.createDiv({
            cls: `nexus-node depth-${level}${collapsed ? ' is-collapsed' : ''}${node.color ? '' : ' is-colorless'}`
        });
        applyVars(wrap, colorVars(node.color));
        wrap.dataset.path = path;
        if (this.selected && this.selected.kind === 'folder' && this.selected.path === path) wrap.addClass('is-selected');
        this.bindDropTarget(wrap, path, true);

        const files = this.getFilesInFolder(path);

        const header = wrap.createDiv({ cls: 'nexus-node-header' });
        header.createSpan({ cls: 'nexus-node-title', text: node.virtual ? this.app.vault.getName() : node.name });
        if (!node.color) {
            const hint = header.createSpan({ cls: 'nexus-add-color-hint', text: 'Add color to folder', title: 'Choose a color for this folder' });
            hint.addEventListener('click', (e) => {
                e.stopPropagation();
                this.editNodeDialog(entry);
            });
        }
        if (collapsed && level >= 2 && node.label) {
            header.createSpan({ cls: 'nexus-header-label', text: node.label });
        }
        header.createSpan({ cls: 'nexus-spacer' });
        if (level >= 2) {
            header.createSpan({ cls: 'nexus-file-badge', text: plural(files.length, 'item', 'items') });
        }
        const menuBtn = header.createSpan({ cls: 'nexus-node-menu-btn', text: '⋯', title: 'Folder options' });
        header.createSpan({ cls: 'nexus-collapse-icon', text: collapsed ? '▶' : '▼' });

        header.addEventListener('click', () => {
            this.select(path, 'folder');
            this.plugin.setCollapsed(path, !collapsed);
        });
        if (parentNode) this.bindDragSource(header, 'folder', path);
        header.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.openNodeMenu(e, entry);
        });
        menuBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.openNodeMenu(e, entry);
        });

        if (collapsed) return;

        if (node.label && level >= 2) {
            wrap.createDiv({ cls: 'nexus-card-title', text: node.label });
        }

        // Folders with subfolders only show their own files if there are any
        if (!hasChildren) {
            this.renderFileList(wrap, files, true);
            this.renderToolbar(wrap, path);
        } else if (files.length > 0) {
            this.renderFileList(wrap, files, false);
        }

        if (hasChildren) {
            const childrenEl = wrap.createDiv({ cls: depth === 0 ? 'nexus-branches' : 'nexus-levels' });
            node.children.forEach(child => {
                this.renderNode(childrenEl, child, joinPath(path, child.name), depth + 1, node);
            });
        }
    }

    renderTempFolder(parentEl) {
        const files = this.getFilesInFolder(TEMP_FOLDER);
        if (files.length === 0) return;
        const wrap = parentEl.createDiv({ cls: 'nexus-temp' });
        this.bindDropTarget(wrap, TEMP_FOLDER, false);
        const header = wrap.createDiv({ cls: 'nexus-temp-header' });
        header.createSpan({ cls: 'nexus-node-title', text: TEMP_FOLDER });
        header.createSpan({ cls: 'nexus-file-badge', text: plural(files.length, 'item', 'items') });
        wrap.createDiv({
            cls: 'nexus-empty-text',
            text: 'Files left without a folder after a hierarchy change: move them where they belong.'
        });
        this.renderFileList(wrap, files, false);
    }

    renderFileList(parentEl, files, showEmpty) {
        if (files.length === 0) {
            if (showEmpty) {
                parentEl.createDiv({ cls: 'nexus-empty-text', text: 'No files yet.' });
            }
            return;
        }

        const fileList = parentEl.createDiv({ cls: 'nexus-file-list' });
        files.forEach(file => {
            const item = fileList.createDiv({ cls: 'nexus-file-item' });
            item.dataset.path = file.path;
            if (this.selected && this.selected.kind === 'file' && this.selected.path === file.path) item.addClass('is-selected');
            this.bindDragSource(item, 'file', file.path);

            const isExcalidraw = file.name.endsWith('.excalidraw.md') || file.extension === 'excalidraw';
            const isCanvas = file.extension === 'canvas';
            const isCode = ['py', 'js', 'ts', 'html', 'css', 'json', 'cpp', 'sh', 'sql', 'c'].includes(file.extension);

            let icon = '📄';
            if (isExcalidraw) icon = '✏️';
            else if (isCanvas) icon = '🎨';
            else if (isCode) icon = '💻';

            const nameSpan = item.createSpan({ cls: 'nexus-file-name' });
            nameSpan.createSpan({ cls: 'nexus-file-icon', text: icon });
            nameSpan.createSpan({ text: file.basename });

            nameSpan.addEventListener('click', () => {
                this.select(file.path, 'file');
                this.openFileInWorkspace(file);
            });

            // Optional shortcuts for code files (they need the community plugins named below)
            if (isCode) {
                const codeActions = item.createDiv({ cls: 'nexus-file-actions' });

                // VSCode Editor plugin (id "vscode-editor"): it opens the extensions configured in its own
                // settings in its editor view, so opening the file normally is all that is needed.
                const vsCodeBtn = codeActions.createSpan({ cls: 'nexus-action-icon', text: '📝', title: 'Open with the VSCode Editor plugin' });
                vsCodeBtn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    if (!this.isPluginActive('vscode-editor')) {
                        new Notice('The "VSCode Editor" plugin is not enabled. Opening the file with the default editor.');
                    }
                    await this.openFileInWorkspace(file);
                });

                // Terminal plugin (id "terminal"): its commands are generated per profile, so the command
                // has to be looked up at runtime instead of using a fixed id.
                const termBtn = codeActions.createSpan({ cls: 'nexus-action-icon', text: '▶️', title: 'Open a terminal (Terminal plugin)' });
                termBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (!this.isPluginActive('terminal')) {
                        new Notice('The "Terminal" plugin is not installed or not enabled.');
                        return;
                    }
                    const cmdId = this.findCommandId('terminal', ['integrated', 'open']);
                    if (cmdId) {
                        this.app.commands.executeCommandById(cmdId);
                        new Notice(`Terminal opened (context: ${file.name})`);
                    } else {
                        new Notice('No terminal profile found. Configure one in the Terminal plugin settings.');
                    }
                });
            }
        });
    }

    renderToolbar(parentEl, folderPath) {
        const cardActions = parentEl.createDiv({ cls: 'nexus-card-actions' });

        const addNoteBtn = cardActions.createEl('button', { cls: 'nexus-add-btn', text: '➕ Note', title: 'Create a new Markdown note' });
        addNoteBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.createNewFile(folderPath, 'md');
        });

        const templateBtn = cardActions.createEl('button', { cls: 'nexus-add-btn', text: '📋 Template', title: 'Create a note from a template' });
        templateBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.showTemplateMenu(e, folderPath);
        });

        const drawBtn = cardActions.createEl('button', { cls: 'nexus-add-btn', text: '✏️ Draw', title: 'Create a new Excalidraw drawing' });
        drawBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.createNewExcalidrawFile(folderPath);
        });

        const canvasBtn = cardActions.createEl('button', { cls: 'nexus-add-btn', text: '🎨 Canvas', title: 'Create a new canvas' });
        canvasBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.createNewFile(folderPath, 'canvas');
        });

        const codeBtn = cardActions.createEl('button', { cls: 'nexus-add-btn', text: '💻 Code', title: 'Create a new code file' });
        codeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.createNewCodeFile(folderPath);
        });
    }

    /* ---------------- Folder menu and dialogs ---------------- */

    openNodeMenu(evt, entry) {
        const { node, path, parent } = entry;
        const hasChildren = node.children.length > 0;
        const pos = { clientX: evt.clientX, clientY: evt.clientY };
        const menu = new Menu();

        if (hasChildren) {
            menu.addItem(i => i.setTitle('New note here').setIcon('file-plus').onClick(() => this.createNewFile(path, 'md')));
            menu.addItem(i => i.setTitle('New note from template…').setIcon('layout-template').onClick(() => this.showTemplateMenu(pos, path)));
            menu.addItem(i => i.setTitle('New Excalidraw drawing').setIcon('pencil').onClick(() => this.createNewExcalidrawFile(path)));
            menu.addItem(i => i.setTitle('New canvas').setIcon('layout-dashboard').onClick(() => this.createNewFile(path, 'canvas')));
            menu.addItem(i => i.setTitle('New code file').setIcon('code').onClick(() => this.createNewCodeFile(path)));
            menu.addSeparator();
        }

        menu.addItem(i => i.setTitle('Edit name and color…').setIcon('palette').onClick(() => this.editNodeDialog(entry)));
        menu.addItem(i => i.setTitle('Add subfolder…').setIcon('folder-plus').onClick(() => this.addChildDialog(entry)));
        if (parent) {
            menu.addItem(i => i.setTitle('Add sibling folder…').setIcon('copy-plus').onClick(() => this.addSiblingDialog(entry)));
        }

        if (hasChildren) {
            menu.addSeparator();
            menu.addItem(i => i.setTitle('Collapse everything below').setIcon('chevrons-down-up').onClick(() => this.plugin.setSubtreeCollapsed(entry, true)));
            menu.addItem(i => i.setTitle('Expand everything below').setIcon('chevrons-up-down').onClick(() => this.plugin.setSubtreeCollapsed(entry, false)));
        }

        menu.addSeparator();
        menu.addItem(i => i.setTitle('Save this branch as template…').setIcon('save').onClick(() => {
            new NexusInputModal(
                this.app,
                'Save branch as template',
                node.name,
                'Template name...',
                (name) => this.plugin.saveTemplate(name, node),
                'Save'
            ).open();
        }));
        menu.addItem(i => i.setTitle('Insert template inside…').setIcon('download').onClick(() => {
            new NexusTemplatesModal(this.app, this.plugin, {
                mode: 'insert',
                onPick: (t) => this.plugin.insertTemplate(entry, t.tree)
            }).open();
        }));

        if (parent) {
            menu.addSeparator();
            menu.addItem(i => i.setTitle('Remove from hierarchy…').setIcon('trash-2').onClick(() => {
                new NexusConfirmModal(
                    this.app,
                    `Remove "${node.name}" from the hierarchy?`,
                    `The folder and its subfolders disappear from the hierarchy. Files inside are moved to "${TEMP_FOLDER}" and folders left empty are deleted.`,
                    'Remove',
                    () => this.plugin.removeNode(entry)
                ).open();
            }));
        }

        menu.showAtMouseEvent(evt);
    }

    siblingNameTaken(siblings, name, exceptNode) {
        return siblings.some(s => s !== exceptNode && s.name.toLowerCase() === name.toLowerCase());
    }

    addChildDialog(entry) {
        const { node } = entry;
        new NexusNodeModal(this.app, {
            title: `New subfolder in "${node.name}"`,
            initial: { name: '', label: '', color: node.color },
            submitText: 'Create',
            validate: (name) => validateFolderName(name, false) ||
                (this.siblingNameTaken(node.children, name, null) ? 'A subfolder with this name already exists.' : null),
            onSubmit: (data) => this.plugin.addChild(entry, data)
        }).open();
    }

    addSiblingDialog(entry) {
        const { node, parent } = entry;
        new NexusNodeModal(this.app, {
            title: `New folder next to "${node.name}"`,
            initial: { name: '', label: '', color: node.color },
            submitText: 'Create',
            validate: (name) => validateFolderName(name, false) ||
                (this.siblingNameTaken(parent.children, name, null) ? 'A folder with this name already exists at the same level.' : null),
            onSubmit: (data) => this.plugin.addSibling(entry, data)
        }).open();
    }

    editNodeDialog(entry) {
        const { node, parent } = entry;
        new NexusNodeModal(this.app, {
            title: `Edit "${node.name}"`,
            lockName: !!node.virtual,
            initial: { name: node.name, label: node.label || '', color: node.color },
            submitText: 'Save',
            validate: (name) => node.virtual ? null : validateFolderName(name, !parent) ||
                (parent && this.siblingNameTaken(parent.children, name, node) ? 'A folder with this name already exists at the same level.' : null),
            onSubmit: (data) => this.plugin.updateNode(entry, data)
        }).open();
    }

    /* ---------------- Other community plugins ---------------- */

    // Whether a community plugin is installed and enabled
    isPluginActive(pluginId) {
        return !!(this.app.plugins && this.app.plugins.enabledPlugins && this.app.plugins.enabledPlugins.has(pluginId));
    }

    // Looks up a command registered by a plugin, given the prefix of its id
    findCommandId(prefix, keywords = []) {
        const commands = (this.app.commands && this.app.commands.commands) || {};
        const ids = Object.keys(commands).filter(id => id.startsWith(prefix + ':'));
        if (ids.length === 0) return null;
        if (keywords.length === 0) return ids[0];
        const match = ids.find(id => {
            const lower = id.toLowerCase();
            return keywords.some(k => lower.includes(k));
        });
        return match || ids[0];
    }

    // Opens files in the main area without replacing the sidebar view
    async openFileInWorkspace(file) {
        let leaf = this.app.workspace.getLeaf('tab');
        if (!leaf) {
            leaf = this.app.workspace.getLeaf(true);
        }
        await leaf.openFile(file);
    }

    /* ---------------- File creation ---------------- */

    // Accepts a mouse event or a { clientX, clientY } object
    showTemplateMenu(evt, folderPath) {
        const menu = new Menu();
        const templates = this.getTemplateFiles();

        if (templates.length === 0) {
            menu.addItem((item) => {
                item.setTitle('No templates found. Set the templates folder in the plugin settings.');
                item.setDisabled(true);
            });
        } else {
            templates.forEach(templateFile => {
                menu.addItem((item) => {
                    item.setTitle(`📋 ${templateFile.basename}`);
                    item.onClick(async () => {
                        await this.createFileFromTemplate(folderPath, templateFile);
                    });
                });
            });
        }

        menu.showAtPosition({ x: evt.clientX, y: evt.clientY });
    }

    // Markdown notes inside the templates folder chosen in the plugin settings
    getTemplateFiles() {
        const configured = (this.plugin.settings.templatesFolder || '').trim();
        if (!configured) return [];
        const folder = this.app.vault.getAbstractFileByPath(normalizePath(configured));
        if (!(folder instanceof TFolder)) return [];
        const out = [];
        const walk = (f) => {
            for (const child of f.children) {
                if (child instanceof TFolder) walk(child);
                else if (child instanceof TFile && child.extension === 'md') out.push(child);
            }
        };
        walk(folder);
        return out.sort((a, b) => a.basename.localeCompare(b.basename));
    }

    async createFileFromTemplate(folderPath, templateFile) {
        await this.plugin.ensureFolderPathExists(folderPath);
        const templateContent = await this.app.vault.read(templateFile);

        const timestamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);

        new NexusInputModal(
            this.app,
            `New note from template (${templateFile.basename})`,
            `Note_${templateFile.basename}_${timestamp}`,
            'Name of the new note...',
            async (fileName) => {
                const fullPath = normalizePath(`${folderPath}/${fileName.endsWith('.md') ? fileName : fileName + '.md'}`);

                try {
                    const newFile = await this.app.vault.create(fullPath, templateContent);
                    new Notice(`Note created from template: ${newFile.name}`);
                    await this.openFileInWorkspace(newFile);
                    this.render();
                } catch (err) {
                    new Notice(`Could not create the note: ${err.message}`);
                }
            },
            'Create',
            validateFileName
        ).open();
    }

    async createNewExcalidrawFile(folderPath) {
        await this.plugin.ensureFolderPathExists(folderPath);

        const timestamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);

        new NexusInputModal(
            this.app,
            'New Excalidraw drawing',
            `Drawing_${timestamp}`,
            'Name of the Excalidraw file...',
            async (fileName) => {
                const cleanName = fileName.replace(/\.excalidraw(\.md)?$/, '');
                const fullPath = normalizePath(`${folderPath}/${cleanName}.excalidraw.md`);

                const excalidrawContent = `---
excalidraw-plugin: parsed
tags:
  - excalidraw
---
==-00-==
# Text Elements
==-00-==
# Drawing
\`\`\`json
{
  "type": "excalidraw",
  "version": 2,
  "source": "https://excalidraw.com",
  "elements": [],
  "appState": {
    "gridSize": null
  }
}
\`\`\`
`;

                try {
                    const newFile = await this.app.vault.create(fullPath, excalidrawContent);
                    new Notice(`Excalidraw drawing created: ${newFile.name}`);
                    await this.openFileInWorkspace(newFile);
                    this.render();
                } catch (err) {
                    new Notice(`Could not create the drawing: ${err.message}`);
                }
            },
            'Create',
            validateFileName
        ).open();
    }

    async createNewCodeFile(folderPath) {
        await this.plugin.ensureFolderPathExists(folderPath);

        const timestamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);

        new NexusInputModal(
            this.app,
            'New code file',
            `Script_${timestamp}.py`,
            'File name with extension (e.g. script.py, app.js)...',
            async (fileName) => {
                const fullPath = normalizePath(`${folderPath}/${fileName}`);

                try {
                    const newFile = await this.app.vault.create(fullPath, `// Script ${fileName}\n\n`);
                    new Notice(`Code file created: ${newFile.name}`);
                    await this.openFileInWorkspace(newFile);
                    this.render();
                } catch (err) {
                    new Notice(`Could not create the code file: ${err.message}`);
                }
            },
            'Create',
            (v) => validateFileName(v) || (/\.[A-Za-z0-9]+$/.test(v) ? null : 'Add a file extension, for example script.py.')
        ).open();
    }

    getFilesInFolder(folderPath) {
        const folder = this.plugin.folderAt(folderPath);
        if (folder instanceof TFolder) {
            return folder.children
                .filter(file => file instanceof TFile)
                .sort((a, b) => a.name.localeCompare(b.name));
        }
        return [];
    }

    async createNewFile(folderPath, extension) {
        await this.plugin.ensureFolderPathExists(folderPath);

        const timestamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
        const defaultName = extension === 'canvas' ? `Canvas_${timestamp}` : `Note_${timestamp}`;
        const modalTitle = extension === 'canvas' ? 'New canvas' : 'New Markdown note';

        new NexusInputModal(
            this.app,
            modalTitle,
            defaultName,
            `File name (${extension})...`,
            async (fileName) => {
                const fullPath = normalizePath(`${folderPath}/${fileName.endsWith('.' + extension) ? fileName : fileName + '.' + extension}`);

                let initialContent = '';
                if (extension === 'canvas') {
                    initialContent = '{\n  "nodes": [],\n  "edges": []\n}';
                } else {
                    initialContent = `---\ndate: ${new Date().toISOString()}\ntags:\n  - ${folderPath.toLowerCase().replace(/\//g, '_')}\n---\n\n# ${fileName.replace(/\.md$/, '')}\n\n`;
                }

                try {
                    const newFile = await this.app.vault.create(fullPath, initialContent);
                    new Notice(`File created: ${newFile.name}`);
                    await this.openFileInWorkspace(newFile);
                    this.render();
                } catch (err) {
                    new Notice(`Could not create the file: ${err.message}`);
                }
            },
            'Create',
            validateFileName
        ).open();
    }
}

/* ------------------------------------------------------------------ */
/* Settings tab                                                        */
/* ------------------------------------------------------------------ */

class NexusSettingTab extends PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display() {
        const { containerEl } = this;
        containerEl.empty();

        new Setting(containerEl)
            .setName('Note templates folder')
            .setDesc('Folder that holds your note templates. Its Markdown notes appear in the "Template" button of each card.')
            .addText(text => text
                .setPlaceholder(DEFAULT_TEMPLATES_FOLDER)
                .setValue(this.plugin.settings.templatesFolder)
                .onChange(async (value) => {
                    this.plugin.settings.templatesFolder = value.trim();
                    await this.plugin.saveState();
                }));

        new Setting(containerEl)
            .setName('Hierarchy')
            .setDesc('Replace the hierarchy with all the folders of this vault (without colors). Your files are not touched.')
            .addButton(btn => btn
                .setButtonText('Show all vault folders')
                .onClick(() => this.plugin.confirmUseVaultFolders()));
    }
}

/* ------------------------------------------------------------------ */
/* Plugin: state (hierarchy), templates, file reconciliation, sync     */
/* ------------------------------------------------------------------ */

class NexusHierarchyPlugin extends ObsidianPlugin {
    async onload() {
        this.suppressRename = false;
        await this.loadState();

        this.registerView(
            VIEW_TYPE_NEXUS,
            (leaf) => new NexusView(leaf, this)
        );

        this.addRibbonIcon('layout-grid', 'Open Nexus navigator', () => {
            this.activateView();
        });

        this.addCommand({
            id: 'open-navigator',
            name: 'Open navigator',
            callback: () => {
                this.activateView();
            }
        });

        this.addCommand({
            id: 'open-navigator-sidebar',
            name: 'Open navigator in the sidebar',
            callback: () => {
                this.activateSidebarView();
            }
        });

        this.addCommand({
            id: 'manage-folder-templates',
            name: 'Manage folder templates',
            callback: () => {
                new NexusTemplatesModal(this.app, this, { mode: 'manage' }).open();
            }
        });

        this.addCommand({
            id: 'sync-folders',
            name: 'Sync folders with the vault',
            callback: async () => {
                const result = await this.syncWithVault();
                this.notifySync(result);
                this.refreshViews();
            }
        });

        this.addCommand({
            id: 'collapse-all',
            name: 'Collapse all folders',
            callback: () => this.setAllCollapsed(true)
        });

        this.addCommand({
            id: 'expand-all',
            name: 'Expand all folders',
            callback: () => this.setAllCollapsed(false)
        });

        this.addCommand({
            id: 'use-vault-folders',
            name: 'Show all vault folders in the hierarchy',
            callback: () => this.confirmUseVaultFolders()
        });

        this.addSettingTab(new NexusSettingTab(this.app, this));

        // First run: a vault that already has folders is shown as it is; an empty vault gets the default hierarchy.
        this.app.workspace.onLayoutReady(() => this.initialSetup());

        // If a hierarchy folder is renamed or moved outside the plugin (e.g. in the file explorer),
        // the hierarchy follows it, so its color and label are kept and its files stay recognized.
        this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.onVaultRename(file, oldPath)));
    }

    async activateView() {
        const { workspace } = this.app;
        let leaf = workspace.getLeavesOfType(VIEW_TYPE_NEXUS)[0];

        if (!leaf) {
            leaf = workspace.getLeaf('tab');
            await leaf.setViewState({ type: VIEW_TYPE_NEXUS, active: true });
        }

        workspace.revealLeaf(leaf);
    }

    async activateSidebarView() {
        const { workspace } = this.app;
        let leaf = workspace.getLeavesOfType(VIEW_TYPE_NEXUS)[0];

        if (!leaf) {
            leaf = workspace.getLeftLeaf(false);
            if (!leaf) return;
            await leaf.setViewState({ type: VIEW_TYPE_NEXUS, active: true });
        }

        workspace.revealLeaf(leaf);
    }

    /* ---------------- Persistent state ---------------- */

    async loadState() {
        const data = (await this.loadData()) || {};
        const tree = sanitizeNode(data.tree, 0, { count: 0 }, true);
        this.tree = tree || clone(DEFAULT_TREE);
        this.pendingInit = !tree;   // nothing saved yet: decide on first run what to show
        const asMap = (v) => (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
        this.collapsed = asMap(data.collapsed);
        // Paths of hierarchy folders seen existing in the vault. Lets the sync tell a folder that was
        // deleted from the vault (known, now missing) from one that was never created (pending).
        this.known = asMap(data.known);
        const settings = asMap(data.settings);
        this.settings = {
            templatesFolder: typeof settings.templatesFolder === 'string' ? settings.templatesFolder : DEFAULT_TEMPLATES_FOLDER
        };
    }

    async saveState() {
        // Drop state for paths that are no longer in the hierarchy
        const valid = new Set(flatten(this.tree).map(e => e.path));
        for (const map of [this.collapsed, this.known]) {
            for (const key of Object.keys(map)) {
                if (!valid.has(key)) delete map[key];
            }
        }
        await this.saveData({
            version: 1,
            tree: this.tree,
            collapsed: this.collapsed,
            known: this.known,
            settings: this.settings
        });
    }

    refreshViews() {
        this.app.workspace.getLeavesOfType(VIEW_TYPE_NEXUS).forEach(leaf => {
            if (leaf.view && typeof leaf.view.requestRender === 'function') leaf.view.requestRender();
        });
    }

    findEntry(path) {
        return flatten(this.tree).find(e => e.path === path) || null;
    }

    // Remembers which hierarchy folders currently exist in the vault (kept in memory, saved with the next state save)
    markKnown() {
        for (const e of flatten(this.tree)) {
            if (this.folderAt(e.path) instanceof TFolder) this.known[e.path] = true;
        }
    }

    /* ---------------- First run, vault folders, moving ---------------- */

    // '' is the vault root
    folderAt(path) {
        return path ? this.app.vault.getAbstractFileByPath(path) : this.app.vault.getRoot();
    }

    async initialSetup() {
        if (!this.pendingInit) return;
        this.pendingInit = false;
        const hasFolders = this.app.vault.getRoot().children.some(c =>
            c instanceof TFolder && !c.name.startsWith('.') && c.name.toLowerCase() !== TEMP_FOLDER.toLowerCase());
        if (hasFolders) {
            await this.resetToVaultFolders();
        } else {
            await this.ensureTreeFolders(this.tree);
            await this.saveState();
            this.refreshViews();
        }
    }

    // The hierarchy becomes the real folder structure of the vault: a virtual root with every folder below it, without colors.
    async resetToVaultFolders() {
        this.tree = { name: VIRTUAL_ROOT_NAME, virtual: true, color: null, children: [] };
        this.collapsed = {};
        this.known = {};
        const result = await this.syncWithVault();
        await this.saveState();
        this.refreshViews();
        return result;
    }

    confirmUseVaultFolders() {
        new NexusConfirmModal(
            this.app,
            'Show all vault folders?',
            'The current hierarchy, with its colors and labels, is replaced by the real folders of this vault, shown without colors. No file or folder is moved or deleted.',
            'Replace',
            async () => {
                const result = await this.resetToVaultFolders();
                new Notice(`Hierarchy rebuilt: ${plural(result.added.length, 'folder', 'folders')} found.`);
            }
        ).open();
    }

    moveNodeInTree(entry, target, oldPath, newPath) {
        entry.parent.children.splice(entry.parent.children.indexOf(entry.node), 1);
        entry.node.name = newPath.split('/').pop();
        target.node.children.push(entry.node);
        migrateKeys(this.collapsed, oldPath, newPath);
        migrateKeys(this.known, oldPath, newPath);
    }

    // Moves a hierarchy folder (and everything in it) into another one, e.g. after a drag and drop.
    async moveFolder(oldPath, destPath) {
        const entry = this.findEntry(oldPath);
        const target = this.findEntry(destPath);
        if (!entry || !entry.parent || !target) return false;
        const name = entry.node.name;
        if (destPath === oldPath || destPath.startsWith(oldPath + '/')) {
            new Notice('A folder cannot be moved into itself.');
            return false;
        }
        if (entry.parent === target.node) return false;
        if (target.node.children.some(c => c.name.toLowerCase() === name.toLowerCase())) {
            new Notice(`"${destPath || '/'}" already has a folder named "${name}".`);
            return false;
        }
        if (target.depth + treeHeight(entry.node) > MAX_DEPTH) {
            new Notice(`Maximum depth reached (${MAX_DEPTH + 1} folder levels).`);
            return false;
        }
        const newPath = joinPath(destPath, name);
        const folder = this.folderAt(oldPath);
        try {
            await this.ensureFolderPathExists(destPath);
            if (folder instanceof TFolder) await this.app.fileManager.renameFile(folder, newPath);
        } catch (err) {
            new Notice(`Could not move the folder: ${err.message}`);
            return false;
        }
        // The rename event normally updates the hierarchy; do it here for folders that do not exist yet
        if (entry.parent.children.includes(entry.node)) this.moveNodeInTree(entry, target, oldPath, newPath);
        await this.saveState();
        this.refreshViews();
        return true;
    }

    /* ---------------- Collapse ---------------- */

    isCollapsed(path) {
        return !!this.collapsed[path];
    }

    async setCollapsed(path, value) {
        if (value) this.collapsed[path] = true;
        else delete this.collapsed[path];
        await this.saveState();
        this.refreshViews();
    }

    async setSubtreeCollapsed(entry, value) {
        // Collapse or expand the folder and all of its descendants
        flatten(entry.node, parentOf(entry.path)).forEach(e => {
            if (value) this.collapsed[e.path] = true;
            else delete this.collapsed[e.path];
        });
        await this.saveState();
        this.refreshViews();
    }

    async setAllCollapsed(value) {
        // "Collapse all" keeps the root open so the structure stays navigable
        flatten(this.tree).forEach(e => {
            if (value && e.depth > 0) this.collapsed[e.path] = true;
            else delete this.collapsed[e.path];
        });
        await this.saveState();
        this.refreshViews();
    }

    /* ---------------- Folders ---------------- */

    async ensureFolderPathExists(folderPath) {
        const parts = folderPath.split('/');
        let currentPath = '';
        for (const part of parts) {
            if (!part) continue;
            currentPath = currentPath ? `${currentPath}/${part}` : part;
            const normalized = normalizePath(currentPath);
            const folder = this.app.vault.getAbstractFileByPath(normalized);
            if (!folder) {
                try {
                    await this.app.vault.createFolder(normalized);
                } catch {
                    // The folder may have been created in the meantime
                }
            }
        }
    }

    async ensureTreeFolders(tree) {
        for (const e of flatten(tree)) {
            await this.ensureFolderPathExists(e.path);
        }
        this.markKnown();
    }

    async addChild(entry, data) {
        if (!this.canGrow(entry.depth, 1, 1)) return false;
        const node = { name: data.name, color: data.color || null, children: [] };
        if (data.label) node.label = data.label;
        entry.node.children.push(node);
        delete this.collapsed[entry.path];
        await this.ensureFolderPathExists(joinPath(entry.path, node.name));
        this.markKnown();
        await this.saveState();
        this.refreshViews();
        return true;
    }

    async addSibling(entry, data) {
        if (!this.canGrow(entry.depth, 0, 1)) return false;
        const node = { name: data.name, color: data.color || null, children: [] };
        if (data.label) node.label = data.label;
        const siblings = entry.parent.children;
        siblings.splice(siblings.indexOf(entry.node) + 1, 0, node);
        await this.ensureFolderPathExists(joinPath(parentOf(entry.path), node.name));
        this.markKnown();
        await this.saveState();
        this.refreshViews();
        return true;
    }

    // Checks the limits (depth and number of folders) before the hierarchy grows. They matter because the
    // hierarchy is sanitized when it is loaded: a branch past the limits would vanish from the view.
    canGrow(entryDepth, levelsToAdd, nodesToAdd) {
        if (entryDepth + levelsToAdd > MAX_DEPTH) {
            new Notice(`Maximum depth reached (${MAX_DEPTH + 1} folder levels).`);
            return false;
        }
        if (flatten(this.tree).length + nodesToAdd > MAX_NODES) {
            new Notice(`Too many folders in the hierarchy (${MAX_NODES} max).`);
            return false;
        }
        return true;
    }

    // Edit name / label / color. If the name changes, the real folder is renamed too
    // (files and links follow it).
    async updateNode(entry, data) {
        const { node, path } = entry;
        const newName = data.name.trim();

        if (!node.virtual && newName !== node.name) {
            const newPath = path.slice(0, path.length - node.name.length) + newName;
            const folder = this.app.vault.getAbstractFileByPath(path);
            if (folder) {
                if (this.app.vault.getAbstractFileByPath(newPath)) {
                    new Notice(`"${newPath}" already exists in the vault: choose another name.`);
                    return false;
                }
                this.suppressRename = true;
                try {
                    await this.app.fileManager.renameFile(folder, newPath);
                } catch (err) {
                    new Notice(`Could not rename the folder: ${err.message}`);
                    return false;
                } finally {
                    this.suppressRename = false;
                }
            }
            node.name = newName;
            migrateKeys(this.collapsed, path, newPath);
            migrateKeys(this.known, path, newPath);
        }

        if (data.label) node.label = data.label;
        else delete node.label;
        node.color = normHex(data.color, null);

        await this.saveState();
        this.refreshViews();
        return true;
    }

    // A hierarchy folder was renamed or moved outside the plugin
    onVaultRename(file, oldPath) {
        if (this.suppressRename || !(file instanceof TFolder)) return;
        const entry = this.findEntry(oldPath);
        if (!entry) return;
        if (validateFolderName(file.name, !entry.parent)) return;

        const oldParent = parentOf(oldPath);
        const newParent = parentOf(file.path);

        if (oldParent === newParent) {
            // Plain rename: the hierarchy takes the new name
            if (entry.node.name === file.name) return;
            if (entry.parent && entry.parent.children.some(c => c !== entry.node && c.name.toLowerCase() === file.name.toLowerCase())) return;
            entry.node.name = file.name;
            migrateKeys(this.collapsed, oldPath, file.path);
            migrateKeys(this.known, oldPath, file.path);
            this.saveState();
            this.refreshViews();
            return;
        }

        // Moved to another folder. A moved root is handled by the next sync.
        if (!entry.parent) return;
        const target = this.findEntry(newParent);
        if (!target) return; // moved out of the hierarchy: the next sync removes it
        if (target.node.children.some(c => c.name.toLowerCase() === file.name.toLowerCase())) return;
        if (target.depth + treeHeight(entry.node) > MAX_DEPTH) return;

        this.moveNodeInTree(entry, target, oldPath, file.path);
        this.saveState();
        this.refreshViews();
    }

    async removeNode(entry) {
        const old = clone(this.tree);
        const siblings = entry.parent.children;
        siblings.splice(siblings.indexOf(entry.node), 1);
        const result = await this.reconcile(old, this.tree, { byName: false });
        await this.saveState();
        this.refreshViews();
        this.notifyReconcile(`"${entry.node.name}" removed from the hierarchy`, result);
    }

    /* ---------------- Sync with the vault ---------------- */

    // Brings the hierarchy in line with the real folders:
    //  - folders created outside the plugin (under the root folder) are added without a color or label;
    //  - folders deleted from the vault are removed from the hierarchy;
    //  - folders moved in the file explorer are followed live (see onVaultRename).
    // Files are always read from the real folders, so moved files show up wherever they are now.
    async syncWithVault() {
        const result = { added: [], removed: [], skipped: 0, rootMissing: false };

        const rootPath = this.tree.virtual ? '' : this.tree.name;
        const rootFolder = this.folderAt(rootPath);
        if (!(rootFolder instanceof TFolder)) {
            result.rootMissing = true;
            return result;
        }
        this.markKnown();

        // 1) Folders that were deleted from the vault
        const prune = (node, path) => {
            for (const child of [...node.children]) {
                const childPath = joinPath(path, child.name);
                const folder = this.folderAt(childPath);
                if (!(folder instanceof TFolder) && this.known[childPath]) {
                    node.children.splice(node.children.indexOf(child), 1);
                    flatten(child, path).forEach(e => result.removed.push(e.path));
                } else {
                    prune(child, childPath);
                }
            }
        };
        prune(this.tree, rootPath);

        // 2) Folders created outside the plugin
        let count = flatten(this.tree).length;
        const discover = (node, path, depth) => {
            const folder = this.folderAt(path);
            if (folder instanceof TFolder) {
                const taken = new Set(node.children.map(c => c.name.toLowerCase()));
                const subs = folder.children
                    .filter(c => c instanceof TFolder)
                    .sort((a, b) => a.name.localeCompare(b.name));
                for (const sub of subs) {
                    if (taken.has(sub.name.toLowerCase())) continue;
                    if (validateFolderName(sub.name, false)) continue; // hidden or unsupported names
                    if (node.virtual && sub.name.toLowerCase() === TEMP_FOLDER.toLowerCase()) continue;
                    if (depth + 1 > MAX_DEPTH || count >= MAX_NODES) {
                        result.skipped++;
                        continue;
                    }
                    node.children.push({ name: sub.name, color: null, children: [] });
                    taken.add(sub.name.toLowerCase());
                    count++;
                    result.added.push(joinPath(path, sub.name));
                }
            }
            for (const c of node.children) discover(c, joinPath(path, c.name), depth + 1);
        };
        discover(this.tree, rootPath, 0);

        if (result.added.length || result.removed.length) {
            this.markKnown();
            await this.saveState();
            this.refreshViews();
        }
        return result;
    }

    notifySync(result) {
        if (result.rootMissing) {
            new Notice(`Folder "${this.tree.name}" was not found in the vault. Use the "Create missing folders" button to create it.`);
            return;
        }
        if (!result.added.length && !result.removed.length && !result.skipped) {
            new Notice('Folders are up to date.');
            return;
        }
        const parts = [];
        if (result.added.length) parts.push(`${plural(result.added.length, 'folder', 'folders')} added (no color yet)`);
        if (result.removed.length) parts.push(`${plural(result.removed.length, 'folder', 'folders')} removed`);
        if (result.skipped) parts.push(`${plural(result.skipped, 'folder', 'folders')} skipped (limit reached)`);
        new Notice(`Folders synced: ${parts.join(', ')}.`);
    }

    /* ---------------- File reconciliation after a hierarchy change ---------------- */

    findMatchingPath(oldPath, newPaths) {
        // Looks in the new hierarchy for the folder with the same name. If there are several, picks the one
        // whose path looks most like the old one (most matching trailing segments). If it is still a tie it
        // does NOT guess: it returns null and the file goes to Temp_Files, so notes from different areas
        // are never mixed silently.
        const oldSeg = oldPath.split('/').map(s => s.toLowerCase());
        const name = oldSeg[oldSeg.length - 1];
        let best = [];
        let bestScore = 0;
        for (const p of newPaths) {
            const seg = p.split('/').map(s => s.toLowerCase());
            if (seg[seg.length - 1] !== name) continue;
            let score = 0;
            while (score < seg.length && score < oldSeg.length &&
                seg[seg.length - 1 - score] === oldSeg[oldSeg.length - 1 - score]) score++;
            if (score > bestScore) {
                best = [p];
                bestScore = score;
            } else if (score === bestScore) {
                best.push(p);
            }
        }
        return best.length === 1 ? best[0] : null;
    }

    async moveFileTo(file, destFolder) {
        const ext = file.extension ? `.${file.extension}` : '';
        let target = joinPath(destFolder, file.name);
        let i = 2;
        while (this.app.vault.getAbstractFileByPath(target)) {
            target = joinPath(destFolder, `${file.basename} (${i++})${ext}`);
        }
        await this.app.fileManager.renameFile(file, target);
    }

    // Compares the old and new hierarchy: files of folders that disappeared go to the folder with the
    // same name (if byName and one exists), otherwise to Temp_Files. Then old folders left empty are deleted.
    async reconcile(oldTree, newTree, opts) {
        const byName = !!(opts && opts.byName);
        const oldEntries = flatten(oldTree);
        const newPaths = flatten(newTree).map(e => e.path);
        const newSet = new Set(newPaths);

        // 1) Remember which folder each file was in (only for the time of this change)
        const snapshot = [];
        for (const e of oldEntries) {
            if (!e.path || newSet.has(e.path)) continue;
            const folder = this.app.vault.getAbstractFileByPath(e.path);
            if (folder instanceof TFolder) {
                for (const child of folder.children) {
                    if (child instanceof TFile) snapshot.push({ file: child, oldPath: e.path });
                }
            }
        }

        // 2) Create the folders of the new hierarchy
        await this.ensureTreeFolders(newTree);

        // 3) Put the files back
        let moved = 0;
        let parked = 0;
        for (const { file, oldPath } of snapshot) {
            let dest = byName ? this.findMatchingPath(oldPath, newPaths) : null;
            if (dest) {
                moved++;
            } else {
                dest = TEMP_FOLDER;
                await this.ensureFolderPathExists(TEMP_FOLDER);
                parked++;
            }
            try {
                await this.moveFileTo(file, dest);
            } catch (err) {
                new Notice(`Could not move ${file.name}: ${err.message}`);
            }
        }

        // 4) Delete old folders that are now empty (deepest first)
        const obsolete = oldEntries.map(e => e.path)
            .filter(p => p && !newSet.has(p))
            .sort((a, b) => b.split('/').length - a.split('/').length);
        for (const p of obsolete) {
            const f = this.app.vault.getAbstractFileByPath(p);
            if (f instanceof TFolder && f.children.length === 0) {
                try {
                    await this.app.fileManager.trashFile(f);
                } catch {
                    // ignore: an empty folder is left behind
                }
            }
        }

        return { moved, parked };
    }

    notifyReconcile(prefix, result) {
        let msg = prefix + '.';
        if (result.moved) msg += ` ${plural(result.moved, 'file', 'files')} moved to the folder with the same name.`;
        if (result.parked) msg += ` ${plural(result.parked, 'file', 'files')} moved to "${TEMP_FOLDER}" (folder missing or name ambiguous).`;
        new Notice(msg);
    }

    /* ---------------- Folder templates (JSON) ---------------- */

    // The templates live in the plugin's own folder inside the vault's configuration folder. That folder is
    // not part of the Vault API's index, so the adapter is the right tool here.
    get templatesDir() {
        const base = (this.manifest && this.manifest.dir) || `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
        return `${base}/templates`;
    }

    parseTemplate(obj, fallbackName) {
        if (!obj || typeof obj !== 'object') return null;
        const raw = obj.tree && typeof obj.tree === 'object' ? obj.tree : obj;
        const tree = sanitizeNode(raw, 0, { count: 0 }, true);
        if (!tree) return null;
        const name = (typeof obj.name === 'string' && obj.name.trim()) ? obj.name.trim() : (fallbackName || tree.name);
        return { name, tree };
    }

    async listTemplates() {
        const out = [{ name: 'Default: Mind (Art / Logic)', tree: clone(DEFAULT_TREE), builtin: true }];
        const adapter = this.app.vault.adapter;
        const dir = this.templatesDir;
        try {
            if (await adapter.exists(dir)) {
                const listing = await adapter.list(dir);
                const files = listing.files.filter(f => f.toLowerCase().endsWith('.json')).sort();
                for (const f of files) {
                    try {
                        const obj = JSON.parse(await adapter.read(f));
                        const base = f.split('/').pop().replace(/\.json$/i, '');
                        const parsed = this.parseTemplate(obj, base);
                        if (parsed) out.push({ name: parsed.name, tree: parsed.tree, file: f, builtin: false });
                    } catch {
                        // Not a valid template file: skip it
                    }
                }
            }
        } catch (err) {
            console.error('Nexus Hierarchy Navigator: could not read the templates folder', err);
        }
        return out;
    }

    templatePayload(name, branch) {
        const tree = sanitizeNode(clone(branch), 0, { count: 0 }, true);
        return { nexusTemplate: 1, name, tree };
    }

    async saveTemplate(name, branch) {
        const adapter = this.app.vault.adapter;
        const dir = this.templatesDir;
        try {
            if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
            const file = `${dir}/${fileSafe(name)}.json`;
            const existed = await adapter.exists(file);
            await adapter.write(file, JSON.stringify(this.templatePayload(name, branch), null, 2));
            new Notice(existed ? `Template "${name}" overwritten.` : `Template "${name}" saved.`);
            return file;
        } catch (err) {
            new Notice(`Could not save the template: ${err.message}`);
            return null;
        }
    }

    async deleteTemplate(file) {
        try {
            await this.app.vault.adapter.remove(file);
        } catch (err) {
            new Notice(`Could not delete the template: ${err.message}`);
        }
    }

    exportTemplate(t) {
        try {
            const json = JSON.stringify(this.templatePayload(t.name, t.tree), null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = activeDocument.createElement('a');
            a.href = url;
            a.download = `${fileSafe(t.name)}.json`;
            activeDocument.body.appendChild(a);
            a.click();
            a.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (err) {
            new Notice(`Could not export the template: ${err.message}`);
        }
    }

    importTemplateFile(onDone) {
        const input = activeDocument.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.addEventListener('change', async () => {
            const f = input.files && input.files[0];
            if (!f) return;
            try {
                const obj = JSON.parse(await f.text());
                const parsed = this.parseTemplate(obj, f.name.replace(/\.json$/i, ''));
                if (!parsed) {
                    new Notice('Invalid file: it does not contain a recognizable folder hierarchy.');
                    return;
                }
                await this.saveTemplate(parsed.name, parsed.tree);
                if (onDone) await onDone();
            } catch (err) {
                new Notice(`Could not import the file: ${err.message}`);
            }
        });
        input.click();
    }

    async applyTemplate(branch) {
        const old = clone(this.tree);
        this.tree = clone(branch);
        this.collapsed = {};
        this.known = {};
        const result = await this.reconcile(old, this.tree, { byName: true });
        await this.saveState();
        this.refreshViews();
        this.notifyReconcile('Hierarchy applied', result);
    }

    mergeBranch(parentNode, branch) {
        const existing = parentNode.children.find(c => c.name.toLowerCase() === branch.name.toLowerCase());
        if (!existing) {
            parentNode.children.push(clone(branch));
            return;
        }
        for (const c of branch.children) this.mergeBranch(existing, c);
    }

    async insertTemplate(entry, branch) {
        if (!this.canGrow(entry.depth, treeHeight(branch), flatten(branch).length)) return false;
        for (const b of (branch.virtual ? branch.children : [branch])) this.mergeBranch(entry.node, b);
        delete this.collapsed[entry.path];
        await this.ensureTreeFolders(this.tree);
        await this.saveState();
        this.refreshViews();
        new Notice(`Template inserted in "${entry.node.name}".`);
        return true;
    }
}

module.exports = NexusHierarchyPlugin;
