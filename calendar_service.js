/* calendar_service.js */

export class CalendarService {
    constructor() {
    }

    async getAuthToken() {
        // Retrieve Client ID from storage
        const settings = await chrome.storage.local.get(['apiKeys']);
        const clientId = settings.apiKeys?.googleClientId;

        if (!clientId) {
            throw new Error("Google Client ID is missing. Please check extension settings.");
        }

        const redirectUri = chrome.identity.getRedirectURL();
        const scopes = [
            'https://www.googleapis.com/auth/calendar',
            'https://www.googleapis.com/auth/calendar.events'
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

    // List upcoming events
    async listEvents(maxResults = 10) {
        const token = await this.getAuthToken();
        const now = new Date().toISOString();

        const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=${maxResults}&orderBy=startTime&singleEvents=true&timeMin=${now}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) throw new Error("Failed to list events");
        const data = await response.json();

        if (!data.items || data.items.length === 0) return "No upcoming events found.";

        return data.items.map(event => {
            const start = event.start.dateTime || event.start.date;
            return `[ID: ${event.id}] ${start} - ${event.summary} (${event.status})`;
        }).join('\n');
    }

    // Create Event (supports attendees and Meet)
    async createEvent(summary, startTime, endTime, attendees = [], description = '', useMeet = false) {
        const token = await this.getAuthToken();

        const event = {
            summary: summary,
            description: description,
            start: { dateTime: new Date(startTime).toISOString() },
            end: { dateTime: new Date(endTime).toISOString() },
            attendees: attendees.map(email => ({ email: email.trim() }))
        };

        if (useMeet) {
            event.conferenceData = {
                createRequest: { requestId: Math.random().toString(36).substring(7) }
            };
        }

        const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(event)
        });

        if (!response.ok) {
            const err = await response.json();
            throw new Error(err.error?.message || "Failed to create event");
        }

        const data = await response.json();
        let result = `Event created: ${data.htmlLink}`;
        if (data.conferenceData && data.conferenceData.entryPoints) {
            const meetLink = data.conferenceData.entryPoints.find(ep => ep.entryPointType === 'video')?.uri;
            if (meetLink) result += `\nGoogle Meet: ${meetLink}`;
        }
        return result;
    }

    async deleteEvent(eventId) {
        const token = await this.getAuthToken();
        const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) throw new Error("Failed to delete event");
        return "Event deleted successfully.";
    }

    async updateEvent(eventId, updates) {
        // specific updates implementation can be complex, simplifying to allow summary/time changes
        // For now, let's just assume updates is an object with { summary, start, end } if provided
        // But to do a PATCH, we need the token.
        const token = await this.getAuthToken();

        // We might need to fetch the event first to not overwrite other fields if using PUT, but PATCH is supported.
        const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`, {
            method: 'PATCH',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(updates)
        });

        if (!response.ok) throw new Error("Failed to update event");
        return "Event updated successfully.";
    }
}
