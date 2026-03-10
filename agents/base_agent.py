from groq import Groq
import json
import os
import time

# Initialize Groq client
client = Groq(api_key=os.environ.get("GROQ_API_KEY"))

MODEL = "llama-3.3-70b-versatile"  # Best free model on Groq for creative writing

class BaseAgent:
    def __init__(self, name: str, role: str, system_prompt: str):
        self.name = name
        self.role = role
        self.system_prompt = system_prompt

    def respond(self, world_state: dict, pipeline_context: list[dict], player_action: str) -> str:
        context_text = ""
        if pipeline_context:
            context_text = "\n\n--- WHAT OTHER AGENTS SAID THIS TURN ---\n"
            for entry in pipeline_context:
                context_text += f"\n[{entry['agent']}]: {entry['response']}\n"

        world_text = f"\n\n--- CURRENT WORLD STATE ---\n{json.dumps(world_state, indent=2)}"

        user_message = f"""
PLAYER ACTION: "{player_action}"
{world_text}
{context_text}

Respond as your role demands. Be vivid, concise, and consistent with what others have said.
""".strip()

        # Retry up to 3 times on rate limit or server errors
        for attempt in range(3):
            try:
                response = client.chat.completions.create(
                    model=MODEL,
                    messages=[
                        {"role": "system", "content": self.system_prompt},
                        {"role": "user", "content": user_message}
                    ],
                    max_tokens=600,
                    temperature=0.85,  # slightly creative but consistent
                )
                return response.choices[0].message.content.strip()
            except Exception as e:
                error_str = str(e)
                if ("429" in error_str or "503" in error_str) and attempt < 2:
                    time.sleep(3 + attempt * 2)
                    continue
                raise e