import { useState, useSyncExternalStore, type ReactNode } from "react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { Button } from "@/components/ui/opex/button"
import { isDesktop } from "@/features/desktop/runtime"
import type { Stats } from "@/features/vtt-engine/diagnostics"
import { APP_VERSION } from "@/lib/config/version"
import { stageLabels, type Platform } from "../../engine/diagnostic-catalog"
import { platformOf } from "../../engine/diagnostic-transport"
import type { Activity, StageEngine } from "../../engine/frame-context"
import type { FrameMemoryReport, MemorySource } from "../../engine/frame-memory"
import { compareStages, ENOUGH, heaviest, type FramesReport, type GroupReport } from "../../engine/frame-samples"
import type { TableEngine } from "../../engine/measurement"
import { qualityLabels } from "../../table/quality"
import type { SceneSize } from "../../engine/memory-telemetry"
import { DiagnosticsCollection } from "./DiagnosticsCollection"

const activityLabels: Record<Activity, string> = {
    opening: "Abertura ou troca de cena",
    camera: "Câmera",
    zoom: "Zoom",
    tokens: "Arraste de tokens",
    exploration: "Exploração",
    light: "Iluminação e visão",
    drawing: "Desenho e medição",
    simultaneous: "Atividade simultânea",
    other: "Outros trabalhos",
}
const sizeLabels: Record<SceneSize, string> = { small: "complexidade baixa", medium: "complexidade média", large: "complexidade alta" }
const engineLabels: Record<StageEngine, string> = { classic: "Clássico", rust: "Rust", mixed: "Misto", recovery: "Recuperação pelo Clássico", none: "" }
const sourceLabels: Record<MemorySource, string> = {
    heap: "JavaScript",
    wasm: "Motor Rust (WASM)",
    managed: "Imagens e regiões da mesa",
    graphics: "Recursos gráficos (estimativa)",
    app: "Processo do aplicativo",
    webview: "WebView2 do aplicativo",
}

const number = (value: number, digits: number) => value.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const count = (value: number) => value.toLocaleString("pt-BR")
const ms = (value: number) => `${number(value, value < 1 ? 3 : 1)} ms`
const three = (stats: Stats | null) => (stats ? `${ms(stats.median)} · ${ms(stats.p95)} · ${ms(stats.worst)}` : "—")
const share = (value: number | null) => (value === null ? "—" : `${number(value * 100, 1)}%`)
const mib = (value: number) => `${number(value / 1024 / 1024, 1)} MB`
const nameOf = ({ activity, complexity, quality, scene }: GroupReport) => `${activityLabels[activity]} · ${sizeLabels[complexity]} · qualidade ${qualityLabels[quality].toLowerCase()} · cena ${scene}`
const platformLabels: Record<Platform, string> = { desktop: "Aplicativo para computador", pwa: "Aplicativo instalado (PWA)", browser: "Navegador" }

function Facts({ rows }: { rows: [string, ReactNode][] }) {
    return (
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-xs">
            {rows.map(([label, value]) => (
                <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="text-right tabular-nums">{value}</dd>
                </div>
            ))}
        </dl>
    )
}

