import { useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import type { Campaign } from "../../types"
import type { Draft, Setup, Stage } from "../../battlemaps/schema"
import { useCampaignBattlemaps, type Workspace } from "../../hooks/useCampaignBattlemaps"
import { PreparationWindow } from "../table/PreparationWindow"
import { BattlemapReview } from "./BattlemapReview"
import { reconcile } from "../../battlemaps/reconciliation"
import { Checkbox } from "@/core/ui/checkbox"

const stages = { plan: "Gerar planta", image: "Gerar imagem", detect: "Detectar paredes e portas", review: "Conferir arte" }
function Generate({ w, stage }: { w: Workspace; stage: Stage }) {
    const q = w.capacity?.[stage === "plan" || stage === "image" ? stage : "vision"]
    return (
        <div className="flex flex-wrap items-center gap-2">
            <Button
                disabled={!q?.available || !q.remaining || w.busy}
                onClick={() => {
                    if (
                        window.confirm(
                            `${stages[stage]}? Consome 1 ${stage === "image" ? "imagem" : "análise"} e pode gerar cobrança no provedor.`,
                        )
                    )
                        w.run(stage)
                }}
            >
                {stages[stage]}
            </Button>
            <small>
                {!q
                    ? "Consultando disponibilidade…"
                    : !q.available
                      ? "Indisponível. Confira modelos e referências em Integrações › Provedores de IA."
                      : `${q.remaining} restante(s) em 24 h${q.next ? " · libera em " + new Date(q.next).toLocaleString("pt-BR") : ""}`}
            </small>
        </div>
    )
}
function Apply({ w, d }: { w: Workspace; d: Draft }) {
    const scene = w.scenes.find((s) => s.id === w.target),
        g = d.current.graph,
        old = w.view?.graph
    const [overwrite, choose] = useState("")
    const replace = !!scene && (scene.mapVersionId !== d.versionId || overwrite === scene.id)
    const summary = old && reconcile(old, g, replace)
    const changed = scene && scene.id === d.scene && w.view && (scene.revision !== d.sceneRevision || w.view.stamp !== d.stamp)
    return (
        <details className="rounded-xl border p-3">
            <summary className="cursor-pointer font-semibold">Aplicar à cena</summary>
            <div className="my-3 flex flex-wrap gap-2">
                <Button variant={!w.target ? "default" : "ghost"} onClick={() => w.pick("")}>
                    Nova cena
                </Button>
                {w.scenes.map((s) => (
                    <Button key={s.id} variant={s === scene ? "default" : "ghost"} onClick={() => w.pick(s.id)}>
                        {s.name}
                    </Button>
                ))}
            </div>
            <p>
                {g.walls.length} paredes · {g.doors.length} portas ({g.doors.filter((o) => o.secret).length} secretas,{" "}
                {g.doors.filter((o) => o.locked).length} trancadas). {d.current.lights.length} sugestões de luz privadas.
            </p>
            {scene && summary && (
                <p>
                    Paredes: {summary.added} adicionadas, {summary.preserved} mantidas, {summary.removed} removidas · {summary.conflicts}{" "}
                    conflitos.
                </p>
            )}
            {scene && scene.mapVersionId === d.versionId && !!old?.walls.length && (
                <label className="flex gap-2">
                    <Checkbox checked={replace} onCheckedChange={(b) => choose(b ? scene.id : "")} />
                    Substituir a geometria existente
                </label>
            )}
            {replace && (
                <p className="text-amber-300">
                    Substituir {old?.walls.length} paredes e {old?.doors.length} portas da preparação.{" "}
                    {scene.mapVersionId !== d.versionId ? "O mapa e a escala também serão substituídos." : ""}
                </p>
            )}
            {changed && scene && old && (
                <div role="alert">
                    A cena mudou para a revisão {scene.revision}. Confira {old.walls.length} paredes e {old.doors.length} portas atuais
                    antes de aplicar.
                    <Button
                        disabled={w.busy}
                        onClick={() => {
                            if (
                                window.confirm(
                                    `Usar a revisão ${scene.revision} de ${scene.name} como base? Seus ajustes serão mantidos e a cena permanecerá intacta.`,
                                )
                            )
                                w.run("refresh-base", {
                                    name: scene.name,
                                    sceneId: scene.id,
                                    revision: scene.revision,
                                    stamp: w.view?.stamp,
                                    replace: false,
                                })
                        }}
                    >
                        Atualizar base da cena
                    </Button>
                </div>
            )}
            <Button
                disabled={w.busy || !!changed || !!summary?.conflicts || (!!w.target && (!scene || !w.view))}
                onClick={() => {
                    if (
                        window.confirm(
                            `${replace ? "Substituir a preparação de" : "Aplicar em"} ${scene?.name ?? "nova cena"}? A publicação atual será mantida.`,
                        )
                    )
                        w.run("apply", {
                            name: d.settings.name,
                            sceneId: scene?.id,
                            revision: scene?.revision,
                            stamp: scene ? w.view?.stamp : undefined,
                            replace,
                        })
                }}
            >
                Confirmar aplicação privada
            </Button>
            {d.scene && <p>Preparação vinculada à revisão {d.sceneRevision}. Publique pela biblioteca de cenas.</p>}
        </details>
    )
}
const initial: Setup = { name: "", description: "", columns: 40, rows: 30, unit: "m", distance: 1.5, style: "" }
export default function BattlemapWindow({
    campaign,
    source,
    close,
}: {
    campaign: Campaign
    source?: { mapId: string; versionId: string; sceneId?: string }
    close: () => void
}) {
    const w = useCampaignBattlemaps(campaign),
        [settings, update] = useState(initial),
        [step, navigate] = useState(""),
        [dirty, mark] = useState(false),
        [base, pin] = useState<Draft>(),
        [remote, compareRemote] = useState(false)
    const d = base ?? w.draft,
        c = d?.current,
        tab = step || (c?.asset ? "review" : c?.plan ? "plan" : "description"),
        same = JSON.stringify(c) === JSON.stringify(d?.accepted)
    const leave = () => {
        if (!dirty || window.confirm("Descartar ajustes locais ainda não guardados?")) close()
    }
    if (w.forbidden)
        return (
            <PreparationWindow title="Acesso encerrado" close={close}>
                Acesso à preparação indisponível.
            </PreparationWindow>
        )
    const saved = base && w.draft && base.revision !== w.draft.revision && w.draft.id === base.id
    return (
        <PreparationWindow wide title="Battlemaps · Preparação privada" close={leave}>
            <div className="flex h-full flex-col gap-3 overflow-auto p-2 text-sm">
                {w.error && (
                    <p role="alert" className="text-amber-300">
                        {w.error}
                    </p>
                )}
                {w.busy && <p role="status">{d?.job ? "Processando… Você pode fechar e retomar a geração." : "Salvando…"}</p>}
                {saved && (
                    <div className="space-x-2">
                        <Button variant="ghost" onClick={() => compareRemote(!remote)}>
                            {remote ? "Voltar aos ajustes locais" : "Comparar revisão do servidor"}
                        </Button>
                        <Button
                            onClick={() => {
                                if (!window.confirm("Descartar os ajustes desta aba e carregar a revisão do servidor?")) return
                                compareRemote(false)
                                pin(undefined)
                                mark(false)
                            }}
                        >
                            Carregar revisão {w.draft?.revision} do servidor e sair da cópia local
                        </Button>
                    </div>
                )}
                {!d && w.id ? (
                    <p>Carregando…</p>
                ) : !d ? (
                    <div className="mx-auto w-full max-w-3xl space-y-4">
                        {source ? (
                            <>
                                <p>Confira se há segredos desenhados na imagem original antes de publicar.</p>
                                <Button disabled={w.busy} onClick={() => w.run("create", source)}>
                                    Preparar detecção {source.sceneId ? "com as paredes da cena" : "nesta versão"}
                                </Button>
                            </>
                        ) : (
                            <>
                                <h2 className="text-lg font-semibold">1. Descrição</h2>
                                <label>
                                    Nome
                                    <Input
                                        maxLength={120}
                                        value={settings.name}
                                        onChange={(e) => update({ ...settings, name: e.target.value })}
                                    />
                                </label>
                                <label>
                                    Descrição
                                    <textarea
                                        className="block min-h-28 w-full rounded-xl border bg-transparent p-3"
                                        maxLength={4000}
                                        placeholder="Descreva as salas, passagens, portas e entradas…"
                                        value={settings.description}
                                        onChange={(e) => update({ ...settings, description: e.target.value })}
                                    />
                                </label>
                                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                    {(["columns", "rows", "distance"] as const).map((k, i) => (
                                        <label key={k}>
                                            {["Colunas", "Linhas", "Distância por célula"][i]}
                                            <Input
                                                type="number"
                                                min={k === "distance" ? 0.01 : 2}
                                                step={k === "distance" ? 0.01 : 1}
                                                value={settings[k]}
                                                onChange={(e) => update({ ...settings, [k]: +e.target.value })}
                                            />
                                        </label>
                                    ))}
                                    <OptionTabs
                                        value={settings.unit}
                                        options={[
                                            { label: "Metros", value: "m" },
                                            { label: "Pés", value: "ft" },
                                        ]}
                                        onChange={(unit) => update({ ...settings, unit })}
                                    />
                                </div>
                                <label>
                                    Orientação artística
                                    <Input value={settings.style} onChange={(e) => update({ ...settings, style: e.target.value })} />
                                </label>
                                <label className="flex items-center gap-2">
                                    <Checkbox
                                        checked={!!settings.controlled}
                                        onCheckedChange={(b) => update({ ...settings, controlled: !!b })}
                                    />
                                    Reforçar paredes e vãos da planta sobre a arte gerada
                                </label>
                                <Button
                                    disabled={!settings.name.trim() || !settings.description.trim() || w.busy}
                                    onClick={() => w.run("create", settings)}
                                >
                                    Criar preparação
                                </Button>
                            </>
                        )}
                        <h3 className="font-semibold">Retomar geração ou revisar geometria</h3>
                        {w.list
                            .filter((row) => !source || source.versionId === row.versionId)
                            .map((row) => (
                                <Button key={row._id} className="mr-2" variant="ghost" onClick={() => w.open(row._id)}>
                                    {row.name} · {row.job ? "Processando" : row.saved ? "Salvo" : "Rascunho"}
                                </Button>
                            ))}
                    </div>
                ) : (
                    <>
                        <div className="flex flex-wrap items-center gap-3">
                            <strong>
                                {d.settings.name} · v{d.revision}
                            </strong>
                            {!d.upload && (
                                <OptionTabs
                                    value={tab}
                                    onChange={navigate}
                                    options={[
                                        { value: "description", label: "1. Descrição" },
                                        { value: "plan", label: "2. Planta" },
                                        { value: "art", label: "3. Arte" },
                                        { value: "review", label: "4. Revisão" },
                                    ]}
                                />
                            )}
                        </div>
                        {c?.stale && (
                            <p className="text-amber-300">
                                A imagem é anterior aos ajustes. Confira a sobreposição antes de aprovar ou repita a análise.
                            </p>
                        )}
                        {!dirty && (
                            <div className="flex flex-wrap items-center gap-2">
                                {!d.upload && (tab === "description" || tab === "plan") && <Generate w={w} stage="plan" />}
                                {d.upload && <Generate w={w} stage="detect" />}
                                {!d.upload && c?.plan && same && <Generate w={w} stage="image" />}
                                {c?.asset && <Generate w={w} stage="review" />}
                                {c && (c.plan || c.checked) && !same && (!c.asset || c.checked) && (
                                    <Button
                                        disabled={w.busy || c.issues.some((i) => !c.resolved.includes(i.key))}
                                        onClick={() => {
                                            if (
                                                window.confirm(
                                                    c.stale
                                                        ? "Confirmar que conferiu as alterações sobre a imagem anterior?"
                                                        : "Confirmar esta versão como aceita?",
                                                )
                                            )
                                                w.run("approve")
                                        }}
                                    >
                                        {c.asset ? "Aprovar revisão" : "Aprovar planta"}
                                    </Button>
                                )}
                                {same && !d.saved && d.lastSaved && (
                                    <Button
                                        disabled={w.busy}
                                        variant="ghost"
                                        onClick={() => {
                                            if (window.confirm("Restaurar o último mapa salvo?")) w.run("discard")
                                        }}
                                    >
                                        Restaurar mapa salvo
                                    </Button>
                                )}
                                {!same && d.accepted && (
                                    <Button
                                        variant="ghost"
                                        disabled={w.busy}
                                        onClick={() => {
                                            if (window.confirm("Restaurar a versão aceita?")) w.run("discard")
                                        }}
                                    >
                                        Descartar candidata
                                    </Button>
                                )}
                                {same && c?.asset && c.checked && !d.saved && (
                                    <Button
                                        disabled={w.busy}
                                        onClick={() => {
                                            if (window.confirm("Salvar na biblioteca de mapas?")) w.run("save")
                                        }}
                                    >
                                        Salvar mapa
                                    </Button>
                                )}
                            </div>
                        )}
                        {d.saved && !dirty && <Apply w={w} d={d} />}
                        {tab === "description" && (
                            <p>
                                {d.settings.description} · {d.settings.columns} × {d.settings.rows} · {d.settings.style}
                            </p>
                        )}
                        {saved && remote && w.draft && (
                            <div className="flex min-h-96 flex-1 flex-col">
                                <BattlemapReview
                                    key={"server" + w.draft.revision}
                                    d={w.draft}
                                    w={{ ...w, busy: true }}
                                    campaignId={campaign.id}
                                    reference={false}
                                    dirty={() => {}}
                                />
                            </div>
                        )}
                        {c && (c.plan || c.asset) ? (
                            <div className={saved && remote ? "hidden" : "flex min-h-96 flex-1 flex-col gap-2"}>
                                <BattlemapReview
                                    key={d.revision}
                                    campaignId={campaign.id}
                                    d={d}
                                    w={w}
                                    reference={tab === "plan"}
                                    dirty={(v) => {
                                        mark(v)
                                        pin(v ? d : undefined)
                                    }}
                                />
                            </div>
                        ) : (
                            <p>Gere a planta na etapa Descrição para revisar as paredes e solicitar a arte.</p>
                        )}
                    </>
                )}
            </div>
        </PreparationWindow>
    )
}
