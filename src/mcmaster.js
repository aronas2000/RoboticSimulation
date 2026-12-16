// McMaster-Carr links and CAD metadata. No automated scraping or unauthorised API calls.
export const CAD_EXTENSIONS = Object.freeze(['step','stp','x_t','x_b','sldprt','stl','jt','iges','igs']);
export const MAX_MCMASTER_CAD_BYTES = 50 * 1024 * 1024;
export function partNumberFromInput(input) {
  if (typeof input !== 'string') throw new Error('Enter a McMaster-Carr part number.');
  let value = input.trim();
  if (/^https?:\/\//i.test(value)) {
    let url;
    try { url = new URL(value); } catch { throw new Error('Invalid McMaster-Carr part link.'); }
    if (url.protocol !== 'https:' || !['mcmaster.com','www.mcmaster.com'].includes(url.hostname.toLowerCase())) {
      throw new Error('Only McMaster-Carr product links are accepted.');
    }
    value = url.pathname.split('/').filter(Boolean)[0] || '';
  }
  value = value.toUpperCase();
  if (!/^[A-Z0-9]{4,24}$/.test(value) || !/\d/.test(value) || !/[A-Z]/.test(value)) {
    throw new Error('Enter a valid part number, for example 91251A537.');
  }
  return value;
}
export const mcmasterProductUrl = input => 'https://www.mcmaster.com/' + partNumberFromInput(input);
export function mcmasterSearchUrl(query) {
  const text = String(query ?? '').trim();
  if (!text || text.length > 120) throw new Error('Enter a search phrase of at most 120 characters.');
  try { return mcmasterProductUrl(text); } catch { /* Search terms are not part numbers. */ }
  const slug = text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  if (!slug) throw new Error('Enter a descriptive McMaster search phrase.');
  // Human-operated catalog navigation; the official API does not provide keyword search.
  return 'https://www.mcmaster.com/' + encodeURIComponent(slug) + '/?searchQuery=' + encodeURIComponent(text);
}
export function cadFormat(filename) {
  const match = /\.([a-z0-9_]+)$/i.exec(String(filename ?? ''));
  const ext = match?.[1]?.toLowerCase();
  if (!CAD_EXTENSIONS.includes(ext)) throw new Error('Choose a STEP, Parasolid, SOLIDWORKS, STL, JT, or IGES 3D CAD file.');
  return ext;
}