function Table({ head, rows, name }: { head: string[]; rows: { id: string; cells: ReactNode[] }[]; name: string }) {
    return (
        <div className="overflow-x-auto">
            <table aria-label={name} className="w-full min-w-max text-xs tabular-nums">
                <thead className="text-muted-foreground">
                    <tr>
                        {head.map((label, i) => (
                            <th key={label} scope="col" className={`py-1 font-normal ${i ? "pl-3 text-right" : "text-left"}`}>
                                {label}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(({ id, cells }) => (
                        <tr key={id} data-frame-row={id} className="border-t border-white/5">
                            {cells.map((cell, i) =>
                                i ? (
                                    <td key={i} className="py-1 pl-3 text-right">
                                        {cell}
                                    </td>
                                ) : (
                                    <th key={i} scope="row" className="py-1 text-left font-normal">
                                        {cell}
                                    </th>
                                ),
                            )}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}

/** Travessias ao WASM, por quadro em que a etapa rodou. */
function Crossings({ costs }: Pick<GroupReport, "costs">) {
    const [open, show] = useState(false),
        crossed = costs.flatMap(({ bridge, ...cost }) => (bridge ? [{ ...cost, bridge }] : []))
    if (!crossed.length) return null
    return (
        <>
            <Button size="sm" variant="outline" aria-expanded={open} onClick={() => show(!open)}>
                {open ? "Ocultar chamadas ao WASM" : "Ver chamadas ao WASM"}
            </Button>
            {open && (
                <Table
                    name="Chamadas ao WASM por quadro"
                    head={["Etapa", "Chamadas", "Preparo e escrita", "Execução", "Leitura e conferência", "Enviado · recebido"]}
                    rows={crossed.map(({ stage, engine, stats, bridge }) => {
                        const each = (value: number) => value / stats.count
                        return {
                            id: `wasm-${stage}-${engine}`,
                            cells: [
                                stageLabels[stage],
                                number(each(bridge.calls), 1),
                                ms(each(bridge.input)),
                                ms(each(bridge.call)),
                                ms(each(bridge.output)),
                                `${number(each(bridge.sent) / 1024, 1)} KB · ${number(each(bridge.received) / 1024, 1)} KB`,
                            ],
                        }
                    })}
                />
            )}
        </>
    )
}

function Costs({ name, costs, prefix = "" }: Pick<GroupReport, "costs"> & { name: string; prefix?: string }) {
    return (
        <Table
            name={name}
            head={["Etapa", "Amostras", "Mediana", "p95", "Pior", "Participação no desenho"]}
            rows={costs.map(({ stage, engine, stats, share: part }) => ({
                id: `${prefix}${stage}-${engine}`,
                cells: [
                    engine === "none" ? stageLabels[stage] : `${stageLabels[stage]} · ${engineLabels[engine]}`,
                    `${count(stats.count)}${stats.count < ENOUGH ? " *" : ""}`,
                    ms(stats.median),
                    ms(stats.p95),
                    ms(stats.worst),
                    share(part),
                ],
            }))}
        />
    )
}

/** O vídeo do mapa anda sozinho: o custo dele aparece mesmo sem ninguém mexer na mesa. */
function Ground({ report: { ground } }: { report: FramesReport }) {
    if (!ground) return null
    return (
        <div className="space-y-1" data-frame-ground>
            <p className="font-medium">Fundo em vídeo</p>
            <Facts rows={[["Quadros só do fundo", count(ground.draws.count)], ["Desenho (mediana · p95 · pior)", three(ground.draws)]]} />
            <Costs name="Custo por etapa do fundo em vídeo" costs={ground.costs} prefix="ground-" />
            <p className="text-xs text-muted-foreground">Não entram nos quadros por segundo dos gestos.</p>
        </div>
    )
}

function Comparison({ group }: { group: GroupReport }) {
    const pairs = compareStages(group),
        { classic, rust, mixed, recovery, idle } = group.composers
    return (
        <div className="space-y-1" data-frame-comparison>
            <p className="font-medium">Comparação entre motores</p>
            {!pairs.length ? (
                <p className="text-xs text-muted-foreground">Sem referência comparável. É preciso usar os dois motores nesta mesma cena e atividade.</p>
            ) : (
                <>
                    <Table
                        name="Clássico e Rust na mesma cena e atividade"
                        head={["Etapa", "Clássico (mediana · p95)", "Rust (mediana · p95)", "Amostras"]}
                        rows={pairs.map(({ stage, classic, rust, enough }) => ({
                            id: `compare-${stage}`,
                            cells: [
                                stageLabels[stage],
                                `${ms(classic!.median)} · ${ms(classic!.p95)}`,
                                `${ms(rust!.median)} · ${ms(rust!.p95)}`,
                                `${count(classic!.count)} · ${count(rust!.count)}${enough ? "" : " (insuficiente)"}`,
                            ],
                        }))}
                    />
                    {classic && rust && (
                        <Facts
                            rows={[
                                ["Quadro inteiro no Clássico, sem a conferência (mediana · p95 · pior)", three(classic)],
                                ["Quadro inteiro planejado em Rust, sem a conferência", three(rust)],
                                ...(idle ? [[`Rust escolhido, refeito sem planejar (${count(idle.count)})`, three(idle)] as [string, string]] : []),
                                ...(mixed ? [[`Os dois motores no mesmo quadro (${count(mixed.count)})`, three(mixed)] as [string, string]] : []),
                                ...(recovery ? [[`Voltou ao Clássico no meio do quadro (${count(recovery.count)})`, three(recovery)] as [string, string]] : []),
                            ]}
                        />
                    )}
                </>
            )}
        </div>
    )
}

function Outside({ report: { outside, native } }: { report: FramesReport }) {
    const { used, late, compared, different, failed } = native.outcomes,
        planned = used + late + compared + different + failed > 0
    if (!outside.length && !planned) return null
    return (
        <div className="space-y-1" data-frame-outside>
            <p className="font-medium">Fora do quadro</p>
            <Facts
                rows={[
                    ...outside.map(({ capability, kind, stats }): [string, string] => [`${outsideLabels[capability]} · ${engineLabels[kind]} (${count(stats.count)})`, three(stats)]),
                    ...(planned
                        ? ([
                              ["Planos do aplicativo: aproveitados · atrasados", `${count(used)} · ${count(late)}`],
                              ["Só conferidos · divergentes · sem resposta", `${count(compared)} · ${count(different)} · ${count(failed)}`],
                              ["Cálculo no aplicativo (mediana · p95 · pior)", three(native.compute)],
                              ["Ida e volta ao aplicativo", three(native.total)],
                          ] as [string, string][])
                        : []),
                ]}
            />
        </div>
    )
}
const outsideLabels: Record<FramesReport["outside"][number]["capability"], string> = {
    grid: "Encaixe",
    measurement: "Régua",
    collision: "Colisão",
    map: "Regiões do mapa",
    movement: "Movimentação",
    light: "Iluminação",
    sight: "Visão",
    fog: "Névoa",
    compose: "Composição",
}

function Memory({ report: { readings, failures, sources } }: { report: FrameMemoryReport }) {
    return (
        <div className="space-y-1" data-frame-memory>
            <p className="font-medium">Memória durante o uso, por fonte (pico)</p>
            <Facts
                rows={[
                    ...(Object.keys(sourceLabels) as MemorySource[])
                        .filter((source) => sources[source] || isDesktop() || (source !== "app" && source !== "webview"))
                        .map((source): [string, string] => {
                            const level = sources[source]
                            return [sourceLabels[source], level ? `${mib(level.current)} (${mib(level.peak)})` : "Indisponível"]
                        }),
                    ["Leituras · falhas", `${count(readings)} · ${count(failures)}`],
                ]}
            />
            <p className="text-xs text-muted-foreground">As fontes podem cobrir a mesma memória: não some os valores.</p>
        </div>
    )
}

/** Onde o tempo dos quadros da mesa é gasto neste aparelho. */
export function CompositionDiagnostics({ engine: { samples, memory, collection } }: { engine: Pick<TableEngine, "samples" | "memory" | "collection"> }) {
    const report = useSyncExternalStore(samples.subscribe, samples.snapshot, samples.snapshot),
        held = useSyncExternalStore(memory.subscribe, memory.snapshot, memory.snapshot),
        [chosen, choose] = useState<string>(),
        group = report.groups.find(({ id }) => id === chosen) ?? report.groups[0],
        top = group && heaviest(group)
    return (
        <div className="space-y-3" data-frame-diagnostics>
            <DiagnosticsCollection report={report} group={group} collection={collection} />
            {group && (
                <>
                    <Select value={group.id} onValueChange={choose}>
                        <SelectTrigger aria-label="Atividade e cena">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {report.groups.map((each) => (
                                <SelectItem key={each.id} value={each.id}>
                                    {nameOf(each)}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <Facts
                        rows={[
                            ["Aplicativo · versão", `${platformLabels[platformOf()]} · ${APP_VERSION}`],
                            ["Período observado", `${number(group.period / 1000, 1)} s`],
                            ["Quadros · tempo em movimento", `${count(group.frames)} · ${number((group.intervals?.total ?? 0) / 1000, 1)} s`],
                            ["Quadros por segundo em movimento", group.fps === null ? "—" : number(group.fps, 1)],
                            ["Entre quadros (mediana · p95 · pior)", three(group.intervals)],
                            ["Espera do quadro", three(group.waits)],
                            ["Desenho", three(group.draws)],
                            ["Acima de 16,67 ms · 33,33 ms", `${count(group.over60)} · ${count(group.over30)}`],
                            ["Pausas entre quadros acima de 100 ms", count(group.pauses)],
                            ["Completos · incrementais", `${count(group.full)} · ${count(group.partial)}`],
                            ["Regiões refeitas nos incrementais", count(group.regions)],
                            ["Área reaproveitada nesta atividade", share(group.reused)],
                            ...(top ? [["Etapa mais cara", `${stageLabels[top.stage]} · ${share(top.share)} do desenho`] as [string, string]] : []),
                        ]}
                    />
                    <Costs name="Custo por etapa" costs={group.costs} />
                    {group.costs.some(({ stats }) => stats.count < ENOUGH) && <p className="text-xs text-muted-foreground">* Menos de {ENOUGH} amostras: ainda não permite conclusão.</p>}
                    <p className="text-xs text-muted-foreground">Etapa ausente não rodou nesta atividade. O tempo interno da placa de vídeo não é observável pelo site.</p>
                    <Crossings costs={group.costs} />
                    <Comparison group={group} />
                </>
            )}
            <Ground report={report} />
            <Outside report={report} />
            {held.readings > 0 && <Memory report={held} />}
        </div>
    )
}
