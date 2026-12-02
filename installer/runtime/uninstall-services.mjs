export function serviceExists(result) {
  if (result.error) throw result.error;
  if (result.status === 0) return true;
  if (result.status === 1060) return false;
  throw Object.assign(new Error('SERVICE_QUERY_FAILED'), { status: result.status });
}

// Called only after service executable paths and virtual accounts are verified.
export async function uninstallServices(platform) {
  const ids = ['MetaExam.Worker', 'MetaExam.Api', 'MetaExam.Postgres'];
  const existing = [];
  for (const id of ids) if (await platform.exists(id)) existing.push(id);
  // Disable recovery first: a failed initdb must not race uninstall by restarting.
  for (const id of existing) await platform.disable(id);
  for (const id of existing) await platform.stopAndWait(id);
  // Never remove service registrations when even one service failed to stop.
  for (const id of existing) await platform.remove(id);
}
