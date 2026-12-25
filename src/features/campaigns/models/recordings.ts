import mongoose from "mongoose"
import type { Summary, Interval } from "../recordings/types"
import type { TranscriptStatus, Uncertain, FailureCode, CharacterRef, Suggestion } from "../recordings/transcript-types"
export type Recording = Omit<Summary, "id"> & {
    _id: string
    instance: string
    campaignId: string
    createdBy: string
    open: boolean
    intervals: (Interval & { cutoff?: number })[]
    endRequestedAt?: number
    retryAudio?: boolean
    lateTracks?: boolean
    /** Enfileiramento da transcrição pendente (DND-101), gravado junto com o áudio pronto e limpo ao enfileirar. */
    transcribe?: string
    storage: string
    days: number
    warning: boolean
    waiting: boolean
    next: number
    claim?: string
    until?: number
    finalizedAt?: number
    /** Não resta áudio a recuperar: pronto, com lacuna, perdido ou excluído (DND-108). */
    finishedAt?: number
    audioDeletedAt?: number
    attempts?: number
    gaps?: number
    valid?: number
}
export type Participant = {
    _id: string
    session: string
    member: string
    user: string
    name: string
    color: string
    role: string
    periods: (Interval & { identity: string; room: string })[]
}
export type Segment = {
    _id: string
    session: string
    member: string
    identity: string
    room: string
    sid: string
    interval: number
    requested: number
    egress?: string
    state: "live" | "process" | "ready" | "gap"
    start?: number
    end?: number
    cut?: number
    stoppedAt?: number
    bytes?: number
    attempts?: number
    clean?: boolean
}
/** Entrada do diário que uma aprovação gravou (DND-103). `warning` só existe depois da tentativa de publicar. */
/** `publish` e `warning` só existem nas operações de antes da DND-153. */
export type AppliedEntry = { id: string; revision: number; publish?: boolean; warning?: string | null }
type Event = {
    _id: string
    session: string
    campaignId: string
    kind: string
    at: number
    track?: { room: string; identity: string; sid: string; member: string; interval: number }
    joinedAt?: number
    candidates?: { session: string; interval: number; member: string }[]
    admission?: { room: string; identity: string; member: string; expires: number }
    title?: string
    actor?: string
    revision?: number
    entry?: AppliedEntry
}
/** Transcrição da sessão (DND-101): `_id` = id da sessão. */
export type TranscriptDoc = {
    _id: string
    instance: string
    campaignId: string
    createdBy: string
    status: TranscriptStatus
    revision: number
    next: number
    claim?: string
    until?: number
    attempts?: number
    /** Fala já enviada ao provedor (ms), para o limite por sessão. */
    spoken: number
    /** Passada de sugestão de personagem pendente. */
    attribution?: boolean
    /** Geração da fila: muda quando entram faixas novas, invalidando uma conclusão em andamento. */
    generation?: number
    /** Enfileiramento da análise pendente (DND-103), gravado junto com o fim da transcrição e limpo ao enfileirar. */
    analyze?: string
    notifiedAt?: number
    /** Horários da tentativa atual (DND-108): entrada na fila, primeiro processamento e fim. Ausentes nos registros antigos. */
    queuedAt?: number
    startedAt?: number
    finishedAt?: number
    createdAt: number
    updatedAt: number
}
export type TrackDoc = {
    _id: string
    instance: string
    session: string
    member: string
    state: "pending" | "planned" | "done" | "partial" | "expired" | "skipped"
    attempts: number
    next: number
    claim?: string
    until?: number
    chunks?: number
    /** Volume médio da faixa (dB), para a marca de eco. */
    volume?: number | null
    /** Bordas forçadas (`<n>-<n+1>`) cujo recorte compartilhado já foi reservado no limite da sessão. */
    bridges?: string[]
}
export type ChunkDoc = {
    _id: string
    session: string
    segment: string
    member: string
    n: number
    start: number
    end: number
    own: { start: number; end: number }
    forced: { start: boolean; end: boolean }
    state: "pending" | "done" | "empty" | "failed" | "expired" | "skipped"
    attempts: number
    next: number
    /** Duração já reservada no limite de minutos da sessão (uma vez por trecho). */
    counted?: boolean
    /** O provedor devolveu marcação de tempo (segmentos): a borda com o vizinho é reconciliada pelo tempo. */
    timed?: boolean
    code?: FailureCode
    provider?: string
    model?: string
    mode?: string
}
export type LineDoc = {
    _id: string
    session: string
    chunk: string
    member: string
    at: number
    end: number
    machine: { text: string }
    edit?: { text?: string; speaker?: string; character?: CharacterRef | null }
    auto?: { character: CharacterRef }
    suggestion?: Suggestion
    uncertain: Uncertain[]
    search: string
    attributed: boolean
    revision: number
}
export type EditDoc = {
    _id: string
    /** Chave de idempotência (`instância:campanha:operação`), igual para as linhas de um lote. */
    operation: string
    session: string
    line: string
    actor: string
    at: number
    revision: number
    kind: "edit" | "attribution" | "confirm"
    changes: { field: "text" | "speaker" | "character"; before: string | null; after: string | null }[]
}
const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>("campaign_recording_" + name)
export const sessions = () => collection<Recording>("sessions"),
    people = () => collection<Participant>("participants"),
    segments = () => collection<Segment>("segments"),
    events = () => collection<Event>("events"),
    transcripts = () => collection<TranscriptDoc>("transcripts"),
    tracks = () => collection<TrackDoc>("tracks"),
    chunks = () => collection<ChunkDoc>("chunks"),
    lines = () => collection<LineDoc>("lines"),
    edits = () => collection<EditDoc>("edits")
export async function indexes() {
    await Promise.all([
        sessions().createIndex({ instance: 1, campaignId: 1 }, { unique: true, partialFilterExpression: { open: true } }),
        sessions().createIndex({ instance: 1, campaignId: 1, startedAt: -1 }),
        sessions().createIndex({ instance: 1, next: 1 }),
        sessions().createIndex({ instance: 1, audioStatus: 1, expiresAt: 1 }),
        sessions().createIndex({ instance: 1, transcribe: 1 }, { partialFilterExpression: { transcribe: { $exists: true } } }),
        segments().createIndex({ session: 1, interval: 1, room: 1, sid: 1 }, { unique: true, partialFilterExpression: { state: "live" } }),
        segments().createIndex({ egress: 1 }, { unique: true, sparse: true }),
        people().createIndex({ session: 1, member: 1 }, { unique: true }),
        events().createIndex({ session: 1, kind: 1 }),
        events().createIndex({ "candidates.session": 1 }, { sparse: true }),
        transcripts().createIndex({ instance: 1, next: 1 }),
        transcripts().createIndex({ instance: 1, analyze: 1 }, { partialFilterExpression: { analyze: { $exists: true } } }),
        tracks().createIndex({ instance: 1, next: 1 }),
        tracks().createIndex({ session: 1, state: 1 }),
        chunks().createIndex({ segment: 1, state: 1 }),
        chunks().createIndex({ session: 1, state: 1 }),
        lines().createIndex({ session: 1, at: 1, _id: 1 }),
        lines().createIndex({ session: 1, attributed: 1 }),
        edits().createIndex({ session: 1, line: 1, at: -1 }),
        edits().createIndex({ operation: 1 }),
    ])
}
