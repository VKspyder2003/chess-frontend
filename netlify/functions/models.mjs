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
    path: '/api/models',
};

export function createModelsHandler({
    getEnv = createRuntimeEnvReader(),
    registry = MODEL_REGISTRY,
    logger = createLogger(),
} = {}) {
    return async (req) => {
        const methodError = checkAllowedMethod(req, ['GET']);
        if (methodError) return methodError;

        try {
            const runtimeConfig = createConfig(getEnv);
            const models = listPublicModels({
                registry,
                config: runtimeConfig,
                allowCandidates: runtimeConfig.allowCandidates,
                allowUnverified: runtimeConfig.allowUnverified,
            });
            const providerStatus = runtimeConfig.getProviderStatus();

            return jsonResponse({
                models,
                providers: {
                    groq: { credentialsConfigured: providerStatus.groq },
                    openrouter: { credentialsConfigured: providerStatus.openrouter },
                    openai: { credentialsConfigured: providerStatus.openai },
                },
            });
        } catch (error) {
            return handleFunctionError(error, logger, { endpoint: '/api/models' });
        }
    };
}

export default createModelsHandler();
