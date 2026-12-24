// Apart from castApiHelpers, which signs with node's crypto: the browser checks its
// stored token too, and that import shipped a 360 KB crypto polyfill to every page.

/** Legacy tokens are exactly 5 characters long; current ones are 12. */
export const isLegacyToken = (token: string): boolean => token.length === 5;
