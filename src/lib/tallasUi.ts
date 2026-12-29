// Los productos Gamarra (dropshipping) se venden en cualquier talla sin tener stock en
// almacén: la API de tallas les devuelve este número como "disponible" para que no los
// frene ningún tope. La interfaz lo muestra como "sin límite".
export const SIN_LIMITE = 9999;

export function textoDisp(n: number): string {
  return n >= SIN_LIMITE / 2 ? "sin límite" : `${n} disp.`;
}
