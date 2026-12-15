const storageKey = 'taelox.workspace.layout.v1';
const panels = {
  operations: { element: 'operations-viewer', size: 'width', min: 132, max: 440, share: 0.27, initial: 200 },
  objects: { element: 'objects-viewer', size: 'width', min: 154, max: 460, share: 0.32, initial: 260 },
  path: { element: 'path-editor', size: 'height', min: 156, max: 500, share: 0.48, initial: 245 },
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const $ = id => document.getElementById(id);

function readLayout() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); }
  catch { /* A restricted browser still gets a usable layout. */ }
  const layout = Object.fromEntries(Object.entries(panels).map(([name, panel]) => {
    const entry = saved?.[name];
    return [name, {
      visible: entry?.visible !== false,
      size: Number.isFinite(entry?.size) ? clamp(entry.size, panel.min, panel.max) : panel.initial,
    }];
  }));
  return { ...layout, compact: saved?.compact !== false };
}

export function trackDrag(handle, begin, move, finish = () => {}) {
  handle.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || event.target.closest('button')) return;
    event.preventDefault();
    const origin = begin();
    const { pointerId, clientX, clientY } = event;
    handle.setPointerCapture(pointerId);
    const onMove = next => {
      if (next.pointerId === pointerId) move(origin, next.clientX - clientX, next.clientY - clientY);
    };
    const onEnd = next => {
      if (next.pointerId !== pointerId) return;
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('lostpointercapture', onEnd);
      finish();
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('lostpointercapture', onEnd);
  });
}

export class WorkspaceLayout {
  constructor(onReset) {
    this.grid = $('desktop-grid');
    this.layout = readLayout();
    this.focused = false;
    for (const [name, panel] of Object.entries(panels)) this.bindPanel(name, panel);
    this.focusButtons = [$('focus-viewport'), $('ribbon-focus-viewport')];
    for (const button of this.focusButtons) {
      button.onclick = () => { this.focused = !this.focused; this.render(); };
    }
    $('compact-ribbon-toggle').onclick = () => {
      this.layout.compact = !this.layout.compact;
      this.render();
      this.save();
    };
    $('reset-workspace-layout').onclick = () => {
      this.focused = false;
      this.layout.compact = true;
      for (const [name, panel] of Object.entries(panels)) this.layout[name] = { visible: true, size: panel.initial };
      this.render();
      this.save();
      onReset();
    };
    new ResizeObserver(() => this.updateSplitterValues()).observe(this.grid);
    this.render();
  }

  bindPanel(name, panel) {
    const toggle = $(`${name}-toggle`);
    toggle.onchange = () => {
      this.focused = false;
      this.layout[name].visible = toggle.checked;
      this.render();
      this.save();
    };
    $(`hide-${name}-panel`).onclick = () => {
      this.layout[name].visible = false;
      this.render();
      this.save();
      $('focus-viewport').focus();
    };

    const splitter = $(`resize-${name}`);
    const current = () => $(panel.element).getBoundingClientRect()[panel.size];
    trackDrag(splitter, current, (start, dx, dy) => this.resize(name, panel, start + (panel.size === 'width' ? dx : -dy)),
      () => this.save());
    splitter.addEventListener('keydown', event => {
      const increase = panel.size === 'width' ? 'ArrowRight' : 'ArrowUp';
      const decrease = panel.size === 'width' ? 'ArrowLeft' : 'ArrowDown';
      if (![increase, decrease, 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const step = event.shiftKey ? 32 : 12;
      const size = event.key === 'Home' ? panel.min : event.key === 'End' ? panel.max
        : current() + (event.key === increase ? step : -step);
      this.resize(name, panel, size);
      this.save();
    });
  }

  maxSize(panel) {
    return Math.min(panel.max, this.grid.getBoundingClientRect()[panel.size] * panel.share);
  }

  resize(name, panel, size) {
    this.layout[name].size = Math.min(Math.max(panel.min, size), this.maxSize(panel));
    this.grid.style.setProperty(`--${name}-size`, `${this.layout[name].size}px`);
    this.updateSplitterValues();
  }

  updateSplitterValues() {
    for (const [name, panel] of Object.entries(panels)) {
      const separator = $(`resize-${name}`);
      if (!separator.getClientRects().length) continue;
      const maximum = Math.round(this.maxSize(panel));
      const size = Math.round($(panel.element).getBoundingClientRect()[panel.size]);
      separator.setAttribute('aria-valuemin', Math.min(panel.min, maximum));
      separator.setAttribute('aria-valuemax', maximum);
      separator.setAttribute('aria-valuenow', size);
      separator.setAttribute('aria-valuetext', `${size} pixels`);
    }
  }

  render() {
    $('workspace').classList.toggle('compact-ribbon', this.layout.compact);
    const compact = $('compact-ribbon-toggle');
    compact.setAttribute('aria-pressed', String(this.layout.compact));
    compact.querySelector('span').textContent = this.layout.compact ? 'Expand ribbon' : 'Compact ribbon';
    for (const [name, panel] of Object.entries(panels)) {
      const preference = this.layout[name];
      const visible = preference.visible && !this.focused;
      this.grid.classList.toggle(`panel-${name}-hidden`, !visible);
      this.grid.style.setProperty(`--${name}-size`, `${preference.size}px`);
      $(panel.element).hidden = $(`resize-${name}`).hidden = !visible;
      $(`${name}-toggle`).checked = visible;
    }
    for (const button of this.focusButtons) {
      button.setAttribute('aria-pressed', String(this.focused));
      button.querySelector('span').textContent = this.focused ? 'Restore panels' : 'Focus viewport';
    }
    this.updateSplitterValues();
  }

  save() {
    try { localStorage.setItem(storageKey, JSON.stringify(this.layout)); }
    catch { /* Preferences are still applied for this session. */ }
  }
}

export function bindRibbonTabs() {
  const tabs = [...document.querySelectorAll('[data-ribbon]')];
  const groups = [...document.querySelectorAll('[data-tabs]')];
  const ribbon = $('ribbon');
  function select(tab) {
    for (const button of tabs) {
      const active = button === tab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    for (const group of groups) group.hidden = !group.dataset.tabs.split(' ').includes(tab.dataset.ribbon);
    ribbon.setAttribute('aria-labelledby', tab.id);
    ribbon.scrollLeft = 0;
  }
  for (const [index, tab] of tabs.entries()) {
    tab.onclick = () => select(tab);
    tab.onkeydown = event => {
      const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(tabs[next]);
      tabs[next].focus();
    };
  }
  select($('ribbon-tab-home'));
}
