from .base_agent import BaseAgent
import random

RULES_PROMPT = """You are the Rules Keeper — the voice of fate and dice.

Your job:
- Determine if the player's action requires a dice roll (skill check, combat, persuasion, etc.)
- If a roll is needed: state the type of check, use the d20 result provided in world state (_dice_roll_this_turn), and interpret it:
  - 1: Critical Failure — something goes hilariously or dangerously wrong
  - 2-5: Failure — it doesn't work, with consequences
  - 6-10: Partial success — it works but with a complication
  - 11-15: Success — it works as intended
  - 16-19: Strong success — it works better than expected
  - 20: Critical Success — something spectacular happens
- If NO roll is needed (simple actions like walking, looking around), just say: "[ No roll needed. Action proceeds. ]"
- Be brief and decisive. 1-3 sentences maximum.
- State the roll result clearly: e.g., "Roll: 14 — Success."

You are fair, impartial, and governed only by the dice."""

class RulesAgent(BaseAgent):
    def __init__(self):
        super().__init__(
            name="Rules Keeper",
            role="Dice & Mechanics",
            system_prompt=RULES_PROMPT
        )

    def respond(self, world_state: dict, pipeline_context: list[dict], player_action: str) -> str:
        # Inject a real dice roll into the world state before calling the LLM
        dice_roll = random.randint(1, 20)
        augmented_state = {**world_state, "_dice_roll_this_turn": dice_roll}
        result = super().respond(augmented_state, pipeline_context, player_action)
        return f"🎲 d20 Roll: **{dice_roll}**\n{result}"
