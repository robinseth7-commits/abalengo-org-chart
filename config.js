/* Abalengo Org Chart — runtime config.
   ORG_API: base URL of the data API (Apps Script web app in production;
   the local stand-in server when developing). "" = same origin.
   This is an endpoint, not a secret. The Notion token NEVER appears here —
   it lives server-side only (spec §2.5). */
window.ORG_API = "";
/* ORG_API_KEY: must match the API_KEY Script Property in Apps Script.
   Set both at deploy time (same value); empty until then. This gates the
   endpoint behind Cloudflare Access — it is not the Notion token. */
window.ORG_API_KEY = "";
