const {authenticateRequest} = require('./security-boundary');

// Recheck the original actor after asynchronous work. Importing this module
// neither reads accounts nor starts background work.
function createAdminRecheck({accounts, security}) {
  return (req, principal) => {
    if (!principal || principal.role !== 'admin' || typeof principal.id !== 'string' || !principal.id) return false;
    try {
      if (principal.id === 'legacy-admin') {
        // Loopback is not a credential. An empty configured token must never
        // turn two empty strings into a successful legacy authentication.
        return typeof security?.accessToken === 'string' && security.accessToken.length > 0 &&
          authenticateRequest(req, {...security, localOnly: false});
      }
      const current = accounts.session(req);
      return Boolean(current && current.id === principal.id && current.role === 'admin');
    } catch { return false; }
  };
}
module.exports = {createAdminRecheck};
