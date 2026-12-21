import { createConfig } from './lib/config.mjs';
import { MODEL_REGISTRY, listPublicModels } from './lib/models.mjs';
import { createLogger } from './lib/logger.mjs';
import {
    createRuntimeEnvReader,
    checkAllowedMethod,
    jsonResponse,
    handleFunctionError,
} from './lib/http.mjs';

export const config = {
    path: '/api/health',
};

export function createHealthHandler({
    getEnv = createRuntimeEnvReader(),
    registry = MODEL_REGISTRY,
    logger = createLogger(),
    now = () => new Date(),
} = {}) {
    return async (req) => {
        const methodError = checkAllowedMethod(req, ['GET']);
        if (methodError) return methodError;

        try {
            const runtimeConfig = createConfig(getEnv);
            const publicModels = listPublicModels({
                registry,
                config: runtimeConfig,
                allowCandidates: runtimeConfig.allowCandidates,
                allowUnverified: runtimeConfig.allowUnverified,
            });

            return jsonResponse({
                status: 'ok',
                service: 'ai-chess-arena-api',
                timestamp: now().toISOString(),
                providersConfigured: runtimeConfig.getProviderStatus(),
                publicModelCount: publicModels.length,
            });
        } catch (error) {
            return handleFunctionError(error, logger, { endpoint: '/api/health' });
        }
    };
}

export default createHealthHandler();
