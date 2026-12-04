/**
 * Turkish-aware city search normalization and filtering helpers.
 * Handles 'İ'/'I'/'i'/'ı' and ASCII fallbacks so typing "istanbul", "ista", or "igdir" works reliably.
 */
export function normalizeTurkishSearch(value = '') {
    return String(value)
        .replace(/İ/g, 'i')
        .replace(/I/g, 'ı')
        .toLocaleLowerCase('tr-TR')
        .replace(/\u0307/g, '')
        .replace(/ı/g, 'i')
        .replace(/ğ/g, 'g')
        .replace(/ü/g, 'u')
        .replace(/ş/g, 's')
        .replace(/ö/g, 'o')
        .replace(/ç/g, 'c')
        .trim();
}

export function filterTurkishCities(cities = [], query = '', limit = 5) {
    const q = normalizeTurkishSearch(query);
    if (!q) return [];
    const starts = [];
    const contains = [];
    for (const c of cities) {
        const norm = normalizeTurkishSearch(c);
        if (norm.startsWith(q)) starts.push(c);
        else if (norm.includes(q)) contains.push(c);
    }
    return [...starts, ...contains].slice(0, limit);
}

export function findCanonicalCity(cities = [], query = '') {
    const q = normalizeTurkishSearch(query);
    if (!q) return null;
    return cities.find((c) => normalizeTurkishSearch(c) === q) || null;
}

