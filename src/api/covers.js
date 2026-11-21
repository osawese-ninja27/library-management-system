
import { getToken } from '../utils/auth';

const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const API = BASE.endsWith('/api') ? BASE : `${BASE}/api`;

async function post(path, body) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getToken()}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Request failed (${res.status})`);
  }
  return data;
}

// rows: [{ title, author, isbn }] (1 to 5). Saves nothing, only looks up covers.
export const searchCovers = (rows) => post('/covers/search', { rows });

// items: [{ bookId, coverId }] (1 to 3). Uploads to Cloudinary and updates the books.
export const applyCovers = (items) => post('/covers/apply', { items });
