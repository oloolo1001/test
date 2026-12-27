async function request(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'include'
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Error de conexión');
  return data;
}

export const api = {
  config: () => request('/api/config'),
  state: token => request('/api/state', { token }),
  register: (username, password) => request('/api/auth/register', {
    method: 'POST',
    body: { username, password }
  }),
  login: (username, password) => request('/api/auth/login', {
    method: 'POST',
    body: { username, password }
  }),
  refresh: () => request('/api/auth/refresh', { method: 'POST' }),
  logout: token => request('/api/auth/logout', { method: 'POST', token })
};

export function connectGame(token, handlers) {
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new WebSocket(`${protocol}://${window.location.host}/ws`);
  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({ type: 'auth', token }));
  });
  socket.addEventListener('message', event => {
    try {
      handlers.onMessage?.(JSON.parse(event.data));
    } catch {
      handlers.onError?.(new Error('Mensaje del servidor no válido'));
    }
  });
  socket.addEventListener('close', () => handlers.onClose?.());
  socket.addEventListener('error', () => handlers.onError?.(new Error('Error de WebSocket')));
  return socket;
}

export function sendGame(socket, type, payload = {}) {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type, ...payload }));
  }
}
