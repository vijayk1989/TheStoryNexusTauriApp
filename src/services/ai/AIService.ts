import { AIModel, AIProvider, AISettings, AllowedModel, LocalAIRuntime, GenerationMessage, PromptReasoningSettings } from '@/types/story';
import { googleMessageContents, messageText, validateImageModel } from './multimodal';
import { db } from '../database';
import OpenAI from 'openai';
import { GoogleGenAI } from '@google/genai';
import {
    DEFAULT_LOCAL_RUNTIME,
    getLocalApiUrl,
    getLocalModelsUrl,
    getLocalRuntime,
    getLocalRuntimePreset,
    normalizeLocalModels,
} from './localRuntime';
import { createThinkingStreamFilter } from '@/lib/thinking';
import { ensureResponseRuleDefaults } from '@/features/response-rules/responseRuleDefaults';

export class AIService {
    private static instance: AIService;
    private settings: AISettings | null = null;
    private openRouter: OpenAI | null = null;
    private nanoGPT: OpenAI | null = null;
    private openAI: OpenAI | null = null;
    private openAICompatibleUrl: string | null = null;
    private openAICompatibleKey: string | null = null;
    private googleAI: GoogleGenAI | null = null;
    private abortController: AbortController | null = null;
    private initializePromise: Promise<void> | null = null;
    private sessionStopped = false;
    private isolatedSession = false;

    private constructor() { }

    static async createSession(): Promise<AIService> {
        const session = new AIService();
        session.isolatedSession = true;
        await session.initialize();
        return session;
    }

    static getInstance(): AIService {
        if (!AIService.instance) {
            AIService.instance = new AIService();
        }
        return AIService.instance;
    }

    async initialize() {
        if (this.initializePromise) {
            return this.initializePromise;
        }

        this.initializePromise = this.initializeInternal().finally(() => {
            this.initializePromise = null;
        });
        return this.initializePromise;
    }

    private async initializeInternal() {
        // Load or create settings
        const settings = await db.aiSettings.toArray();
        this.settings = this.selectSettings(settings) || await this.createInitialSettings();
        this.settings = await ensureResponseRuleDefaults(this.settings.id) || this.settings;
        // Initialize provider clients/values based on loaded settings
        this.initializeOpenAI();
        this.initializeOpenRouter();
        this.initializeNanoGPT();
        this.initializeOpenAICompatible();
        this.initializeGoogle();
    }

    private selectSettings(settings: AISettings[]): AISettings | undefined {
        return settings.find(item =>
            item.openrouterKey?.trim() ||
            item.openaiKey?.trim() ||
            item.nanogptKey?.trim() ||
            item.googleKey?.trim() ||
            (item.openaiCompatibleKey?.trim() && item.openaiCompatibleUrl?.trim())
        ) || settings[0];
    }

    private async createInitialSettings(): Promise<AISettings> {
        const localModels = await this.fetchLocalModels();
        const settings: AISettings = {
            id: crypto.randomUUID(),
            createdAt: new Date(),
            localRuntime: DEFAULT_LOCAL_RUNTIME,
            localApiUrl: getLocalRuntimePreset(DEFAULT_LOCAL_RUNTIME).apiUrl,
            localModelsUrl: getLocalRuntimePreset(DEFAULT_LOCAL_RUNTIME).modelsUrl,
            availableModels: localModels,
        };
        await db.aiSettings.add(settings);
        return settings;
    }

    private async fetchLocalModels(): Promise<AIModel[]> {
        try {
            const runtime = getLocalRuntime(this.settings);
            const modelsUrl = getLocalModelsUrl(this.settings);
            console.log(`[AIService] Fetching local models for ${runtime} from: ${modelsUrl}`);

            const response = await fetch(modelsUrl);
            if (!response.ok) {
                console.error(`[AIService] Failed to fetch local models: ${response.status} ${response.statusText}`);
                throw new Error('Failed to fetch local models');
            }

            const result = await response.json();
            const models = normalizeLocalModels(result, runtime);

            console.log(`[AIService] Mapped ${models.length} local models`);
            if (models.length === 0) {
                throw new Error('No local models returned');
            }
            return models;
        } catch (error) {
            console.warn('[AIService] Failed to fetch local models:', error);
            // Fallback to default model if fetch fails
            console.log('[AIService] Using fallback local model');
            return [{
                id: 'local',
                name: 'Local Model',
                provider: 'local',
                contextLength: 32768,
                enabled: true
            }];
        }
    }

    private initializeOpenRouter() {
        if (!this.settings?.openrouterKey) return;

        this.openRouter = new OpenAI({
            baseURL: 'https://openrouter.ai/api/v1',
            apiKey: this.settings.openrouterKey,
            dangerouslyAllowBrowser: true,
            defaultHeaders: {
                'HTTP-Referer': 'http://localhost:5173',
                'X-Title': 'Story Forge Desktop',
            }
        });
    }

    private initializeNanoGPT() {
        if (!this.settings?.nanogptKey) return;

        this.nanoGPT = new OpenAI({
            baseURL: 'https://nano-gpt.com/api/v1',
            apiKey: this.settings.nanogptKey,
            dangerouslyAllowBrowser: true,
            defaultHeaders: {
                'HTTP-Referer': 'http://localhost:5173',
                'X-Title': 'Story Forge Desktop',
            }
        });
    }

