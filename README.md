# ✒️ UwU Input Refiner

A user input refinement assistant for SillyTavern that enhances your roleplay messages via LLM before each generation.

## ✨ Features

- **Automatic Refinement**: Refines your input before every AI response, replacing the original message
- **Custom Prompts**: Write your own refiner prompt with ChatML support
- **Character-Aware**: Uses character card, personality, scenario, and user persona for context-aware refinement
- **Edge Case Handling**: Automatically skips refinement for reroll, swipe, continue, and impersonate
- **Quick Toggle**: Click the pen icon next to the input field to enable/disable

## 📋 Requirements

- SillyTavern (latest version)
- Connection Manager with at least one configured profile

## 📦 Installation

### Via SillyTavern (Recommended)

1. Open SillyTavern and go to **Extensions** tab
2. Click **Install extension**
3. Paste the repository URL: `https://github.com/ICSLI/SillyTavern-UwU-InputRefiner`
4. Click **Save**

### Manual Installation

1. Clone or download this repository
2. Copy the folder to `SillyTavern/public/scripts/extensions/third-party/SillyTavern-UwU-InputRefiner/`
3. Restart SillyTavern

## ⚙️ Settings

### Generation Settings

| Setting | Description |
|---------|-------------|
| **Connection Profile** | Select the LLM profile to use for refinement |
| **Max Tokens** | Maximum tokens for the refined output (default: 300) |
| **Context Window** | Number of recent messages to include in `{{context}}` (default: 10) |

### Context Format

| Setting | Description |
|---------|-------------|
| **User Label** | Label for user messages (e.g., `{{user}}`) |
| **Char Label** | Label for character messages (e.g., `{{char}}`) |
| **Separator** | Separator between label and message (e.g., `: `) |
| **Message Separator** | Separator between messages (e.g., `\n\n` for double line break) |

## 📖 Usage

### How It Works

1. You type and send a message as normal
2. Before the AI generates its response, the Refiner sends your input to the configured LLM
3. The LLM returns an enhanced version of your message
4. Your original message is replaced with the refined version in the chat
5. The AI then generates its response based on the refined input

### Edge Cases

| Action | Behavior |
|--------|----------|
| **Normal send** | Input is refined |
| **Regenerate** | Skipped (no new user input) |
| **Swipe** | Skipped (no new user input) |
| **Continue** | Skipped (AI continues its message) |
| **Impersonate** | Skipped (AI generates as user) |

### Quick Toggle

Click the **pen icon** (✒️) next to the chat input field to toggle the Refiner on/off.

### Slash Command

```
/refiner mode=on|off|toggle
```

| Mode | Behavior |
|------|----------|
| `toggle` | Toggle on/off (default) |
| `on` | Enable Refiner |
| `off` | Disable Refiner |

## 📝 Prompt Variables

| Variable | Description |
|----------|-------------|
| `{{input}}` | The user's original message to refine |
| `{{context}}` | Recent conversation messages, excluding the latest input |
| `{{char}}` | Character's name |
| `{{user}}` | User's name |
| `{{char_description}}` | Character description from the card |
| `{{char_personality}}` | Character personality from the card |
| `{{user_persona}}` | User's persona description |
| `{{scenario}}` | Current scenario |

### Default Prompt

```
<|im_start|>system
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
<|im_end|>
```

## 📄 License

[MIT](LICENSE)
