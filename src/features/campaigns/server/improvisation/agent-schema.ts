import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { z } from "zod"
import { OpexToolError } from "@/features/opex-agent/server/tools/define"
import { DIFFICULTIES } from "../../encounters/constants"
import { IMPROVISATION_KINDS, IMPROVISATION_LIMITS as L, IMPROVISED_RECORDS } from "../../improvisation/constants"
import type { ImprovisationContent, ImprovisedBlock, ImprovisedDifficulty, ImprovisedRecord } from "../../improvisation/schema"
import { PLAN_LIMITS } from "../../plan/constants"
import { ENCOUNTER_TYPES, PREP_LIMITS as P, TEXT_BLOCKS, type TextBlockKind } from "../../session-prep/constants"
import type { PrepContent, PrepContentOf, PrepRef } from "../../session-prep/schema"
import { emptyBlock, type PrepBlock } from "../../session-prep/types"

/**
 * O que o modelo escreve num improviso (DND-144) e como isso vira o conteúdo guardado. As listas são separadas por tipo, sem uniões: é o
 * formato que um modelo pequeno acerta. O erro diz sempre o campo.
 */

const long = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
const objectId = z.string().trim().toLowerCase().regex(/^[a-f0-9]{24}$/, "Use o id de 24 caracteres devolvido pelas ferramentas.")
export const uuid = z.string().trim().toLowerCase().pipe(z.uuid("Use o id exato devolvido pelas ferramentas."))
const field = (about: string) => long(P.field).optional().describe(about)
const ref = z.string().trim().max(60).optional().describe("De quem ou do que se fala: a `chave` de um registro deste improviso, o id de uma entrada do diário, ou `monstro:<id>`/`item:<id>` do catálogo. Omita se for só um nome")
const key = z.string().trim().min(1).max(40).regex(/^[a-z0-9-]+$/i, "Use só letras sem acento, números e hífen.")

/** Comum a todo trecho: qual do roteiro ele troca, ou qual deste improviso está sendo refeito. */
const place = {
    substitui: z.strictObject({ bloco: uuid, revisao: z.number().int().min(0) }).optional().describe("Para adaptar um trecho que já está no roteiro: o `bloco` e a `revisao` de get_campaign_script_scene. Campos omitidos ficam como estavam"),
    trecho: uuid.optional().describe("Só ao refazer um improviso: o id do trecho dele que continua. Campos omitidos ficam como estavam"),
}
const title = long(P.title)

