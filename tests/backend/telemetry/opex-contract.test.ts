import { beforeAll, expect, it } from "vitest"
import { CAMPAIGN_BROWSER_OPERATIONS, CAMPAIGN_RESULTS, CAMPAIGN_SERVER_OPERATIONS, CAMPAIGN_UNTIMED, type CampaignOperation } from "@/features/campaigns/telemetry-catalog"
import { countCampaign, seedCampaignSeries } from "@/features/campaigns/server/telemetry"
import record from "../../../docs/campaigns/dnd-108/opex.json"
import { group, names, OPERATION_VALUE, read as readSample, samplesOf } from "./opex"
import { collect } from "./signals"

/** O cadastro que o dono faz no Opex (`docs/campaigns/dnd-108/opex.json`) contra a amostra que o dndicas publica. */
const operations = Object.keys(CAMPAIGN_SERVER_OPERATIONS) as CampaignOperation[]
const mapping = group.parse(record.group)

const read = (operation: string) => readSample(mapping, operation)
const isCampaign = ({ labels }: { labels: Record<string, string> }) => !labels.operation!.startsWith("preparation.")

beforeAll(() => {
    collect()
    seedCampaignSeries()
    for (const operation of operations) for (const result of CAMPAIGN_SERVER_OPERATIONS[operation]) countCampaign(operation, result, 0.2)
})

it("o cadastro é aceito pelo contrato do Opex e nomeia tudo o que o dndicas publica", () => {
    expect(names.safeParse(record.sdkNames).error).toBeUndefined()
    expect(mapping.names.map(({ value }) => value)).toEqual(operations)
    expect(record.sdkNames.map(({ value, label }) => [value, label])).toEqual(CAMPAIGN_BROWSER_OPERATIONS.map(({ name, label }) => [name, label]))
    expect(mapping.total.outcomes.map(({ value }) => value)).toEqual([...CAMPAIGN_RESULTS])
    expect([...operations, ...record.sdkNames.map(({ value }) => value)].filter((value) => !OPERATION_VALUE.test(value))).toEqual([])
})

it("a amostra lida com o cadastro separa concluído, recusa, falha e desistência, sem nada por identificar", () => {
    expect(read("scene.activate").outcomes).toEqual({ ok: 1, client: 3, server: 1, cancelled: 1 })
    expect(read("transcript.finish").outcomes).toEqual({ ok: 1, client: 1, failure: 1, server: 1 })
    expect(read("journal.consult").outcomes).toEqual({ ok: 1, client: 2, server: 1 })
    for (const operation of operations) {
        const { outcomes } = read(operation)
        expect(Object.keys(outcomes), operation).not.toContain("unknown")
        expect(Object.values(outcomes).reduce((sum, value) => sum + value, 0), operation).toBe(CAMPAIGN_SERVER_OPERATIONS[operation].length)
    }
})

it("as faixas de tempo chegam completas e acumuladas, e as etapas longas não publicam tempo aqui", () => {
    const limits = ["0.05", "0.1", "0.25", "0.5", "1", "2.5", "5", "10", "30", "+Inf"]
    for (const operation of operations) {
        const { buckets, seconds } = read(operation)
        if (CAMPAIGN_UNTIMED.has(operation)) {
            expect([buckets, seconds], operation).toEqual([[], undefined])
            continue
        }
        const total = CAMPAIGN_SERVER_OPERATIONS[operation].length
        expect(buckets.map(({ labels, value }) => [labels.le, value]), operation).toEqual(limits.map((le) => [le, Number(le) < 0.2 ? 0 : total]))
        expect(seconds, operation).toBeCloseTo(total * 0.2)
    }
})

/**
 * O que cada operação publicada deve virar no Opex, escrito à mão a partir dos épicos no GitHub (#353, #436 e #536), e não do cadastro:
 * nome, e épico › entrega › issue. Trocar duas operações no cadastro precisa falhar aqui.
 */
