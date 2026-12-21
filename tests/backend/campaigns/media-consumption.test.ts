import { it, vi, expect } from "vitest"
import { generateAiImage } from "@/lib/ai/image"
const mocks = vi.hoisted(() => ({ record: vi.fn(), generate: vi.fn() }))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: mocks.record }))
vi.mock("@/lib/ai/openai", () => ({ createOpenaiProvider: async () => ({ provider: { image: () => ({}) }, currentKeyId: () => "key" }) }))
vi.mock("ai", () => ({ generateImage: mocks.generate }))
it("correlaciona duas respostas fora de ordem e pseudonimiza o solicitante no provedor", async () => {
    const user = "a".repeat(24),
        run = (key: string) =>
            generateAiImage({
                provider: "openai",
                model: "gpt-image-1",
                prompt: key,
                aspectRatio: key === "one" ? "3:2" : "2:3",
                endUser: user,
                dispatch: async () => {},
                consumption: { origin: "campaign-image", dedupKey: "campaign-image:" + key, subject: "mesa/" + key },
            })
    const result = (id: string, totalTokens: number) => ({
        image: { uint8Array: new Uint8Array([1]), mediaType: "image/png" },
        usage: { totalTokens },
        responses: [{ headers: { "x-request-id": id } }],
    })
    let finish!: () => void
    mocks.generate
        .mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(result("first", 15)))))
        .mockResolvedValueOnce(result("second", 7))
    const pending = run("one")
    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledOnce())
    expect((await run("two")).responseId).toBe("second")
    finish()
    expect((await pending).responseId).toBe("first")
    expect(mocks.record).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ dedupKey: "campaign-image:two", subject: "mesa/two", totalTokens: 7 }),
    )
    expect(mocks.record).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ dedupKey: "campaign-image:one", subject: "mesa/one", totalTokens: 15 }),
    )
    expect(JSON.stringify(mocks.generate.mock.calls)).not.toContain(user)
    expect(mocks.generate.mock.calls.map(([options]) => options.size)).toEqual(["1536x1024", "1024x1536"])
    expect(mocks.generate.mock.calls[0][0].providerOptions.openai.user).toMatch(/^[a-f0-9]{64}$/)
})
