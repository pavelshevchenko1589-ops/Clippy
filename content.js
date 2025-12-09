console.log("AI Assistant Content Script Loaded");

// --- Initialization ---
const host = document.createElement('div');
host.id = 'ai-assistant-host';
document.body.appendChild(host);

const shadow = host.attachShadow({ mode: 'open' });

// Inject CSS
const styleLink = document.createElement('link');
styleLink.rel = 'stylesheet';
styleLink.href = chrome.runtime.getURL('content.css');
shadow.appendChild(styleLink);

// --- UI Construction ---
const container = document.createElement('div');
container.id = 'assistant-container';

// Chat Window
const chatWindow = document.createElement('div');
chatWindow.id = 'chat-window';
chatWindow.innerHTML = `
    <div class="chat-header">
        <select id="agent-select" class="agent-select"></select>
        <div class="header-controls">
            <button class="header-btn minimize" title="Згорнути">_</button>
            <button class="header-btn close" title="Закрити">×</button>
        </div>
    </div>
    <div class="chat-messages" id="messages-list"></div>
    <div class="chat-input-area">
        <button class="icon-btn" id="attach-btn" title="Додати фото">📎</button>
        <input type="text" id="chat-input" placeholder="Повідомлення...">
        <button class="icon-btn" id="mic-btn" title="Голос">🎤</button>
        <button class="icon-btn" id="send-btn" title="Надіслати">➤</button>
    </div>
    <input type="file" id="file-input" accept="image/*" style="display: none;">
`;

// Avatar
const avatarContainer = document.createElement('div');
avatarContainer.id = 'avatar-container';
const avatarImg = document.createElement('img');
avatarImg.id = 'avatar-image';
avatarImg.src = chrome.runtime.getURL('icons/icon48.png');
avatarContainer.appendChild(avatarImg);

container.appendChild(chatWindow);
container.appendChild(avatarContainer);
shadow.appendChild(container);

// --- State & Logic ---
let isExpanded = false;
let recognition;
let currentAgent = null;
let chatHistory = [];
let attachedImage = null;

// --- Drag and Drop ---
function makeDraggable(element) {
    let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;

    // We drag by grabbing the avatarContainer inside
    avatarContainer.onmousedown = dragMouseDown;

    function dragMouseDown(e) {
        // Only drag if not clicking child buttons if any (none yet)
        if (e.target.tagName === 'BUTTON') return;

        e.preventDefault();
        pos3 = e.clientX;
        pos4 = e.clientY;
        document.onmouseup = closeDragElement;
        document.onmousemove = elementDrag;
    }

    function elementDrag(e) {
        e.preventDefault();
        pos1 = pos3 - e.clientX;
        pos2 = pos4 - e.clientY;
        pos3 = e.clientX;
        pos4 = e.clientY;

        // CSS uses bottom/right. We need to switch to top/left for dragging or adjust bottom/right.
        // Let's use computed style to get current top/left/bottom/right and adjust.
        // Simpler: switch host to fixed top/left based on current rect on first drag.

        if (element.style.bottom !== 'auto') {
            const rect = element.getBoundingClientRect();
            element.style.bottom = 'auto';
            element.style.right = 'auto';
            element.style.left = rect.left + 'px';
            element.style.top = rect.top + 'px';
        }

        element.style.top = (element.offsetTop - pos2) + "px";
        element.style.left = (element.offsetLeft - pos1) + "px";
    }

    function closeDragElement() {
        document.onmouseup = null;
        document.onmousemove = null;
    }
}
makeDraggable(host);

// --- Main Logic ---

function loadSettings() {
    chrome.storage.local.get(['agents', 'activeAgentId'], (result) => {
        const agents = result.agents || [];
        const activeId = result.activeAgentId;

        // Populate Select
        const select = chatWindow.querySelector('#agent-select');
        select.innerHTML = '';
        agents.forEach(agent => {
            const result = document.createElement('option');
            result.value = agent.id;
            result.textContent = agent.name;
            if (agent.id === activeId) result.selected = true;
            select.appendChild(result);
        });

        if (agents.length > 0 && activeId) {
            currentAgent = agents.find(a => a.id === activeId) || agents[0];
            updateAgentUI(currentAgent);
            // Re-init speech with new agent name?
        }
    });

    // History
    chrome.runtime.sendMessage({ action: 'GET_HISTORY' }, (response) => {
        if (response && response.history) {
            chatHistory = response.history;
            renderHistory();
        }
    });
}

