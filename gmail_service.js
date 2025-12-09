/* gmail_service.js */

export class GmailService {
    constructor() {
        this.cache = {}; // Simple caching if needed
    }

    async getAuthToken() {
        // Retrieve Client ID from storage
        const settings = await chrome.storage.local.get(['apiKeys']);
        const clientId = settings.apiKeys?.googleClientId;

        if (!clientId) {
            throw new Error("Gmail Client ID is missing. Please check extension settings.");
        }

        const redirectUri = chrome.identity.getRedirectURL();
        const scopes = [
            'https://www.googleapis.com/auth/gmail.send',
            'https://www.googleapis.com/auth/gmail.readonly',
            'https://www.googleapis.com/auth/gmail.modify'
        ];

        // Construct Auth URL
        const authUrl = `https://accounts.google.com/o/oauth2/auth` +
            `?client_id=${clientId}` +
            `&response_type=token` +
            `&redirect_uri=${encodeURIComponent(redirectUri)}` +
            `&scope=${encodeURIComponent(scopes.join(' '))}`;

        return new Promise((resolve, reject) => {
            chrome.identity.launchWebAuthFlow({
                url: authUrl,
                interactive: true
            }, (redirectUrl) => {
                if (chrome.runtime.lastError) {
                    reject(chrome.runtime.lastError);
                } else if (redirectUrl) {
                    // Extract token from URL hash
                    const params = new URLSearchParams(new URL(redirectUrl).hash.substring(1));
                    const token = params.get('access_token');
                    if (token) resolve(token);
                    else reject(new Error("No access token found in redirect"));
                } else {
                    reject(new Error("Auth failed or cancelled"));
                }
            });
        });
    }

    async sendEmail(to, subject, body) {
        const token = await this.getAuthToken();

        // Create MIME message
        const utf8Subject = `=?utf-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`;
        const messageParts = [
            `To: ${to}`,
            `Subject: ${utf8Subject}`,
            "Content-Type: text/plain; charset=utf-8",
            "MIME-Version: 1.0",
            "",
            body
        ];
        const rawMessage = btoa(unescape(encodeURIComponent(messageParts.join('\n'))))
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '');

        const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ raw: rawMessage })
        });

        if (!response.ok) {
            const err = await response.json();
            throw new Error(err.error?.message || "Failed to send email");
        }
        return "Email sent successfully.";
    }

    async listEmails(query = 'is:unread', maxResults = 5) {
        const token = await this.getAuthToken();

        const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${maxResults}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) throw new Error("Failed to list emails");

        const data = await response.json();
        if (!data.messages) return "No emails found.";

        // Fetch snippets/details for each
        // Optimizing: Using batch usually, but here iterating 5 is acceptable for now
        const summaries = [];
        for (const msg of data.messages) {
            const details = await this.getEmailDetails(msg.id, token);
            summaries.push(details);
        }
        return JSON.stringify(summaries);
    }

    async getEmailDetails(messageId, existingToken = null) {
        const token = existingToken || await this.getAuthToken();

        const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) return `Error fetching message ${messageId}`;
        const data = await response.json();

        const subject = data.payload.headers.find(h => h.name === 'Subject')?.value || '(No Subject)';
        const from = data.payload.headers.find(h => h.name === 'From')?.value || '(Unknown)';

        return `[ID: ${messageId}] From: ${from} | Subject: ${subject} | Snippet: ${data.snippet}`;
    }

    async trashEmail(messageId) {
        const token = await this.getAuthToken();

        const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}/trash`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) throw new Error("Failed to delete email");
        return `Email ${messageId} moved to trash.`;
    }
}
