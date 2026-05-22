// Helpers de UI y de gestión local del token. La verificación real ocurre en el servidor.

import { TOKEN_KEY } from './constants.js';
import { setAuthToken, clearDek } from './state.js';

export function showLogin() {
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('appRoot').style.display = 'none';
  document.getElementById('loginPassword').value = '';
  setTimeout(() => document.getElementById('loginPassword').focus(), 100);
}

export function showApp() {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('appRoot').style.display = 'block';
}

export function clearToken() {
  setAuthToken(null);
  sessionStorage.removeItem(TOKEN_KEY);
  clearDek();
}

// Decodifica el JWT (sin verificar firma — eso lo hace el servidor) y comprueba expiración.
export function isTokenValid(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    return payload.exp * 1000 >= Date.now();
  } catch {
    return false;
  }
}
