import mongoose from "mongoose"
import type { Summary, Interval } from "../recordings/types"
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
    storage: string
    days: number
    warning: boolean
    waiting: boolean
    next: number
    claim?: string
    until?: number
    finalizedAt?: number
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
}
const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>("campaign_recording_" + name)
export const sessions = () => collection<Recording>("sessions"),
    people = () => collection<Participant>("participants"),
    segments = () => collection<Segment>("segments"),
    events = () => collection<Event>("events")
export async function indexes() {
    await Promise.all([
        sessions().createIndex({ instance: 1, campaignId: 1 }, { unique: true, partialFilterExpression: { open: true } }),
        sessions().createIndex({ instance: 1, campaignId: 1, startedAt: -1 }),
        sessions().createIndex({ instance: 1, next: 1 }),
        sessions().createIndex({ instance: 1, audioStatus: 1, expiresAt: 1 }),
        segments().createIndex({ session: 1, interval: 1, room: 1, sid: 1 }, { unique: true, partialFilterExpression: { state: "live" } }),
        segments().createIndex({ egress: 1 }, { unique: true, sparse: true }),
        people().createIndex({ session: 1, member: 1 }, { unique: true }),
        events().createIndex({ session: 1, kind: 1 }),
        events().createIndex({ "candidates.session": 1 }, { sparse: true }),
    ])
}
