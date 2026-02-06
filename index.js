/**
 * UwU Input Refiner - SillyTavern Extension
 * Refines user input via LLM for enhanced roleplay interaction
 */

import { getContext } from '../../../st-context.js';
import { extension_settings } from '../../../extensions.js';
import { SlashCommandParser } from '../../../slash-commands/SlashCommandParser.js';
import { SlashCommand } from '../../../slash-commands/SlashCommand.js';
import { ARGUMENT_TYPE, SlashCommandNamedArgument } from '../../../slash-commands/SlashCommandArgument.js';

// Constants
const MODULE_NAME = 'uwu-input-refiner';

// State
let settings = null;

// Default settings
const defaultSettings = {
    enabled: true,
    connectionProfile: '',
    maxTokens: 300,
    contextWindow: 10,

    contextFormat: {
        userLabel: '{{user}}',
        charLabel: '{{char}}',
        separator: ': ',
        messageSeparator: '\n\n',
    },

    refinerPrompt: `<|im_start|>system
You are a roleplay input refiner. Your task is to enhance the user's input while preserving their original intent, voice, and actions. Make it more vivid, detailed, and natural for roleplay interaction. Do not add new plot points or actions the user didn't indicate.
<|im_end|>
<|im_start|>user
<character>
Name: {{char}}
Description: {{char_description}}
Personality: {{char_personality}}
Scenario: {{scenario}}
</character>

<user_persona>
Name: {{user}}
Description: {{user_persona}}
</user_persona>

<conversation>
{{context}}
</conversation>

<input_to_refine>
{{input}}
</input_to_refine>

Refine the input above. Output ONLY the refined text, nothing else.
<|im_end|>`,
};

// ============================================
// Utility Functions
// ============================================

/**
 * Escape HTML special characters
 * @param {string} text - Text to escape
 * @returns {string}
 */
function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ============================================
// Settings Management
// ============================================

/**
 * Initialize extension settings
 */
function initSettings() {
    if (!extension_settings[MODULE_NAME]) {
        extension_settings[MODULE_NAME] = { ...defaultSettings };
    }

    settings = {
        ...defaultSettings,
        ...extension_settings[MODULE_NAME],
        contextFormat: {
            ...defaultSettings.contextFormat,
            ...(extension_settings[MODULE_NAME].contextFormat || {}),
        },
    };
}

/**
 * Save settings
 */
function saveSettings() {
    extension_settings[MODULE_NAME] = { ...settings };
    const context = getContext();
    context.saveSettingsDebounced();
}

// ============================================
// Connection Profile
// ============================================

/**
 * Get connection profile for refinement generation
 * @returns {object|null}
 */
function getConnectionProfile() {
    const context = getContext();

    if (!context.ConnectionManagerRequestService) {
        return null;
    }

    if (!context.extensionSettings?.connectionManager?.profiles) {
        return null;
    }

    const profiles = context.extensionSettings.connectionManager.profiles;

    if (settings.connectionProfile) {
        const profile = profiles.find(p => p.id === settings.connectionProfile);
        if (profile && profile.api) {
            return profile;
        }
    }

    const validProfile = profiles.find(p => p.api);
    return validProfile || null;
}

/**
 * Populate connection profiles dropdown
 */
function populateConnectionProfiles() {
    const context = getContext();
    const $select = $('#uir-connection-profile');

    $select.find('option:not(:first)').remove();

    if (!context.extensionSettings?.connectionManager?.profiles) {
        return;
    }

    const profiles = context.extensionSettings.connectionManager.profiles;

    for (const profile of profiles) {
        if (profile.api) {
            const $option = $('<option></option>')
                .val(profile.id)
                .text(profile.name || profile.id);

            if (settings.connectionProfile === profile.id) {
                $option.prop('selected', true);
            }

            $select.append($option);
        }
    }
}

// ============================================
// Context Building
// ============================================

/**
 * Build context from chat messages, EXCLUDING the last user message.
 * The last user message is available separately as the {{input}} variable.
 * @param {Array} chat - Chat array
 * @param {number} maxMessages - Max messages to include
 * @returns {string}
 */
function buildContext(chat, maxMessages) {
    if (!chat || chat.length <= 1) return '';

    const context = getContext();

    // Exclude the last message (the user's input for type='normal')
    const messagesPool = chat.slice(0, -1);

    const startIndex = Math.max(0, messagesPool.length - maxMessages);
    const messages = [];

    for (let i = startIndex; i < messagesPool.length; i++) {
        const msg = messagesPool[i];
        if (msg.is_system) continue;

        let label = msg.is_user
            ? settings.contextFormat.userLabel
            : settings.contextFormat.charLabel;
        label = label.replace(/\{\{user\}\}/g, context.name1)
                     .replace(/\{\{char\}\}/g, context.name2);

        messages.push(`${label}${settings.contextFormat.separator}${msg.mes}`);
    }

    return messages.join(settings.contextFormat.messageSeparator);
}

