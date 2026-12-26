import { beforeAll, expect, it } from "vitest"
import { MATERIAL_KINDS } from "@/features/campaigns/materials/constants"
import { MATERIAL_STAGES, PREPARATION_BROWSER_OPERATIONS, PREPARATION_BUCKETS, PREPARATION_SERVER_OPERATIONS } from "@/features/campaigns/preparation-telemetry-catalog"
import { countPreparation, observeCycle, seedPreparationSeries } from "@/features/campaigns/server/preparation-telemetry"
import { telemetry } from "@/features/telemetry/server/telemetry"
import type { PreparationAction } from "@/lib/observability/umami"
import record from "../../../docs/campaigns/dnd-147/opex.json"
import campaigns from "../../../docs/campaigns/dnd-108/opex.json"
import { complementaryGroup, group, names, OPERATION_VALUE, read, samplesOf } from "./opex"
import { operations } from "./preparation-sample"
import { collect } from "./signals"

/** O cadastro da Preparação que o dono faz no Opex (`docs/campaigns/dnd-147/opex.json`) contra a amostra que o dndicas publica. */
const mapping = group.parse(record.group)

beforeAll(() => {
    collect()
    seedPreparationSeries()
    for (const operation of operations) for (const result of PREPARATION_SERVER_OPERATIONS[operation]) countPreparation(operation, result, 90)
})

it("o cadastro é aceito pelo contrato do Opex e nomeia tudo o que a Preparação publica", () => {
    expect(mapping.names.map(({ value }) => value)).toEqual(operations)
    expect(record.sdkNames.map(({ value, label }) => [value, label])).toEqual(PREPARATION_BROWSER_OPERATIONS.map(({ name, label }) => [name, label]))
    // Os nomes do navegador dos dois cadastros entram na mesma lista do Opex.
    expect(names.safeParse([...campaigns.sdkNames, ...record.sdkNames]).error).toBeUndefined()
    expect([...operations, ...record.sdkNames.map(({ value }) => value)].filter((value) => !OPERATION_VALUE.test(value))).toEqual([])
    expect(mapping.total.outcomes).toEqual(campaigns.group.total.outcomes)
})

it("nenhum resultado chega ao Opex sem classificação, e as faixas longas chegam acumuladas", () => {
    for (const operation of operations) {
        const { outcomes, buckets, seconds } = read(mapping, operation)
        const total = PREPARATION_SERVER_OPERATIONS[operation].length
        expect(Object.keys(outcomes), operation).not.toContain("unknown")
        expect(Object.values(outcomes).reduce((sum, value) => sum + value, 0), operation).toBe(total)
        expect(buckets.map(({ labels, value }) => [labels.le, value]), operation).toEqual([...PREPARATION_BUCKETS.map(String), "+Inf"].map((le) => [le, Number(le.replace("+Inf", "Infinity")) < 90 ? 0 : total]))
        expect(seconds, operation).toBeCloseTo(total * 90)
    }
})