    private initializeOpenAICompatible() {
        if (!this.settings?.openaiCompatibleKey || !this.settings?.openaiCompatibleUrl) return;

        // Store locally for fetch-based calls; we don't use the OpenAI SDK for arbitrary compatible endpoints
        this.openAICompatibleKey = this.settings.openaiCompatibleKey;
        this.openAICompatibleUrl = this.settings.openaiCompatibleUrl;
        console.log('[AIService] Initialized OpenAI-compatible provider', this.openAICompatibleUrl);
    }

    private initializeOpenAI() {
        if (!this.settings?.openaiKey) return;

        this.openAI = new OpenAI({
            apiKey: this.settings.openaiKey,
            dangerouslyAllowBrowser: true
        });
    }

    private usesMaxCompletionTokens(modelId: string): boolean {
        return /^(gpt-5|o1|o3|o4)(?:[-.]|$)/i.test(modelId);
    }

    private getReasoningEffort(reasoning?: PromptReasoningSettings): 'none' | 'medium' | undefined {
        if (!reasoning?.enabled) return undefined;
        return reasoning.useReasoning ? 'medium' : 'none';
    }

    private applyReasoningConfig(
        body: Record<string, any>,
        reasoning?: PromptReasoningSettings,
        options: { includeReasoningEffort?: boolean; includeReasoningObject?: boolean } = {}
    ) {
        const effort = this.getReasoningEffort(reasoning);
        if (!effort) return;

        if (options.includeReasoningObject !== false) {
            body.reasoning = { effort };
        }
        if (options.includeReasoningEffort) {
            body.reasoning_effort = effort;
        }
    }

    private initializeGoogle() {
        if (!this.settings?.googleKey) return;

        this.googleAI = new GoogleGenAI({ apiKey: this.settings.googleKey });
        console.log('[AIService] Initialized Google AI client');
    }

    async updateKey(provider: AIProvider, key: string) {
        if (!this.settings) throw new Error('AIService not initialized');

        console.log(`[AIService] Updating key for provider: ${provider}`);
        const update: Partial<AISettings> = {
            ...(provider === 'openai' && { openaiKey: key }),
            ...(provider === 'openrouter' && { openrouterKey: key }),
            ...(provider === 'nanogpt' && { nanogptKey: key }),
            ...(provider === 'openai_compatible' && { openaiCompatibleKey: key }),
            ...(provider === 'google' && { googleKey: key })
        };

        console.log(`[AIService] Updating database with new key for ${provider}`);
        await db.aiSettings.update(this.settings.id, update);
        Object.assign(this.settings, update);
        console.log(`[AIService] Key updated in memory and database`);

        // Initialize clients if needed
        if (provider === 'openrouter') {
            console.log(`[AIService] Initializing OpenRouter client`);
            this.initializeOpenRouter();
        } else if (provider === 'nanogpt') {
            console.log(`[AIService] Initializing NanoGPT client`);
            this.initializeNanoGPT();
        } else if (provider === 'openai') {
            console.log(`[AIService] Initializing OpenAI client`);
            this.initializeOpenAI();
        } else if (provider === 'openai_compatible') {
            console.log(`[AIService] Initializing OpenAI-compatible provider`);
            this.initializeOpenAICompatible();
        } else if (provider === 'google') {
            console.log(`[AIService] Initializing Google AI client`);
            this.initializeGoogle();
        }

        // Fetch available models when key is updated
        console.log(`[AIService] Fetching available models for ${provider} after key update`);
        await this.fetchAvailableModels(provider);
    }

    private async fetchAvailableModels(provider: AIProvider) {
        if (!this.settings) throw new Error('AIService not initialized');

        console.log(`[AIService] Fetching available models for provider: ${provider}`);
        try {
            let models: AIModel[] = [];

            switch (provider) {
                case 'local':
                    console.log(`[AIService] Fetching local models from: ${getLocalModelsUrl(this.settings)}`);
                    models = await this.fetchLocalModels();
                    break;
                case 'openai':
                    if (this.settings.openaiKey) {
                        console.log('[AIService] Fetching OpenAI models');
                        models = await this.fetchOpenAIModels();
                    }
                    break;
                case 'openrouter':
                    if (this.settings.openrouterKey) {
                        console.log('[AIService] Fetching OpenRouter models');
                        models = await this.fetchOpenRouterModels();
                    }
                    break;
                case 'nanogpt':
                    if (this.settings.nanogptKey) {
                        console.log('[AIService] Fetching NanoGPT models');
                        models = await this.fetchNanoGPTModels();
                    }
                    break;
                case 'openai_compatible':
                    if (this.settings.openaiCompatibleKey && this.settings.openaiCompatibleUrl) {
                        console.log('[AIService] Fetching OpenAI-compatible models');
                        models = await this.fetchOpenAICompatibleModels();
                    }
                    break;
                case 'google':
                    if (this.settings.googleKey) {
                        console.log('[AIService] Fetching Google AI models');
                        models = await this.fetchGoogleModels();
                    }
                    break;
            }

            console.log(`[AIService] Fetched ${models.length} models for ${provider}`);

            // Update only models from this provider, keep others
            const existingModels = this.settings.availableModels.filter(m => m.provider !== provider);
            const updatedModels = [...existingModels, ...models];

            console.log(`[AIService] Updating database with ${updatedModels.length} total models`);
            await db.aiSettings.update(this.settings.id, {
                availableModels: updatedModels,
                lastModelsFetch: new Date()
            });

            this.settings.availableModels = updatedModels;
            this.settings.lastModelsFetch = new Date();
            console.log(`[AIService] Models updated in memory and database`);
        } catch (error) {
            console.error('Error fetching models:', error);
            throw error;
        }
    }

