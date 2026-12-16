import { addToCart, removeFromCart } from "#lib/mall/service.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

const MALL = { write: true, limitName: "mall", limit: { maxRequests: 120, windowMs: 10 * 60 * 1000 } };

/** PUT /api/mall/cart/:key → {cart} (idempotent; ≤ 8 cards, 409 cart_full; admins exempt). */
export const PUT = storyRoute(async (request, { user, params }) => privateJson(await addToCart(user, params.key)), MALL);

/** DELETE /api/mall/cart/:key → {cart} (idempotent). */
export const DELETE = storyRoute(async (request, { user, params }) => privateJson(await removeFromCart(user.id, params.key)), MALL);
