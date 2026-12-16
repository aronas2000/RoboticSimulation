import './library.css';
import { McMasterDialog } from './mcmaster-dialog.js';
import { libraryThumbnail } from './library-thumbnail.js';
import { importGeometry } from './geometry.js';
import { isPrivateResourceId, libraryResourceKey, ROBOT_RESOURCES } from './library.js';

const $ = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const robotThumbnail = '/images/kr60ha-hero.webp';
const defaultCollections = [
  { id: 'legacy:robots', name: 'Robots', parentId: null },
  { id: 'legacy:robot equipment', name: 'Robot Equipment', parentId: null },
];
const builtIn = ROBOT_RESOURCES.map(resource => ({
  id: resource.id, version: resource.version, name: resource.model.name, collectionId: 'legacy:robots',
}));

export class LibraryDialog {
  constructor({ store, insert, update }) {
    Object.assign(this, { store, insert, update });
    this.dialog = $('global-libraries-dialog');
    this.list = $('library-resource-list');
    this.mcmaster = new McMasterDialog(store);
    this.rows = builtIn;
    this.resource = this.selected = null;
    $('library-search').oninput = () => this.renderList(this.selectedKey);
    $('library-archived').onchange = () => this.renderList(this.selectedKey);
    this.collections = $('library-collections');
    this.collections.onclick = event => {
      const button = event.target.closest('button[data-category]');
      if (!button) return;
      this.category = button.dataset.category;
      this.markPressed(this.collections, 'category', this.category);
      this.renderList();
    };
    const fileInput = $('library-jt-file');
    $('import-library-jt').onclick = () => fileInput.click();
    fileInput.onchange = () => {
      const [file] = fileInput.files;
      fileInput.value = '';
      if (file) this.run(() => this.importJT(file));
    };
    this.list.onclick = event => {
      const tile = event.target.closest('button[data-resource]');
      if (tile) this.select(tile.dataset.resource);
    };
    $('insert-library-robot').onclick = () => this.run(async () => {
      if (this.target) await this.update(this.target, this.resource);
      else await this.insert(this.resource);
      this.dialog.close();
    });
    $('close-library').onclick = () => this.dialog.close();
    this.dialog.addEventListener('cancel', event => {
      if (this.busy) event.preventDefault();
    });
    $('save-library-resource').onclick = () => this.edit(false);
    $('new-library-version').onclick = () => this.edit(true);
    $('cancel-library-publication').onclick = () => this.showForm(false);
    $('publish-library-form').onsubmit = event => {
      event.preventDefault();
      this.run(async () => {
        let geometry;
        if (this.pendingJT) {
          const { metadata, triangles, thumbnail } = this.pendingJT;
          const assetRef = await this.store.storeGeometry(this.pendingJT);
          geometry = { assetRef, metadata, triangles, thumbnail };
        }
        const resource = await this.store.publishResource({
          geometry,
          name: $('library-name').value,
          collectionId: $('library-category').value,
          description: $('library-notes').value,
          home: [...$('library-joints').querySelectorAll('input')].map(input => input.valueAsNumber),
        }, this.base);
        this.showForm(false);
        $('library-search').value = '';
        this.category = resource.collectionId;
        await this.refresh(libraryResourceKey(resource.id, resource.version));
      });
    };
    $('archive-library-resource').onclick = () => this.run(async () => {
      const row = this.selected;
      await this.store.archiveResource(row.id, !row.archived);
      $('library-archived').checked = !row.archived;
      await this.refresh(this.selectedKey);
    });
    $('new-library-collection').onclick = () => this.editCollection();
    $('new-library-subcollection').onclick = () => this.editCollection({ parentId: this.category });
    $('rename-library-collection').onclick = () => this.editCollection({ id: this.category });
    const confirm = $('delete-library-dialog');
    $('delete-library-resource').onclick = () => this.run(async () => {
      const row = this.selected;
      if (!isPrivateResourceId(row?.id)) return;
      const studies = await this.store.resourceReferences(row.id);
      const blocked = studies.length > 0;
      $('delete-library-title').textContent = blocked ? 'Resource in use' : 'Delete library resource?';
      $('delete-library-note').textContent = blocked
        ? `“${row.name}” can’t be deleted because it’s referenced in the following ${studies.length === 1 ? 'Study' : 'Studies'}.`
        : `“${row.name}” and all its versions will disappear from the catalog.`;
      const references = $('delete-library-references');
      references.hidden = !blocked;
      references.replaceChildren(...studies.map(study => {
        const item = document.createElement('li');
        item.textContent = study.name;
        return item;
      }));
      $('confirm-library-deletion').hidden = blocked;
      $('cancel-library-deletion').textContent = blocked ? 'Close' : 'Cancel';
      confirm.returnValue = '';
      confirm.showModal();
      confirm.onclose = () => {
        if (blocked || confirm.returnValue !== 'delete') return;
        this.run(async () => {
          await this.store.deleteResource(row.id);
          this.rows = this.rows.filter(item => item.id !== row.id);
          await this.refresh();
          $('library-search').focus();
        });
      };
    });
  }

