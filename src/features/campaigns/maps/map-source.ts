import type { Frame } from "./renderer"

/** Mapa aberto por `progressive-loader.ts`. Quem desenha o terreno não precisa saber em que etapa ele está. */
export interface ProgressiveSource {
    /** Melhor imagem inteira disponível: a prévia ou o original. */
    readonly image: HTMLImageElement | undefined
    /** O original já chegou: o que for copiado daqui não precisa ser refeito. */
    readonly detailed: boolean
    /** Desenha o que a câmera mostra, com o contexto em coordenadas do mapa. */
    paint(ctx: CanvasRenderingContext2D, frame: Frame): void
}
/** O que é desenhado como mapa: imagem estática, vídeo ou fonte progressiva. Sempre o andar inteiro; a luz é aplicada por cima. */
export type MapSource = HTMLImageElement | HTMLVideoElement | ProgressiveSource

export const isProgressive = (source: MapSource): source is ProgressiveSource => "paint" in source
export const isDetailed = (source: MapSource) => !isProgressive(source) || source.detailed

export function drawMap(ctx: CanvasRenderingContext2D, source: MapSource, frame: Frame) {
    if (isProgressive(source)) source.paint(ctx, frame)
    else ctx.drawImage(source, 0, 0, frame.map.width, frame.map.height)
}
