document.addEventListener('DOMContentLoaded', () => {
    // Display Redirect URI
    const redirectUrl = chrome.identity.getRedirectURL();
    const uriDisplay = document.getElementById('redirect-uri-display');
    if (uriDisplay) uriDisplay.textContent = redirectUrl;

    loadKeys();
    loadAgents();

    // UI Event Listeners
    document.getElementById('save-keys').addEventListener('click', saveKeys);
    document.getElementById('save-agent').addEventListener('click', saveAgent);
    document.getElementById('agent-avatar-type').addEventListener('change', toggleAvatarInputs);
    // Init state check
    const typeSelect = document.getElementById('agent-avatar-type');
    if (typeSelect) typeSelect.dispatchEvent(new Event('change'));

    document.getElementById('avatar-file').addEventListener('change', handleFileSelect);

    // Modal Listeners
    document.getElementById('close-modal').addEventListener('click', closeModal);
    document.getElementById('cancel-edit').addEventListener('click', closeModal);
});

// --- Modal Logic ---
function openModal(title) {
    document.getElementById('modal-title').textContent = title || 'Агент';
    document.getElementById('agent-modal').classList.add('open');
}

function closeModal() {
    document.getElementById('agent-modal').classList.remove('open');
    clearForm();
}

// --- API Keys Management ---
function saveKeys() {
    const keys = {
        openai: document.getElementById('openai-key').value,
        google: document.getElementById('google-key').value,
        anthropic: document.getElementById('anthropic-key').value,
        googleClientId: document.getElementById('google-client-id').value
    };

    chrome.storage.local.set({ apiKeys: keys }, () => {
        // Maybe show small toast instead of alert for better UX in popup
        const btn = document.getElementById('save-keys');
        const originalText = btn.textContent;
        btn.textContent = 'Збережено!';
        setTimeout(() => btn.textContent = originalText, 1500);
    });
}

function loadKeys() {
    chrome.storage.local.get(['apiKeys'], (result) => {
        if (result.apiKeys) {
            document.getElementById('openai-key').value = result.apiKeys.openai || '';
            document.getElementById('google-key').value = result.apiKeys.google || '';
            document.getElementById('anthropic-key').value = result.apiKeys.anthropic || '';
            document.getElementById('google-client-id').value = result.apiKeys.googleClientId || '';
        }
    });
}

// --- Agent Management ---
let currentAvatarBase64 = null;

function loadAgents() {
    chrome.storage.local.get(['agents', 'activeAgentId'], (result) => {
        const list = document.getElementById('agents-list');
        list.innerHTML = '';

        const agents = result.agents || [];
        const activeId = result.activeAgentId;

        // 1. Render "Add Agent" Card - FIRST (Left of all)
        const addCard = document.createElement('div');
        addCard.className = 'agent-card add-card';
        addCard.innerHTML = `
            <div class="add-icon">+</div>
            <div class="add-text">Додати агента</div>
        `;
        addCard.addEventListener('click', () => {
            clearForm();
            openModal('Створити Агента');
        });
        list.appendChild(addCard);

        // 2. Render Agents
        agents.forEach(agent => {
            const card = document.createElement('div');
            card.className = `agent-card ${agent.id === activeId ? 'active' : ''}`;

            // Determine avatar src
            let imgSrc = 'icons/icon48.png'; // Default placeholder
            if (agent.avatarType === 'url') imgSrc = agent.avatarUrl;
            if (agent.avatarType === 'file') imgSrc = agent.avatarFile;

            card.innerHTML = `
                <img src="${imgSrc}" onerror="this.src='icons/icon48.png'">
                <h3>${agent.name}</h3>
                <p>${agent.model}</p>
                <div class="agent-actions">
                    <button class="btn primary small btn-select">Обрати</button>
                    <button class="btn secondary small btn-edit">Редагувати</button>
                    <button class="btn secondary small btn-delete">Видалити</button>
                </div>
            `;

            // Attach Event Listeners
            card.querySelector('.btn-select').addEventListener('click', (e) => {
                e.stopPropagation();
                chrome.storage.local.set({ activeAgentId: agent.id }, loadAgents);
            });

            card.querySelector('.btn-edit').addEventListener('click', (e) => {
                e.stopPropagation();
                fillForm(agent);
                openModal('Редагувати Агента');
            });

            card.querySelector('.btn-delete').addEventListener('click', (e) => {
                e.stopPropagation();
                if (confirm('Видалити цього агента?')) {
                    const newAgents = agents.filter(a => a.id !== agent.id);
                    chrome.storage.local.set({ agents: newAgents }, loadAgents);
                }
            });

            list.appendChild(card);
        });
    });
}

