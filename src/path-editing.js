// Stable ID selection and pure location operations, independent of the UI and persistence.
export function selectLocations(targets, previous, anchor, id, { toggle = false, range = false } = {}) {
  const ordered = targets.map(target => target.id);
  const index = ordered.indexOf(id);
  if (index < 0) return { ids: previous.filter(value => ordered.includes(value)), anchor };
  const selected = new Set(previous);
  if (range && ordered.includes(anchor)) {
    if (!toggle) selected.clear();
    const start = ordered.indexOf(anchor);
    for (const value of ordered.slice(Math.min(start, index), Math.max(start, index) + 1)) selected.add(value);
  } else {
    if (!toggle) selected.clear();
    if (toggle && selected.has(id)) selected.delete(id);
    else selected.add(id);
    anchor = id;
  }
  const ids = ordered.filter(value => selected.has(value));
  return { ids, anchor, primary: selected.has(id) ? id : ids.at(-1) ?? null };
}

export function selectedLocations(targets, ids) {
  const selected = new Set(ids);
  return targets.filter(target => selected.has(target.id));
}

export function moveLocations(targets, ids, direction) {
  const selected = new Set(ids);
  const next = [...targets];
  if (direction !== -1 && direction !== 1) throw Error('Invalid move direction.');
  for (let i = direction < 0 ? 1 : next.length - 2; i >= 0 && i < next.length; i -= direction) {
    const j = i + direction;
    if (j >= 0 && j < next.length && selected.has(next[i].id) && !selected.has(next[j].id)) {
      [next[i], next[j]] = [next[j], next[i]];
    }
  }
  return next;
}

export function reverseLocations(targets, ids) {
  const selected = new Set(ids);
  const reversed = selectedLocations(targets, ids).reverse();
  return targets.map(target => selected.has(target.id) ? reversed.shift() : target);
}

export function insertionIndex(targets, ids, before = false) {
  const indices = targets.flatMap((target, index) => ids.includes(target.id) ? [index] : []);
  return indices.length ? (before ? indices[0] : indices.at(-1) + 1) : targets.length;
}

export function copyLocations(targets, makeId = () => crypto.randomUUID()) {
  return targets.map(target => ({ ...structuredClone(target), id: makeId(), name: target.name.slice(0, 59) + ' copy' }));
}

export function batchLocations(targets, ids, { motion = '', speed = null } = {}) {
  const selected = selectedLocations(targets, ids);
  if (!selected.length) return targets;
  if (motion && !['PTP', 'LIN'].includes(motion)) throw Error('Choose PTP or LIN.');
  if (speed !== null && !motion && new Set(selected.map(target => target.motion)).size > 1) {
    throw Error('Choose a common motion type before setting speed for mixed PTP and LIN locations.');
  }
  const chosen = new Set(ids);
  return targets.map(target => {
    if (!chosen.has(target.id)) return target;
    const type = motion || target.motion;
    const value = speed ?? (type === target.motion ? target.speed : type === 'PTP' ? 30 : 150);
    if (!Number.isFinite(value) || value < 1 || value > (type === 'PTP' ? 100 : 2000)) {
      throw Error('Enter a speed of 1–100% for PTP or 1–2000 mm/s for LIN.');
    }
    const updated={...target,motion:type,speed:value};
    // Approximation has different units/semantics for PTP and LIN. Never carry
    // a programmed value across a motion-type change.
    if(type!==target.motion&&updated.olp?.approximation!==undefined){
      const {approximation,...rest}=updated.olp;
      if(Object.keys(rest).length)updated.olp=rest;else delete updated.olp;
    }
    return updated;
  });
}

// Compute all replacements before committing any. A failed IK solve leaves every location unchanged.
export function transformLocations(targets, ids, solve) {
  const chosen = new Set(ids);
  return targets.map(target => {
    if (!chosen.has(target.id)) return target;
    const joints = solve(target);
    if (!joints) throw Error('No joint solution for “' + target.name + '”. No locations were changed.');
    return { ...target, joints: [...joints] };
  });
}

// Central command stack. Snapshots contain only the command's owned data, not an entire Study or geometry.
// The caller supplies the restore function; unsuccessful restores do not consume history.
export class CommandHistory {
  constructor(limit = 60) { this.limit = limit; this.clear(); }
  clear() { this.past = []; this.future = []; }
  get undoLabel() { return this.past.at(-1)?.label; }
  get redoLabel() { return this.future.at(-1)?.label; }
  record(label, before, after) {
    const owned=state=>[state.paths,state.frames,state.toolLength,state.olp,state.operationMembership];
    if (JSON.stringify(owned(before)) === JSON.stringify(owned(after))) return false;
    this.past.push({ label, before: structuredClone(before), after: structuredClone(after) });
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    return true;
  }
  undo(restore) {
    const command = this.past.at(-1);
    if (!command) return false;
    restore(structuredClone(command.before));
    this.past.pop();
    this.future.push(command);
    return true;
  }
  redo(restore) {
    const command = this.future.at(-1);
    if (!command) return false;
    restore(structuredClone(command.after));
    this.future.pop();
    this.past.push(command);
    return true;
  }
}
