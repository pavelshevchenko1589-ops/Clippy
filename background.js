/* background.js */
import { LLMService } from './api_services.js';
import { GmailService } from './gmail_service.js';
import { CalendarService } from './calendar_service.js';

// --- State Management ---
// We keep chat history in storage so it persists across pages/reloads.

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'KEEP_ALIVE') {
        sendResponse({ status: "alive" });
        return false;
    }

    if (request.action === 'SEND_MESSAGE') {
        handleSendMessage(request, sendResponse);
        return true; // async
    }

    if (request.action === 'GET_HISTORY') {
        chrome.storage.local.get(['chatHistory'], (result) => {
            sendResponse({ history: result.chatHistory || [] });
        });
        return true;
    }

    if (request.action === 'CLEAR_HISTORY') {
        chrome.storage.local.set({ chatHistory: [] }, () => {
            sendResponse({ status: 'cleared' });
        });
        return true;
    }
});

// Icon Click Handler (Activates Assistant)
chrome.action.onClicked.addListener((tab) => {
    if (!tab.id) return;
    chrome.tabs.sendMessage(tab.id, { action: 'TOGGLE_ASSISTANT' })
        .catch(err => console.log("Content script execution failed or not ready:", err));
});

const gmailService = new GmailService();
const calendarService = new CalendarService();

async function handleSendMessage(request, sendResponse) {
    try {
        const { message, agentId } = request;

        // 1. Get settings
        const data = await chrome.storage.local.get(['apiKeys', 'agents', 'chatHistory']);
        const apiKeys = data.apiKeys || {};
        const agents = data.agents || [];
        const history = data.chatHistory || [];

        const agent = agents.find(a => a.id === agentId);
        if (!agent) throw new Error("Agent not found");

        // 2. Add user message to history (with Context)
        let fullMessage = message;
        if (request.context) {
            fullMessage += `\n\n[Context from ${request.context.url}]:\n${request.context.pageText}`;
        }

        const userMsg = { role: 'user', content: fullMessage, timestamp: Date.now() };
        const updatedHistory = [...history, userMsg];
        await chrome.storage.local.set({ chatHistory: updatedHistory });

        // 3. Inject Tools Definition into System Prompt
        // We temporarily modify the agent instructions for this call to include tool definitions
        // A robust way works by appending to system message in LLMService, but let's do it here or pass a flag.
        // Let's modify the agent object copy.

        const toolsInstruction = `
You have access to the following GMAIL tools. To use them, you MUST respond ONLY with a JSON object in the following format (no markdown code blocks):
{ "tool": "tool_name", "params": { ... } }

Tools available:
- send_email(to, subject, body): Send an email.
- list_emails(query, maxResults): List recent emails. query default 'is:unread', maxResults default 5.
- trash_email(messageId): Move an email to trash.
- list_events(maxResults): List up to 10 upcoming calendar events.
- create_event(summary, startTime, endTime, attendees, description, useMeet): Create event. dates in ISO format. attendees is array of emails. useMeet is boolean.
- delete_event(eventId): Delete event by ID.
- update_event(eventId, updates): Update event. updates is JSON object.

If no tool is needed, respond normally with text.
`;
        const agentWithTools = { ...agent, systemInstructions: (agent.systemInstructions || "") + "\n\n" + toolsInstruction };

        const llmService = new LLMService(apiKeys);

        // Prepare context
        const contextMessages = updatedHistory.map(({ role, content }) => ({ role, content }));

        // 4. Call LLM
        let responseText = await llmService.generateResponse(agentWithTools, contextMessages); // Use modified agent

        // 5. Check for Tool Call
        let toolResult = null;
        try {
            // Attempt to parse JSON if it looks like one (simple check)
            if (responseText.trim().startsWith('{') && responseText.includes('"tool"')) {
                const toolCall = JSON.parse(responseText);

                // Execute Tool
                if (toolCall.tool === 'send_email') {
                    toolResult = await gmailService.sendEmail(toolCall.params.to, toolCall.params.subject, toolCall.params.body);
                } else if (toolCall.tool === 'list_emails') {
                    toolResult = await gmailService.listEmails(toolCall.params.query, toolCall.params.maxResults);
                } else if (toolCall.tool === 'trash_email') {
                    toolResult = await gmailService.trashEmail(toolCall.params.messageId);
                } else if (toolCall.tool === 'list_events') {
                    toolResult = await calendarService.listEvents(toolCall.params.maxResults);
                } else if (toolCall.tool === 'create_event') {
                    toolResult = await calendarService.createEvent(toolCall.params.summary, toolCall.params.startTime, toolCall.params.endTime, toolCall.params.attendees || [], toolCall.params.description || '', toolCall.params.useMeet || false);
                } else if (toolCall.tool === 'delete_event') {
                    toolResult = await calendarService.deleteEvent(toolCall.params.eventId);
                } else if (toolCall.tool === 'update_event') {
                    toolResult = await calendarService.updateEvent(toolCall.params.eventId, toolCall.params.updates);
                }

                if (toolResult) {
                    // 6. Feed result back to LLM
                    const toolMsg = { role: 'system', content: `Tool '${toolCall.tool}' Output: ${toolResult}` };
                    // We don't save the raw JSON call to history to keep it clean for user, OR we do?
                    // Better UX: Show "Checking emails..." or similar. 
                    // For simplicity: Add the AI's thought (JSON) to history? No, user doesn't want to see JSON.
                    // We add the RESULT to history context and ask LLM to generate final response.

                    contextMessages.push({ role: 'assistant', content: responseText }); // The JSON call
                    contextMessages.push(toolMsg); // The result

                    responseText = await llmService.generateResponse(agentWithTools, contextMessages);
                }
            }
        } catch (e) {
            console.error("Tool execution failed or parse error", e);
            // If parse fails, maybe it wasn't a tool call, or valid text. Just return text.
            // If tool failed, append error.
            if (toolResult === null && responseText.trim().startsWith('{')) {
                // Likely a failed tool call attempt or syntax error in JSON
                // We could retry or just show the error.
            }
        }

        // 7. Add final response to history
        const assistantMsg = { role: 'assistant', content: responseText, timestamp: Date.now() };
        const finalHistory = [...updatedHistory, assistantMsg];
        await chrome.storage.local.set({ chatHistory: finalHistory });

        sendResponse({ success: true, response: responseText });

    } catch (error) {
        console.error("Error generating response:", error);
        sendResponse({ success: false, error: error.message });
    }
}

// Initialize default settings (Use same as before)
chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.get(['agents', 'activeAgentId'], (result) => {
        if (!result.agents) {
            const defaultAgent = {
                id: 'default_1',
                name: 'Assistant',
                model: 'gpt-3.5-turbo',
                provider: 'openai',
                avatarType: 'default',
                systemInstructions: 'You are a helpful browser assistant.',
            };
            chrome.storage.local.set({
                agents: [defaultAgent],
                activeAgentId: 'default_1',
                apiKeys: {}, // Empty start
                chatHistory: []
            });
        }
    });
});