// ============================================
// ChatML Parsing
// ============================================

/**
 * Parse ChatML format tags from prompt
 * @param {string} prompt - Prompt in ChatML format
 * @returns {Array<{role: string, content: string}>}
 */
function parseChatML(prompt) {
    const startPattern = /<\|im_start\|>(\w+)\s*\n/g;
    const starts = [];
    let match;

    while ((match = startPattern.exec(prompt)) !== null) {
        starts.push({
            role: match[1].toLowerCase(),
            index: match.index,
            contentStart: match.index + match[0].length,
        });
    }

    // Fallback: if no ChatML tags found, treat entire prompt as user message
    if (starts.length === 0) {
        return [{ role: 'user', content: prompt.trim() }];
    }

    const messages = [];

    for (let i = 0; i < starts.length; i++) {
        const start = starts[i];
        const nextStart = i + 1 < starts.length ? starts[i + 1].index : prompt.length;

        let content = prompt.substring(start.contentStart, nextStart);
        content = content.replace(/<\|im_end\|>\s*$/, '').trim();

        if ((start.role === 'system' || start.role === 'user' || start.role === 'assistant') && content) {
            messages.push({
                role: start.role,
                content: content,
            });
        }
    }

    return messages;
}

// ============================================
// Input Refinement
// ============================================

/**
 * Refine user input using LLM
 * @param {string} userInput - The user's original input text
 * @param {Array} chat - Chat array (coreChat from interceptor)
 * @returns {Promise<string>} Refined text
 */
async function generateRefinedInput(userInput, chat) {
    const context = getContext();

    // Build context (excludes last user message)
    const contextText = buildContext(chat, settings.contextWindow);

    // Get character card fields (pre-resolved with macro substitution)
    const cardFields = context.getCharacterCardFields() || {};

    // Format prompt with all 8 variables
    let prompt = settings.refinerPrompt;
    prompt = prompt.replace(/\{\{input\}\}/g, userInput);
    prompt = prompt.replace(/\{\{context\}\}/g, contextText);
    prompt = prompt.replace(/\{\{char\}\}/g, context.name2 || '');
    prompt = prompt.replace(/\{\{user\}\}/g, context.name1 || '');
    prompt = prompt.replace(/\{\{char_description\}\}/g, cardFields.description || '');
    prompt = prompt.replace(/\{\{char_personality\}\}/g, cardFields.personality || '');
    prompt = prompt.replace(/\{\{user_persona\}\}/g, cardFields.persona || '');
    prompt = prompt.replace(/\{\{scenario\}\}/g, cardFields.scenario || '');

    const profile = getConnectionProfile();

    // Use ChatML format with ConnectionManagerRequestService
    if (profile && context.ConnectionManagerRequestService) {
        const messages = parseChatML(prompt);

        const response = await context.ConnectionManagerRequestService.sendRequest(
            profile.id,
            messages,
            settings.maxTokens,
        );

        return (response?.content || '').trim();
    } else {
        // Fallback to generateQuietPrompt with plain text (ChatML tags removed)
        const cleanPrompt = prompt
            .replace(/<\|im_start\|>\w+\s*\n/g, '')
            .replace(/<\|im_end\|>/g, '');

        const result = await context.generateQuietPrompt({
            quietPrompt: cleanPrompt,
            quietToLoud: false,
            skipWIAN: true,
            responseLength: settings.maxTokens,
            removeReasoning: true,
        });

        return (result || '').trim();
    }
}

// ============================================
// Generate Interceptor
// ============================================

/**
 * Generate interceptor - refines user input before generation.
 *
 * Only activates for type === 'normal' (new user message sent).
 * All other types are skipped because they have no new user input to refine:
 * - 'regenerate': re-generates last AI response (last AI msg already removed from chat)
 * - 'swipe': generates alternative AI response (last msg popped from coreChat)
 * - 'continue': AI continues its own message (no user input involved)
 * - 'impersonate': AI generates a message as the user (no user-written input)
 * - 'quiet': background/extension generation (not user-initiated)
 *
 * @param {Array} chat - coreChat array (same object refs as context.chat, system msgs filtered out)
 * @param {number} contextSize - Context size
 * @param {Function} abort - Abort function
 * @param {string} type - Generation type
 */
