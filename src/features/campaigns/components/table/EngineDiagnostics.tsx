import { useState, useSyncExternalStore, type ReactNode } from "react"
import { AnimatePresence } from "framer-motion"
import { Activity, CloudFog, Cpu, Dices, Eye, Layers, Lightbulb, Map as MapIcon, MemoryStick, RotateCcw, Scale } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { DesktopDiagnostics } from "@/features/desktop/components/DesktopDiagnostics"
import { isDesktop } from "@/features/desktop/runtime"
import { capabilities, ENGINE_ABI, type Capability, type EngineKind, type FailureReason, type Preference } from "@/features/vtt-engine/contracts"
import { bands, mixes, type Band, type FrameReport, type Mix, type PassageCosts, type PassageReport, type Stats } from "@/features/vtt-engine/diagnostics"
import { setEnginePreference, useEnginePreferences } from "@/features/vtt-engine/preferences"
import type { CapabilityState } from "@/features/vtt-engine/runtime"
import type { TableEngine } from "../../engine/measurement"
import type { ComposeReport } from "../../engine/compose-telemetry"
import type { DiceOutcome, DiceReport } from "../../engine/dice-telemetry"
import type { FogReport } from "../../engine/fog-telemetry"
import { lampBands, type LampBand, type LightReport, type Slow } from "../../engine/light-telemetry"
import { sightModes, type SightMode, type SightReport } from "../../engine/sight-telemetry"
import { mapModes, mapOrigins, mapUsage, type MapMode, type MapOrigin, type MapUsageReport } from "../../engine/map-telemetry"
import { sceneSizes, type DropReason, type MemoryReport, type SceneSize } from "../../engine/memory-telemetry"
import type { Level } from "../../engine/resource-budget"
import type { CheckedReport, MovementReport, MoveOutcome } from "../../engine/telemetry"
import { CompositionDiagnostics } from "./CompositionDiagnostics"
import { TableWindow, WindowError, WindowSection } from "../window"

const resources: Record<Capability, string> = { grid: "Grade e encaixe", measurement: "Régua e trajetória", collision: "Colisão de tokens", map: "Mapas e imagens", movement: "Movimentação de tokens", light: "Iluminação e sombras", sight: "Visão do jogador", fog: "Névoa de guerra", compose: "Composição da mesa" }
/** Em que momento o recurso trabalha: é quando a troca passa a valer. */
const moments: Record<Capability, { next: string; first: string }> = {
    grid: { next: "da próxima medição", first: "na primeira medição" },
    measurement: { next: "da próxima medição", first: "na primeira medição" },
    collision: { next: "do próximo arraste", first: "no primeiro arraste de jogador em mapa com paredes" },
    map: { next: "do próximo mapa aberto", first: "ao abrir um mapa grande" },
    movement: { next: "do próximo arraste", first: "no primeiro arraste de token" },
    light: { next: "da próxima mudança de luz", first: "na primeira luz acesa no mapa do mestre" },
    sight: { next: "da próxima mudança na visão", first: "ao abrir o mapa como jogador ou em Ver como" },
    fog: { next: "da próxima lembrança composta", first: "ao mostrar a primeira área lembrada" },
    compose: { next: "do próximo quadro", first: "no primeiro movimento da câmera" },
}
const sizes: Record<Band, string> = {
    none: "Sem obstáculos",
    small: "1 a 50 obstáculos",
    medium: "51 a 250 obstáculos",
    large: "251 a 1.000 obstáculos",
    huge: "Mais de 1.000 obstáculos",
}
const crowds: Record<LampBand, string> = { one: "1 fonte", few: "2 a 4 fontes", many: "5 a 10 fontes", crowd: "Mais de 10 fontes" }
const origins: Record<MapOrigin, string> = { table: "Mesa", preparation: "Preparação" }
const modes: Record<MapMode, string> = { direct: "Clássico (imagem inteira)", typescript: "Progressivo · TypeScript", rust: "Progressivo · Rust (WASM)" }
const engines: Record<EngineKind, string> = { classic: "Clássico (TypeScript)", rust: "Rust (WASM)" }
const mixLabels: Record<Mix, string> = { ...engines, mixed: "Um motor em cada recurso", none: "Sem operação de motor" }
const options = [
    { value: "auto", label: "Automático" },
    { value: "classic", label: "Clássico", title: engines.classic },
    { value: "rust", label: "Rust", title: engines.rust },
] as const satisfies readonly { value: Preference; label: string; title?: string }[]
const failures: Record<FailureReason, string> = {
    unsupported: "Este navegador não executa o motor Rust.",
    network: "Não foi possível carregar o motor Rust.",
    timeout: "O motor Rust demorou demais para carregar.",
    artifact: "O motor Rust desta versão não está disponível.",
    version: "O motor Rust é de outra versão da mesa. Recarregue a página se continuar.",
    capability: "Esta capacidade não está disponível nesta versão.",
    execution: "O motor Rust parou de responder.",
    result: "O motor Rust devolveu uma resposta inválida.",
    divergence: "O motor Rust respondeu diferente do clássico.",
}