function updateAgentUI(agent) {
    // Update Avatar
    if (agent.avatarType === 'url' && agent.avatarUrl) {
        avatarImg.src = agent.avatarUrl;
    } else if (agent.avatarType === 'file' && agent.avatarFile) {
        avatarImg.src = agent.avatarFile;
    } else {
        avatarImg.src = chrome.runtime.getURL('icons/icon48.png');
    }
}

// Agent Switching
chatWindow.querySelector('#agent-select').addEventListener('change', (e) => {
    const newId = e.target.value;
    chrome.storage.local.set({ activeAgentId: newId }, () => {
        loadSettings(); // Reload to update currentAgent and UI
    });
});

// Controls
const minimizeBtn = chatWindow.querySelector('.minimize');
const closeBtn = chatWindow.querySelector('.close');

minimizeBtn.addEventListener('click', () => {
    isExpanded = false;
    chatWindow.classList.remove('visible');
});

closeBtn.addEventListener('click', () => {
    if (confirm('Закрити асистента та очистити історію?')) {
        chrome.runtime.sendMessage({ action: 'CLEAR_HISTORY' }, () => {
            chatHistory = [];
            renderHistory();
            // Hide everything? Or just chat? User said "Assistant closes".
            // Let's hide the entire host.
            host.style.display = 'none';
            // To bring it back, user needs to reload page really. Or we add a "Show" button injected elsewhere.
            // Usually Extensions have a browser action for this.
        });
    }
});

// Chat & History Functions (Same as before)
function renderHistory() {
    const list = chatWindow.querySelector('#messages-list');
    list.innerHTML = '';
    chatHistory.forEach(msg => {
        appendMessageUI(msg.role, msg.content);
    });
    scrollToBottom();
}

function appendMessageUI(role, content) {
    const list = chatWindow.querySelector('#messages-list');
    const div = document.createElement('div');
    div.className = `message ${role}`;
    div.innerHTML = content.replace(/\\n/g, '<br>');
    list.appendChild(div);
    scrollToBottom();
}

function scrollToBottom() {
    const list = chatWindow.querySelector('#messages-list');
    list.scrollTop = list.scrollHeight;
}

// Sending
const sendBtn = chatWindow.querySelector('#send-btn');
const input = chatWindow.querySelector('#chat-input');
const attachBtn = chatWindow.querySelector('#attach-btn');
const micBtn = chatWindow.querySelector('#mic-btn');

async function handleSend() {
    const text = input.value.trim();
    if (!text && !attachedImage) return;

    input.value = '';
    const displayContent = text + (attachedImage ? ' [📸 Image]' : '');
    appendMessageUI('user', displayContent);

    try {
        chrome.runtime.sendMessage({
            action: 'SEND_MESSAGE',
            message: text,
            agentId: currentAgent ? currentAgent.id : null,
            imageData: attachedImage
        }, (response) => {
            if (response && response.success) {
                appendMessageUI('assistant', response.response);
            } else {
                appendMessageUI('assistant', 'Error: ' + (response?.error || 'Unknown'));
            }
        });
    } catch (e) { console.error(e); }

    attachedImage = null;
    attachBtn.style.color = '#007AFF';
}

sendBtn.addEventListener('click', handleSend);
input.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') handleSend();
});

// Attachments
const fileInput = chatWindow.querySelector('#file-input');
attachBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = (evt) => {
            attachedImage = evt.target.result;
            attachBtn.style.color = 'green';
        };
        reader.readAsDataURL(file);
    }
});

// Toggle Chat (Avatar Click)
avatarContainer.addEventListener('click', () => {
    // If closed via "X" (display: none), we can't click avatar, so this handles minimize/expand
    isExpanded = !isExpanded;
    if (isExpanded) {
        chatWindow.classList.add('visible');
        renderHistory();
        setTimeout(() => input.focus(), 100);
    } else {
        chatWindow.classList.remove('visible');
    }
});

// Voice (Simplified for brevity)
micBtn.addEventListener('click', () => {
    if (!recognition) {
        // Init if not already (user click permission)
        // ... (reuse existing logic or new simple one)
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (SpeechRecognition) {
            recognition = new SpeechRecognition();
            recognition.lang = 'uk-UA';
            recognition.onresult = (e) => {
                const txt = e.results[0][0].transcript;
                input.value += (input.value ? ' ' : '') + txt;
            };
            recognition.start();
        } else {
            alert('Speech API not supported');
        }
    } else {
        recognition.start();
    }
});

// Init
loadSettings();
chrome.storage.onChanged.addListener((changes) => {
    if (changes.agents || changes.activeAgentId) loadSettings();
});

// Listen for background messages (Icon Click)
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'TOGGLE_ASSISTANT') {
        // Force show if hidden
        host.style.display = 'block';
        toggleChat(); // This expands/collapses the chat window logic
    }
});
