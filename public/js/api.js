import { API_BASE } from './constants.js';
import { authToken } from './state.js';
import { showLogin, clearToken } from './auth.js';

export async function apiCall(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;

  const res = await fetch(API_BASE + path, { ...options, headers });

  if (res.status === 401) {
    // Token inválido o expirado → forzar re-login
    clearToken();
    showLogin();
    throw new Error('No autorizado');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