const number = (value: number, digits: number) => value.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const ms = (value: number) => `${number(value, value < 1 ? 3 : 1)} ms`
const mib = (value: number) => `${number(value / 1024 / 1024, 1)} MB`
const three = (stats: Stats) => `${ms(stats.median)} · ${ms(stats.p95)} · ${ms(stats.worst)}`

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

function Resource({
    capability,
    state,
    preference,
    load,
    retry,
}: {
    capability: Capability
    state: CapabilityState
    preference: Preference
    load: () => void
    retry: () => void
}) {
    const wants = preference !== "classic"
    return (
        <div className="space-y-2" data-engine-resource={capability}>
            <p className="font-medium">{resources[capability]}</p>
            <OptionTabs
                size="xs"
                aria-label={`Motor de ${resources[capability].toLowerCase()}`}
                options={options}
                value={preference}
                onChange={(value) => {
                    setEnginePreference(capability, value)
                    if (value === "rust" && state.phase === "idle") load()
                }}
            />
            <Facts rows={[["Motor que respondeu por último", state.effective ? engines[state.effective] : "Nenhuma operação ainda"]]} />
            {wants && state.phase === "failed" ? (
                <WindowError retry={retry}>
                    {failures[state.reason ?? "execution"]} Usando o motor clássico temporariamente.
                </WindowError>
            ) : (
                <p role="status" className="text-xs text-muted-foreground">
                    {!wants
                        ? "O motor Rust não é usado neste recurso."
                        : state.phase === "loading"
                          ? "Carregando o motor Rust…"
                          : state.phase === "ready"
                            ? `Motor Rust disponível. A troca vale a partir ${moments[capability].next}.`
                            : `O motor Rust carrega ${moments[capability].first}.`}
                </p>
            )}
        </div>
    )
}

function Performance({ mix, frames }: { mix: Mix; frames: FrameReport }) {
    const { fps, intervals, draws, over60, over30, pauses, longestPause } = frames
    if (!draws) return null
    return (
        <div className="space-y-1" data-engine-frames={mix}>
            <p className="font-medium">{mixLabels[mix]}</p>
            <Facts
                rows={[
                    ["Quadros por segundo em movimento", fps === null ? "—" : number(fps, 1)],
                    ["Entre quadros (mediana · p95 · pior)", intervals ? three(intervals) : "—"],
                    ["Desenho (mediana · p95 · pior)", three(draws)],
                    ["Acima de 16,67 ms · 33,33 ms", `${over60} · ${over30}`],
                    ["Pausas acima de 100 ms", longestPause === null ? "0" : `${pauses} (maior: ${ms(longestPause)})`],
                    ["Amostra", `${draws.count} quadros em ${number((intervals?.total ?? 0) / 1000, 1)} s`],
                ]}
            />
        </div>
    )
}

/** Aberturas de mapas, por onde aconteceram e pelo caminho que as atendeu. */
function Maps({ usage }: { usage: MapUsageReport }) {
    const rows = mapOrigins.flatMap((origin) => mapModes.map((mode) => ({ origin, mode, data: usage[origin].modes[mode] })).filter(({ data }) => data.opened || data.failed))
    const waiting = mapOrigins.reduce((sum, origin) => sum + usage[origin].waiting, 0)
    const running = mapOrigins.reduce((sum, origin) => sum + usage[origin].started - usage[origin].waiting - mapModes.reduce((n, mode) => n + usage[origin].modes[mode].opened, 0), 0)
    return (
        <WindowSection title="Mapas" Icon={MapIcon} aside={running + waiting > 0 && <span className="text-xs text-muted-foreground">{running > 0 ? "Abrindo…" : "Aguardando nova tentativa"}</span>}>
            {!rows.length && <p className="text-xs text-muted-foreground">Nenhum mapa aberto desde o início da amostra.</p>}
            {rows.map(({ origin, mode, data }) => (
                <div key={`${origin}-${mode}`} className="space-y-1" data-engine-maps={`${origin}-${mode}`}>
                    <p className="font-medium">
                        {origins[origin]} · {modes[mode]}
                    </p>
                    <Facts
                        rows={[
                            ["Aberturas concluídas", `${data.completed} de ${data.opened}`],
                            ["Até o mapa utilizável (mediana · p95 · pior)", data.usable ? three(data.usable) : "—"],
                            ["Até a qualidade final (mediana · p95 · pior)", data.refined ? three(data.refined) : "—"],
                            ["Pico das regiões preparadas", mib(data.peak)],
                            ["Canceladas", data.cancelled],
                            ["Falhas · recuperações", `${data.failed} · ${data.recovered}`],
                        ]}
                    />
                </div>
            ))}
            <p className="text-xs text-muted-foreground">O pico é uma estimativa das regiões guardadas pela mesa. A imagem decodificada pelo navegador e a placa de vídeo ficam fora.</p>
        </WindowSection>
    )
}