function saveAgent() {
    const id = document.getElementById('agent-id').value || 'agent_' + Date.now();
    const name = document.getElementById('agent-name').value;
    const model = document.getElementById('agent-model').value;
    const instructions = document.getElementById('agent-instructions').value;
    const avatarType = document.getElementById('agent-avatar-type').value;
    const avatarUrl = document.getElementById('avatar-url').value;

    if (!name) {
        alert('Введіть ім\'я!');
        return;
    }

    // Construct new agent object
    let newAgent = {
        id,
        name,
        model,
        systemInstructions: instructions,
        avatarType,
        avatarUrl: avatarType === 'url' ? avatarUrl : null,
        avatarFile: null
    };

    // File handling requires reading persistent state or current input
    // If upgrading from existing agent, retrieve old file if not replaced
    chrome.storage.local.get(['agents'], (result) => {
        let agents = result.agents || [];
        const index = agents.findIndex(a => a.id === id);

        let existingFile = null;
        if (index > -1) {
            existingFile = agents[index].avatarFile;
        }

        if (avatarType === 'file') {
            if (currentAvatarBase64) {
                newAgent.avatarFile = currentAvatarBase64;
            } else {
                newAgent.avatarFile = existingFile; // Keep old file if no new upload
            }
        }

        if (index > -1) {
            agents[index] = newAgent;
        } else {
            agents.push(newAgent);
        }

        chrome.storage.local.set({ agents }, () => {
            closeModal();
            loadAgents();
        });
    });
}

function fillForm(agent) {
    document.getElementById('agent-id').value = agent.id;
    document.getElementById('agent-name').value = agent.name;
    document.getElementById('agent-model').value = agent.model;
    document.getElementById('agent-instructions').value = agent.systemInstructions;
    document.getElementById('agent-avatar-type').value = agent.avatarType;
    document.getElementById('avatar-url').value = agent.avatarUrl || '';

    toggleAvatarInputs();

    // Preview
    const preview = document.getElementById('avatar-preview');
    preview.innerHTML = '';

    let src = '';
    if (agent.avatarType === 'url') src = agent.avatarUrl;
    if (agent.avatarType === 'file') src = agent.avatarFile;

    if (src) {
        const img = document.createElement('img');
        img.src = src;
        preview.appendChild(img);
    }
}

function clearForm() {
    document.getElementById('agent-id').value = '';
    document.getElementById('agent-name').value = '';
    document.getElementById('agent-instructions').value = '';
    document.getElementById('agent-avatar-type').value = 'default';
    document.getElementById('avatar-url').value = '';
    document.getElementById('avatar-file').value = '';
    document.getElementById('avatar-preview').innerHTML = '';
    currentAvatarBase64 = null;
    toggleAvatarInputs();
}

function toggleAvatarInputs() {
    const type = document.getElementById('agent-avatar-type').value;
    document.getElementById('avatar-url-input').classList.toggle('hidden', type !== 'url');
    document.getElementById('avatar-file-input').classList.toggle('hidden', type !== 'file');
}

function handleFileSelect(event) {
    const file = event.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = (e) => {
            currentAvatarBase64 = e.target.result;
            const preview = document.getElementById('avatar-preview');
            preview.innerHTML = '';
            const img = document.createElement('img');
            img.src = currentAvatarBase64;
            preview.appendChild(img);
        };
        reader.readAsDataURL(file);
    }
}