const EXPECTED: Record<string, [label: string, ...deliveries: string[]]> = {
    "format.save": ["Salvar formato da campanha", "DND-166 › DND-167 › 537"],
    "invite.accept": ["Aceitar convite", "DND-83 › DND-84 › 354"],
    "lobby.ready": ["Ficar pronto para a partida", "DND-166 › DND-171 › 541"],
    "member.leave": ["Sair da campanha", "DND-83 › DND-84 › 354"],
    "member.remove": ["Remover participante", "DND-83 › DND-84 › 354"],
    "sheet.link": ["Vincular ficha", "DND-83 › DND-85 › 355"],
    "npc.save": ["Salvar NPC ou pet", "DND-83 › DND-85 › 355"],
    "pregen.release": ["Liberar personagem preparado", "DND-166 › DND-168 › 538"],
    "table.join": ["Entrar na mesa", "DND-83 › DND-87 › 357", "DND-83 › DND-107 › 377", "DND-83 › DND-110 › 387"],
    "table.move": ["Mover tokens", "DND-83 › DND-88 › 358", "DND-83 › DND-95 › 365"],
    "table.draw": ["Desenhar na mesa", "DND-83 › DND-89 › 359", "DND-83 › DND-110 › 387"],
    "table.edit": ["Editar a mesa", "DND-83 › DND-88 › 358", "DND-83 › DND-95 › 365", "DND-83 › DND-96 › 366"],
    "table.history": ["Desfazer e refazer", "DND-83 › DND-109 › 386"],
    "table.explore": ["Editar a névoa", "DND-83 › DND-97 › 367"],
    "scene.activate": ["Ativar cena", "DND-83 › DND-87 › 357", "DND-123 › DND-131 › 444", "DND-123 › DND-159 › 513"],
    "scene.expose": ["Confirmar mapa Só mestre na mesa", "DND-83 › DND-87 › 357", "DND-123 › DND-159 › 513"],
    "dice.roll": ["Rolar dados", "DND-83 › DND-90 › 360", "DND-83 › DND-91 › 361", "DND-83 › DND-104 › 374"],
    "dice.check": ["Pedir teste", "DND-83 › DND-104 › 374"],
    "combat.command": ["Comandar o combate", "DND-83 › DND-92 › 362", "DND-123 › DND-137 › 450"],
    "call.admit": ["Autorizar entrada na chamada", "DND-83 › DND-93 › 363", "DND-83 › DND-94 › 364"],
    "recording.command": ["Comandar a gravação", "DND-83 › DND-100 › 370"],
    "recording.finish": ["Finalizar a gravação", "DND-83 › DND-100 › 370"],
    "transcript.queue": ["Transcrição automática na fila", "DND-83 › DND-101 › 371"],
    "transcript.start": ["Transcrever a pedido", "DND-83 › DND-101 › 371"],
    "transcript.retry": ["Tentar a transcrição de novo", "DND-83 › DND-101 › 371"],
    "transcript.finish": ["Terminar a transcrição", "DND-83 › DND-101 › 371"],
    "analysis.queue": ["Análise automática na fila", "DND-83 › DND-103 › 373"],
    "analysis.start": ["Analisar a pedido", "DND-83 › DND-103 › 373"],
    "analysis.retry": ["Tentar a análise de novo", "DND-83 › DND-103 › 373"],
    "analysis.reprocess": ["Refazer a análise", "DND-83 › DND-103 › 373"],
    "analysis.finish": ["Terminar a análise", "DND-83 › DND-103 › 373"],
    "analysis.review": ["Revisar a análise", "DND-83 › DND-103 › 373"],
    "analysis.publish": ["Publicar o resumo da sessão", "DND-83 › DND-103 › 373"],
    "journal.save": ["Gravar no Diário (Só mestre)", "DND-83 › DND-102 › 372"],
    "journal.publish": ["Publicar no Diário", "DND-83 › DND-102 › 372"],
    "journal.consult": ["Consultar o Diário", "DND-83 › DND-102 › 372"],
    "story.close": ["Decidir o rumo da história", "DND-166 › DND-173 › 543"],
    "story.publish": ["Publicar o final da história", "DND-166 › DND-173 › 543"],
    "pacing.use": ["Acompanhar o ritmo da partida", "DND-166 › DND-172 › 542"],
    "pacing.improvise": ["Improvisar no tempo com o Agente Opex", "DND-166 › DND-176 › 546"],
    "pacing.adapt": ["Adaptar o restante da partida", "DND-166 › DND-178 › 548"],
    "encounter.alternative": ["Usar uma saída do encontro", "DND-166 › DND-177 › 547"],
    "campaigns.table.open": ["Abrir a mesa até poder jogar", "DND-83 › DND-87 › 357", "DND-83 › DND-107 › 377", "DND-83 › DND-110 › 387"],
    "campaigns.table.scene": ["Trocar de cena até poder jogar", "DND-83 › DND-87 › 357", "DND-83 › DND-107 › 377"],
    "campaigns.table.reconnect": ["Reconectar a mesa", "DND-83 › DND-87 › 357", "DND-83 › DND-110 › 387"],
    "campaigns.table.command": ["Confirmar uma ação na mesa", "DND-83 › DND-88 › 358", "DND-83 › DND-89 › 359", "DND-83 › DND-110 › 387"],
    "campaigns.table.render": ["Desenhar a mesa", "DND-83 › DND-86 › 356", "DND-83 › DND-107 › 377"],
    "campaigns.call.join": ["Entrar na chamada", "DND-83 › DND-93 › 363", "DND-83 › DND-94 › 364"],
    "campaigns.call.reconnect": ["Reconectar a chamada", "DND-83 › DND-94 › 364"],
    "campaigns.pregen.claim": ["Escolher um personagem preparado", "DND-166 › DND-168 › 538"],
    "campaigns.lobby.update": ["Mostrar no lobby quem está pronto", "DND-166 › DND-171 › 541"],
    "campaigns.sheet.fit": ["Abrir a ficha na mesa", "DND-83 › DND-165 › 532"],
    "campaigns.sheet.zoom": ["Usar o zoom manual da ficha", "DND-83 › DND-165 › 532"],
    "campaigns.encounter.consult": ["Consultar as saídas do encontro", "DND-166 › DND-177 › 547"],
}