const count = (value: number) => value.toLocaleString("pt-BR")
const bandRows = <K extends string>(names: readonly K[], labels: Record<K, string>, costs: Record<K, Stats | null>) =>
    names.flatMap((band): [string, string][] => {
        const own = costs[band]
        return own ? [[`${labels[band]} (${count(own.count)})`, three(own)]] : []
    })
const costRows = (costs: PassageCosts) => [
    ...bandRows(bands, sizes, costs.bands),
    ...(costs.indexing ? [[`Preparação do índice (${count(costs.indexing.count)})`, three(costs.indexing)] as [string, string]] : []),
]
function Passages({ passages, crossings, operations, usage }: { passages: PassageReport; crossings: PassageCosts; operations: Record<EngineKind, Stats | null>; usage: CheckedReport }) {
    const watched = costRows(crossings)
    const used = (["classic", "rust"] as const).flatMap((kind) => (operations[kind] ? [{ kind, stats: operations[kind] }] : []))
    return (
        <>
            {used.map(({ kind, stats }) => (
                <div key={kind} className="space-y-1" data-engine-operations={`collision-${kind}`}>
                    <p className="font-medium">
                        {resources.collision} · {engines[kind]}
                    </p>
                    <Facts
                        rows={[
                            ["Consultas", count(stats.count)],
                            ["Média por consulta", ms(stats.total / stats.count)],
                            ["Mediana · p95 · pior", three(stats)],
                            ...costRows(passages[kind]),
                        ]}
                    />
                </div>
            ))}
            {used.length > 0 && (
                <Facts
                    rows={[
                        ["Conferidas com o clássico · divergências", `${count(usage.compared)} · ${count(usage.diverged)}`],
                        ["Falhas na colisão · retornos ao clássico", `${count(usage.failures)} · ${count(usage.fallbacks)}`],
                    ]}
                />
            )}
            {watched.length > 0 && (
                <div className="space-y-1" data-engine-operations="crossing">
                    <p className="font-medium">Animação dos arrastes de outras pessoas · {engines.classic}</p>
                    <Facts rows={watched} />
                </div>
            )}
        </>
    )
}

const outcomes: Record<MoveOutcome, string> = {
    confirmed: "Confirmados",
    refused: "Recusados",
    uncertain: "Sem confirmação",
    failed: "Com falha",
    cancelled: "Cancelados",
    unchanged: "Soltos no mesmo lugar",
}
function Movements({ operations, responses, superseded, usage }: { operations: Record<EngineKind, Stats | null>; responses: Record<EngineKind, Stats | null>; superseded: number; usage: MovementReport }) {
    const used = (["classic", "rust"] as const).filter((kind) => operations[kind] || usage[kind].started)
    if (!used.length) return null
    return (
        <>
            {used.map((kind) => {
                const stats = operations[kind],
                    response = responses[kind],
                    counts = usage[kind]
                return (
                    <div key={kind} className="space-y-1" data-engine-operations={`movement-${kind}`}>
                        <p className="font-medium">
                            {resources.movement} · {engines[kind]}
                        </p>
                        <Facts
                            rows={[
                                ["Arrastes iniciados", count(counts.started)],
                                ...(Object.keys(outcomes) as MoveOutcome[]).flatMap((name): [string, string][] => (counts[name] ? [[outcomes[name], count(counts[name])]] : [])),
                                ...(response ? [[`Do ponteiro ao desenho (${count(response.count)})`, three(response)] as [string, string]] : []),
                                ...(stats
                                    ? ([
                                          ["Contas", count(stats.count)],
                                          ["Média por conta", ms(stats.total / stats.count)],
                                          ["Mediana · p95 · pior", three(stats)],
                                      ] as [string, string][])
                                    : []),
                            ]}
                        />
                    </div>
                )
            })}
            <Facts
                rows={[
                    ["Movimentos substituídos antes do desenho", count(superseded)],
                    ["Solturas ajustadas pela mesa", count(usage.adjusted)],
                    ["Iniciados no Rust e gravados pelo clássico", count(usage.recovered)],
                    ["Contas conferidas com o clássico · diferentes", `${count(usage.compared)} · ${count(usage.diverged)}`],
                    ["Falhas na movimentação · retornos ao clássico", `${count(usage.failures)} · ${count(usage.fallbacks)}`],
                ]}
            />
        </>
    )
}

