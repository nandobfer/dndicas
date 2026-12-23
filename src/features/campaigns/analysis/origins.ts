/** De onde veio o que não é fala nem registro da mesa (DND-132). Módulo puro. */
export const originLabels = {
    summary: "Resumo do mestre",
    fact: "Fato do Escudo",
    note: "Anotação do Escudo",
    shared: "Nota do diário",
    manual: "Registrado na revisão",
} as const
export type EvidenceOrigin = keyof typeof originLabels
/** Só dá contexto: nunca comprova um fato nem aparece num texto que pode ser publicado. */
export const isPrivateOrigin = (from: EvidenceOrigin | undefined) => from === "note" || from === "shared"
