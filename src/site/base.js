// Absolute URL of the site root. vite's base is './' (relative), so import.meta.env.BASE_URL
// resolves against the page and breaks for pages one level down (lessons/lNN.html fetched
// lessons/assets/...). Built chunks all live in <root>/assets/, so take the root from the module.
export const SITE_ROOT = import.meta.env.DEV ? new URL('/', location.href).href : new URL(/* @vite-ignore */ '../', import.meta.url).href;