/** Quadros lentos de cada faixa que teve algum. */
const slowRows = <K extends string>(names: readonly K[], labels: Record<K, string>, slow: Record<K, Slow>) =>
    names.flatMap((band): [string, string][] => (slow[band].over60 ? [[`Lentos com ${labels[band].toLowerCase()}`, `${count(slow[band].over60)} · ${count(slow[band].over30)}`]] : []))

/** Luz do mestre: custo por região e por quadro que a calculou. */
function Lighting({ report, checks }: { report: LightReport; checks: CheckedReport }) {
    const used = (["classic", "rust"] as const).filter((kind) => report.engines[kind].regions)
    return (
        <WindowSection title="Iluminação" Icon={Lightbulb}>
            {!used.length && <p className="text-xs text-muted-foreground">Mova uma luz ou abra uma porta no mapa do mestre para iniciar a amostra.</p>}
            {used.map((kind) => {
                const { regions, lamps, walls, lighting, draws, intervals, over60, over30, slowLamps, slowWalls, reduced, refined } = report.engines[kind]
                return (
                    <div key={kind} className="space-y-1" data-engine-light={kind}>
                        <p className="font-medium">{engines[kind]}</p>
                        <Facts
                            rows={[
                                ["Regiões calculadas", count(regions!.count)],
                                ["Por região (mediana · p95 · pior)", three(regions!)],
                                ...bandRows(lampBands, crowds, lamps),
                                ...bandRows(bands, sizes, walls),
                                ["Luz por quadro (mediana · p95 · pior)", lighting ? three(lighting) : "—"],
                                ["Quadro inteiro (mediana · p95 · pior)", draws ? three(draws) : "—"],
                                ["Entre quadros (mediana · p95 · pior)", intervals ? three(intervals) : "—"],
                                ["Acima de 16,67 ms · 33,33 ms", `${count(over60)} · ${count(over30)}`],
                                ...slowRows(lampBands, crowds, slowLamps),
                                ...slowRows(bands, sizes, slowWalls),
                                ["Regiões em resolução menor · refinadas", `${count(reduced)} · ${count(refined)}`],
                            ]}
                        />
                    </div>
                )
            })}
            <Facts
                rows={[
                    ["Períodos de atividade", count(report.windows)],
                    ["Regiões conferidas com o clássico · divergências", `${count(checks.compared)} · ${count(checks.diverged)}`],
                    ["Falhas na luz · retornos ao clássico", `${count(checks.failures)} · ${count(checks.fallbacks)}`],
                    ["Quadros sem medida", count(report.dropped)],
                ]}
            />
        </WindowSection>
    )
}

const visions: Record<SightMode, string> = { own: "individual", shared: "compartilhada" }
/** Visão do jogador e de "Ver como": custo por recorte e por quadro que a calculou. */
function Sights({ report, checks }: { report: SightReport; checks: CheckedReport }) {
    const used = (["classic", "rust"] as const).filter((kind) => report.engines[kind].areas)
    return (
        <WindowSection title="Visão" Icon={Eye}>
            {!used.length && <p className="text-xs text-muted-foreground">Mova um token como jogador, ou em Ver como, para iniciar a amostra.</p>}
            {used.map((kind) => {
                const { areas, frames, delays, slow, reduced, refined } = report.engines[kind]
                return (
                    <div key={kind} className="space-y-1" data-engine-sight={kind}>
                        <p className="font-medium">{engines[kind]}</p>
                        <Facts
                            rows={[
                                ["Recortes calculados", count(areas!.count)],
                                ["Por recorte (mediana · p95 · pior)", three(areas!)],
                                ["Visão por quadro (mediana · p95 · pior)", frames ? three(frames) : "—"],
                                ["Quadros acima de 8 ms", count(slow)],
                                ["Da mudança recebida ao desenho (mediana · p95 · pior)", delays ? three(delays) : "—"],
                                ["Regiões em resolução menor · refinadas", `${count(reduced)} · ${count(refined)}`],
                            ]}
                        />
                    </div>
                )
            })}
            <Facts
                rows={[
                    ...sightModes.map((mode): [string, string] => [`Períodos com visão ${visions[mode]}`, count(report.windows[mode])]),
                    ["Com visão no escuro", count(report.dark)],
                    ["Recortes conferidos com o clássico · divergências", `${count(checks.compared)} · ${count(checks.diverged)}`],
                    ["Falhas na visão · retornos ao clássico", `${count(checks.failures)} · ${count(checks.fallbacks)}`],
                    ["Mudanças e quadros sem medida", count(report.dropped)],
                ]}
            />
        </WindowSection>
    )
}

