import { useRef, type RefObject } from "react"
import { Minus, Plus, Scan } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { PublishedMap } from "@/features/desktop/map-cache"
import type { Preview } from "../../scenes/schema"
import type { Camera } from "../../maps/geometry"
import { MapViewport, type Control } from "./MapViewport"

const noop = () => {}
export function SceneViewport({
    map,
    onControl,
    retained,
    dice,
    onReady,
    veiled,
    cover,
    extra,
    retain,
    published,
}: {
    map: Preview
    onControl?: (control: Control | null) => void
    retained?: RefObject<Camera | null>
    dice?: React.ReactNode
    veiled?: boolean
    /** Mesa de jogo: o mapa vai até as bordas, abre preenchendo a tela e fica sem a barra de zoom. */
    cover?: boolean
    /** Botões do mapa, abaixo do zoom. Não aparecem com `cover`. */
    extra?: React.ReactNode
    /** Ver `MapViewport`. */
    retain?: string
    published?: PublishedMap
    /** Resultado da leitura da imagem (falso quando a decodificação falha). Passe uma função estável. */
    onReady?: (loaded: boolean) => void
}) {
    const camera = useRef<Camera | null>(null),
        control = useRef<Control | null>(null),
        zoom = useRef<HTMLButtonElement | null>(null),
        coords = useRef<HTMLSpanElement | null>(null)
    return (
        <div className="relative flex h-full min-h-48 min-w-0 flex-1">
            <MapViewport
                key={map.image}
                dice={dice}
                veiled={veiled}
                cover={cover}
                retain={retain}
                published={published}
                map={map}
                grid={map.grid}
                tool="move"
                camera={retained ?? camera}
                control={control}
                zoom={zoom}
                coords={coords}
                ready={onReady ?? noop}
                change={noop}
                onControl={onControl}
            />
            {!cover && (
                <div className="absolute right-2 top-2 flex flex-col rounded-xl border border-white/15 bg-black/65 p-1 text-white shadow-xl backdrop-blur-md">
                    <Button size="sm" variant="ghost" aria-label="Aproximar" onClick={() => control.current?.zoom(1.25)}>
                        <Plus />
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="Restaurar zoom" ref={zoom} onClick={() => control.current?.zoom(0)}>
                        100%
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="Afastar" onClick={() => control.current?.zoom(0.8)}>
                        <Minus />
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="Ajustar à tela" onClick={() => control.current?.fit()}>
                        <Scan />
                    </Button>
                    {extra}
                </div>
            )}
        </div>
    )
}
