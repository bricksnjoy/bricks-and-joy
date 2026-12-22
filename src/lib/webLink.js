// For links whose address came from a customer: only a web address is ever
// clickable, never "javascript:…", which would run as whoever clicked it.
export const webLink = u => (/^https?:\/\//i.test(String(u || '')) ? u : undefined)
