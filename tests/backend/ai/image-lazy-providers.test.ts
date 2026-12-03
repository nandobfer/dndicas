import { beforeEach, describe, expect, it, vi } from 'vitest';

// A SDK `ai` e os provedores entram sob demanda em `image.ts`: o mock vale para o `import()`
// dinâmico do mesmo jeito que para o import estático.
const mocks = vi.hoisted(() => ({
    geminiFactory: vi.fn(),
    openaiFactory: vi.fn(),
    generateImage: vi.fn(),
    recordAiConsumption: vi.fn(async () => undefined),
    debugFetch: vi.fn(),
    keys: [] as { id: string; name: string; apiKey: string }[],
}));

vi.mock('@/lib/ai/gemini', () => ({ createGeminiProvider: mocks.geminiFactory, GEMINI_API_URL: 'https://gemini.test/v1beta' }));
vi.mock('@/lib/ai/openai', () => ({ createOpenaiProvider: mocks.openaiFactory, OPENAI_API_URL: 'https://openai.test/v1' }));
vi.mock('@/lib/ai/consumption', () => ({ recordAiConsumption: mocks.recordAiConsumption }));
// Chaveiro (DND-79): as chaves em uso, na ordem; uma que responde 401/403/429 cede a vez à seguinte.
vi.mock('@nandobfer/integracoes/modules/integrations/ia/ai/api-keys', () => ({
    fetchWithKeyFailover: vi.fn(async (_id: string, _label: string, call: (key: { id: string; name: string; apiKey: string }) => Promise<Response>, options?: { keys?: { id: string; name: string; apiKey: string }[] }) => {
        let last: { response: Response; key: { id: string; name: string; apiKey: string } } | null = null;
        for (const key of options?.keys ?? mocks.keys) {
            const response = await call(key);
            last = { response, key };
            if (![401, 403, 429].includes(response.status)) return last;
        }
        return last!;
    }),
}));
vi.mock('@/lib/integrations/debug', () => ({ debugFetch: mocks.debugFetch, integrationDebug: vi.fn(() => false) }));
vi.mock('ai', () => ({ generateImage: mocks.generateImage }));

import { AiProviderError } from '@/lib/ai/errors';
import { IMAGE_MODEL_LISTERS, generateAiImage, imageModelSupportsReferences } from '@/lib/ai/image';

const providerFor = (provider: string) => ({ image: (modelId: string) => ({ provider, modelId }) });
const imageResult = { image: { uint8Array: new Uint8Array([1, 2, 3]), mediaType: 'image/webp' }, usage: { inputTokens: 4, outputTokens: 1, totalTokens: 5 } };

