# 🐉 The Dungeon Master Engine
### A Multi-Agent Agentic AI Fantasy RPG

Built with Flask + Groq. Five specialized agents collaborate in a pipeline to narrate your adventure.

---

## 🏗️ Project Structure

```
dme/
├── app.py                    # Flask server with SSE streaming
├── requirements.txt
├── .env                      # Environment variables (API key)
├── .env.example              # Example environment file
├── saves.db                  # SQLite save database
├── agents/
│   ├── __init__.py
│   ├── base_agent.py         # Shared agent base class
│   ├── world_builder.py      # Lore & continuity agent
│   ├── dungeon_master.py     # Narrator agent
│   ├── npc.py                # NPC dialogue agent
│   ├── rules_keeper.py       # Dice & mechanics agent
│   ├── story_arc.py          # Narrative meta-agent
│   └── orchestrator.py       # Pipeline runner + world init
├── templates/
│   └── index.html            # Grimoire UI
└── static/
    ├── style.css             # Gothic dark theme
    └── game.js               # Frontend logic + SSE client
```

---

## ⚙️ Setup

### 1. Install dependencies
```bash
pip install -r requirements.txt
```

### 2. Get your Anthropic API key
1. Go to [console.anthropic.com](https://console.anthropic.com)
2. Sign in or create an account
3. Navigate to **API Keys** → **Create Key**
4. Copy the key

### 3. Set your Anthropic API key

**Option A: Using the `.env` file (recommended)**
```bash
cp .env.example .env
# Then edit .env and add your key:
# ANTHROPIC_API_KEY=your-key-here
```

**Option B: Environment variable**
```bash
# macOS/Linux
export ANTHROPIC_API_KEY="your-key-here"

# Windows (Command Prompt)
set ANTHROPIC_API_KEY=your-key-here

# Windows (PowerShell)
$env:ANTHROPIC_API_KEY="your-key-here"
```

### 4. Run the server
```bash
python app.py
```

### 5. Open your browser
```
http://localhost:5000
```

---

## 🤖 The Agent Pipeline

Every time you take an action, **5 agents run in sequence**, each reading the previous agents' outputs:

```
Player Action
     ↓
🌍 World-Builder  →  Provides lore context for the current moment
     ↓
🎲 Rules Keeper   →  Rolls dice, determines success/failure
     ↓
🎭 Dungeon Master →  Narrates the scene with vivid description
     ↓
👥 NPC Voice      →  Voices any NPC you interacted with
     ↓
🧵 Story Arc      →  Adds a mysterious narrative hint or twist
```

Each agent's output becomes part of the **pipeline context** for every agent that follows — so the DM knows the dice result, the NPC knows what the DM just said, and the Story Arc sees everything.

---

## 🎮 How to Play

1. Choose your character name, class, and world archetype
2. Click **Begin Your Legend**
3. Type what your character does: *"I approach the hooded figure at the bar"*
4. Watch the agents respond in sequence in the Chronicle
5. The right panel shows the pipeline activating in real time

**Tips:**
- Be specific and descriptive for richer responses
- Try talking to NPCs, exploring locations, or attempting risky actions
- Critical rolls (1 or 20) create the most dramatic moments

---

## 🌍 World Archetypes

| Archetype | Tone | Inspired By |
|-----------|------|-------------|
| High Fantasy | Epic & heroic | Tolkien, GRRM |
| Dark & Gritty | Brutal & political | Sanderson, Abercrombie |
| Seafaring | Mythological | Norse & Greek legends |
| Whimsical | Strange & playful | Pratchett, Le Guin |

---

## 💡 How to explain this in an interview

> "I built a multi-agent system where five Claude instances run in a sequential pipeline. Each agent has a specialized role and system prompt. The key architectural decision is that each agent receives the outputs of all previous agents as context before generating its response — so they genuinely react to each other. A meta-agent (Story Arc) monitors the full pipeline output and steers the narrative, acting like an author ensuring coherent story structure. State is maintained server-side and passed as structured JSON to every agent call."