// Buscador de productos por imagen: huella CLIP calculada EN EL NAVEGADOR (gratis, sin API).
// El modelo (~45 MB cuantizado) se descarga una sola vez, solo al usar el buscador.
export const MODELO_CLIP = "Xenova/clip-vit-base-patch32";

type Progreso = (pct: number) => void;
type Motor = {
  procesar: (img: unknown) => Promise<unknown>;
  modelo: (inputs: unknown) => Promise<{ image_embeds: { data: Float32Array } }>;
  RawImage: { fromBlob: (b: Blob) => Promise<unknown> };
};
let cargando: Promise<Motor> | null = null;

export function cargarMotor(onProgreso?: Progreso): Promise<Motor> {
  if (!cargando) {
    cargando = (async () => {
      const t = await import("@huggingface/transformers");
      const archivos = new Map<string, { loaded: number; total: number }>();
      const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status === "progress" && p.file && p.total) {
          archivos.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
          let l = 0, tot = 0;
          archivos.forEach((v) => { l += v.loaded; tot += v.total; });
          onProgreso?.(Math.round((l / tot) * 100));
        }
      };
      const processor = await t.AutoProcessor.from_pretrained(MODELO_CLIP);
      const model = await t.CLIPVisionModelWithProjection.from_pretrained(MODELO_CLIP, {
        dtype: "q8",
        progress_callback,
      });
      return {
        procesar: (img: unknown) => processor(img as never),
        modelo: (inputs: unknown) => model(inputs as never) as never,
        RawImage: t.RawImage as never,
      } as Motor;
    })().catch((e) => {
      cargando = null;
      throw e;
    });
  }
  return cargando;
}

export async function huellaDeImagen(blob: Blob, onProgreso?: Progreso): Promise<number[]> {
  const m = await cargarMotor(onProgreso);
  const img = await m.RawImage.fromBlob(blob);
  const { image_embeds } = await m.modelo(await m.procesar(img));
  const v = Array.from(image_embeds.data);
  const norma = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => Math.round((x / norma) * 1e5) / 1e5);
}

// Ambas huellas ya vienen normalizadas → el producto punto es la similitud coseno.
export function similitud(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
