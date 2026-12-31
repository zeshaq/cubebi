// An item whose only reader has no open page is invisible here; leftovers() in test-ui.sh
// detects it at the end of the run.
export async function removeMade(pages, visit) {
  let removed = 0;
  // A successful empty list says nothing about another user's private content.
  for (const page of pages) {
    const result = await visit(page, true);
    removed += result?.removed ?? 0;
  }
  let left = 0;
  let sessions = 0;
  let error = '';
  for (const page of pages) {
    const result = await visit(page, false);
    if (result?.error) error = result.error;
    else if (result) {
      left += result.left;
      sessions++;
    }
  }
  const why = error ? `what the failed attempt made could not be checked (${error})`
    : left ? `${left} object(s) of the failed attempt could not be removed`
      : sessions ? '' : 'no open page has a session to remove what the failed attempt made';
  return { removed, why };
}
