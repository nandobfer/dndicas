import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * DND-79: situação dos provedores, modelos e agentes vêm do módulo `/ia` da biblioteca `@nandobfer/integracoes`. O app
 * só lista os modelos de IMAGEM (Gerador de imagens), com o módulo de imagem sob demanda e cache por versão.
 */

const mocks = vi.hoisted(() => ({
    version: 'v1',
    imageListers: { gemini: vi.fn(), openai: vi.fn() },
}));

vi.mock('@/lib/integrations/config', () => ({ getIntegration: vi.fn(async () => ({ version: mocks.version })) }));
vi.mock('@/lib/ai/image', () => ({ IMAGE_MODEL_LISTERS: mocks.imageListers }));

import { listAiImageModels } from '@/lib/ai/catalog';

const model = (id: string) => ({ id, name: id, variants: [], group: null, contextWindow: null, free: false });

describe('lib/ai/catalog — modelos de imagem do app', () => {
    beforeEach(() => {
        mocks.imageListers.gemini.mockReset();
        mocks.imageListers.openai.mockReset();
    });

    it('lista pelo módulo de imagem do provedor e guarda em cache pela versão da integração', async () => {
        mocks.version = 'v-cache';
        mocks.imageListers.gemini.mockResolvedValue([model('imagen-4')]);
        await expect(listAiImageModels('gemini')).resolves.toEqual([model('imagen-4')]);
        await listAiImageModels('gemini');
        expect(mocks.imageListers.gemini).toHaveBeenCalledTimes(1);
        await listAiImageModels('gemini', { fresh: true });
        expect(mocks.imageListers.gemini).toHaveBeenCalledTimes(2);
        mocks.version = 'v-nova';
        await listAiImageModels('gemini');
        expect(mocks.imageListers.gemini).toHaveBeenCalledTimes(3);
    });

    it('propaga a falha do provedor sem cachear o erro', async () => {
        mocks.version = 'v-erro';
        mocks.imageListers.openai.mockRejectedValueOnce(new Error('HTTP 401')).mockResolvedValueOnce([model('gpt-image-1')]);
        await expect(listAiImageModels('openai')).rejects.toThrow('HTTP 401');
        await expect(listAiImageModels('openai')).resolves.toEqual([model('gpt-image-1')]);
    });
});
