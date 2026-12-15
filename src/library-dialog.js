import { importGeometry } from './geometry.js';
import { isPrivateResourceId, libraryResourceKey, ROBOT_RESOURCES } from './library.js';

const $ = id => document.getElementById(id);
const defaultCategories = ['Robots', 'Robot Equipment'];
const builtIn = ROBOT_RESOURCES.map(resource => ({
  id: resource.id, version: resource.version, name: resource.model.name, category: 'Robots',
}));

export class LibraryDialog {
  constructor({ store, insert, update }) {
    Object.assign(this, { store, insert, update });
    this.dialog = $('global-libraries-dialog');
    this.list = $('library-resource-list');
    this.rows = builtIn;
    this.resource = this.selected = null;
    $('library-search').oninput = () => this.renderList(this.list.value);
    $('library-archived').onchange = () => this.renderList(this.list.value);
    $('library-category-filter').onchange = () => this.renderList();
    const fileInput = $('library-jt-file');
    $('import-library-jt').onclick = () => fileInput.click();
    fileInput.onchange = () => {
      const [file] = fileInput.files;
      fileInput.value = '';
      if (file) this.run(() => this.importJT(file));
    };
    this.list.onchange = () => this.loadSelection();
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
          const { metadata, triangles } = this.pendingJT;
          const assetRef = await this.store.storeGeometry(this.pendingJT);
          geometry = { assetRef, metadata, triangles };
        }
        const resource = await this.store.publishResource({
          geometry,
          name: $('library-name').value,
          category: $('library-category').value,
          description: $('library-notes').value,
          home: [...$('library-joints').querySelectorAll('input')].map(input => input.valueAsNumber),
        }, this.base);
        this.showForm(false);
        $('library-search').value = '';
        $('library-category-filter').value = '';
        await this.refresh(libraryResourceKey(resource.id, resource.version));
      });
    };
    $('archive-library-resource').onclick = () => this.run(async () => {
      const row = this.selected;
      await this.store.archiveResource(row.id, !row.archived);
      $('library-archived').checked = !row.archived;
      await this.refresh(this.list.value);
    });
  }

  open({ target = null, manageOnly = false } = {}) {
    this.target = target;
    this.manageOnly = manageOnly;
    this.rows = builtIn;
    this.resource = this.selected = null;
    $('library-search').value = '';
    $('library-archived').checked = false;
    $('library-category-filter').replaceChildren(new Option('All categories', ''));
    $('library-archived-label').hidden = Boolean(target);
    $('library-management').hidden = Boolean(target);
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
      this.rows = [...builtIn, ...await this.store.libraryCatalog()];
    } catch (error) {
      this.showError(error);
    }
    const filter = $('library-category-filter');
    const currentCategory = filter.value;
    this.latestVersions = new Map();
    for (const row of this.rows) {
      this.latestVersions.set(row.id, Math.max(row.version, this.latestVersions.get(row.id) ?? 0));
    }
    const categories = [...new Set([...defaultCategories, ...this.rows
      .filter(row => this.latestVersions.get(row.id) === row.version)
      .map(row => row.category)])];
    filter.replaceChildren(new Option('All categories', ''), ...categories.map(category => new Option(category)));
    filter.value = categories.includes(currentCategory) ? currentCategory : '';
    $('library-category-options').replaceChildren(...categories.map(category => new Option(category)));
    await this.renderList(preferred);
  }

  renderList(preferred) {
    const query = $('library-search').value.trim().toLowerCase();
    const category = $('library-category-filter').value;
    const showArchived = $('library-archived').checked;
    const rows = this.rows.filter(row =>
      (showArchived || !row.archived) && (!category || row.category === category) &&
      (this.target
        ? row.id === this.target.resourceId && row.version > this.target.resourceVersion
        : this.latestVersions.get(row.id) === row.version) &&
      `${row.name} ${row.category}`.toLowerCase().includes(query)
    );
    this.visibleRows = new Map(rows.map(row => [libraryResourceKey(row.id, row.version), row]));
    const groups = new Map();
    for (const [key, row] of this.visibleRows) {
      if (!groups.has(row.category)) {
        const group = document.createElement('optgroup');
        group.label = row.category;
        groups.set(row.category, group);
      }
      groups.get(row.category).append(new Option(
        `${row.name} · v${row.version}${row.archived ? ' · Archived' : ''}`, key
      ));
    }
    this.list.replaceChildren(...groups.values());
    this.list.selectedIndex = rows.length ? 0 : -1;
    if (this.visibleRows.has(preferred)) this.list.value = preferred;
    $('library-status').hidden = Boolean(rows.length);
    $('library-status').textContent = this.target
      ? `This instance is pinned to v${this.target.resourceVersion}. No newer published version matches.`
      : 'No library resources match.';
    return this.loadSelection();
  }

  async loadSelection() {
    const row = this.visibleRows.get(this.list.value);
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
    $('library-preview').classList.toggle('library-geometry-preview', Boolean(resource?.geometry));
    $('library-preview').querySelector('img').hidden = Boolean(resource?.geometry);
  }

  showForm(open) {
    $('library-catalog').hidden = open;
    $('publish-library-form').hidden = !open;
    $('insert-library-robot').hidden = open || this.manageOnly;
    if (!open) this.pendingJT = null;
    $('library-error').hidden = true;
  }

  async importJT(file) {
    if (!/\.jt$/i.test(file.name)) throw new Error('Choose a JT file.');
    const { asset, scene } = await importGeometry(file);
    const geometries = new Set();
    const materials = new Set();
    scene.traverse(object => {
      if (!object.isMesh) return;
      geometries.add(object.geometry);
      for (const material of [].concat(object.material)) materials.add(material);
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
    this.pendingJT = asset;
    this.base = null;
    $('library-publish-title').textContent = 'Save JT to Global Libraries';
    $('library-name').value = file.name.replace(/\.jt$/i, '').slice(0, 64);
    $('library-category').value = $('library-category-filter').value || 'Robot Equipment';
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
    $('library-category').value = resource.category || 'Robots';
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
