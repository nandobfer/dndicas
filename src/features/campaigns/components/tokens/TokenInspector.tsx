import { useEffect, useMemo, useState } from "react"
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Copy, Eye, Image as ImageIcon, Layers, Scaling, Tag, Trash2, Wrench } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Field } from "@/components/ui/opex/field"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { references, layers, type View, type Command } from "../../tokens/schema"
import { changes, draftErrors, savedLight, savedSight, type Patch } from "../../tokens/inspector-draft"
import { leaders, membersOf } from "../../tokens/groups"
import { LightSettings, SightSettings, useLightOutline, type PreviewOptions } from "../vision/TokenLightSettings"
import { ImageSourcePicker } from "../media/ImageSourcePicker"
import { SwitchRow, TokenFields, UnitField, WindowSection } from "../window"
import { TokenFramingEditor } from "./TokenFramingEditor"
import { titles } from "./TokenLayers"

const orders = [
    { direction: "front", label: "Trazer à frente", Icon: ArrowUpToLine },
    { direction: "up", label: "Avançar", Icon: ArrowUp },
    { direction: "down", label: "Recuar", Icon: ArrowDown },
    { direction: "back", label: "Enviar ao fundo", Icon: ArrowDownToLine },
] as const
const mixedHint = "Valores diferentes na seleção."

type Props = {
    items: View[]
    /** Todos os tokens da projeção, para mostrar com quem os escolhidos estão agrupados. */
    scene?: View[]
    campaign?: import("../../types").Campaign
    unit?: "m" | "ft"
    responsible?: string
    preview?: PreviewOptions
    owner: boolean
    commit: (cmd: Command) => void
    remove: () => void
    /** Há alterações não aplicadas nos campos. */
    onDirty?: (dirty: boolean) => void
    /** Há um enquadramento ainda não salvo. */
    onFraming?: (dirty: boolean) => void
}

export function TokenInspector(props: Props) {
    return (
        <TokenFields.Provider value>
            <Inspector {...props} />
        </TokenFields.Provider>
    )
}
function Inspector(props: Props) {
    const t = props.items[0]
    if (props.owner) return <OwnerInspector {...props} />
    return props.items.length === 1 && t.canFrame ? (
        <WindowSection title="Imagem" Icon={ImageIcon}>
            <Framing item={t} commit={props.commit} onDirty={props.onFraming} />
        </WindowSection>
    ) : null
}

function Framing({ item, commit, disabled, onDirty }: { item: View; commit: Props["commit"]; disabled?: boolean; onDirty?: Props["onFraming"] }) {
    if (!item.image)
        return <p className="text-xs text-muted-foreground">Adicione um retrato na preparação para ajustar o enquadramento.</p>
    return (
        <TokenFramingEditor
            item={item}
            disabled={disabled}
            onDirty={onDirty}
            save={(framing) => commit({ action: "frame", target: references([item])[0], framing })}
        />
    )
}

