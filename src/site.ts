export const staticSite=import.meta.env.MODE==='pages';
export const sitePath=(path='')=>import.meta.env.BASE_URL+path.replace(/^\//,'');
export const pageRoute=location.pathname.slice(import.meta.env.BASE_URL.length).replace(/^\/+|\/+$/g,'');
