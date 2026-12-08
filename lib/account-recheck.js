// Importing or constructing this recheck performs no IO. Only an explicit
// invocation asks the already-owned account store for its live session.
function createAccountRecheck({accounts} = {}) {
  return (req, principal) => {
    try {
      if (!principal || !['admin','member'].includes(principal.role) ||
        typeof principal.id !== 'string' || !principal.id || typeof principal.memberId !== 'string' || !principal.memberId) return false;
      const current = accounts?.session(req);
      return Boolean(current && !current.disabled && current.id === principal.id && current.memberId === principal.memberId && current.role === principal.role);
    } catch { return false; }
  };
}
module.exports = {createAccountRecheck};
