const BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

export async function api(path, method = 'GET', body) {
  const token = sessionStorage.getItem('token')
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  })
  if (res.status === 401 && token) {
    sessionStorage.clear()
    location.reload()
  }
  if (res.status === 204) return null
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const detail = data.detail
    throw new Error(Array.isArray(detail)
      ? detail.map(d => `${d.loc.at(-1)}: ${d.msg}`).join(', ')
      : detail || 'Request failed')
  }
  return data
}