export const improvisationInput = {
    titulo: long(L.title).min(1, "Dê um título."),
    registros: z
        .array(
            z.strictObject({
                chave: key.describe("Nome curto para citar este registro nos outros campos, ex.: `loja`"),
                tipo: z.enum(IMPROVISED_RECORDS).describe("npc, location (lugar, loja, cidade), faction, clue (pista ou rumor), item ou quest (missão)"),
                nome: long(L.title).min(1, "Dê um nome."),
                texto: long(L.text).default("").describe("Markdown do que o mestre pode contar"),
                segredo: long(L.secret).default("").describe("Só o mestre lê, para sempre: motivações, a verdade de um rumor"),
                estoque: z
                    .array(
                        z.strictObject({
                            item: long(L.itemName).min(1, "Dê um nome ao item."),
                            itemId: objectId.optional().describe("Id do item no catálogo, vindo da busca"),
                            preco: long(L.price).default("").describe("Ex.: `50 PO`"),
                            quantidade: z.number().int().min(0).max(L.quantity).nullable().default(null),
                        }),
                    )
                    .max(L.stock, `Até ${L.stock} itens.`)
                    .default([]),
                relacoes: z
                    .array(z.strictObject({ com: z.string().trim().min(1).max(60).describe("`chave` de outro registro deste improviso ou id de uma entrada do diário"), rotulo: long(L.label).min(1, "Diga qual é a relação.").describe("Ex.: `fica em`, `dona da loja`") }))
                    .max(L.relations)
                    .default([]),
            }),
        )
        .max(L.records)
        .default([])
        .describe("Entradas novas do diário. Nascem só para o mestre"),
    npcs: z
        .array(z.strictObject({ ...place, nome: title.optional(), registro: ref, quer: field("O que quer"), sabe: field("O que sabe"), esconde: field("O que esconde"), atitude: field("Atitude com o grupo"), interpretar: field("Voz, gesto, jeito") }))
        .max(L.blocks)
        .default([])
        .describe("Trechos de NPC no roteiro da cena"),
    pistas: z
        .array(
            z.strictObject({
                ...place,
                nome: title.optional(),
                registro: ref,
                importante: z.boolean().optional(),
                verdade: field("A verdade, só para o mestre"),
                revela: field("O que revela aos jogadores"),
                caminhos: z
                    .array(z.strictObject({ texto: long(P.row).min(1, "Descreva o caminho."), fonte: ref, cena: uuid.optional() }))
                    .max(P.ways)
                    .optional()
                    .describe("Todas as formas de descobrir, inclusive as que já existiam"),
            }),
        )
        .max(L.blocks)
        .default([])
        .describe("Trechos de pista ou segredo"),
    encontros: z
        .array(
            z.strictObject({
                ...place,
                nome: title.optional(),
                registro: ref,
                natureza: z.enum(ENCOUNTER_TYPES).optional().describe("Perseguição: `exploration`"),
                participantes: z
                    .array(z.strictObject({ nome: title.min(1, "Dê um nome."), registro: ref, quantidade: z.number().int().min(1).max(P.count).default(1), papel: long(P.row).default("") }))
                    .max(P.participants)
                    .optional()
                    .describe("Criaturas do catálogo entram com `monstro:<id>`: é o que permite calcular a dificuldade"),
                emJogo: field("O que está em jogo"),
                lugar: field("O lugar e os obstáculos"),
                testes: z.array(long(P.row).min(1, "Descreva o teste.")).max(P.checks).optional().describe("Testes com CD e o que muda no sucesso e na falha"),
                estrategia: field("Como agem"),
                fuga: field("Como a fuga acontece ou termina"),
                acordo: field("Rendição ou acordo"),
                depois: field("O que muda depois"),
            }),
        )
        .max(L.blocks)
        .default([])
        .describe("Trechos de encontro: combate, social, investigação ou perseguição"),
    textos: z
        .array(
            z.strictObject({
                ...place,
                tipo: z.enum(TEXT_BLOCKS.filter((kind): kind is Exclude<TextBlockKind, "pace"> => kind !== "pace")).describe("aloud (ler em voz alta, sem segredos), development, notes (notas privadas), alternative, spotlight, hook (gancho), ending, recap, resume, opening"),
                titulo: title.optional(),
                texto: long(P.text).optional(),
            }),
        )
        .max(L.blocks)
        .default([])
        .describe("Trechos de texto do roteiro"),
    dificuldade: z.strictObject({ bloco: uuid, alvo: z.enum(DIFFICULTIES) }).optional().describe("Só para ajustar um encontro que já tem fichas: o servidor escolhe quem fica fora ou volta"),
}
const contentInput = z.strictObject(improvisationInput)
export type ImprovisationInput = z.output<typeof contentInput>

export const improvisationTarget = {
    tipo: z.enum(IMPROVISATION_KINDS).describe("npc, place (estabelecimento), merchant (comerciante, loja e estoque), rumor, chase (perseguição), encounter, scene (adaptar a cena), difficulty, clue (recuperar uma pista) ou consequences"),
    cena: uuid.optional().describe("Cena do roteiro. Omitida: a que está em jogo"),
}
export const destinationInput = z.strictObject({
    tipo: z.enum(["cena", "nova-cena", "mundo"]).describe("`cena`: uma cena que já existe; `nova-cena`: cria uma; `mundo`: só os registros, sem mexer no roteiro"),
    cena: uuid.optional().describe("Obrigatória em `cena`"),
    sessao: uuid.optional().describe("Em `nova-cena`. Omitida: a sessão do improviso"),
    titulo: long(PLAN_LIMITS.title).optional().describe("Obrigatório em `nova-cena`"),
})

/** Trechos trocados precisam continuar como o modelo os leu. */
function replaced(input: { bloco: string; revisao: number }, blocks: ReadonlyMap<string, PrepBlock>): NonNullable<ImprovisedBlock["replaces"]> {
    const block = blocks.get(input.bloco)
    if (!block || block.removed) throw new OpexToolError("O trecho em `substitui` não está no roteiro desta sessão. Leia a cena de novo com get_campaign_script_scene.")
    if (block.revision !== input.revisao) throw new OpexToolError(`O trecho “${block.content.title || block.id}” mudou depois da leitura. Leia a cena de novo com get_campaign_script_scene.`)
    return { id: block.id, revision: block.revision, before: block.content }
}

