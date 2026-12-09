async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const createPoll = (question, options) =>
  request('/polls', { method: 'POST', body: JSON.stringify({ question, options }) });

export const getPoll = (id) => request(`/polls/${encodeURIComponent(id)}`);

export const vote = (id, option) =>
  request(`/polls/${encodeURIComponent(id)}/vote`, { method: 'POST', body: JSON.stringify({ option }) });

export const streamUrl = (id) => `/api/polls/${encodeURIComponent(id)}/stream`;
