import { useCallback, useEffect, useState, type ComponentProps } from "react"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import { setZoom, type WindowTarget } from "@/features/desktop/windows/coordinator"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import { isPhone, useTableLayout } from "../../hooks/useTableLayout"
import { useCompactWindows } from "../../hooks/useTableShell"
import { SheetScale } from "../../table/sheet-scale"
import { SheetSignals } from "../../table/telemetry"
import { CampaignSheetEditor } from "../preparation/CampaignSheetEditor"
import { PreparationWindow } from "../table/PreparationWindow"
import { SheetScaleSurface } from "./SheetScaleSurface"
import { SheetZoomControls } from "./SheetZoomControls"

type Props = Omit<ComponentProps<typeof CampaignSheetEditor>, "frame"> & { hidden?: boolean; detach?: WindowTarget }

/** Ficha de personagem na mesa: o desenho desktop da página da ficha, em escala. Cada abertura começa ajustada à janela. */
export function CharacterSheetWindow({ hidden, detach, ...editor }: Props) {
    const { touch } = useTableLayout(),
        docked = useCompactWindows()
    const client = useTelemetry<TelemetryOperation>()
    const [scale] = useState(() => new SheetScale()),
        [signals] = useState(() => new SheetSignals(client))
    useEffect(() => signals.watch(), [signals])
    // No celular a ficha inteira abre pequena e a pinça é o uso normal: medir ali distorceria a proporção.
    // Decidido na abertura: o ajuste e o zoom contam juntos, ou nenhum dos dois.
    const [phone] = useState(isPhone)
    const onFit = useCallback(() => {
        if (!phone) signals.fitted()
    }, [signals, phone])
    useEffect(
        () =>
            scale.subscribe(() => {
                if (!phone && scale.current().manual) signals.zoomed()
            }),
        [scale, signals, phone],
    )
    const detachKey = detach?.key
    useEffect(() => {
        if (!detachKey) return
        return scale.subscribe(() => {
            const { manual, scale: zoom } = scale.current()
            setZoom(detachKey, manual ? zoom : null)
        })
    }, [scale, detachKey])
    return (
        <PreparationWindow
            editor
            detach={detach}
            onZoom={(zoom) => scale.zoomTo(zoom)}
            size="sheet" hidden={hidden} title={editor.card.name} close={editor.close} actions={<SheetZoomControls scale={scale} />}>
            <div data-sheet-view className="w-max min-w-full">
                <CampaignSheetEditor
                    {...editor}
                    frame={(sheet) => (
                        <SheetScaleSurface scale={scale} docked={docked} touch={touch} onFit={onFit}>
                            {sheet}
                        </SheetScaleSurface>
                    )}
                />
            </div>
        </PreparationWindow>
    )
}