async function uwuInputRefiner_interceptGeneration(chat, contextSize, abort, type) {
    if (!settings?.enabled) return;

    // Only refine for 'normal' type (new user message)
    if (type !== 'normal') return;

    if (!chat || chat.length === 0) return;

    // Get the last message - should be the user's new input
    const lastMessage = chat[chat.length - 1];

    // Safety: verify it's actually a user message
    if (!lastMessage || !lastMessage.is_user) return;

    const originalInput = lastMessage.mes;

    // Skip empty messages
    if (!originalInput || originalInput.trim().length === 0) return;

    try {
        const refinedInput = await generateRefinedInput(originalInput, chat);

        // Skip if refinement returned empty or identical
        if (!refinedInput || refinedInput.trim().length === 0 || refinedInput === originalInput) {
            return;
        }

        // Replace message text in-place (affects both coreChat and context.chat
        // since they share the same message object references)
        lastMessage.mes = refinedInput;

        // Update DOM display so user sees the refined text
        const context = getContext();
        const messageId = context.chat.indexOf(lastMessage);
        if (messageId !== -1) {
            context.updateMessageBlock(messageId, lastMessage);
        }

        // Persist the change
        await context.saveChat();

    } catch (error) {
        console.error(`[${MODULE_NAME}] Refinement failed, using original input:`, error);
        // Silent failure: generation proceeds with original text
    }
}

// Expose to window for SillyTavern to call via manifest.generate_interceptor
window['uwuInputRefiner_interceptGeneration'] = uwuInputRefiner_interceptGeneration;

// ============================================
// Settings UI
// ============================================

/**
 * Create settings HTML
 * @returns {string}
 */
function createSettingsHtml() {
    return `
    <div class="uwu-input-refiner-settings">
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>UwU Input Refiner</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <!-- Enable Toggle -->
                <label class="checkbox_label marginTopBot5" for="uir-enabled">
                    <input id="uir-enabled" type="checkbox" ${settings.enabled ? 'checked' : ''}>
                    <span>Enable Input Refiner</span>
                </label>

                <hr>
                <h4>Generation Settings</h4>

                <!-- Connection Profile & Max Tokens -->
                <div class="flex-container marginTopBot5">
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="uir-connection-profile"><small>Connection Profile</small></label>
                        <select id="uir-connection-profile" class="text_pole">
                            <option value="">Auto (First Available)</option>
                        </select>
                    </div>
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="uir-max-tokens"><small>Max Tokens</small></label>
                        <input type="number" id="uir-max-tokens" class="text_pole" value="${settings.maxTokens}" min="50" max="2000">
                    </div>
                </div>

                <!-- Context Window -->
                <div class="flex-container marginTopBot5">
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="uir-context-window"><small>Context Window (messages)</small></label>
                        <input type="number" id="uir-context-window" class="text_pole" value="${settings.contextWindow}" min="1" max="50">
                    </div>
                </div>

                <hr>
                <h4>Context Format</h4>

                <!-- User/Char Labels -->
                <div class="flex-container marginTopBot5">
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="uir-user-label"><small>User Label</small></label>
                        <input type="text" id="uir-user-label" class="text_pole" value="${escapeHtml(settings.contextFormat.userLabel)}">
                    </div>
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="uir-char-label"><small>Char Label</small></label>
                        <input type="text" id="uir-char-label" class="text_pole" value="${escapeHtml(settings.contextFormat.charLabel)}">
                    </div>
                </div>

                <!-- Separators -->
                <div class="flex-container marginTopBot5">
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="uir-separator"><small>Separator</small></label>
                        <input type="text" id="uir-separator" class="text_pole" value="${escapeHtml(settings.contextFormat.separator)}" placeholder=": ">
                    </div>
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="uir-msg-separator"><small>Message Separator</small></label>
                        <input type="text" id="uir-msg-separator" class="text_pole" value="${escapeHtml(settings.contextFormat.messageSeparator.replace(/\n/g, '\\n'))}" placeholder="\\n\\n">
                    </div>
                </div>

                <hr>
                <h4>Refiner Prompt</h4>

                <div class="flex-container flexFlowColumn marginTopBot5">
                    <textarea id="uir-refiner-prompt" class="text_pole textarea_compact" rows="12">${escapeHtml(settings.refinerPrompt)}</textarea>
                    <small>Variables: {{input}}, {{context}}, {{char}}, {{user}}, {{char_description}}, {{char_personality}}, {{user_persona}}, {{scenario}} | ChatML supported</small>
                </div>

            </div>
        </div>
    </div>
    `;
}

// ============================================
// UI Event Handlers
// ============================================

/**
 * Setup UI event handlers
 */