describe('lib/ai/image — provedores sob demanda', () => {
    beforeEach(() => {
        mocks.geminiFactory.mockResolvedValue({ provider: providerFor('gemini'), currentKeyId: () => 'key_1' });
        mocks.openaiFactory.mockResolvedValue({ provider: providerFor('openai'), currentKeyId: () => 'key_1' });
        mocks.generateImage.mockResolvedValue(imageResult);
    });

    it('gera pelo Gemini carregando só o Gemini e repassa modelo, prompt e proporção', async () => {
        const result = await generateAiImage({ provider: 'gemini', model: 'imagen-x', prompt: 'um dragão', aspectRatio: '16:9', consumption: { origin: 'teste' } });

        expect(mocks.geminiFactory).toHaveBeenCalledTimes(1);
        expect(mocks.openaiFactory).not.toHaveBeenCalled();
        expect(mocks.generateImage).toHaveBeenCalledWith(
            expect.objectContaining({ model: { provider: 'gemini', modelId: 'imagen-x' }, prompt: 'um dragão', n: 1, aspectRatio: '16:9' }),
        );
        expect(result.buffer).toEqual(Buffer.from([1, 2, 3]));
        expect(result.mimeType).toBe('image/webp');
        expect(mocks.recordAiConsumption).toHaveBeenCalledWith(expect.objectContaining({ provider: 'gemini', origin: 'teste', model: 'imagen-x', totalTokens: 5, apiKeyId: 'key_1' }));
    });

    it('gera pela OpenAI carregando só a OpenAI, sem proporção', async () => {
        await generateAiImage({ provider: 'openai', model: 'gpt-image-1', prompt: 'um elfo', aspectRatio: '1:1' });

        expect(mocks.openaiFactory).toHaveBeenCalledTimes(1);
        expect(mocks.geminiFactory).not.toHaveBeenCalled();
        const options = mocks.generateImage.mock.calls[0][0];
        expect(options).toMatchObject({ model: { provider: 'openai', modelId: 'gpt-image-1' }, prompt: 'um elfo' });
        expect(options).not.toHaveProperty('aspectRatio');
        expect(mocks.recordAiConsumption).not.toHaveBeenCalled();
    });

    it('converte a falha do provedor em AiProviderError com mensagem pt-BR', async () => {
        mocks.generateImage.mockRejectedValue(new Error('HTTP 500'));

        const error = await generateAiImage({ provider: 'openai', model: 'gpt-image-1', prompt: 'x' }).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(AiProviderError);
        expect((error as Error).message).toBe('O OpenAI não gerou a imagem: HTTP 500');
    });

    it('mantém o AiProviderError da criação do provedor', async () => {
        mocks.geminiFactory.mockRejectedValue(new AiProviderError('Gemini sem API key'));

        await expect(generateAiImage({ provider: 'gemini', model: 'imagen-x', prompt: 'x' })).rejects.toThrow('Gemini sem API key');
        expect(mocks.generateImage).not.toHaveBeenCalled();
    });

    it('lista os modelos de imagem usando a URL do provedor carregada sob demanda', async () => {
        mocks.debugFetch.mockReset();
        mocks.keys = [{ id: 'key_1', name: 'Principal', apiKey: 'k' }];
        mocks.debugFetch.mockResolvedValueOnce(
            new Response(JSON.stringify({ models: [{ name: 'models/imagen-4.0-generate-001' }, { name: 'models/gemini-2.5-pro' }] }), { status: 200 }),
        );
        mocks.debugFetch.mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'gpt-image-1' }, { id: 'gpt-5' }] }), { status: 200 }));

        await expect(IMAGE_MODEL_LISTERS.gemini()).resolves.toEqual([expect.objectContaining({ id: 'imagen-4.0-generate-001' })]);
        await expect(IMAGE_MODEL_LISTERS.openai()).resolves.toEqual([expect.objectContaining({ id: 'gpt-image-1' })]);
        expect(mocks.debugFetch.mock.calls[0][2]).toMatch(/^https:\/\/gemini\.test\/v1beta\/models\?/);
        expect(mocks.debugFetch.mock.calls[1][2]).toBe('https://openai.test/v1/models');
    });

    it('com a chave principal recusada, a listagem passa para a próxima chave em uso (failover do chaveiro)', async () => {
        mocks.debugFetch.mockReset();
        mocks.keys = [
            { id: 'key_1', name: 'Principal', apiKey: 'recusada' },
            { id: 'key_2', name: 'Reserva', apiKey: 'valida' },
        ];
        mocks.debugFetch.mockResolvedValueOnce(new Response('{}', { status: 401 }));
        mocks.debugFetch.mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'gpt-image-1' }] }), { status: 200 }));

        await expect(IMAGE_MODEL_LISTERS.openai()).resolves.toEqual([expect.objectContaining({ id: 'gpt-image-1' })]);
        expect(mocks.debugFetch.mock.calls.map((call) => call[3].headers.Authorization)).toEqual(['Bearer recusada', 'Bearer valida']);
    });

    it('imagens de referência vão no prompt só quando o modelo aceita imagens de entrada', async () => {
        const references = [{ data: new Uint8Array([7]), mediaType: 'image/png' }];
        const withRefs = await generateAiImage({ provider: 'gemini', model: 'gemini-2.5-flash-image', prompt: 'a taverna', referenceImages: references });
        expect(mocks.generateImage.mock.calls.at(-1)![0].prompt).toEqual({ text: 'a taverna', images: [references[0]!.data] });
        expect(withRefs.referencesUsed).toBe(1);

        const imagen = await generateAiImage({ provider: 'gemini', model: 'imagen-4.0-generate-001', prompt: 'a taverna', referenceImages: references });
        expect(mocks.generateImage.mock.calls.at(-1)![0].prompt).toBe('a taverna');
        expect(imagen.referencesUsed).toBe(0);

        expect(imageModelSupportsReferences('openai', 'gpt-image-1')).toBe(true);
        expect(imageModelSupportsReferences('openai', 'dall-e-3')).toBe(false);
        expect(imageModelSupportsReferences('gemini', 'imagen-4.0-generate-001')).toBe(false);
    });
});
