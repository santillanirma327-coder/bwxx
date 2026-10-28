// Keep completed logins alive while the rest of a slow group enters. Drain all
// requests before measuring the next phase so replies cannot satisfy its waits.
export async function withLoginKeepAlive(clients, operation, intervalMs = 2000) {
  const pending = new Map(), errors = [];
  const timer = setInterval(() => {
    for (const client of clients) {
      if (!client.loginReady || pending.has(client)) continue;
      const task = Promise.resolve().then(() => client.request(10010))
        .catch(error => { errors.push(error); }).finally(() => pending.delete(client));
      pending.set(client, task);
    }
  }, intervalMs);
  let result;
  try { result = await operation(); }
  finally { clearInterval(timer); await Promise.allSettled([...pending.values()]); }
  if (errors.length) throw errors[0];
  return result;
}
