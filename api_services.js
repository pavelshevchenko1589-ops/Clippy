/* api_services.js */

export class LLMService {
    constructor(apiKeys) {
        this.apiKeys = apiKeys;
    }

    async generateResponse(agent, messages) {
        const model = agent.model;

        if (model.startsWith('gpt')) {
            return this.callOpenAI(agent, messages);
        } else if (model.startsWith('gemini')) {
            return this.callGemini(agent, messages);
        } else if (model.startsWith('claude')) {
            return this.callClaude(agent, messages);
        } else {
            // Fallback or other providers
            return "Model not supported yet or API key missing.";
        }
    }

    async callOpenAI(agent, messages) {
        if (!this.apiKeys.openai) throw new Error("OpenAI API Key is missing");

        const systemMessage = { role: "system", content: agent.systemInstructions || "You are a helpful assistant." };
        // Filter out system messages from history to avoid duplication if we re-inject, 
        // but typically we just prepend our own.
        const conversation = [systemMessage, ...messages];

        const response = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${this.apiKeys.openai}`
            },
            body: JSON.stringify({
                model: agent.model,
                messages: conversation
            })
        });

        if (!response.ok) {
            const err = await response.json();
            throw new Error(err.error?.message || "OpenAI Error");
        }

        const data = await response.json();
        return data.choices[0].message.content;
    }

    async callGemini(agent, messages) {
        if (!this.apiKeys.google) throw new Error("Google Gemini API Key is missing");

        // Gemini API structure is different (contents: [{role, parts: [{text}]}] )
        // Map messages: user->user, assistant->model
        const contents = messages.map(m => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }]
        }));

        // Add system instruction if supported or prepend
        // Gemini 1.5 Pro via API supports system_instruction, but for simplicity let's just prepend logic if needed
        // or ensure we use the right endpoint.

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${agent.model}:generateContent?key=${this.apiKeys.google}`;

        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: contents,
                system_instruction: { parts: [{ text: agent.systemInstructions || "" }] }
            })
        });

        if (!response.ok) {
            const err = await response.json();
            throw new Error(err.error?.message || "Gemini Error");
        }

        const data = await response.json();
        return data.candidates[0].content.parts[0].text;
    }

    async callClaude(agent, messages) {
        if (!this.apiKeys.anthropic) throw new Error("Anthropic API Key is missing");

        // Claude Messages API
        const system = agent.systemInstructions;
        const formattedMessages = messages.map(m => ({
            role: m.role,
            content: m.content
        }));

        const response = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'x-api-key': this.apiKeys.anthropic,
                'anthropic-version': '2023-06-01',
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                model: agent.model, // e.g., claude-3-opus-20240229
                system: system,
                messages: formattedMessages,
                max_tokens: 1024
            })
        });

        if (!response.ok) {
            const err = await response.json();
            throw new Error(err.error?.message || "Claude Error");
        }

        const data = await response.json();
        return data.content[0].text;
    }
}
