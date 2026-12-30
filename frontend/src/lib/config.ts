// Use the local Vite proxy during development and the hosted API in production,
// unless an environment-specific origin is configured.
const configuredApiOrigin = import.meta.env.VITE_API_URL as string | undefined;
export const API_ORIGIN = configuredApiOrigin || (import.meta.env.DEV ? "" : "https://api.shulecloud.com");
