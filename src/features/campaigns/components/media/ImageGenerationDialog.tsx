import { useEffect, useId, useRef, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Checkbox } from "@/core/ui/checkbox"
import { useCampaignImageGeneration } from "../../hooks/useCampaignImageGeneration"
import { useMedia } from "../../hooks/useCampaignMedia"
import type { Campaign } from "../../types"
import type { Availability, ImageRequest } from "../../media/schema"
import type { Destination } from "./ImageSourcePicker"
export const stages: Record<string, string> = {
    queued: "Na fila",
    running: "Gerando…",
    saving: "Salvando…",
    done: "Concluída",
    failed: "Falhou. Revise as referências e tente novamente.",
}
export function ImageGenerationDialog({
    campaign,
    to,
    refs,
    change,
    done,
}: {
    campaign: Campaign
    to: Destination
    refs: string[]
    change: (refs: string[]) => void
    done: (key: string) => void
}) {
    const currentId = useId()
    const availability = useMedia<Availability>(campaign, "/generator"),
        config = availability.data
    const { job, id, attempt, submit, pending } = useCampaignImageGeneration(campaign, to)
    const [description, describe] = useState(attempt?.input.description ?? to.description),
        [ratio, aspect] = useState<ImageRequest["ratio"]>(attempt?.input.ratio ?? "1:1"),
        seen = useRef("")
    const ratios = config?.ratios ?? ["1:1"]
    useEffect(() => {
        if (job.data?.assetId && seen.current !== job.data.assetId) {
            seen.current = job.data.assetId
            done(job.data.assetId)
        }
    }, [job.data, done])
    async function generate() {
        if (pending) return
        await submit({ kind: to.kind, target: to.target, description, ratio, references: refs })
        availability.reload()
    }
    if (!config?.available)
        return (
            <p role="status">
                {availability.error || config
                    ? "Gerador indisponível. Envie uma imagem ou escolha na biblioteca."
                    : "Verificando disponibilidade…"}
            </p>
        )
    return (
        <div className="space-y-2 rounded-xl border border-primary/30 p-3">
            <strong>Gerar com IA · {to.kind === "token" ? "Token avulso" : to.kind === "npcs" ? "NPC" : "Personagem"}</strong>
            <label className="block">
                Descrição
                <textarea
                    className="block w-full rounded-lg border bg-black/10 p-2"
                    maxLength={4000}
                    value={description}
                    onChange={(e) => describe(e.target.value)}
                />
            </label>
            {to.kind === "token" ? (
                <GlassSelector
                    className="max-w-full flex-wrap"
                    value={ratio}
                    allowDeselect={false}
                    options={ratios.map((value) => ({
                        value,
                        label: value,
                        activeColor: "bg-primary",
                    }))}
                    onChange={(v) => {
                        if (v && !Array.isArray(v)) aspect(v)
                    }}
                />
            ) : (
                <p>Retrato quadrado · 1:1</p>
            )}
            {config.references ? (
                <>
                    <p>Referências: {refs.length}/6 · selecione na galeria ou envie uma imagem de até 5 MiB.</p>
                    {to.kind !== "token" && to.target && to.current && (
                        <div className="flex items-center gap-2">
                            <Checkbox
                                id={currentId}
                                checked={refs.includes("current")}
                                disabled={refs.length >= 6 && !refs.includes("current")}
                                onCheckedChange={(v) => change(v ? [...refs, "current"] : refs.filter((k) => k !== "current"))}
                            />{" "}
                            <label htmlFor={currentId}>Retrato atual</label>
                        </div>
                    )}
                </>
            ) : (
                <p>O modelo aceita somente descrição.</p>
            )}
            {!!refs.length && (
                <Button variant="ghost" onClick={() => change([])}>
                    Remover referências
                </Button>
            )}
            <p>
                {config.remaining
                    ? `${config.remaining} disponíveis · cada tentativa usa uma imagem`
                    : `Cota esgotada${config.next ? " até " + new Date(config.next).toLocaleString("pt-BR") : ""}`}
            </p>
            {!ratios.includes(ratio) && <p role="alert">O modelo mudou. Selecione uma proporção disponível.</p>}
            {job.error && <Button onClick={() => job.reload()}>Consultar progresso novamente</Button>}
            <Button
                disabled={
                    pending || !ratios.includes(ratio) || !description.trim() || !config.remaining || (!!refs.length && !config.references)
                }
                onClick={generate}
            >
                {id ? "Gerar novamente" : "Gerar imagem"}
            </Button>
            <p role="status">
                {attempt?.busy ? "Preparando…" : attempt?.error || (job.error ? "Consulte a tentativa em Gerações." : stages[job.data?.status ?? ""])}
            </p>
        </div>
    )
}
