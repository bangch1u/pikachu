/**
 * Returns local 320x400 HD-sharpened (EPX Scale4x + UnsharpMask) original Kawai 2003 tile.
 * Preserves 100% exact original colors & shapes with smooth, razor-sharp outlines.
 */
export function getPokemonSpriteUrl(tileId: number): string {
  const safeId = (((tileId - 1) % 36) + 36) % 36 + 1;
  return `/pokemon/${safeId}.png?v=hd`;
}
