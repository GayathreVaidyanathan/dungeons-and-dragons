import json
from .world_builder import WorldBuilderAgent
from .dungeon_master import DMAgent
from .npc import NPCAgent
from .rules_keeper import RulesAgent
from .story_arc import StoryArcAgent

# Agent pipeline order
PIPELINE = [
    WorldBuilderAgent,
    RulesAgent,
    DMAgent,
    NPCAgent,
    StoryArcAgent,
]

def run_pipeline(world_state: dict, player_action: str):
    """
    Runs all agents in sequence. Each agent receives:
    - The full world state
    - All previous agents' outputs from THIS turn
    - The player's action

    Yields (agent_name, agent_role, response_text) for streaming to frontend.
    """
    pipeline_context = []

    for AgentClass in PIPELINE:
        agent = AgentClass()
        try:
            response = agent.respond(world_state, pipeline_context, player_action)
        except Exception as e:
            response = f"[Agent error: {str(e)}]"

        pipeline_context.append({
            "agent": agent.name,
            "role": agent.role,
            "response": response
        })

        yield agent.name, agent.role, response

def initialize_world(archetype: str, character_name: str, character_class: str) -> dict:
    """Creates the initial world state based on player choices."""
    archetypes = {
        "high_fantasy": {
            "tone": "Classic High Fantasy",
            "setting": "The Kingdom of Aeloria, a land of ancient magic and noble quests",
            "threat": "The Shadow Lich who stirs in the Obsidian Wastes",
            "starting_location": "The bustling city of Thornhaven, at the gates of the Silver Citadel"
        },
        "dark_gritty": {
            "tone": "Dark & Gritty",
            "setting": "The Shattered Realm, where gods have died and men fight over their bones",
            "threat": "The Crimson Brotherhood, a cult that bleeds cities dry",
            "starting_location": "The ruined town of Ashveil, reeking of ash and old blood"
        },
        "seafaring": {
            "tone": "Seafaring & Mythological",
            "setting": "The Sundered Isles, where the gods of storm and sea still walk among mortals",
            "threat": "The Leviathan Cult that seeks to wake the god beneath the ocean",
            "starting_location": "The port of Saltmere, where ships vanish and legends are born"
        },
        "whimsical": {
            "tone": "Whimsical & Strange",
            "setting": "The Ever-Changing Realm of Mirewood, where logic is a suggestion",
            "threat": "The Unraveling — a force that slowly erases things from existence",
            "starting_location": "The peculiar village of Tumblwick, where houses walk and clocks argue"
        }
    }

    world = archetypes.get(archetype, archetypes["high_fantasy"])

    return {
        "archetype": archetype,
        "tone": world["tone"],
        "setting": world["setting"],
        "threat": world["threat"],
        "current_location": world["starting_location"],
        "character": {
            "name": character_name,
            "class": character_class,
            "inventory": ["a worn map", "a small coin pouch", "a family heirloom"],
            "health": "full",
            "reputation": "unknown"
        },
        "npcs_met": [],
        "locations_visited": [{"name": world["starting_location"].split(",")[0].strip(), "id": "start", "connections": []}],
        "quests": [],
        "turn_count": 0,
        "villain_threat": 0,
        "villain_scheme": "Patience... the pieces are not yet in place.",
        "history_summary": f"{character_name} the {character_class} has just arrived at {world['starting_location']}."
    }