/** Lembranças: custo por bloco composto. Câmera e repintura não compõem nada. */
function Fog({ report, checks }: { report: FogReport; checks: CheckedReport }) {
    const used = (["classic", "rust"] as const).filter((kind) => report[kind].blocks)
    return (
        <WindowSection title="Névoa de guerra" Icon={CloudFog}>
            {!used.length && <p className="text-xs text-muted-foreground">Mostre uma área já explorada, fora da visão atual, para iniciar a amostra.</p>}
            {used.map((kind) => {
                const { blocks, refined, windows } = report[kind]
                return (
                    <div key={kind} className="space-y-1" data-engine-fog={kind}>
                        <p className="font-medium">{engines[kind]}</p>
                        <Facts
                            rows={[
                                ["Blocos compostos", count(blocks!.count)],
                                ["Por bloco (mediana · p95 · pior)", three(blocks!)],
                                ["Refeitos com o mapa original", count(refined)],
                                ["Períodos de uso", count(windows)],
                            ]}
                        />
                    </div>
                )
            })}
            <Facts
                rows={[
                    ["Blocos conferidos com o clássico · divergências", `${count(checks.compared)} · ${count(checks.diverged)}`],
                    ["Falhas na névoa · retornos ao clássico", `${count(checks.failures)} · ${count(checks.fallbacks)}`],
                    ["Composições sem medida", count(report.dropped)],
                ]}
            />
        </WindowSection>
    )
}

/** Desenho da mesa publicada: quanto foi refeito e quanto veio do quadro anterior. */
function Composition({ report, checks, engine }: { report: ComposeReport; checks: CheckedReport; engine: TableEngine }) {
    const used = (["classic", "rust"] as const).filter((kind) => report[kind].frames)
    return (
        <WindowSection title="Composição da mesa" Icon={Layers}>
            {!used.length && <p className="text-xs text-muted-foreground">Mova a câmera ou um token para iniciar a amostra.</p>}
            {used.map((kind) => {
                const { frames, finished, interrupted, pauses, full, partial, regions, reused } = report[kind]
                return (
                    <div key={kind} className="space-y-1" data-engine-compose={kind}>
                        <p className="font-medium">{engines[kind]}</p>
                        <Facts
                            rows={[
                                ["Interações concluídas · interrompidas", `${count(finished)} · ${count(interrupted)}`],
                                ["Quadros ativos", count(frames!.count)],
                                ["Composição (mediana · p95 · pior)", three(frames!)],
                                ["Pausas acima de 100 ms", count(pauses)],
                                ["Quadros completos · incrementais", `${count(full)} · ${count(partial)}`],
                                ["Regiões redesenhadas nos incrementais", count(regions)],
                                ["Área reaproveitada", reused === null ? "—" : `${number(reused * 100, 1)}%`],
                            ]}
                        />
                    </div>
                )
            })}
            <Facts
                rows={[
                    ["Planos conferidos com o clássico · divergências", `${count(checks.compared)} · ${count(checks.diverged)}`],
                    ["Falhas na composição · retornos ao clássico", `${count(checks.failures)} · ${count(checks.fallbacks)}`],
                    ["Registros perdidos", count(report.dropped)],
                ]}
            />
            <CompositionDiagnostics engine={engine} />
        </WindowSection>
    )
}