    private async fetchOpenAIModels(): Promise<AIModel[]> {
        // Implementation for OpenAI models fetch
        const response = await fetch('https://api.openai.com/v1/models', {
            headers: {
                'Authorization': `Bearer ${this.settings?.openaiKey}`
            }
        });

        if (!response.ok) throw new Error('Failed to fetch OpenAI models');
        const data = await response.json();

        return data.data
            .filter((model: any) => model.id.startsWith('gpt'))
            .map((model: any) => ({
                id: model.id,
                name: model.id,
                provider: 'openai' as AIProvider,
                contextLength: model.context_length || 32768,
                enabled: true
            }));
    }

    private async fetchOpenRouterModels(): Promise<AIModel[]> {
        const response = await fetch('https://openrouter.ai/api/v1/models', {
            headers: {
                'Authorization': `Bearer ${this.settings?.openrouterKey}`
            }
        });

        if (!response.ok) throw new Error('Failed to fetch OpenRouter models');
        const data = await response.json();

        return data.data.map((model: any) => ({
            id: model.id,
            name: model.name,
            provider: 'openrouter' as AIProvider,
            contextLength: model.context_length,
            supportsImages: Array.isArray(model.architecture?.input_modalities) ? model.architecture.input_modalities.includes('image') : undefined,
            enabled: true
        }));
    }

    private async fetchNanoGPTModels(): Promise<AIModel[]> {
        const response = await fetch('https://nano-gpt.com/api/v1/models', {
            headers: {
                'Authorization': `Bearer ${this.settings?.nanogptKey}`
            }
        });

        if (!response.ok) throw new Error('Failed to fetch NanoGPT models');
        const data = await response.json();

        return data.data.map((model: any) => ({
            id: model.id,
            name: model.name || model.id,
            provider: 'nanogpt' as AIProvider,
            contextLength: model.context_length || 32768,
            supportsImages: typeof model.capabilities?.vision === 'boolean' ? model.capabilities.vision : undefined,
            enabled: true
        }));
    }

    private async fetchOpenAICompatibleModels(): Promise<AIModel[]> {
        const url = this.settings?.openaiCompatibleUrl;
        const key = this.settings?.openaiCompatibleKey;
        const customRoute = this.settings?.openaiCompatibleModelsRoute;
        if (!url || !key) throw new Error('OpenAI-compatible provider not configured');

        // Use custom route if provided, otherwise default to /models
        let endpoint: string;
        if (customRoute) {
            // If custom route starts with /, append to base URL, otherwise treat as full path
            endpoint = customRoute.startsWith('/') 
                ? (url.endsWith('/') ? `${url.slice(0, -1)}${customRoute}` : `${url}${customRoute}`)
                : customRoute;
        } else {
            endpoint = url.endsWith('/') ? `${url}models` : `${url}/models`;
        }

        const response = await fetch(endpoint, {
            headers: {
                'Authorization': `Bearer ${key}`
            }
        });

        if (!response.ok) throw new Error('Failed to fetch OpenAI-compatible models');
        const data = await response.json();

        // Support both { data: [] } and direct array responses
        const list = Array.isArray(data.data) ? data.data : (Array.isArray(data) ? data : []);

        return list.map((model: any) => ({
            id: model.id || model.name,
            name: model.name || model.id || String(model.id),
            provider: 'openai_compatible' as AIProvider,
            contextLength: model.context_length || model.max_context || 32768,
            supportsImages: typeof model.capabilities?.vision === 'boolean' ? model.capabilities.vision : undefined,
            enabled: true
        }));
    }

    private async fetchGoogleModels(): Promise<AIModel[]> {
        if (!this.googleAI) throw new Error('Google AI client not initialized');

        try {
            const pager = await this.googleAI.models.list({ config: { pageSize: 100 } });
            const models: AIModel[] = [];

            for await (const model of pager) {
                // Only include generative models (skip embedding models etc.)
                if (!model.name || !model.supportedActions?.includes('generateContent')) continue;

                // model.name is like "models/gemini-2.0-flash", extract the id part
                const modelId = model.name.replace('models/', '');
                models.push({
                    id: modelId,
                    name: model.displayName || modelId,
                    provider: 'google' as AIProvider,
                    contextLength: model.inputTokenLimit || 32768,
                    enabled: true
                });
            }

            console.log(`[AIService] Fetched ${models.length} Google AI models`);
            return models;
        } catch (error) {
            console.error('[AIService] Failed to fetch Google AI models:', error);
            throw error;
        }
    }

    async getAvailableModels(provider?: AIProvider, forceRefresh: boolean = true): Promise<AIModel[]> {
        if (!this.settings) throw new Error('AIService not initialized');

        console.log(`[AIService] getAvailableModels called for provider: ${provider || 'all'}, forceRefresh: ${forceRefresh}`);

        // Ensure settings are up to date
        const dbSettings = await db.aiSettings.get(this.settings.id);
        if (dbSettings) {
            console.log(`[AIService] Loaded settings from DB, last fetch: ${dbSettings.lastModelsFetch?.toISOString() || 'never'}`);
            this.settings = dbSettings;
        }

        // Check if we should fetch fresh models
        if (provider && forceRefresh) {
            console.log(`[AIService] Fetching fresh models for provider: ${provider}`);
            await this.fetchAvailableModels(provider);
        }

        const result = provider
            ? this.settings.availableModels.filter(m => m.provider === provider)
            : this.settings.availableModels;

        console.log(`[AIService] Returning ${result.length} models`);
        return result;
    }

