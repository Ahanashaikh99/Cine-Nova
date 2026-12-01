/** Small fetch wrapper for the Cine-Nova backend. Throws Error(message) for non-2xx responses. */
export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (res.status === 204) return null
  let data = null
  try {
    data = await res.json()
  } catch {
    // response had no JSON body
  }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`)
  return data
}
