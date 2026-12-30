import type { EngineCore, Segment } from "@/features/vtt-engine/contracts"
import { classicCore } from "./classic"

/** Um conjunto de paredes preparado em cada núcleo que já respondeu por ele. */
export function coreFields<F extends { release(): void }>(prepare: (core: EngineCore, segments: Segment[]) => F) {
    let segments: Segment[] = []
    const fields = new Map<EngineCore, { field: F; segments: Segment[] }>()
    return {
        walls: (next: Segment[]) => void (segments = next),
        on(core: EngineCore) {
            let own = fields.get(core)
            // Paredes novas entram no lugar das anteriores, com os mesmos buffers de trabalho. Até lá, as anteriores ficam aqui para serem soltas.
            if (own?.segments !== segments) {
                // Depois de uma nova tentativa o núcleo é outro: o anterior não fica preso aqui.
                if (core !== classicCore)
                    for (const [old, { field }] of fields)
                        if (old !== classicCore && old !== core) {
                            fields.delete(old)
                            try {
                                field.release()
                            } catch {
                                // O núcleo anterior já parou.
                            }
                        }
                fields.set(core, (own = { field: prepare(core, segments), segments }))
            }
            return own.field
        },
        /** Solta paredes e recortes guardados no núcleo. */
        drop() {
            try {
                fields.forEach(({ field }) => field.release())
            } catch {
                // Um núcleo que falhou não impede apagar a luz nem trocar de mapa.
            }
            fields.clear()
        },
    }
}
