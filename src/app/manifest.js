/**
 * Web app manifest, served at /manifest.webmanifest. It gives the app its name and icon when someone adds it to a
 * phone's home screen (Android and desktop install use this; iOS uses apple-icon.png plus metadata.appleWebApp).
 * Icons are generated from assets/brand/logo-mark.svg by scripts/make-icons.mjs.
 */
export default function manifest() {
  return {
    name: "CareerPlans",
    short_name: "CareerPlans",
    description: "Fresh matching job openings from the companies you watch, every morning.",
    id: "/",
    start_url: "/today",
    scope: "/",
    display: "standalone",
    background_color: "#FAF9F6",
    theme_color: "#FAF9F6",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