/** Nome e épico › entrega › issue de cada operação, escritos à mão a partir do épico #436. Trocar duas no cadastro precisa falhar aqui. */
const EXPECTED: Record<string, [label: string, ...deliveries: string[]]> = {
    "material.import": ["Importar e ler um material", "DND-123 › DND-127 › 440"],
    "structure.run": ["Estruturar a campanha", "DND-123 › DND-128 › 441"],
    "structure.redo": ["Refazer um item da estrutura", "DND-123 › DND-128 › 441"],
    "chapter.run": ["Preparar capítulos", "DND-123 › DND-129 › 442"],
    "chapter.redo": ["Refazer um item do capítulo", "DND-123 › DND-129 › 442"],
    "session.run": ["Preparar sessões", "DND-123 › DND-130 › 443"],
    "session.redo": ["Refazer um bloco da sessão", "DND-123 › DND-130 › 443"],
    "cast.run": ["Criar fichas e retratos do elenco", "DND-123 › DND-135 › 448"],
    "pregen.compose": ["Definir o grupo de personagens preparados", "DND-166 › DND-170 › 540"],
    "pregen.generate": ["Criar um personagem preparado com IA", "DND-166 › DND-170 › 540"],
    "placement.run": ["Posicionar o elenco nas cenas", "DND-123 › DND-157 › 504"],
    "scene.prepare": ["Preparar o lugar de uma cena", "DND-123 › DND-136 › 449"],
    "battlemap.run": ["Gerar battlemap", "DND-123 › DND-136 › 449", "DND-123 › DND-158 › 512"],
    "atlas.build": ["Montar o atlas com IA", "DND-123 › DND-140 › 453", "DND-123 › DND-155 › 496"],
    "presentation.suggest": ["Sugerir a apresentação da aventura", "DND-166 › DND-171 › 541"],
    "arcs.run": ["Analisar arcos e relógios", "DND-123 › DND-141 › 454"],
    "coherence.run": ["Verificar a coerência", "DND-123 › DND-143 › 456"],
    "simulation.run": ["Simular consequências", "DND-123 › DND-143 › 456"],
    "divergence.run": ["Analisar divergências", "DND-123 › DND-133 › 446"],
    "reconcile.run": ["Gerar ajustes da preparação", "DND-123 › DND-134 › 447"],
    "history.run": ["Reconstruir o histórico", "DND-123 › DND-145 › 458"],
    "story.propose": ["Sugerir o final da história", "DND-166 › DND-173 › 543"],
    "adventure.run": ["Copiar aventura ou campanha", "DND-123 › DND-146 › 459"],
    "ready.run": ["Preparar tudo para jogar", "DND-123 › DND-138 › 451"],
    "oneshot.prepare": ["Preparar one-shot", "DND-166 › DND-174 › 544"],
    "encounter.run": ["Preparar saídas de um encontro", "DND-166 › DND-177 › 547"],
    "route.run": ["Propor um caminho de duração", "DND-166 › DND-175 › 545"],
    "material.open": ["Abrir um material", "DND-123 › DND-127 › 440"],
    "structure.approve": ["Aprovar itens da estrutura", "DND-123 › DND-128 › 441"],
    "chapter.apply": ["Aplicar o capítulo ao plano", "DND-123 › DND-129 › 442"],
    "cast.approve": ["Aprovar o elenco", "DND-123 › DND-135 › 448"],
    "pregen.approve": ["Aprovar personagens preparados", "DND-166 › DND-170 › 540"],
    "divergence.review": ["Revisar uma divergência", "DND-123 › DND-133 › 446"],
    "reconcile.decide": ["Decidir sobre um ajuste", "DND-123 › DND-134 › 447"],
    "reconcile.apply_part": ["Aplicar parte dos ajustes", "DND-123 › DND-134 › 447"],
    "reconcile.apply_all": ["Aplicar todos os ajustes", "DND-123 › DND-134 › 447"],
    "reconcile.undo": ["Desfazer ajustes", "DND-123 › DND-134 › 447"],
    "plan.restore": ["Restaurar uma versão do plano", "DND-123 › DND-126 › 439"],
    "history.apply": ["Aplicar o histórico reconstruído", "DND-123 › DND-145 › 458"],
    "history.withdraw": ["Retirar o histórico aplicado", "DND-123 › DND-145 › 458"],
    "adventure.save": ["Guardar uma aventura", "DND-123 › DND-146 › 459"],
    "adventure.start": ["Começar por uma aventura", "DND-123 › DND-146 › 459"],
    "adventure.replay": ["Jogar novamente com outro grupo", "DND-166 › DND-179 › 549"],
    "adventure.timing": ["Comparar as durações da aventura", "DND-166 › DND-180 › 550"],
    "improvise.incorporate": ["Incorporar um improviso", "DND-123 › DND-144 › 457"],
    "presentation.publish": ["Publicar a apresentação da aventura", "DND-166 › DND-171 › 541"],
    "route.choose": ["Escolher o caminho de uma sessão", "DND-166 › DND-175 › 545"],
    "preparation.timeline.open": ["Abrir a preparação: linha do tempo", "DND-123 › DND-126 › 439"],
    "preparation.network.open": ["Abrir a preparação: rede", "DND-123 › DND-139 › 452"],
    "preparation.atlas.open": ["Abrir a preparação: atlas", "DND-123 › DND-140 › 453"],
    "preparation.calendar.open": ["Abrir a preparação: calendário", "DND-123 › DND-141 › 454"],
    "preparation.scene.return": ["Voltar à cena que estava aberta", "DND-123 › DND-124 › 437", "DND-123 › DND-131 › 444"],
    "preparation.route.compare": ["Comparar os caminhos de uma sessão", "DND-166 › DND-175 › 545"],
    "preparation.timeline.interact_small": ["Interação mais lenta: linha do tempo, até 50 elementos", "DND-123 › DND-126 › 439"],
    "preparation.timeline.interact_medium": ["Interação mais lenta: linha do tempo, de 51 a 200 elementos", "DND-123 › DND-126 › 439"],
    "preparation.timeline.interact_large": ["Interação mais lenta: linha do tempo, mais de 200 elementos", "DND-123 › DND-126 › 439"],
    "preparation.network.interact_small": ["Interação mais lenta: rede, até 50 elementos", "DND-123 › DND-139 › 452"],
    "preparation.network.interact_medium": ["Interação mais lenta: rede, de 51 a 200 elementos", "DND-123 › DND-139 › 452"],
    "preparation.network.interact_large": ["Interação mais lenta: rede, mais de 200 elementos", "DND-123 › DND-139 › 452"],
    "preparation.atlas.interact_small": ["Interação mais lenta: atlas, até 50 elementos", "DND-123 › DND-140 › 453"],
    "preparation.atlas.interact_medium": ["Interação mais lenta: atlas, de 51 a 200 elementos", "DND-123 › DND-140 › 453"],
    "preparation.atlas.interact_large": ["Interação mais lenta: atlas, mais de 200 elementos", "DND-123 › DND-140 › 453"],
    "preparation.calendar.interact_small": ["Interação mais lenta: calendário, até 50 elementos", "DND-123 › DND-141 › 454"],
    "preparation.calendar.interact_medium": ["Interação mais lenta: calendário, de 51 a 200 elementos", "DND-123 › DND-141 › 454"],
    "preparation.calendar.interact_large": ["Interação mais lenta: calendário, mais de 200 elementos", "DND-123 › DND-141 › 454"],
}

