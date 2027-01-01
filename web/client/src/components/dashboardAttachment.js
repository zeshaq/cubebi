const supported = format => format === 'pdf' || format === 'png';

export function fileForm(data) {
  const { fileId = null, fileFormat = null } = data.delivery ?? {};
  return { fileId, savedFormat: fileFormat, format: fileFormat ?? (fileId == null ? null : '') };
}

export function fileState(data, draft, projection, email) {
  const saved = fileForm(data);
  const { fileId, format } = draft;
  // Refresh can change availability, but cannot grant a new approval to this draft.
  const stale = saved.fileId !== fileId || saved.savedFormat !== draft.savedFormat;
  const approved = Number.isSafeInteger(fileId) && fileId > 0;
  const invalid = fileId == null ? saved.format != null : !approved;
  const available = data.filesEnabled === true && data.emailEnabled === true &&
    Array.isArray(projection?.sources) && projection.sources.length > 0;
  const changed = format !== saved.format;
  const valid = !stale && !invalid && (format == null || (email && available && supported(format)));
  const revision = approved ? { fileId } : {};
  return {
    stale, invalid, available, changed,
    put: !valid ? null : format != null ? { ...revision, file: { format, sources: projection.sources } }
      : approved ? { ...revision, file: null } : {},
    now: valid && !changed && (!approved || data.delivery?.email === true) ? revision : null,
  };
}
