// Cube configuration. JWTs are signed by cubebi-web with CUBEJS_API_SECRET;
// the browser never holds the secret.
module.exports = {
  // Requests with no security context (none expected) are refused.
  checkAuth: (req, auth) => {
    if (!auth) throw new Error('Authorization required');
  },
};
