export async function requestAccountErasure(invoke: () => Promise<{ data: unknown; error: unknown }>) {
  const { data, error } = await invoke();
  if (error || !data || typeof data !== 'object') throw new Error('Account deletion request not confirmed');
  const receipt = data as Record<string, unknown>;
  if (receipt.status !== 'accepted' || typeof receipt.request_id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(receipt.request_id)) {
    throw new Error('Account deletion request not confirmed');
  }
  return receipt.request_id;
}
