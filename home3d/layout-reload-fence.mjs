// Per-instance read continuity only; no IO, DOM, validation, or global state.
export function createLayoutReloadFence({ readState }) {
  if (typeof readState !== 'function') throw TypeError('需要读取布局草稿状态');
  let active = null;
  const blocked = state => !state || state.busy || state.pendingProperties || Boolean(state.drawing) || state.outlineDirty;
  const baseline = state => JSON.stringify({ layout: state.layout, saved: state.saved, undo: state.undo, redo: state.redo });
  return {
    begin() {
      try {
        const state = readState();
        if (blocked(state)) return null;
        const snapshot = baseline(state), ticket = Object.freeze({});
        active = { ticket, snapshot };
        return ticket;
      } catch { return null; }
    },
    current(ticket) {
      if (!ticket || ticket !== active?.ticket) return false;
      try {
        const state = readState();
        return !blocked(state) && baseline(state) === active.snapshot;
      } catch { return false; }
    },
  };
}
