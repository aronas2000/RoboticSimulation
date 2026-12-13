import { isPrivateResourceId, libraryResourceKey, ROBOT_RESOURCES } from './library.js';

const $ = id => document.getElementById(id);
const builtIn = ROBOT_RESOURCES.map(resource => ({
  id: resource.id, version: resource.version, name: resource.model.name, category: 'Built-in',
}));

export class LibraryDialog {
  constructor({ store, insert, update }) {
    Object.assign(this, { store, insert, update });
    this.dialog = $('global-libraries-dialog');
    this.list = $('library-resource-list');
    this.rows = builtIn;
    $('library-search').oninput = () => this.renderList(this.list.value);
    $('library-archived').onchange = () => this.renderList(this.list.value);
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
        const resource = await this.store.publishResource({
          name: $('library-name').value,
          category: $('library-category').value,
          description: $('library-notes').value,
          home: [...$('library-joints').querySelectorAll('input')].map(input => input.valueAsNumber),
        }, this.base);
        this.showForm(false);
        $('library-search').value = '';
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

  open(target = null) {
    this.target = target;
    this.rows = builtIn;
    $('library-search').value = '';
    $('library-archived').checked = false;
    $('library-archived-label').hidden = Boolean(target);
    $('library-management').hidden = Boolean(target);
    $('library-title').textContent = target ? 'Update resource version' : 'Global Libraries';
    $('insert-library-robot').textContent = target ? 'Update pinned version' : 'Insert robot';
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
    await this.renderList(preferred);
  }

  renderList(preferred) {
    const query = $('library-search').value.trim().toLowerCase();
    const showArchived = $('library-archived').checked;
    const rows = this.rows.filter(row =>
      (showArchived || !row.archived) &&
      (!this.target || (row.id === this.target.resourceId && row.version > this.target.resourceVersion)) &&
      `${row.name} ${row.category}`.toLowerCase().includes(query)
    );
    this.visibleRows = new Map(rows.map(row => [libraryResourceKey(row.id, row.version), row]));
    this.list.replaceChildren(...[...this.visibleRows].map(([key, row]) =>
      new Option(`${row.name} · v${row.version} · ${row.category}${row.archived ? ' · Archived' : ''}`, key)));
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
      $('library-resource-name').textContent = `${resource.model.name} · v${resource.version}`;
      $('library-description').textContent = resource.description || resource.model.source;
      $('library-home').textContent = `Home pose · ${resource.model.home.map(q => `${q}°`).join(', ')}`;
      this.renderControls();
    } catch (error) {
      if (row === this.selected) this.showError(error);
    }
  }

  renderControls() {
    const row = this.selected;
    const resource = this.resource;
    const owned = isPrivateResourceId(row?.id);
    const latest = owned && !this.rows.some(entry => entry.id === row.id && entry.version > row.version);
    $('library-catalog').disabled = Boolean(this.busy);
    $('library-publication').disabled = Boolean(this.busy);
    $('close-library').disabled = Boolean(this.busy);
    $('insert-library-robot').disabled = this.busy || !resource || row.archived;
    $('save-library-resource').disabled = !resource || row.archived;
    $('new-library-version').hidden = !latest || row.archived;
    $('new-library-version').disabled = !resource;
    $('archive-library-resource').hidden = !owned;
    $('archive-library-resource').textContent = row?.archived ? 'Restore to catalog' : 'Archive';
    $('library-preview').hidden = !resource;
  }

  showForm(open) {
    $('library-catalog').hidden = open;
    $('publish-library-form').hidden = !open;
    $('insert-library-robot').hidden = open;
    $('library-error').hidden = true;
  }

  edit(newVersion) {
    const resource = this.resource;
    this.base = newVersion ? resource : null;
    $('library-publish-title').textContent = newVersion
      ? `Publish v${resource.version + 1}`
      : 'Save as Library Resource';
    $('library-name').value = resource.model.name;
    $('library-category').value = resource.category || 'Robots';
    $('library-notes').value = resource.description || '';
    $('library-joints').replaceChildren(...resource.model.joints.map((joint, index) => {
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