it("cada operação da amostra chega ao nome, à entrega, à issue e ao épico certos", () => {
    const deliveries: Record<string, string[]> = record.deliveries
    const tasks: Record<string, { issue: number; epic: string }> = record.tasks
    const labels = [...mapping.names, ...record.sdkNames]
    const seen = new Set([
        ...samplesOf(mapping.total.metric).map((sample) => sample.labels[mapping.operationLabel]!),
        ...samplesOf("app_operation_duration_seconds_count").map((sample) => sample.labels.operation!).filter((operation) => operation.startsWith("preparation.")),
    ])
    const reached = Object.fromEntries([...seen].map((operation) => [operation, [labels.find(({ value }) => value === operation)?.label, ...(deliveries[operation] ?? []).map((code) => `${tasks[code]?.epic} › ${code} › ${tasks[code]?.issue}`)]]))
    expect(reached).toEqual(EXPECTED)
    expect(Object.keys(deliveries).sort()).toEqual([...seen].sort())
    expect([record.project, record.environment, record.repository]).toEqual([campaigns.project, campaigns.environment, campaigns.repository])
})

const signals: Record<string, { read: string; by?: string; deliveries?: string[] }> = record.series

it("extração, classificação e ciclo da reconciliação entram no Opex como grupos próprios", () => {
    const [extraction, classification, cycle] = record.complementaryGroups.map((item) => complementaryGroup.parse(item))
    for (const [stage, item] of [["extraction", extraction!], ["classification", classification!]] as const) {
        expect(item.names.map(({ value }) => value)).toEqual([...MATERIAL_KINDS])
        expect(item.total.outcomes!.map(({ value }) => value)).toEqual([...MATERIAL_STAGES[stage]])
        const rows = samplesOf(item.total.metric)
        expect(new Set(rows.map(({ labels }) => labels[item.operationLabel!]))).toEqual(new Set(MATERIAL_KINDS))
        expect(new Set(rows.map(({ labels }) => labels[item.total.outcomeLabel!]))).toEqual(new Set(MATERIAL_STAGES[stage]))
    }
    expect(cycle!.names.map(({ value }) => value)).toEqual([cycle!.single])
    expect(cycle!.total).toEqual({ metric: `${cycle!.histogram}_count`, outcome: "ok" })
    // Sem rótulo, ela só ganha amostra quando o primeiro ciclo se encerra.
    observeCycle(Date.now() - 1000)
    expect(telemetry.render()).toMatch(new RegExp(`^${cycle!.total.metric} \\d+$`, "m"))
    expect(record.complementaryGroups.map(({ total }) => total.metric.replace(/_count$/, ""))).toEqual(Object.keys(signals).filter((metric) => signals[metric]!.read === "opex"))
})

