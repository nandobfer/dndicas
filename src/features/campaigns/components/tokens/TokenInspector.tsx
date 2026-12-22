import { useState } from "react"
import { TokenLightSettings } from "../vision/TokenLightSettings"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { references, layers, type View, type Command } from "../../tokens/schema"
import { leaders, membersOf } from "../../tokens/groups"
import { titles } from "./TokenLayers"
import { TokenFramingEditor } from "./TokenFramingEditor"
import { ImageSourcePicker } from "../media/ImageSourcePicker"
export function TokenInspector({
    campaign,
    unit = "m",
    responsible,
    preview,
    items,
    scene = items,
    owner,
    commit,
    remove,
}: {
    items: View[]
    /** Todos os tokens da projeção, para mostrar com quem os escolhidos estão agrupados. */
    scene?: View[]
    campaign?: import("../../types").Campaign
    unit?: "m" | "ft"
    responsible?: string
    preview?: import("../vision/TokenLightSettings").PreviewOptions
    owner: boolean
    commit: (cmd: Command) => void
    remove: () => void
}) {
    const t = items[0],
        targets = references(items),
        target = targets[0],
        single = items.length === 1,
        groups = leaders(items).flatMap((item) => (item.groupId ? [membersOf(scene, item)] : [])).filter((g) => g.length)
    const [name, rename] = useState(t.name),
        [size, resize] = useState(t.size),
        [rotation, rotate] = useState(t.rotation),
        [ring, setRing] = useState(t.ring)
    const edit = (patch: Extract<Command, { action: "edit" }>["patch"]) => commit({ action: "edit", targets, patch })
    return (
        <div className="space-y-3">
            {owner && (
                <>
                    {groups.map((members) => (
                        <p key={members[0].groupId} className="max-h-24 overflow-y-auto">
                            Agrupados, movem-se juntos: {members.map((m) => m.name).join(", ")}
                        </p>
                    ))}
                    {single && (
                        <>
                            <label>
                                Nome
                                <Input value={name} maxLength={120} onChange={(e) => rename(e.target.value)} />
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                                {(["width", "height"] as const).map((k) => (
                                    <label key={k}>
                                        {k === "width" ? "Largura" : "Altura"} (casas)
                                        <Input
                                            type="number"
                                            min={0.1}
                                            max={100}
                                            step={0.1}
                                            value={size[k]}
                                            onChange={(e) => resize({ ...size, [k]: +e.target.value })}
                                        />
                                    </label>
                                ))}
                                <label>
                                    Rotação °<Input type="number" value={rotation} onChange={(e) => rotate(+e.target.value)} />
                                </label>
                                <label>
                                    Anel (px)
                                    <Input type="number" min={0} max={12} value={ring} onChange={(e) => setRing(+e.target.value)} />
                                </label>
                            </div>
                            <Button disabled={!name.trim()} onClick={() => edit({ size, rotation, ring, name })}>
                                Aplicar propriedades
                            </Button>
                            <TokenLightSettings item={t} unit={unit} responsible={responsible} save={edit} preview={preview} />
                            {campaign && t.kind === "image" && (
                                <ImageSourcePicker
                                    campaign={campaign}
                                    label="Trocar imagem"
                                    to={{
                                        kind: "token",
                                        description: t.name,
                                        current: t.image,
                                        replacement: t,
                                        token: (assetId, _, __, framing) => commit({ action: "replaceImage", target, assetId, framing }),
                                    }}
                                />
                            )}
                            {(t.kind === "character" || t.kind === "npc") && (
                                <p>Altere o retrato na ficha para atualizar todas as representações.</p>
                            )}
                        </>
                    )}
                    <div className="flex flex-wrap gap-1">
                        {!items.some((i) => i.kind === "pseudo") &&
                            layers.map((l) => (
                                <Button size="sm" key={l} variant={l === t.layer ? "default" : "secondary"} onClick={() => edit({ layer: l })}>
                                    {titles[l]}
                                </Button>
                            ))}
                    </div>
                    <div className="flex flex-wrap gap-1">
                        {single &&
                            (["front", "up", "down", "back"] as const).map((direction, i) => (
                                <Button
                                    key={direction}
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => commit({ action: "order", target, direction })}
                                >
                                    {["Trazer à frente", "Avançar", "Recuar", "Enviar ao fundo"][i]}
                                </Button>
                            ))}
                        {single && t.kind === "image" && (
                            <Button size="sm" onClick={() => edit({ circle: !t.circle })}>
                                {t.circle ? "Formato original" : "Recorte circular"}
                            </Button>
                        )}
                        <Button size="sm" onClick={() => edit({ flipX: !t.flipX })}>
                            Espelhar
                        </Button>
                        {!items.some((i) => i.kind === "pseudo") && (
                            <Button size="sm" onClick={() => edit({ hidden: !t.hidden })}>
                                {t.hidden ? "Mostrar" : "Ocultar"}
                            </Button>
                        )}
                        <Button size="sm" onClick={() => edit({ locked: !t.locked })}>
                            {t.locked ? "Desbloquear" : "Bloquear"}
                        </Button>
                        <Button size="sm" onClick={() => commit({ action: "duplicate", targets })}>
                            Duplicar
                        </Button>
                        <Button variant="destructive" size="sm" onClick={remove}>
                            Remover
                        </Button>
                    </div>
                </>
            )}
            {single &&
                t.canFrame &&
                (t.image ? (
                    <TokenFramingEditor item={t} save={(framing) => commit({ action: "frame", target, framing })} />
                ) : (
                    <p>Adicione um retrato na preparação para ajustar o enquadramento.</p>
                ))}
        </div>
    )
}
