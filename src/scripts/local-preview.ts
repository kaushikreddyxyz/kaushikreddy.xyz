// Also recognize the loopback HTTP server used to preview a production build.
export const isLocalPreview = import.meta.env.DEV ||
  location.hostname === 'localhost' ||
  location.hostname === '127.0.0.1' ||
  location.hostname === '[::1]';