  open({ target = null, manageOnly = false } = {}) {
    this.target = target;
    this.manageOnly = manageOnly;
    this.rows = builtIn;
    this.resource = this.selected = null;
    $('library-search').value = '';
    $('library-archived').checked = false;
    this.selectedKey = null;
    this.category = '';
    this.collectionRows = defaultCollections;
    this.catalogReady = false;
    $('library-collection-actions').hidden = Boolean(target);
    this.collections.replaceChildren();
    this.list.replaceChildren();
    $('library-count').textContent = '';
    $('library-status').hidden = true;
    $('library-archived-label').hidden = Boolean(target);
    $('library-management').hidden = Boolean(target);
    $('import-library-jt').hidden = Boolean(target);
    $('import-from-mcmaster').hidden = Boolean(target);
    $('library-title').textContent = target ? 'Update resource version' : 'Global Libraries';
    $('insert-library-robot').textContent = target ? 'Update pinned version' : 'Insert into Study';
    $('library-status').textContent = '';
    this.showForm(false);
    this.dialog.showModal();
    return this.run(() => this.refresh());
  }

  async run(action) {
    if (this.busy) return;
    this.busy = true;
    this.renderControls();
    $('library-error').hidden = true;
    try {
      await action();
    } catch (error) {
      this.showError(error);
    } finally {
      this.busy = false;
      this.renderControls();
    }
  }

  showError(error) {
    $('library-error').textContent = error.message;
    $('library-error').hidden = false;
  }

  async refresh(preferred) {
    try {
      const { resources, collections } = await this.store.libraryCatalog();
      this.rows = [...builtIn, ...resources];
      this.collectionRows = collections;
      this.catalogReady = true;
    } catch (error) {
      this.showError(error);
    }
    this.latestVersions = new Map();
    for (const row of this.rows) {
      this.latestVersions.set(row.id, Math.max(row.version, this.latestVersions.get(row.id) ?? 0));
    }
    this.renderCollections();
    await this.renderList(preferred);
  }