/** Monta o conteúdo guardado. `before` é o improviso que está sendo refeito: a mesma `chave` é o mesmo registro. */
export function contentFrom(input: ImprovisationInput, { before, blocks, difficulty }: { before: ImprovisationContent | null; blocks: ReadonlyMap<string, PrepBlock>; difficulty: ImprovisedDifficulty | null }): ImprovisationContent {
    const idOf = new Map(input.registros.map((row) => [row.chave, before?.records.find((record) => record.key === row.chave)?.id ?? new Types.ObjectId().toHexString()]))
    const refOf = (value: string | undefined): PrepRef | null => {
        if (!value) return null
        const own = idOf.get(value)
        if (own) return { type: "entry", id: own }
        const id = value.toLowerCase()
        const catalog = /^(monstro|item):([a-f0-9]{24})$/.exec(id)
        if (catalog) return { type: "catalog", kind: catalog[1] === "item" ? "item" : "monster", id: catalog[2]! }
        if (/^[a-f0-9]{24}$/.test(id)) return { type: "entry", id }
        throw new OpexToolError(`“${value}” não é a chave de um registro deste improviso, o id de uma entrada do diário nem \`monstro:<id>\`/\`item:<id>\`.`)
    }
    const entryOf = (value: string): string => {
        const found = refOf(value)
        if (found?.type !== "entry") throw new OpexToolError(`A relação com “${value}” precisa da chave de um registro deste improviso ou do id de uma entrada do diário.`)
        return found.id
    }
    const records = input.registros.map(
        (row): ImprovisedRecord => ({
            id: idOf.get(row.chave)!,
            key: row.chave,
            kind: row.tipo,
            title: row.nome,
            text: row.texto,
            secret: row.segredo,
            stock: row.estoque.map((item) => ({ id: randomUUID(), name: item.item, itemId: item.itemId ?? null, price: item.preco, quantity: item.quantidade })),
            relations: row.relacoes.map(({ com, rotulo }) => ({ entryId: entryOf(com), label: rotulo })),
        }),
    )

    /** O trecho e o que ele tinha: do roteiro, do improviso anterior ou em branco. */
    const block = <K extends PrepContent["kind"]>(kind: K, row: { substitui?: { bloco: string; revisao: number }; trecho?: string }, build: (base: PrepContentOf<K>) => PrepContentOf<K>): ImprovisedBlock => {
        const old = row.trecho ? before?.blocks.find((item) => item.id === row.trecho) : undefined
        if (row.trecho && !old) throw new OpexToolError("O `trecho` informado não é deste improviso.")
        const replaces = row.substitui ? replaced(row.substitui, blocks) : (old?.replaces ?? null)
        const base = old?.content ?? replaces?.before ?? emptyBlock(kind)
        if (base.kind !== kind) throw new OpexToolError(`O tipo de um trecho não muda: este é “${base.kind}”.`)
        return { id: old?.id ?? randomUUID(), replaces, content: build(base as PrepContentOf<K>) as PrepContent }
    }
    const refOr = (value: string | undefined, now: PrepRef | null) => (value === undefined ? now : refOf(value))
    return {
        title: input.titulo,
        records,
        blocks: [
            ...input.textos.map((row) => block(row.tipo, row, (base) => ({ ...base, title: row.titulo ?? base.title, text: row.texto ?? base.text }))),
            ...input.npcs.map((row) =>
                block("npc", row, (base) => ({ ...base, title: row.nome ?? base.title, ref: refOr(row.registro, base.ref), objective: row.quer ?? base.objective, knows: row.sabe ?? base.knows, hides: row.esconde ?? base.hides, attitude: row.atitude ?? base.attitude, play: row.interpretar ?? base.play })),
            ),
            ...input.pistas.map((row) =>
                block("clue", row, (base) => ({
                    ...base,
                    title: row.nome ?? base.title,
                    ref: refOr(row.registro, base.ref),
                    important: row.importante ?? base.important,
                    truth: row.verdade ?? base.truth,
                    reveals: row.revela ?? base.reveals,
                    ways: row.caminhos?.map((way) => ({ id: randomUUID(), text: way.texto, source: refOf(way.fonte), sceneId: way.cena ?? null })) ?? base.ways,
                })),
            ),
            ...input.encontros.map((row) =>
                block("encounter", row, (base) => ({
                    ...base,
                    title: row.nome ?? base.title,
                    ref: refOr(row.registro, base.ref),
                    type: row.natureza ?? base.type,
                    // O mesmo participante guarda a identidade: é por ela que o Elenco sabe quem já tem ficha.
                    participants: row.participantes?.map((item) => ({ id: base.participants.find((old) => old.name === item.nome)?.id ?? randomUUID(), name: item.nome, ref: refOr(item.registro, base.participants.find((old) => old.name === item.nome)?.ref ?? null), count: item.quantidade, role: item.papel })) ?? base.participants,
                    objective: row.emJogo ?? base.objective,
                    terrain: row.lugar ?? base.terrain,
                    checks: row.testes?.map((text) => ({ id: randomUUID(), text })) ?? base.checks,
                    strategies: row.estrategia ?? base.strategies,
                    escape: row.fuga ?? base.escape,
                    surrender: row.acordo ?? base.surrender,
                    effects: row.depois ?? base.effects,
                })),
            ),
        ],
        difficulty: difficulty ?? before?.difficulty ?? null,
    }
}