function OwnerInspector({ campaign, unit = "m", responsible, preview, items, scene = items, commit, remove, onDirty, onFraming }: Props) {
    const t = items[0],
        targets = references(items),
        single = items.length === 1,
        pseudo = items.some((i) => i.kind === "pseudo"),
        npc = t.kind === "npc",
        creature = npc || t.kind === "character",
        groups = leaders(items).flatMap((item) => (item.groupId ? [membersOf(scene, item)] : [])).filter((g) => g.length)
    // Um só rascunho para a janela inteira: "Aplicar" envia tudo num comando, que o desfazer recupera de uma vez.
    const [draft, update] = useState<Patch>({})
    const set = (patch: Patch) => update((old) => ({ ...old, ...patch }))
    const patch = changes(draft, items, unit),
        dirty = !!Object.keys(patch).length,
        errors = draftErrors(patch, items),
        invalid = !!Object.keys(errors).length
    useEffect(() => {
        onDirty?.(dirty)
        return () => onDirty?.(false)
    }, [dirty, onDirty])
    const initial = useMemo(() => ({ light: savedLight(t, unit), sight: savedSight(t) }), [t, unit])
    const light = draft.light ?? initial.light,
        sight = draft.sight ?? initial.sight,
        size = draft.size ?? t.size,
        // Com a rotação ainda inválida no campo, o contorno segue a salva.
        rotation = errors.rotation ? t.rotation : (draft.rotation ?? t.rotation)
    useLightOutline(t, rotation, single ? light : undefined, single && creature ? sight : undefined, preview)

    /** Valor de um interruptor na seleção; com valores diferentes, fica desligado e avisa. */
    function flag(key: "hidden" | "locked" | "flipX") {
        const mixed = draft[key] === undefined && items.some((i) => i[key] !== t[key])
        return { value: draft[key] ?? (!mixed && t[key]), hint: mixed ? mixedHint : undefined, set: (v: boolean) => set({ [key]: v }) }
    }
    const mixedLayer = !draft.layer && items.some((i) => i.layer !== t.layer)
    const waiting = dirty && (
        <p className="text-xs text-amber-600 dark:text-amber-300">Aplique ou descarte as alterações para usar as ações imediatas.</p>
    )

    return (
        <div className="space-y-3">
            {groups.map((members) => (
                <p key={members[0].groupId} className="max-h-24 overflow-y-auto text-xs text-muted-foreground">
                    Agrupados, movem-se juntos: {members.map((m) => m.name).join(", ")}
                </p>
            ))}
            {single && (
                <WindowSection title="Geral" Icon={Tag}>
                    <Field id="token-name" label="Nome" error={errors.name}>
                        <Input
                            id="token-name"
                            value={draft.name ?? t.name}
                            maxLength={120}
                            aria-invalid={!!errors.name}
                            onChange={(e) => set({ name: e.target.value })}
                        />
                    </Field>
                </WindowSection>
            )}
            <WindowSection title="Imagem" Icon={ImageIcon}>
                {single && campaign && t.kind === "image" && (
                    <fieldset disabled={dirty} className={dirty ? "opacity-50" : undefined}>
                        <ImageSourcePicker
                            campaign={campaign}
                            label="Trocar imagem"
                            to={{
                                kind: "token",
                                description: t.name,
                                current: t.image,
                                replacement: t,
                                token: (assetId, _, __, framing) => commit({ action: "replaceImage", target: targets[0], assetId, framing }),
                            }}
                        />
                    </fieldset>
                )}
                {single && creature && (
                    <p className="text-xs text-muted-foreground">Altere o retrato na ficha para atualizar todas as representações.</p>
                )}
                {single && t.kind === "image" && (
                    <SwitchRow label="Recorte circular" value={draft.circle ?? t.circle} set={(circle) => set({ circle })} />
                )}
                <SwitchRow label="Espelhar" {...flag("flipX")} />
                {single && (
                    <div className="grid grid-cols-2 gap-3">
                        <UnitField label="Anel" unit="px" value={draft.ring ?? t.ring} error={errors.ring} set={(ring) => set({ ring })} />
                    </div>
                )}
                {single && t.canFrame && (
                    <>
                        {t.image && waiting}
                        <Framing item={t} commit={commit} disabled={dirty} onDirty={onFraming} />
                    </>
                )}
            </WindowSection>
            {single && (
                <WindowSection title="Tamanho, rotação e elevação" Icon={Scaling}>
                    <div className="grid grid-cols-2 gap-3">
                        <UnitField
                            label="Largura"
                            unit="casas"
                            value={size.width}
                            error={errors["size.width"]}
                            set={(width) => set({ size: { ...size, width } })}
                        />
                        <UnitField
                            label="Altura"
                            unit="casas"
                            value={size.height}
                            error={errors["size.height"]}
                            set={(height) => set({ size: { ...size, height } })}
                        />
                        <UnitField
                            label="Rotação"
                            unit="graus"
                            value={draft.rotation ?? t.rotation}
                            error={errors.rotation}
                            set={(rotation) => set({ rotation })}
                        />
                        <UnitField
                            label="Elevação"
                            unit={unit === "ft" ? "pés" : "m"}
                            value={draft.elevation ?? t.elevation ?? 0}
                            error={errors.elevation}
                            set={(elevation) => set({ elevation })}
                        />
                    </div>
                </WindowSection>
            )}
            {(single || !pseudo) && (
                <WindowSection title={pseudo ? "Ordem" : single ? "Camada e ordem" : "Camada"} Icon={Layers}>
                    {!pseudo && (
                        <>
                            <OptionTabs
                                aria-label="Camada"
                                size="xs"
                                className="flex-wrap"
                                options={layers.map((value) => ({ value, label: titles[value] }))}
                                value={mixedLayer ? ("" as View["layer"]) : (draft.layer ?? t.layer)}
                                onChange={(layer) => set({ layer })}
                            />
                            {mixedLayer && <p className="text-xs text-muted-foreground">{mixedHint}</p>}
                        </>
                    )}
                    {single && (
                        <>
                            <div role="group" aria-label="Ordem na camada" className="grid grid-cols-2 gap-1">
                                {orders.map(({ direction, label, Icon }) => (
                                    <Button
                                        type="button"
                                        key={direction}
                                        variant="secondary"
                                        size="sm"
                                        disabled={dirty}
                                        onClick={() => commit({ action: "order", target: targets[0], direction })}
                                    >
                                        <Icon aria-hidden />
                                        {label}
                                    </Button>
                                ))}
                            </div>
                            {waiting}
                        </>
                    )}
                </WindowSection>
            )}
            <WindowSection title={pseudo ? "Trava" : "Visibilidade e trava"} Icon={Eye}>
                {!pseudo && <SwitchRow label="Oculto dos jogadores" {...flag("hidden")} />}
                <SwitchRow label="Bloqueado" {...flag("locked")} />
            </WindowSection>
            {single && (
                <LightSettings value={light} saved={initial.light} set={(light) => set({ light })} unit={unit} errors={errors} />
            )}
            {single && creature && (
                <SightSettings
                    value={sight}
                    saved={initial.sight}
                    set={(sight) => set({ sight })}
                    unit={unit}
                    errors={errors}
                    npc={npc}
                    member={t.responsible}
                    responsible={responsible}
                />
            )}
            <WindowSection title="Ações" Icon={Wrench}>
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={dirty}
                        onClick={() => commit({ action: "duplicate", targets })}
                    >
                        <Copy aria-hidden />
                        Duplicar
                    </Button>
                    <Button type="button" variant="destructive" size="sm" onClick={remove}>
                        <Trash2 aria-hidden />
                        Remover
                    </Button>
                </div>
                {waiting}
            </WindowSection>
            <div className="sticky -bottom-2 z-10 -mx-2 -mb-2 flex items-center justify-end gap-2 border-t border-white/10 bg-popover/95 p-2 backdrop-blur-xl">
                <span role="status" className="mr-auto text-xs text-muted-foreground">
                    {invalid ? "Corrija os campos destacados." : dirty ? "Alterações não aplicadas." : ""}
                </span>
                <Button type="button" variant="ghost" size="sm" disabled={!dirty} onClick={() => update({})}>
                    Descartar
                </Button>
                <Button type="button" size="sm" disabled={!dirty || invalid} onClick={() => commit({ action: "edit", targets, patch })}>
                    Aplicar
                </Button>
            </div>
        </div>
    )
}