  renderCollections() {
    this.collectionIndex = new Map(this.collectionRows.map(row => [row.id, row]));
    if (!this.collectionIndex.has(this.category)) this.category = '';
    const children = new Map();
    for (const row of [...this.collectionRows].sort((a, b) => a.name.localeCompare(b.name))) {
      if (!children.has(row.parentId)) children.set(row.parentId, []);
      children.get(row.parentId).push(row);
    }
    this.collectionPaths = new Map();
    const buttons = [];
    const options = [];
    const addButton = (id, label, depth, breadcrumb) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.category = id;
      button.style.setProperty('--collection-depth', Math.min(depth, 5));
      button.innerHTML = icon(id ? 'open' : 'cube');
      button.title = breadcrumb;
      button.append(label);
      buttons.push(button);
    };
    addButton('', 'All resources', 0, 'All resources');
    const pending = (children.get(null) ?? []).map(row => ({ row, depth: 0, parentPath: '' })).reverse();
    while (pending.length) {
      const { row, depth, parentPath } = pending.pop();
      const path = parentPath ? `${parentPath} › ${row.name}` : row.name;
      this.collectionPaths.set(row.id, path);
      addButton(row.id, row.name, depth, path);
      options.push(new Option(path, row.id));
      for (const child of [...(children.get(row.id) ?? [])].reverse()) {
        pending.push({ row: child, depth: depth + 1, parentPath: path });
      }
    }
    this.collections.replaceChildren(...buttons);
    this.markPressed(this.collections, 'category', this.category);
    $('library-category').replaceChildren(...options);
  }

  editCollection({ id, parentId } = {}) {
    const dialog = $('library-collection-dialog');
    const form = $('library-collection-form');
    const input = $('library-collection-name');
    const error = $('library-collection-error');
    const cancel = $('cancel-library-collection');
    const submit = $('save-library-collection');
    const parent = $('library-collection-parent');
    $('library-collection-title').textContent = id ? 'Rename collection' : parentId ? 'New sub-collection' : 'New collection';
    parent.hidden = !parentId;
    parent.textContent = parentId ? this.collectionPaths.get(parentId) : '';
    input.value = id ? this.collectionIndex.get(id).name : '';
    error.hidden = true;
    submit.textContent = id ? 'Rename' : 'Create';
    cancel.onclick = () => dialog.close();
    dialog.oncancel = event => { if (submit.disabled) event.preventDefault(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      cancel.disabled = submit.disabled = input.disabled = true;
      error.hidden = true;
      try {
        const collection = await this.store.saveLibraryCollection(input.value, { id, parentId });
        this.category = collection.id;
        $('library-search').value = '';
        dialog.close();
        await this.run(() => this.refresh(this.selectedKey));
        [...this.collections.children].find(button => button.dataset.category === this.category)?.focus();
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
      } finally {
        cancel.disabled = submit.disabled = input.disabled = false;
        if (dialog.open) input.focus();
      }
    };
    dialog.showModal();
    input.focus();
    input.select();
  }

  inCollection(id, collection) {
    if (!collection) return true;
    for (let row = this.collectionIndex.get(id); row; row = this.collectionIndex.get(row.parentId)) {
      if (row.id === collection) return true;
    }
    return false;
  }

  renderList(preferred) {
    const query = $('library-search').value.trim().toLowerCase();
    const category = this.category;
    const showArchived = $('library-archived').checked;
    const rows = this.rows.filter(row =>
      (showArchived || !row.archived) && this.inCollection(row.collectionId, category) &&
      (this.target
        ? row.id === this.target.resourceId && row.version > this.target.resourceVersion
        : this.latestVersions.get(row.id) === row.version) &&
      `${row.name} ${this.collectionPaths.get(row.collectionId) ?? ''}`.toLowerCase().includes(query)
    );
    this.visibleRows = new Map(rows.map(row => [libraryResourceKey(row.id, row.version), row]));
    this.list.replaceChildren(...[...this.visibleRows].map(([key, row]) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'catalog-tile';
      tile.dataset.resource = key;

      const visual = document.createElement('span');
      visual.className = 'catalog-thumbnail';
      const thumbnail = row.format === 'jt' ? row.thumbnail : robotThumbnail;
      if (thumbnail) {
        const image = document.createElement('img');
        image.src = thumbnail;
        image.alt = '';
        image.loading = 'lazy';
        visual.append(image);
      } else {
        visual.innerHTML = icon('cube');
      }

      const name = document.createElement('span');
      name.className = 'catalog-tile-name';
      name.textContent = row.name;
      const detail = document.createElement('small');
      detail.textContent = row.archived ? `v${row.version} · Archived` : `v${row.version}`;
      tile.append(visual, name, detail);
      return tile;
    }));
    $('library-count').textContent = `${rows.length} ${rows.length === 1 ? 'resource' : 'resources'}`;
    $('library-status').hidden = Boolean(rows.length);
    $('library-status').textContent = this.target
      ? `This instance is pinned to v${this.target.resourceVersion}. No newer published version matches.`
      : query ? 'No resources match this search.' : 'This collection is empty.';
    return this.select(this.visibleRows.has(preferred) ? preferred : this.visibleRows.keys().next().value);
  }

  markPressed(group, key, value) {
    for (const button of group.children) button.setAttribute('aria-pressed', String(button.dataset[key] === value));
  }

  async select(key) {
    this.selectedKey = key;
    this.markPressed(this.list, 'resource', key);
    const row = this.visibleRows.get(key);
    this.selected = row;
    this.resource = null;
    this.renderControls();
    if (!row) return;
    try {
      const resource = await this.store.getResource(row.id, row.version);
      if (row !== this.selected || !this.dialog.open) return;
      this.resource = resource;
      $('library-resource-name').textContent = `${row.name} · v${resource.version}`;
      $('library-description').textContent = resource.description || resource.model?.source || '';
      $('library-home').textContent = resource.geometry ? 'JT geometry · Review articulation in Kinematics Editor after insertion.'
        : `Home pose · ${resource.model.home.map(q => `${q}°`).join(', ')}`;
      this.renderControls();
    } catch (error) {
      if (row === this.selected) this.showError(error);
    }
  }

  renderControls() {
    const row = this.selected;
    const resource = this.resource;
    const owned = isPrivateResourceId(row?.id);
    const latest = owned && this.latestVersions.get(row.id) === row.version;
    $('library-catalog').disabled = Boolean(this.busy);
    $('new-library-collection').disabled = !this.catalogReady;
    $('new-library-subcollection').disabled = $('rename-library-collection').disabled = !this.catalogReady || !this.category;
    $('library-publication').disabled = Boolean(this.busy);
    $('close-library').disabled = Boolean(this.busy);
    $('insert-library-robot').disabled = this.busy || !resource || row.archived;
    $('save-library-resource').disabled = !resource || row.archived;
    $('save-library-resource').hidden = Boolean(resource?.geometry);
    $('new-library-version').hidden = !latest || row.archived;
    $('new-library-version').disabled = !resource;
    $('archive-library-resource').hidden = !owned;
    $('archive-library-resource').textContent = row?.archived ? 'Restore to catalog' : 'Archive';
    $('library-preview').hidden = !resource;
    $('delete-library-resource').hidden = !owned;
  }

  showForm(open) {
    $('library-catalog').hidden = open;
    $('publish-library-form').hidden = !open;
    $('library-insert-actions').hidden = open || this.manageOnly;
    if (!open) this.pendingJT = null;
    $('library-error').hidden = true;
  }

  async importJT(file) {
    if (!/\.jt$/i.test(file.name)) throw new Error('Choose a JT file.');
    const { asset, scene } = await importGeometry(file);
    const thumbnail = libraryThumbnail(scene);
    const geometries = new Set();
    const materials = new Set();
    scene.traverse(object => {
      if (!object.isMesh) return;
      geometries.add(object.geometry);
      for (const material of [].concat(object.material)) materials.add(material);
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
    this.pendingJT = { ...asset, thumbnail };
    this.base = null;
    $('library-publish-title').textContent = 'Save JT to Global Libraries';
    $('library-name').value = file.name.replace(/\.jt$/i, '').slice(0, 64);
    $('library-category').value = this.category || 'legacy:robot equipment';
    $('library-notes').value = '';
    $('library-joints').replaceChildren();
    $('library-home-pose').hidden = true;
    $('library-import-note').textContent = `${file.name} · ${asset.triangles.toLocaleString()} triangles. Review articulation in a Study after insertion.`;
    $('library-import-note').hidden = false;
    this.showForm(true);
    $('library-name').focus();
  }

  edit(newVersion) {
    const resource = this.resource;
    this.base = newVersion ? resource : null;
    $('library-publish-title').textContent = newVersion
      ? `Publish v${resource.version + 1}`
      : 'Save as Library Resource';
    $('library-name').value = resource.name ?? resource.model.name;
    $('library-category').value = this.selected.collectionId;
    $('library-notes').value = resource.description || '';
    $('library-home-pose').hidden = Boolean(resource.geometry);
    $('library-import-note').hidden = true;
    $('library-joints').replaceChildren(...(resource.model?.joints ?? []).map((joint, index) => {
      const label = document.createElement('label');
      label.textContent = joint.name;
      const input = document.createElement('input');
      Object.assign(input, {
        type: 'number', required: true, step: 'any', min: joint.min, max: joint.max,
        value: resource.model.home[index],
      });
      label.append(input);
      return label;
    }));
    this.showForm(true);
    $('library-name').focus();
  }
}