it("cada operação da amostra chega ao nome, à entrega, à issue e ao épico certos", () => {
    const deliveries: Record<string, string[]> = record.deliveries
    const tasks: Record<string, { issue: number; epic: string }> = record.tasks
    const labels = [...mapping.names, ...record.sdkNames]
    // Sai do texto publicado, como na coleta: o rótulo que o grupo aponta e o das operações do navegador.
    const seen = new Set([
        ...samplesOf(mapping.total.metric).map((sample) => sample.labels[mapping.operationLabel]!),
        ...samplesOf("app_operation_duration_seconds_count").filter(isCampaign).map((sample) => sample.labels.operation!),
    ])
    const reached = Object.fromEntries([...seen].map((operation) => [operation, [labels.find(({ value }) => value === operation)?.label, ...(deliveries[operation] ?? []).map((code) => `${tasks[code]?.epic} › ${code} › ${tasks[code]?.issue}`)]]))
    expect(reached).toEqual(EXPECTED)
    // Nada cadastrado que a amostra não use.
    expect(Object.keys(deliveries).sort()).toEqual([...seen].sort())
    expect(Object.keys(tasks).sort()).toEqual([...new Set(Object.values(deliveries).flat())].sort())
    // O Opex chega ao deploy por aqui: ambiente que publica o app e repositório dos commits.
    expect([record.project, record.environment, record.repository]).toEqual(["dndicas", "dndicas-prod", "nandobfer/dndicas"])
})

it("cada resultado é lido pelo que significa", () => {
    const outcomeOf = Object.fromEntries(mapping.total.outcomes.map(({ value, outcome }) => [value, outcome]))
    expect(outcomeOf).toEqual({ ok: "ok", partial: "failure", refused: "client", denied: "client", conflict: "client", error: "server", cancelled: "cancelled" })
})
