/**
 * One way to identify and label a cart line, used by every "Add to cart"
 * button (product card, gift box panel, product page, quiz, cart cross-sell).
 * The same product and size always lands on the same cart line.
 */
export const cartItemId = (handle: string, size: string) => `hb-${handle}-${size}`
export const cartItemTitle = (name: string, size: string) => `${name} (${size})`
