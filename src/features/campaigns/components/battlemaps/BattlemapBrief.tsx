import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { DEFAULT_ENVIRONMENT, ENVIRONMENT_HINTS, ENVIRONMENT_LABELS, ENVIRONMENTS, type Environment } from "../../battlemaps/environment"
import type { Brief, Setup } from "../../battlemaps/schema"

const PLACEHOLDERS: Record<Environment, string> = {
    outdoor: "Descreva o terreno, os caminhos, os obstáculos e os objetos importantes…",
    indoor: "Descreva as salas, passagens, portas e entradas…",
    mixed: "Descreva o terreno e a construção em que se pode entrar…",
    underground: "Descreva as câmaras, passagens e entradas…",
}
export const briefOf = ({ description, style, environment = DEFAULT_ENVIRONMENT }: Setup): Brief => ({ description, style, environment })

/** Ambiente, descrição e estilo: o que o mestre pode mudar antes e depois de criar o rascunho (DND-154). */
export function BriefFields({ value, update, disabled = false }: { value: Brief; update: (change: Partial<Brief>) => void; disabled?: boolean }) {
    return (
        <>
            <div className="space-y-1 text-sm">
                <span id="battlemap-environment">Ambiente</span>
                <OptionTabs
                    aria-labelledby="battlemap-environment"
                    className="flex-wrap"
                    disabled={disabled}
                    value={value.environment}
                    options={ENVIRONMENTS.map((id) => ({ value: id, label: ENVIRONMENT_LABELS[id] }))}
                    onChange={(environment) => update({ environment })}
                />
                <p className="text-xs text-muted-foreground">{ENVIRONMENT_HINTS[value.environment]}</p>
            </div>
            <label className="block space-y-1 text-sm">
                Descrição
                <Textarea className="min-h-28" maxLength={4000} disabled={disabled} placeholder={PLACEHOLDERS[value.environment]} value={value.description} onChange={(e) => update({ description: e.target.value })} />
            </label>
            <label className="block space-y-1 text-sm">
                Orientação artística
                <Input maxLength={800} disabled={disabled} value={value.style} onChange={(e) => update({ style: e.target.value })} />
            </label>
        </>
    )
}

/** Etapa Solicitar de um rascunho que já existe: corrige o pedido sem recomeçar. */
export function BriefEditor({ settings, draft, change, save, busy }: { settings: Setup; draft?: Brief; change: (draft?: Brief) => void; save: (brief: Brief) => void; busy: boolean }) {
    const value = draft ?? briefOf(settings)
    return (
        <section className="space-y-3 rounded-xl border bg-muted/20 p-4" aria-labelledby="battlemap-brief">
            <h3 id="battlemap-brief" className="font-semibold">
                Solicitação
            </h3>
            <BriefFields value={value} disabled={busy} update={(next) => change({ ...value, ...next })} />
            <p className="text-xs text-muted-foreground">
                {settings.columns} × {settings.rows} células · {settings.distance} {settings.unit}/célula
            </p>
            {draft && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                    <p className="mr-auto text-xs text-muted-foreground">Vale para as próximas gerações. O mapa salvo e a cena não mudam.</p>
                    <Button variant="ghost" disabled={busy} onClick={() => change(undefined)}>
                        Desfazer mudanças
                    </Button>
                    <Button disabled={busy || !value.description.trim()} onClick={() => save(value)}>
                        Guardar pedido
                    </Button>
                </div>
            )}
        </section>
    )
}