function setupUIHandlers() {
    // Enable toggle
    $('#uir-enabled').on('change', function() {
        settings.enabled = $(this).is(':checked');
        saveSettings();
        updateToggleButtonState();
    });

    // Connection profile
    $('#uir-connection-profile').on('change', function() {
        settings.connectionProfile = $(this).val();
        saveSettings();
    });

    // Max tokens
    $('#uir-max-tokens').on('input', function() {
        settings.maxTokens = parseInt($(this).val()) || 300;
        saveSettings();
    });

    // Context window
    $('#uir-context-window').on('input', function() {
        settings.contextWindow = parseInt($(this).val()) || 10;
        saveSettings();
    });

    // Context format - User label
    $('#uir-user-label').on('change', function() {
        settings.contextFormat.userLabel = $(this).val() || '{{user}}';
        saveSettings();
    });

    // Context format - Char label
    $('#uir-char-label').on('change', function() {
        settings.contextFormat.charLabel = $(this).val() || '{{char}}';
        saveSettings();
    });

    // Context format - Separator
    $('#uir-separator').on('change', function() {
        settings.contextFormat.separator = $(this).val();
        saveSettings();
    });

    // Context format - Message separator
    $('#uir-msg-separator').on('change', function() {
        settings.contextFormat.messageSeparator = $(this).val().replace(/\\n/g, '\n');
        saveSettings();
    });

    // Refiner prompt
    $('#uir-refiner-prompt').on('change', function() {
        settings.refinerPrompt = $(this).val();
        saveSettings();
    });
}

// ============================================
// Chat Toggle Button
// ============================================

/**
 * Add toggle button to chat input area
 */
function addChatToggleButton() {
    if ($('#uwu_refiner_toggle_btn').length) return;

    const buttonHtml = `
        <div id="uwu_refiner_toggle_btn"
             class="fa-solid fa-pen-fancy interactable"
             title="Toggle UwU Input Refiner (Click: On/Off)"
             tabindex="0">
        </div>
    `;

    const $mesImpersonate = $('#mes_impersonate');
    if ($mesImpersonate.length) {
        $mesImpersonate.before(buttonHtml);
    } else {
        $('#rightSendForm').prepend(buttonHtml);
    }

    $('#uwu_refiner_toggle_btn').on('click', function(e) {
        e.preventDefault();
        settings.enabled = !settings.enabled;
        saveSettings();
        updateToggleButtonState();
        updateUIState();
        toastr.info(`Input Refiner ${settings.enabled ? 'enabled' : 'disabled'}`);
    });

    updateToggleButtonState();
}

/**
 * Update toggle button state
 */
function updateToggleButtonState() {
    const btn = $('#uwu_refiner_toggle_btn');
    if (!btn.length) return;

    if (settings?.enabled) {
        btn.addClass('uir-active');
        btn.attr('title', 'UwU Input Refiner: ON (Click to disable)');
    } else {
        btn.removeClass('uir-active');
        btn.attr('title', 'UwU Input Refiner: OFF (Click to enable)');
    }
}

/**
 * Update UI state (sync checkbox with settings)
 */
function updateUIState() {
    $('#uir-enabled').prop('checked', settings?.enabled || false);
}

// ============================================
// Slash Commands
// ============================================

/**
 * Register slash commands
 */
function registerSlashCommands() {
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'refiner',
        callback: async (args) => {
            const mode = args.mode || 'toggle';

            switch (mode) {
                case 'on':
                    settings.enabled = true;
                    saveSettings();
                    updateToggleButtonState();
                    updateUIState();
                    toastr.success('Input Refiner enabled');
                    return 'Input Refiner enabled';

                case 'off':
                    settings.enabled = false;
                    saveSettings();
                    updateToggleButtonState();
                    updateUIState();
                    toastr.info('Input Refiner disabled');
                    return 'Input Refiner disabled';

                case 'toggle':
                    settings.enabled = !settings.enabled;
                    saveSettings();
                    updateToggleButtonState();
                    updateUIState();
                    toastr.info(`Input Refiner ${settings.enabled ? 'enabled' : 'disabled'}`);
                    return `Input Refiner ${settings.enabled ? 'enabled' : 'disabled'}`;

                default:
                    return `Unknown mode: ${mode}`;
            }
        },
        namedArgumentList: [
            SlashCommandNamedArgument.fromProps({
                name: 'mode',
                description: 'on, off, or toggle',
                typeList: [ARGUMENT_TYPE.STRING],
                defaultValue: 'toggle',
            }),
        ],
        helpString: '<div>Control UwU Input Refiner. Modes: on, off, toggle</div>',
        returns: 'string',
    }));
}

// ============================================
// Main Initialization
// ============================================

jQuery(async () => {
    console.log(`[${MODULE_NAME}] Initializing...`);

    initSettings();

    const settingsHtml = createSettingsHtml();
    $('#extensions_settings2').append(settingsHtml);

    setupUIHandlers();

    populateConnectionProfiles();

    addChatToggleButton();

    registerSlashCommands();

    // Event handlers
    const context = getContext();
    const eventSource = context.eventSource;
    const eventTypes = context.eventTypes;

    // CHAT_CHANGED: Update button state
    if (eventTypes.CHAT_CHANGED) {
        eventSource.on(eventTypes.CHAT_CHANGED, () => {
            updateToggleButtonState();
        });
    }

    console.log(`[${MODULE_NAME}] Initialized`);
});
