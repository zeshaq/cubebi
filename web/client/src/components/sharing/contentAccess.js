// What the client knows of content permissions (plan 1.6 package 3, task 1.6.3, ADR 0041): the server's refusal of one report,
// dashboard or folder, a tile whose report the server left out, and the body of a create. The server decides who may do what.
// Every decision of the client about access, a role or a "View as" context for content belongs in this folder: a file outside it
// that reads an answer's access fails tests/web/content-access.test.mjs. No import, so that Node's test runner loads it as it is.

/** The body's error of a 403 about one piece of content (platform/src/errors.ts); the refusal by role is another one (api.js). */
export const CONTENT_REFUSAL = 'Not allowed for this content';

/** What a page says in place of a report or dashboard that the person may not open. */
export const NOT_SHARED = 'This has not been shared with you.';

/** What a dashboard says in place of a report that the person may not view. */
export const REPORT_NOT_SHARED = 'This report has not been shared with you.';

/** Whether an error text is the refusal of one piece of content. */
export function isContentRefusal(text) {
  return text === CONTENT_REFUSAL;
}

/** Whether a dashboard's tile carries its report; the server sends null for one that the person may not view. */
export function hasReport(item) {
  return item?.report !== null && item?.report !== undefined;
}

// A creation is private unless the caller explicitly chose an open level. Nested items inherit.
export function createBody(body, choice = 'private') {
  const place = body.folder_id ?? body.parent_id ?? null;
  if (place !== null || (choice !== 'view' && choice !== 'full')) return body;
  return { ...body, everyone: choice };
}

/** Content edit rights include full access. Missing or unknown access never enables a write control. */
export function mayEdit(content) {
  return content?.access === 'edit' || content?.access === 'full';
}

/** Moving and deleting saved content require full access. */
export function mayManage(content) {
  return content?.access === 'full';
}

/** The share panel shows only with full access and the content.write permission. */
export function mayShare(content, writes) {
  return Boolean(writes) && content?.access === 'full';
}

/** Whether the server says everyone has some level on this row. */
export function isOpenToEveryone(row) {
  return (row?.everyone_access ?? null) !== null;
}
