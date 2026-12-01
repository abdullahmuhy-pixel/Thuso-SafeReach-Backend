// Hash routing: #/section/sub?key=value
export function parseHash(hash = location.hash) {
  const [path, qs = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  return { name: parts[0] || 'home', rest: parts.slice(1), query: Object.fromEntries(new URLSearchParams(qs)) };
}

export function go(path, query) {
  const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')) : '';
  location.hash = '#/' + path.replace(/^[#/]+/, '') + qs;
}