const endings: Record<DiceOutcome, string> = {
    animated: "Em 3D até o fim",
    none: "Só o total: sem dados a animar",
    preference: "Só o total: qualidade Baixa ou menos movimento",
    capacity: "Só o total: falta de capacidade",
    failure: "Só o total: falha no 3D",
    interrupted: "Interrompidas pela saída da cena",
}
const surroundings = () => (isDesktop() ? "Aplicativo para computador" : window.matchMedia?.("(display-mode: standalone)")?.matches ? "Aplicativo instalado (PWA)" : "Navegador")
/** Rolagens oficiais neste aparelho e o que elas custam ao mapa em movimento. */
function Rolls({ report }: { report: DiceReport }) {
    const { eligible, groups, dice, peakGroups, peakDice, reductions, recoveries, lost, frames } = report,
        shown = Object.keys(endings) as DiceOutcome[]
    return (
        <WindowSection title="Dados e efeitos" Icon={Dices} aside={<span className="text-xs text-muted-foreground">{surroundings()}</span>}>
            {!eligible && <p className="text-xs text-muted-foreground">Role dados enquanto move o mapa para iniciar a amostra.</p>}
            <div data-engine-dice>
                <Facts
                    rows={[
                        ["Resultados recebidos", count(eligible)],
                        ...shown.map((outcome): [string, string] => [endings[outcome], count(report.outcomes[outcome])]),
                        ["Lançamentos em movimento (pico)", `${count(groups)} (${count(peakGroups)})`],
                        ["Dados em movimento (pico)", `${count(dice)} (${count(peakDice)})`],
                        ["Reduções · recuperações de efeito", `${count(reductions)} · ${count(recoveries)}`],
                        ...(lost ? [["Registros perdidos", count(lost)] as [string, string]] : []),
                    ]}
                />
            </div>
            {(["classic", "rust"] as const).flatMap((kind) =>
                (["full", "partial"] as const).flatMap((extent) => {
                    const { rolling, still, extra } = frames[kind][extent]
                    if (!rolling && !still) return []
                    return [
                        <div key={`${kind}-${extent}`} className="space-y-1" data-engine-dice-frames={`${kind}-${extent}`}>
                            <p className="font-medium">
                                {engines[kind]} · {extent === "full" ? "quadros completos" : "quadros incrementais"}
                            </p>
                            <Facts
                                rows={[
                                    [`Com dados rolando (${count(rolling?.count ?? 0)})`, rolling ? three(rolling) : "—"],
                                    [`Sem dados rolando (${count(still?.count ?? 0)})`, still ? three(still) : "—"],
                                    ["Diferença estimada por quadro", extra === null ? "Amostra insuficiente" : ms(extra)],
                                ]}
                            />
                        </div>,
                    ]
                }),
            )}
            <p className="text-xs text-muted-foreground">Mediana, p95 e pior tempo do pedido ao fim do quadro, com o mapa em movimento. A diferença é uma estimativa e não mede todo o trabalho da placa de vídeo.</p>
        </WindowSection>
    )
}

const levels: Record<Level, string> = { 0: "Normal", 1: "Reduzida", 2: "Mínima" }
const reasons: Record<DropReason, string> = { space: "por espaço", pressure: "por falta de memória", ended: "no fim do uso" }
const areas: Record<SceneSize, string> = { small: "Cena pequena", medium: "Cena média", large: "Cena grande" }
/** O que a mesa e a Preparação sobre ela guardam, e o que já soltaram. */
function Held({ report }: { report: MemoryReport }) {
    const { level, budget, active, reserved, kept, estimated, peak, afterExit, drops, reused, cancelled, started, completed, reductions, recoveries, lost, scenes, relief } = report
    return (
        <div className="space-y-1" data-engine-memory>
            <p className="font-medium">Recursos da mesa</p>
            <Facts
                rows={[
                    ["Uso de memória", levels[level]],
                    ["Em uso · em preparo · guardadas", `${mib(active)} · ${mib(reserved)} · ${mib(kept)}`],
                    ["Ocupado agora (pico) · limite", `${mib(active + reserved + kept)} (${mib(peak)}) · ${mib(budget)}`],
                    ["Imagens, Canvas e vídeo (estimativa)", mib(estimated)],
                    ...(Object.keys(reasons) as DropReason[]).map((reason): [string, string] => [`Liberações ${reasons[reason]}`, `${count(drops[reason].count)} · ${mib(drops[reason].bytes)}`]),
                    ["Regiões reaproveitadas", `${count(reused.count)} · ${mib(reused.bytes)}`],
                    ["Trabalhos cancelados", count(cancelled)],
                    ["Trocas de cena concluídas", `${count(completed)} de ${count(started)}`],
                    ["Reduções · recuperações de qualidade", `${count(reductions)} · ${count(recoveries)}`],
                    ...sceneSizes.flatMap((size) =>
                        mapModes.flatMap((mode): [string, string][] => {
                            const { completed, peak } = scenes[size][mode]
                            return completed || peak ? [[`${areas[size]} · ${modes[mode]} (${count(completed)})`, `pico de ${mib(peak)}`]] : []
                        }),
                    ),
                    ...sceneSizes.flatMap((size): [string, string][] => {
                        const { drops, reductions, recoveries } = relief[size],
                            all = Object.values(drops)
                        return [
                            ...(all.some(({ count }) => count) ? [[`${areas[size]} · liberações (${(Object.keys(reasons) as DropReason[]).map((reason) => reasons[reason]).join(" · ")})`, (Object.keys(reasons) as DropReason[]).map((reason) => `${count(drops[reason].count)} (${mib(drops[reason].bytes)})`).join(" · ")] as [string, string]] : []),
                            ...(reductions || recoveries ? [[`${areas[size]} · reduções · recuperações`, `${count(reductions)} · ${count(recoveries)}`] as [string, string]] : []),
                        ]
                    }),
                    ["Restante na última saída da mesa", afterExit === null ? "—" : mib(afterExit)],
                    ...(lost ? [["Registros perdidos", count(lost)] as [string, string]] : []),
                ]}
            />
        </div>
    )
}