it("toda série complementar publicada diz onde é lida e a que entregas pertence", () => {
    const main = [mapping.total.metric, mapping.histogram]
    const published = [...telemetry.render().matchAll(/^# TYPE (dndicas_preparation_\w+) /gm)].map(([, metric]) => metric!).filter((metric) => !main.includes(metric))
    expect(Object.keys(signals).sort()).toEqual(published.sort())
    const tables: Record<string, Record<string, string[]>> = { operation: record.deliveries, area: record.areas }
    const used = new Set<string>()
    for (const [metric, { by, deliveries }] of Object.entries(signals)) {
        if (!by) {
            expect(deliveries, metric).not.toHaveLength(0)
            continue
        }
        for (const { labels } of [...samplesOf(metric), ...samplesOf(`${metric}_count`)]) {
            expect(tables[by]![labels[by]!], `${metric} ${labels[by]}`).toBeTruthy()
            if (by === "area") used.add(labels.area!)
        }
    }
    expect(Object.keys(record.areas).sort()).toEqual([...used].sort())
})

/** Escrito à mão a partir do épico #436, como o das operações. Ação nova sem entrega não compila. */
const EVENTS: Record<PreparationAction, string[]> = {
    preparacao_mapa_usado: ["DND-126"],
    preparacao_linha_usada: ["DND-126"],
    preparacao_lista_usada: ["DND-126"],
    preparacao_item_expandido: ["DND-126"],
    preparacao_busca_feita: ["DND-124", "DND-127"],
    preparacao_busca_vazia: ["DND-124", "DND-127"],
    preparacao_entidade_aberta: ["DND-124", "DND-140"],
    preparacao_mencao_aberta: ["DND-125"],
    preparacao_rede_aberta: ["DND-139"],
    preparacao_atlas_aberto: ["DND-140"],
    preparacao_calendario_aberto: ["DND-141"],
    preparacao_escudo_aberto: ["DND-131"],
    preparacao_improviso_iniciado: ["DND-144"],
    preparacao_cena_retomada: ["DND-124", "DND-131"],
}

it("cada evento de uso tem a entrega dele, e toda entrega citada leva à issue e ao épico", () => {
    expect(record.events).toEqual(EVENTS)
    const cited = [record.deliveries, record.areas, record.events].flatMap((table) => Object.values(table).flat())
    const direct = Object.values(signals).flatMap(({ deliveries }) => deliveries ?? [])
    expect(Object.keys(record.tasks).sort()).toEqual([...new Set([...cited, ...direct])].sort())
    expect(record.tasks["DND-125"]).toEqual({ issue: 438, epic: "DND-123" })
})
