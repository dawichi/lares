/**
 * Desktop or web, decided by the page's origin: the desktop app's UI is served by Tauri's custom protocol, and a
 * browser can never load a page from it. `window.__TAURI__` alone is not proof: Tauri may inject it into any page it
 * shows (the web self-test window shows `lares serve`), where its commands are denied anyway.
 */
export function isDesktopOrigin(location: { readonly protocol: string; readonly host: string }): boolean {
  return location.protocol === "tauri:" || (location.protocol === "http:" && location.host === "tauri.localhost");
}