function Diagnostics({ engine }: { engine: TableEngine }) {
    const { runtime, diagnostics, usage, collisionUsage, movementUsage, lightUsage, lightChecks, sightUsage, sightChecks, fogUsage, fogChecks, composeUsage, composeChecks, diceUsage } = engine
    const chosen = useEnginePreferences(),
        state = useSyncExternalStore(runtime.subscribe, runtime.snapshot, runtime.snapshot),
        report = useSyncExternalStore(diagnostics.subscribe, diagnostics.snapshot, diagnostics.snapshot),
        used = useSyncExternalStore(usage.subscribe, usage.snapshot, usage.snapshot),
        passed = useSyncExternalStore(collisionUsage.subscribe, collisionUsage.snapshot, collisionUsage.snapshot),
        dragged = useSyncExternalStore(movementUsage.subscribe, movementUsage.snapshot, movementUsage.snapshot),
        lighting = useSyncExternalStore(lightUsage.subscribe, lightUsage.snapshot, lightUsage.snapshot),
        checked = useSyncExternalStore(lightChecks.subscribe, lightChecks.snapshot, lightChecks.snapshot),
        seen = useSyncExternalStore(sightUsage.subscribe, sightUsage.snapshot, sightUsage.snapshot),
        verified = useSyncExternalStore(sightChecks.subscribe, sightChecks.snapshot, sightChecks.snapshot),
        remembered = useSyncExternalStore(fogUsage.subscribe, fogUsage.snapshot, fogUsage.snapshot),
        matched = useSyncExternalStore(fogChecks.subscribe, fogChecks.snapshot, fogChecks.snapshot),
        composed = useSyncExternalStore(composeUsage.subscribe, composeUsage.snapshot, composeUsage.snapshot),
        planned = useSyncExternalStore(composeChecks.subscribe, composeChecks.snapshot, composeChecks.snapshot),
        rolled = useSyncExternalStore(diceUsage.subscribe, diceUsage.snapshot, diceUsage.snapshot),
        held = useSyncExternalStore(engine.resources.usage.subscribe, engine.resources.usage.snapshot, engine.resources.usage.snapshot),
        opened = useSyncExternalStore(mapUsage.subscribe, mapUsage.snapshot, mapUsage.snapshot)
    const measured = mixes.some((mix) => report.frames[mix].draws),
        { heap, heapLimit, heapPeak, wasm, wasmPeak } = report.memory
    // Colisão e movimentação têm o próprio quadro, em `Passages` e `Movements`.
    const operations = capabilities.filter((capability) => capability !== "collision" && capability !== "movement").flatMap((capability) =>
        (["classic", "rust"] as const).flatMap((kind) => {
            const stats = report.operations[capability][kind]
            return stats ? [{ capability, kind, stats }] : []
        }),
    )
    return (
        <>
            <WindowSection
                title="Motor da mesa"
                Icon={Cpu}
                aside={<span className="text-xs text-muted-foreground">{state.version ? `Meridiano ${state.version} · contrato ${ENGINE_ABI}` : `Contrato ${ENGINE_ABI}`}</span>}
            >
                {capabilities.map((capability) => (
                    <Resource key={capability} capability={capability} state={state[capability]} preference={chosen[capability]} load={() => void runtime.request()} retry={() => void runtime.retry()} />
                ))}
                {state.grid.phase === "idle" && capabilities.some((capability) => chosen[capability] !== "classic") && (
                    <Button size="sm" variant="outline" onClick={() => void runtime.request()}>
                        Carregar o motor Rust agora
                    </Button>
                )}
            </WindowSection>
            <WindowSection
                title="Desempenho"
                Icon={Activity}
                aside={
                    <span className="text-xs text-muted-foreground">{report.moving ? "Medindo…" : measured ? "Em repouso." : null}</span>
                }
            >
                {!measured && <p className="text-xs text-muted-foreground">Movimente a régua para iniciar a amostra.</p>}
                {mixes.map((mix) => (
                    <Performance key={mix} mix={mix} frames={report.frames[mix]} />
                ))}
            </WindowSection>
            <Lighting report={lighting} checks={checked} />
            <Sights report={seen} checks={verified} />
            <Fog report={remembered} checks={matched} />
            <Composition report={composed} checks={planned} engine={engine} />
            <Rolls report={rolled} />
            <Maps usage={opened} />
            <WindowSection
                title="Comparação"
                Icon={Scale}
                aside={
                    <Button size="sm" variant="ghost" onClick={engine.clear}>
                        <RotateCcw />
                        Zerar amostra
                    </Button>
                }
            >
                {operations.length ? (
                    operations.map(({ capability, kind, stats }) => (
                        <div key={`${capability}-${kind}`} className="space-y-1" data-engine-operations={`${capability}-${kind}`}>
                            <p className="font-medium">
                                {resources[capability]} · {engines[kind]}
                            </p>
                            <Facts
                                rows={[
                                    ["Média por operação", ms(stats.total / stats.count)],
                                    ["Mediana · p95 · pior", three(stats)],
                                    ["Operações", stats.count.toLocaleString("pt-BR")],
                                ]}
                            />
                        </div>
                    ))
                ) : (
                    <p className="text-xs text-muted-foreground">Nenhuma medição realizada.</p>
                )}
                <Passages passages={report.passages} crossings={report.crossings} operations={report.operations.collision} usage={passed} />
                <Movements operations={report.operations.movement} responses={report.responses} superseded={report.superseded} usage={dragged} />
                <Facts
                    rows={[
                        ...(["classic", "rust"] as const).map((kind): [string, string] => [
                            `Medições · ${engines[kind]}`,
                            `${used[kind].finished} de ${used[kind].started} concluídas`,
                        ]),
                        ["Iniciadas no Rust e concluídas no clássico", used.rust.recovered.toLocaleString("pt-BR")],
                        ["Falhas do motor Rust · voltas ao clássico", `${used.failures} · ${used.fallbacks}`],
                    ]}
                />
            </WindowSection>
            <WindowSection title="Memória" Icon={MemoryStick}>
                <Held report={held} />
                <Facts
                    rows={[
                        ["JavaScript em uso (pico)", heap === null ? "Memória indisponível neste navegador." : `${mib(heap)} (${mib(heapPeak ?? heap)})`],
                        ...(heapLimit === null ? [] : [["Limite do JavaScript", mib(heapLimit)] as [string, string]]),
                        ["Reservada pelo motor Rust (pico)", wasm === null ? "Motor não carregado" : `${mib(wasm)} (${mib(wasmPeak ?? wasm)})`],
                    ]}
                />
                <p className="text-xs text-muted-foreground">Nenhum destes valores é a memória total do navegador ou do aparelho.</p>
            </WindowSection>
            <DesktopDiagnostics />
        </>
    )
}

/** Motor e desempenho neste aparelho. Não muda resultados nem o que cada pessoa pode ver. */
export function EngineDiagnosticsButton({ engine }: { engine: TableEngine }) {
    const [open, setOpen] = useState(false),
        [attention, call] = useState(0)
    return (
        <>
            <Button
                size="sm"
                variant="ghost"
                aria-haspopup="dialog"
                aria-expanded={open}
                onClick={() => {
                    setOpen(true)
                    call((count) => count + 1)
                }}
            >
                <Activity />
                Diagnóstico
            </Button>
            <AnimatePresence>
                {open && (
                    <TableWindow key="diagnostics" title="Diagnóstico" size="diagnostics" attention={attention} close={() => setOpen(false)}>
                        <Diagnostics engine={engine} />
                    </TableWindow>
                )}
            </AnimatePresence>
        </>
    )
}
