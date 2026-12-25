// Redaction for error text written to a log. A supplied secret is removed wherever it appears, and so is the password
// in any URL userinfo (`scheme://user:password@host`), in plain or percent-encoded form. Nothing else is changed.
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^:\s/@]+:)[^\s/@]+@/g;

/** Removes every non-empty secret, longest first, and every URL userinfo password, replacing each with `[hidden]`. */
export function redactSecrets(message: string, secrets: readonly string[]): string {
  let out = message;
  for (const secret of secrets.filter((s) => s.length > 0).sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join('[hidden]');
  }
  return out.replace(URL_PASSWORD, '$1[hidden]@');
}
