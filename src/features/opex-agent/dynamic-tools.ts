/**
 * Ferramentas sob demanda do Agente Opex (padrão da OPE-267 do Opex e da ZC-91 do Zaturno) — módulo PURO (tela e
 * servidor): nomes e textos das duas meta-ferramentas e os modos de entrega. A ponte do turno fica em
 * `server/dynamic-tools.ts`; a busca, o bloco do prompt e o orçamento vêm da lib `@nandobfer/integracoes`.
 */

export const OPEX_TOOL_SEARCH = "ferramentas_buscar"
export const OPEX_TOOL_EXECUTE = "ferramenta_executar"
export const OPEX_META_TOOL_NAMES: readonly string[] = [OPEX_TOOL_SEARCH, OPEX_TOOL_EXECUTE]

export const isOpexMetaTool = (name: string) => OPEX_META_TOOL_NAMES.includes(name)

/** Modos de entrega: sob demanda (lista fixa + busca e proxy) ou todas em toda etapa. */
export const OPEX_TOOL_LOADING_MODES = ["dynamic", "full"] as const
export type OpexToolLoading = (typeof OPEX_TOOL_LOADING_MODES)[number]
export const DEFAULT_OPEX_TOOL_LOADING: OpexToolLoading = "dynamic"

export const OPEX_TOOL_LOADING_LABELS: Record<OpexToolLoading, { label: string; description: string }> = {
    dynamic: {
        label: "Sob demanda",
        description: "O modelo recebe só o núcleo (contexto, documentação, catálogo, arquivos e, dentro de uma campanha, o diário) e busca as demais ferramentas quando precisa: menos tokens por etapa.",
    },
    full: { label: "Todas", description: "Todas as ferramentas ligadas vão ao modelo em toda etapa. Use para comparar ou se o modelo errar a busca." },
}

export const OPEX_META_TOOL_INFO: readonly { name: string; label: string; description: string }[] = [
    { name: OPEX_TOOL_SEARCH, label: "Buscar ferramentas", description: "Procura, entre as ferramentas permitidas a quem conversa, as que atendem ao pedido e devolve o esquema de entrada de cada uma." },
    { name: OPEX_TOOL_EXECUTE, label: "Executar ferramenta", description: "Executa pelo nome uma ferramenta encontrada na busca, com a mesma permissão, confirmação e auditoria da chamada direta." },
]

export const OPEX_META_TOOL_LOCKED_REASON = "Infraestrutura das ferramentas sob demanda: fica sempre ligada e nunca pede confirmação (a ferramenta executada por ela segue a confirmação dela)."