    async generateWithLocalModel(
        messages: GenerationMessage[],
        temperature?: number,
        maxTokens: number = 2048,
        top_p?: number,
        top_k?: number,
        repetition_penalty?: number,
        min_p?: number,
        modelId?: string,
        reasoning?: PromptReasoningSettings
    ): Promise<Response> {
        if (!this.settings) throw new Error('AIService not initialized');
        await validateImageModel(messages, this.getGenerationModel({ provider: 'local', id: modelId || 'local', name: modelId || 'Local model' }), this.settings);

        // Create request body with optional parameters
        const requestBody: any = {
            messages,
            stream: true,
            model: this.resolveLocalModelId(modelId),
            max_tokens: maxTokens,
        };

        // Only add parameters if they are defined and not 0 (disabled)
        if (temperature !== undefined) {
            requestBody.temperature = temperature;
        }

        if (top_p !== undefined && top_p !== 0) {
            requestBody.top_p = top_p;
        }

        if (top_k !== undefined && top_k !== 0) {
            requestBody.top_k = top_k;
        }

        if (repetition_penalty !== undefined && repetition_penalty !== 0) {
            requestBody.repetition_penalty = repetition_penalty;
        }

        if (min_p !== undefined && min_p !== 0) {
            requestBody.min_p = min_p;
        }
        this.applyReasoningConfig(requestBody, reasoning, { includeReasoningEffort: true });

        this.abortController = this.createAbortController();

        const localApiUrl = getLocalApiUrl(this.settings);
        return fetch(`${localApiUrl}/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(requestBody),
            signal: this.abortController.signal,
        });
    }

    async testLocalDefaultModel(): Promise<string> {
        if (!this.settings) {
            await this.initialize();
        }
        if (!this.settings) throw new Error('AIService not initialized');

        let timeoutId: ReturnType<typeof setTimeout> | undefined;

        try {
            const responsePromise = this.generateWithLocalModel(
                [{ role: 'user', content: 'Reply with exactly this text: local test ok' }],
                0,
                4096,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                { enabled: true, useReasoning: false }
            );
            timeoutId = setTimeout(() => this.abortStream(), 60000);
            const response = await responsePromise;

            if (!response.ok) {
                const detail = await this.readResponseError(response);
                throw new Error(`Local AI test failed (${response.status}${response.statusText ? ` ${response.statusText}` : ''})${detail ? `: ${detail}` : ''}`);
            }

            let output = '';
            await new Promise<void>((resolve, reject) => {
                this.processStreamedResponse(
                    response,
                    (text) => {
                        output += text;
                    },
                    resolve,
                    reject
                );
            });

            const trimmed = output.trim();
            if (!trimmed) {
                throw new Error('Local AI test returned an empty response');
            }

            return trimmed;
        } finally {
            if (timeoutId) {
                clearTimeout(timeoutId);
            }
        }
    }

    private async readResponseError(response: Response): Promise<string> {
        try {
            const text = await response.text();
            return text.trim().slice(0, 300);
        } catch {
            return '';
        }
    }

    getGenerationModel(model: AllowedModel): AllowedModel {
        if (model.provider !== 'local') return { ...model };
        const id = `local/${this.resolveLocalModelId(model.id)}`;
        const available = this.settings?.availableModels.find((candidate) => candidate.provider === 'local' && candidate.id === id);
        return { id, provider: 'local', name: available?.name || id.replace(/^local\//, '') };
    }

    private resolveLocalModelId(modelId?: string): string {
        const runtime = getLocalRuntime(this.settings);
        const runtimeModelId = this.settings?.localModelIdByRuntime?.[runtime];
        const localModels = this.settings?.availableModels.filter(model => model.provider === 'local') || [];
        const requestedModelId = modelId && modelId !== 'local'
            ? `local/${modelId.replace(/^local\//, '')}`
            : undefined;
        const requestedModel = requestedModelId
            ? localModels.find(model => model.id === requestedModelId)
            : undefined;
        const savedRuntimeModelId = runtimeModelId
            ? `local/${runtimeModelId.replace(/^local\//, '')}`
            : undefined;
        const savedRuntimeModel = savedRuntimeModelId
            ? localModels.find(model => model.id === savedRuntimeModelId)
            : undefined;
        const configuredModelId = requestedModel?.id || savedRuntimeModel?.id || localModels[0]?.id;

        return (configuredModelId || 'local/llama-3.2-3b-instruct').replace(/^local\//, '');
    }

    async processStreamedResponse(
        response: Response,
        onToken: (text: string) => void,
        onComplete: () => void,
        onError: (error: Error) => void,
        onStatus?: (status: string) => void
    ) {
        if (!response.body) {
            return onError(new Error('Response body is null'));
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const thinkingFilter = createThinkingStreamFilter();
        let buffer = '';
        let completed = false;

        const complete = () => {
            if (!completed) {
                completed = true;
                const remainingText = thinkingFilter.flush();
                if (remainingText) {
                    onToken(remainingText);
                }
                onComplete();
            }
        };

        const processLine = (line: string): boolean => {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data: ')) return false;

            const data = trimmed.substring(6).trim();
            if (data === '[DONE]') {
                complete();
                return true;
            }

            try {
                const json = JSON.parse(data);
                if (json.tool_status) {
                    onStatus?.(json.tool_status);
                    return true;
                }

                const toolCalls = json.choices?.[0]?.delta?.tool_calls;
                if (toolCalls?.length) {
                    onStatus?.('searching_web');
                    return true;
                }

                const choice = json.choices?.[0];
                const text = choice?.delta?.content ??
                    choice?.message?.content ??
                    choice?.text ??
                    '';
                if (text) {
                    const visibleText = thinkingFilter.push(text);
                    if (visibleText) {
                        onToken(visibleText);
                    }
                }
            } catch {
                // Ignore malformed event payloads. Partial lines are buffered before this point.
            }

            return true;
        };

        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) {
                    buffer += decoder.decode();
                    if (buffer.trim()) {
                        processLine(buffer);
                    }
                    complete();
                    break;
                }

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() ?? '';

                for (const line of lines) {
                    if (processLine(line)) {
                        continue;
                    }
                    if (line.startsWith('data: ')) {
                        const data = line.substring(6);
                        if (data === '[DONE]') {
                            onComplete();
                            return;
                        }
                        try {
                            const json = JSON.parse(data);
                            // Handle tool_status (synthetic event for UI feedback)
                            if (json.tool_status) {
                                onStatus?.(json.tool_status);
                                continue;
                            }
                            // Handle tool_calls delta (accumulate for later execution)
                            const toolCalls = json.choices?.[0]?.delta?.tool_calls;
                            if (toolCalls?.length) {
                                // Forward as a synthetic status — the ChatInterface handles execution
                                onStatus?.('searching_web');
                                continue;
                            }
                            const text = json.choices[0]?.delta?.content || '';
                            if (text) {
                                onToken(text);
                            }
                        } catch (e) {
                            // Ignore parsing errors for non-JSON lines
                        }
                    }
                }
            }
        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                console.log('Stream reading aborted.');
                complete(); // Treat abort as completion of the stream from the client's perspective
            } else {
                onError(error as Error);
            }
        } finally {
            this.abortController = null;
        }
    }

    async generateWithOpenAI(
        messages: GenerationMessage[],
        modelId: string,
        temperature?: number,
        maxTokens: number = 2048,
        top_p?: number,
        top_k?: number,
        repetition_penalty?: number,
        min_p?: number,
        tools?: any[],
        reasoning?: PromptReasoningSettings
    ): Promise<Response> {
        if (!this.settings?.openaiKey) {
            throw new Error('OpenAI API key not set');
        }
        await validateImageModel(messages, { provider: 'openai', id: modelId, name: modelId }, this.settings);
        if (!this.openAI) {
            this.initializeOpenAI();
        }
        if (!this.openAI) {
            throw new Error('OpenAI client not initialized');
        }

        const body: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
            model: modelId,
            messages: messages as any[],
            stream: true,
        };
        if (this.usesMaxCompletionTokens(modelId)) {
            body.max_completion_tokens = maxTokens;
        } else {
            body.max_tokens = maxTokens;
        }

        // Add optional parameters if they are defined and not 0
        if (temperature !== undefined) { body.temperature = temperature; }
        if (top_p !== undefined && top_p !== 0) { body.top_p = top_p; }
        // top_k is not directly supported in the same way by OpenAI's API
        if (repetition_penalty !== undefined && repetition_penalty !== 0) { body.frequency_penalty = repetition_penalty; }
        // min_p is not a standard OpenAI parameter
        if (tools?.length) { (body as any).tools = tools; }
        this.applyReasoningConfig(body as Record<string, any>, reasoning, {
            includeReasoningObject: false,
            includeReasoningEffort: true,
        });

        this.abortController = this.createAbortController();

        try {
            const stream = await this.openAI.chat.completions.create(body as any, { signal: this.abortController.signal }) as any;

            const responseStream = new ReadableStream({
                async start(controller) {
                    try {
                        for await (const chunk of stream) {
                            const toolCalls = (chunk.choices[0]?.delta as any)?.tool_calls;
                            if (toolCalls?.length) {
                                const formattedChunk = `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: toolCalls } }] })}\n\n`;
                                controller.enqueue(new TextEncoder().encode(formattedChunk));
                            } else {
                                const content = chunk.choices[0]?.delta?.content || '';
                                if (content) {
                                    const formattedChunk = `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
                                    controller.enqueue(new TextEncoder().encode(formattedChunk));
                                }
                            }
                        }
                        controller.close();
                    } catch (error) {
                        if ((error as Error).name === 'AbortError') {
                            console.log('OpenAI stream aborted');
                            controller.close();
                        } else {
                            controller.error(error);
                        }
                    }
                }
            });

            return new Response(responseStream, {
                headers: { 'Content-Type': 'text/event-stream' }
            });

        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                console.log('OpenAI generation aborted');
                return new Response(null, { status: 204 }); // Return an empty response
            }
            console.error('Error generating with OpenAI:', error);
            throw error;
        }
    }

    async generateWithOpenRouter(
        messages: GenerationMessage[],
        modelId: string,
        temperature?: number,
        maxTokens: number = 2048,
        top_p?: number,
        top_k?: number,
        repetition_penalty?: number,
        min_p?: number,
        tools?: any[],
        reasoning?: PromptReasoningSettings
    ): Promise<Response> {
        if (!this.settings?.openrouterKey) {
            throw new Error('OpenRouter API key not set');
        }
        await validateImageModel(messages, { provider: 'openrouter', id: modelId, name: modelId }, this.settings);
        if (!this.openRouter) {
            this.initializeOpenRouter();
        }
        if (!this.openRouter) {
            throw new Error('OpenRouter client not initialized');
        }

        const body: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
            model: modelId,
            messages: messages as any[],
            max_tokens: maxTokens,
            stream: true,
        };

        // Add optional parameters if they are defined and not 0
        if (temperature !== undefined) { body.temperature = temperature; }
        if (top_p !== undefined && top_p !== 0) { body.top_p = top_p; }
        if (repetition_penalty !== undefined && repetition_penalty !== 0) { body.frequency_penalty = repetition_penalty; }
        // min_p and top_k are often included in transforms/routing, but we can pass them
        if (top_k !== undefined && top_k !== 0) {
            // This is a common way to pass extra params to OpenRouter
            Object.assign(body, { top_k });
        }
        if (min_p !== undefined && min_p !== 0) {
            Object.assign(body, { min_p });
        }
        if (tools?.length) { (body as any).tools = tools; }
        this.applyReasoningConfig(body as Record<string, any>, reasoning);

        this.abortController = this.createAbortController();

        try {
            const stream = await this.openRouter.chat.completions.create(body as any, { signal: this.abortController.signal }) as any;

            const responseStream = new ReadableStream({
                async start(controller) {
                    try {
                        for await (const chunk of stream) {
                            const toolCalls = (chunk.choices[0]?.delta as any)?.tool_calls;
                            if (toolCalls?.length) {
                                const formattedChunk = `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: toolCalls } }] })}\n\n`;
                                controller.enqueue(new TextEncoder().encode(formattedChunk));
                            } else {
                                const content = chunk.choices[0]?.delta?.content || '';
                                if (content) {
                                    const formattedChunk = `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
                                    controller.enqueue(new TextEncoder().encode(formattedChunk));
                                }
                            }
                        }
                        controller.close();
                    } catch (error) {
                        if ((error as Error).name === 'AbortError') {
                            console.log('OpenRouter stream aborted');
                            controller.close();
                        } else {
                            controller.error(error);
                        }
                    }
                }
            });

            return new Response(responseStream, {
                headers: { 'Content-Type': 'text/event-stream' }
            });

        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                console.log('OpenRouter generation aborted');
                return new Response(null, { status: 204 }); // Return an empty response
            }
            console.error('Error generating with OpenRouter:', error);
            throw error;
        }
    }

    async generateWithNanoGPT(
        messages: GenerationMessage[],
        modelId: string,
        temperature?: number,
        maxTokens: number = 2048,
        top_p?: number,
        top_k?: number,
        repetition_penalty?: number,
        min_p?: number,
        tools?: any[],
        reasoning?: PromptReasoningSettings
    ): Promise<Response> {
        if (!this.settings?.nanogptKey) {
            throw new Error('NanoGPT API key not set');
        }
        await validateImageModel(messages, { provider: 'nanogpt', id: modelId, name: modelId }, this.settings);
        if (!this.nanoGPT) {
            this.initializeNanoGPT();
        }
        if (!this.nanoGPT) {
            throw new Error('NanoGPT client not initialized');
        }

        const body: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
            model: modelId,
            messages: messages as any[],
            max_tokens: maxTokens,
            stream: true,
        };

        // Add optional parameters if they are defined and not 0
        if (temperature !== undefined) { body.temperature = temperature; }
        if (top_p !== undefined && top_p !== 0) { body.top_p = top_p; }
        if (repetition_penalty !== undefined && repetition_penalty !== 0) { body.frequency_penalty = repetition_penalty; }
        if (top_k !== undefined && top_k !== 0) {
            Object.assign(body, { top_k });
        }
        if (min_p !== undefined && min_p !== 0) {
            Object.assign(body, { min_p });
        }
        if (tools?.length) { (body as any).tools = tools; }
        this.applyReasoningConfig(body as Record<string, any>, reasoning);

        this.abortController = this.createAbortController();

        try {
            const stream = await this.nanoGPT.chat.completions.create(body as any, { signal: this.abortController.signal }) as any;

            const responseStream = new ReadableStream({
                async start(controller) {
                    try {
                        for await (const chunk of stream) {
                            const content = chunk.choices[0]?.delta?.content || '';
                            if (content) {
                                const formattedChunk = `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
                                controller.enqueue(new TextEncoder().encode(formattedChunk));
                            }
                        }
                        controller.close();
                    } catch (error) {
                        if ((error as Error).name === 'AbortError') {
                            console.log('NanoGPT stream aborted');
                            controller.close();
                        } else {
                            controller.error(error);
                        }
                    }
                }
            });

            return new Response(responseStream, {
                headers: { 'Content-Type': 'text/event-stream' }
            });

        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                console.log('NanoGPT generation aborted');
                return new Response(null, { status: 204 }); // Return an empty response
            }
            console.error('Error generating with NanoGPT:', error);
            throw error;
        }
    }

    async generateWithOpenAICompatible(
        messages: GenerationMessage[],
        modelId: string,
        temperature?: number,
        maxTokens: number = 2048,
        top_p?: number,
        top_k?: number,
        repetition_penalty?: number,
        min_p?: number,
        tools?: any[],
        reasoning?: PromptReasoningSettings
    ): Promise<Response> {
        if (!this.settings?.openaiCompatibleKey || !this.settings?.openaiCompatibleUrl) {
            throw new Error('OpenAI-compatible provider not configured');
        }
        await validateImageModel(messages, { provider: 'openai_compatible', id: modelId, name: modelId }, this.settings);

        const urlBase = this.settings.openaiCompatibleUrl;
        const endpoint = urlBase.endsWith('/') ? `${urlBase}chat/completions` : `${urlBase}/chat/completions`;

        const body: any = {
            model: modelId,
            messages,
            max_tokens: maxTokens,
            stream: true
        };

        if (temperature !== undefined) { body.temperature = temperature; }
        if (top_p !== undefined && top_p !== 0) { body.top_p = top_p; }
        if (top_k !== undefined && top_k !== 0) { body.top_k = top_k; }
        if (repetition_penalty !== undefined && repetition_penalty !== 0) { body.repetition_penalty = repetition_penalty; }
        if (min_p !== undefined && min_p !== 0) { body.min_p = min_p; }
        if (tools?.length) { body.tools = tools; }
        this.applyReasoningConfig(body, reasoning, { includeReasoningEffort: true });

        this.abortController = this.createAbortController();

        try {
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this.settings.openaiCompatibleKey}`
                },
                body: JSON.stringify(body),
                signal: this.abortController.signal
            });

            return response;
        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                console.log('OpenAI-compatible generation aborted');
                return new Response(null, { status: 204 });
            }
            console.error('Error generating with OpenAI-compatible provider:', error);
            throw error;
        }
    }

    async generateWithGoogle(
        messages: GenerationMessage[],
        modelId: string,
        temperature?: number,
        maxTokens: number = 2048,
        top_p?: number,
        top_k?: number,
        repetition_penalty?: number,
        min_p?: number
    ): Promise<Response> {
        if (!this.settings?.googleKey) {
            throw new Error('Google AI API key not set');
        }
        if (!this.googleAI) {
            this.initializeGoogle();
        }
        if (!this.googleAI) {
            throw new Error('Google AI client not initialized');
        }

        // Extract system instruction from messages
        const systemMessages = messages.filter(m => m.role === 'system');
        const systemInstruction = systemMessages.map(m => messageText(m.content)).join('\n\n') || undefined;

        // Convert user/assistant messages to Google's contents format
        await validateImageModel(messages, { provider: 'google', id: modelId, name: modelId }, this.settings);
        const contents = googleMessageContents(messages);

        // Build generation config
        const config: Record<string, any> = {
            maxOutputTokens: maxTokens,
        };

        if (temperature !== undefined) {
            config.temperature = temperature;
        }
        if (systemInstruction) {
            config.systemInstruction = systemInstruction;
        }
        if (top_p !== undefined && top_p !== 0) {
            config.topP = top_p;
        }
        if (top_k !== undefined && top_k !== 0) {
            config.topK = top_k;
        }
        // Note: repetition_penalty and min_p are not supported by Google's API
        // They will be silently ignored

        this.abortController = this.createAbortController();
        const signal = this.abortController.signal;

        try {
            const stream = await this.googleAI.models.generateContentStream({
                model: modelId,
                contents,
                config,
            });

            // Wrap Google's async iterator into an SSE-formatted ReadableStream
            // so processStreamedResponse can parse it unchanged
            const responseStream = new ReadableStream({
                async start(controller) {
                    try {
                        for await (const chunk of stream) {
                            if (signal.aborted) {
                                console.log('Google AI stream aborted');
                                controller.close();
                                return;
                            }
                            const text = chunk.text;
                            if (text) {
                                const formattedChunk = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
                                controller.enqueue(new TextEncoder().encode(formattedChunk));
                            }
                        }
                        // Send the [DONE] marker
                        controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
                        controller.close();
                    } catch (error) {
                        if (signal.aborted) {
                            console.log('Google AI stream aborted during iteration');
                            controller.close();
                        } else {
                            controller.error(error);
                        }
                    }
                }
            });

            return new Response(responseStream, {
                headers: { 'Content-Type': 'text/event-stream' }
            });

        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                console.log('Google AI generation aborted');
                return new Response(null, { status: 204 });
            }
            console.error('Error generating with Google AI:', error);
            throw error;
        }
    }

    // Add getter methods for settings
    getOpenAIKey(): string | undefined {
        return this.settings?.openaiKey;
    }

    getOpenRouterKey(): string | undefined {
        return this.settings?.openrouterKey;
    }

    getNanoGPTKey(): string | undefined {
        return this.settings?.nanogptKey;
    }

    getGoogleKey(): string | undefined {
        return this.settings?.googleKey;
    }

    getTavilyKey(): string | undefined {
        return this.settings?.tavilyKey;
    }

    async updateTavilyKey(key: string) {
        if (!this.settings) throw new Error('AIService not initialized');
        await db.aiSettings.update(this.settings.id, { tavilyKey: key });
        this.settings.tavilyKey = key;
    }

    getOpenAICompatibleKey(): string | undefined {
        return this.settings?.openaiCompatibleKey;
    }

    getOpenAICompatibleUrl(): string | undefined {
        return this.settings?.openaiCompatibleUrl;
    }

    getOpenAICompatibleModelsRoute(): string | undefined {
        return this.settings?.openaiCompatibleModelsRoute;
    }

    getLocalApiUrl(): string {
        return getLocalApiUrl(this.settings);
    }

    async updateLocalApiUrl(url: string): Promise<void> {
        if (!this.settings) {
            throw new Error('Settings not initialized');
        }
        const localModelsUrl = getLocalModelsUrl({
            ...this.settings,
            localApiUrl: url,
            localModelsUrl: undefined,
        });
        await db.aiSettings.update(this.settings.id, { localApiUrl: url, localModelsUrl });
        this.settings.localApiUrl = url;
        this.settings.localModelsUrl = localModelsUrl;

        // Re-fetch local models as the URL has changed
        await this.fetchAvailableModels('local');
    }

    getLocalRuntime(): LocalAIRuntime {
        return getLocalRuntime(this.settings);
    }

    getLocalModelsUrl(): string {
        return getLocalModelsUrl(this.settings);
    }

    getLocalDefaultModelId(): string | undefined {
        const runtime = getLocalRuntime(this.settings);
        const savedModelId = this.settings?.localModelIdByRuntime?.[runtime];
        return savedModelId ? `local/${savedModelId.replace(/^local\//, '')}` : undefined;
    }

    async updateLocalDefaultModelId(modelId?: string): Promise<void> {
        if (!this.settings) {
            throw new Error('Settings not initialized');
        }

        const runtime = getLocalRuntime(this.settings);
        const localModelIdByRuntime = { ...(this.settings.localModelIdByRuntime || {}) };

        if (modelId?.trim()) {
            localModelIdByRuntime[runtime] = modelId.replace(/^local\//, '');
        } else {
            delete localModelIdByRuntime[runtime];
        }

        await db.aiSettings.update(this.settings.id, { localModelIdByRuntime });
        this.settings.localModelIdByRuntime = localModelIdByRuntime;
    }

    async updateLocalRuntime(runtime: LocalAIRuntime): Promise<void> {
        if (!this.settings) {
            throw new Error('Settings not initialized');
        }

        const preset = getLocalRuntimePreset(runtime);
        const update: Partial<AISettings> = {
            localRuntime: runtime,
            localApiUrl: preset.apiUrl,
            localModelsUrl: preset.modelsUrl,
        };

        await db.aiSettings.update(this.settings.id, update);
        Object.assign(this.settings, update);
        await this.fetchAvailableModels('local');
    }

    async updateLocalModelsUrl(url: string): Promise<void> {
        if (!this.settings) {
            throw new Error('Settings not initialized');
        }

        await db.aiSettings.update(this.settings.id, { localModelsUrl: url });
        this.settings.localModelsUrl = url;
    }

    async updateOpenAICompatibleUrl(url: string): Promise<void> {
        if (!this.settings) {
            throw new Error('Settings not initialized');
        }
        await db.aiSettings.update(this.settings.id, { openaiCompatibleUrl: url });
        this.settings.openaiCompatibleUrl = url;

        // Re-fetch models for the openai_compatible provider
        await this.fetchAvailableModels('openai_compatible');
    }

    async updateOpenAICompatibleModelsRoute(route: string): Promise<void> {
        if (!this.settings) {
            throw new Error('Settings not initialized');
        }
        await db.aiSettings.update(this.settings.id, { openaiCompatibleModelsRoute: route });
        this.settings.openaiCompatibleModelsRoute = route;
    }

    getSettings(): AISettings | null {
        return this.settings;
    }

    async refreshSettingsFromDatabase(): Promise<AISettings | null> {
        const settings = await db.aiSettings.toArray();
        const nextSettings = this.selectSettings(settings);
        if (!nextSettings) {
            this.settings = null;
            return null;
        }

        this.settings = nextSettings;
        this.initializeOpenAI();
        this.initializeOpenRouter();
        this.initializeNanoGPT();
        this.initializeOpenAICompatible();
        this.initializeGoogle();
        return this.settings;
    }

    getFavoriteModelIds(): string[] {
        return this.settings?.favoriteModelIds || [];
    }

    async toggleFavoriteModel(modelId: string): Promise<void> {
        if (!this.settings) {
            throw new Error('Settings not initialized');
        }

        const current = this.settings.favoriteModelIds || [];
        const newFavorites = current.includes(modelId)
            ? current.filter(id => id !== modelId)
            : [...current, modelId];

        await db.aiSettings.update(this.settings.id, { favoriteModelIds: newFavorites });
        this.settings.favoriteModelIds = newFavorites;
        console.log(`[AIService] Toggled favorite for model ${modelId}, now have ${newFavorites.length} favorites`);
    }

    abortStream(): void {
        if (this.isolatedSession) this.sessionStopped = true;
        if (this.abortController) {
            console.log('[AIService] Aborting stream');
            this.abortController.abort();
            this.abortController = null;
        }
    }

    private createAbortController(): AbortController {
        const controller = new AbortController();
        if (this.isolatedSession && this.sessionStopped) controller.abort();
        return controller;
    }
}

export const aiService = AIService.getInstance();
