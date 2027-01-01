const fields = new Set(['kind', 'id', 'format', 'ticket', 'tile', 'tiles', 'search', 'caller']);

// Both the supervisor and its single-use child validate the wire job. The
// caller can select a ticket authority only through the enabled worker mode.
export function ticketSocket(job, deliveryFiles) {
  if (
    !job ||
    typeof job !== 'object' ||
    Array.isArray(job) ||
    Object.keys(job).some((key) => !fields.has(key)) ||
    !['png', 'pdf', 'csv'].includes(job.format) ||
    !['dashboard', 'report'].includes(job.kind) ||
    !Number.isSafeInteger(job.id) ||
    job.id < 1 ||
    typeof job.ticket !== 'string' ||
    !/^[a-f0-9]{64}$/.test(job.ticket) ||
    (job.tile !== undefined && (!Number.isSafeInteger(job.tile) || job.tile < 1)) ||
    (job.search !== undefined && (typeof job.search !== 'string' || /[#\s]/.test(job.search)))
  )
    throw Error('Invalid render job');
  if (job.format === 'csv') {
    if (
      !Object.hasOwn(job, 'caller') ||
      !Object.hasOwn(job, 'tiles') ||
      !Array.isArray(job.tiles) ||
      job.tiles.length < 1 ||
      job.tiles.length > 40 ||
      new Set(job.tiles).size !== job.tiles.length ||
      [...job.tiles].some((id) => !Number.isSafeInteger(id) || id < 1)
    )
      throw Error('Invalid render job');
  } else if (Object.hasOwn(job, 'tiles')) throw Error('Invalid render job');
  if (!Object.hasOwn(job, 'caller')) return '/run/cubebi-tickets/read.sock';
  if (job.caller !== 'worker' || deliveryFiles !== 'true' || job.kind !== 'dashboard' || Object.hasOwn(job, 'tile'))
    throw Error('Invalid render job');
  return '/run/cubebi-job-tickets/read.sock';
}
