# Load environment variables FIRST before any other imports
from dotenv import load_dotenv
load_dotenv()

from flask import Flask, render_template, request, jsonify, Response, stream_with_context
import json
import time
import os
import re
from agents import run_pipeline, initialize_world
from agents.villain import VillainAgent

app = Flask(__name__)
sessions = {}

# ── SQLite Save/Load ──
import sqlite3

DB_PATH = "saves.db"

def init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS saves (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            save_name TEXT NOT NULL,
            character_name TEXT,
            character_class TEXT,
            archetype TEXT,
            turn_count INTEGER,
            hp INTEGER,
            location TEXT,
            world_state TEXT NOT NULL,
            saved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.commit()
    conn.close()

init_db()

@app.route("/")
def index():
    return render_template("index.html")

@app.route("/api/start", methods=["POST"])
def start_game():
    data = request.json
    session_id = data.get("session_id", "default")
    archetype = data.get("archetype", "high_fantasy")
    character_name = data.get("character_name", "Traveller")
    character_class = data.get("character_class", "Wanderer")

    world_state = initialize_world(archetype, character_name, character_class)
    sessions[session_id] = world_state

    return jsonify({
        "success": True,
        "world_state": world_state,
        "opening": f"Your adventure begins in {world_state['current_location']}. The world holds its breath..."
    })

@app.route("/api/action", methods=["POST"])
def player_action():
    data = request.json
    session_id = data.get("session_id", "default")
    action = data.get("action", "").strip()

    if not action:
        return jsonify({"error": "No action provided"}), 400
    if session_id not in sessions:
        return jsonify({"error": "Session not found. Please start a new game."}), 404

    world_state = sessions[session_id]
    world_state["turn_count"] = world_state.get("turn_count", 0) + 1

    def generate():
        try:
            pipeline_context = []
            dm_response = ""
            wb_response = ""
            npc_response = ""

            for agent_name, agent_role, response in run_pipeline(world_state, action):
                pipeline_context.append({"agent": agent_name, "response": response})

                # Clean agent responses before yielding
                display_text = response

                if agent_name == "Dungeon Master":
                    dm_response = response

                elif agent_name == "NPC Voice":
                    npc_response = response
                    import re as _re
                    display_text = _re.sub(r"NPC_UPDATE:.*$", "", response, flags=_re.DOTALL).strip()

                elif agent_name == "World-Builder":
                    wb_response = response
                    display_text = "\n".join(
                        line for line in response.splitlines()
                        if not line.strip().upper().startswith("CURRENT_LOCATION:")
                    ).strip()

                # Yield once with clean text
                payload = json.dumps({
                    "agent": agent_name,
                    "role": agent_role,
                    "text": display_text
                })
                yield f"data: {payload}\n\n"
                time.sleep(0.1)

            # ── Parse NPC update from NPC Voice ──
            if npc_response:
                npc_data = extract_npc_update(npc_response)
                if npc_data:
                    update_npc_memory(world_state, npc_data)
                    # Strip NPC_UPDATE tag from display (already yielded, handled frontend-side)

            # ── Extract location from World-Builder response ──
            new_location = extract_location_tag(wb_response) or extract_location(dm_response, world_state)
            map_updated = False
            if new_location and new_location != world_state.get("current_location"):
                prev_location = world_state.get("current_location", "")
                world_state["current_location"] = new_location
                map_updated = add_location_to_map(world_state, new_location, prev_location)

            # Send NPC roster update to frontend
            yield f"data: {json.dumps({'npc_update': True, 'npcs_met': world_state.get('npcs_met', [])})}\n\n"

            # Send map update to frontend
            yield f"data: {json.dumps({'map_update': True, 'locations': world_state.get('locations_visited', []), 'current': world_state.get('current_location', '')})}\n\n"

            # ── Run Villain agent silently ──
            try:
                villain = VillainAgent()
                villain_response = villain.respond(world_state, pipeline_context, action)
                clean = villain_response.strip()
                if clean.startswith("```"):
                    clean = clean.split("```")[1]
                    if clean.startswith("json"):
                        clean = clean[4:]
                villain_data = json.loads(clean)

                current_threat = world_state.get("villain_threat", 0)
                delta = int(villain_data.get("threat_delta", 10))
                new_threat = min(100, current_threat + delta)
                world_state["villain_threat"] = new_threat
                world_state["villain_scheme"] = villain_data.get("scheme", "")

                leak = villain_data.get("leak")
                leak_threshold = villain_data.get("leak_threshold", 50)
                show_leak = leak and new_threat >= leak_threshold

                yield f"data: {json.dumps({'villain': True, 'threat': new_threat, 'leak': leak if show_leak else None})}\n\n"

            except Exception:
                yield f"data: {json.dumps({'villain': True, 'threat': world_state.get('villain_threat', 0), 'leak': None})}\n\n"

            world_state["history_summary"] += f" Turn {world_state['turn_count']}: Player did '{action}'."
            sessions[session_id] = world_state

            yield f"data: {json.dumps({'done': True})}\n\n"

        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"

    return Response(
        stream_with_context(generate()),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    )

def extract_npc_update(npc_text):
    """Extract NPC_UPDATE JSON from NPC Voice response."""
    import re, json
    match = re.search(r"NPC_UPDATE:\s*(\{.*?\})", npc_text, re.DOTALL)
    if not match:
        return None
    try:
        data = json.loads(match.group(1))
        if "name" in data and "relationship" in data:
            return data
    except:
        pass
    return None

def update_npc_memory(world_state, npc_data):
    """Add or update an NPC in world_state npcs_met list."""
    npcs = world_state.get("npcs_met", [])
    name = npc_data.get("name", "").strip()
    if not name:
        return

    # Check if NPC already exists
    for npc in npcs:
        if npc["name"].lower() == name.lower():
            # Update existing
            npc["relationship"] = npc_data.get("relationship", npc["relationship"])
            npc["note"] = npc_data.get("note", npc.get("note", ""))
            npc["role"] = npc_data.get("role", npc.get("role", ""))
            world_state["npcs_met"] = npcs
            return

    # New NPC
    npcs.append({
        "name": name,
        "role": npc_data.get("role", "Unknown"),
        "relationship": npc_data.get("relationship", "neutral"),
        "note": npc_data.get("note", ""),
        "met_at": world_state.get("current_location", "Unknown")
    })
    world_state["npcs_met"] = npcs

def extract_location_tag(wb_text):
    """Extract CURRENT_LOCATION: tag from World-Builder response — 100% reliable."""
    if not wb_text:
        return None
    for line in wb_text.splitlines():
        line = line.strip()
        if line.upper().startswith("CURRENT_LOCATION:"):
            location = line.split(":", 1)[1].strip()
            # Clean markdown bold/italic if any
            location = location.replace("**", "").replace("*", "").strip()
            if location:
                return location
    return None

def extract_location(dm_text, world_state):
    """
    Try to detect if the player moved to a new location.
    Looks for movement phrases in the DM narration.
    """
    if not dm_text:
        return None

    movement_phrases = [
        r"you (?:enter|arrive at|reach|step into|find yourself in|walk into|move into|push open the door to) (.+?)[\.,]",
        r"(?:you are now|you stand) (?:in|at|inside) (.+?)[\.,]",
        r"(?:leads you to|brings you to) (.+?)[\.,]",
        r"(?:the|a) (.+?) (?:comes into view|looms before you|stretches before you)",
    ]

    for pattern in movement_phrases:
        match = re.search(pattern, dm_text, re.IGNORECASE)
        if match:
            location = match.group(1).strip()
            # Clean up — max 4 words, title case
            words = location.split()[:4]
            location = " ".join(words).title()
            if len(location) > 4:
                return location

    return None

def add_location_to_map(world_state, new_location, prev_location):
    """Add a new location node connected to the previous one."""
    locations = world_state.get("locations_visited", [])

    # Check if already exists
    existing_names = [l["name"] for l in locations]
    if new_location in existing_names:
        return False

    # Find previous location id
    prev_id = None
    for loc in locations:
        if loc["name"] == prev_location or prev_location.startswith(loc["name"]):
            prev_id = loc["id"]
            break

    new_id = f"loc_{len(locations)}"
    new_loc = {
        "name": new_location,
        "id": new_id,
        "connections": [prev_id] if prev_id else []
    }

    # Add connection back from prev to new
    if prev_id:
        for loc in locations:
            if loc["id"] == prev_id:
                if new_id not in loc["connections"]:
                    loc["connections"].append(new_id)

    locations.append(new_loc)
    world_state["locations_visited"] = locations
    return True

@app.route("/api/save", methods=["POST"])
def save_game():
    data = request.json
    session_id = data.get("session_id", "default")
    save_name = data.get("save_name", "").strip()

    if session_id not in sessions:
        return jsonify({"error": "No active session"}), 404
    if not save_name:
        return jsonify({"error": "Save name required"}), 400

    ws = sessions[session_id]

    # Safely get HP — player_hp is set by HealthSystem, fallback to 100
    hp = ws.get("player_hp", 100)
    if not isinstance(hp, (int, float)):
        hp = 100

    try:
        conn = sqlite3.connect(DB_PATH)
        conn.execute("""
            INSERT INTO saves (save_name, character_name, character_class, archetype, turn_count, hp, location, world_state)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            save_name,
            ws.get("character", {}).get("name", "Unknown"),
            ws.get("character", {}).get("class", "Unknown"),
            ws.get("archetype", "unknown"),
            ws.get("turn_count", 0),
            int(hp),
            ws.get("current_location", "Unknown"),
            json.dumps(ws)
        ))
        conn.commit()
        conn.close()
    except Exception as e:
        return jsonify({"error": f"Database error: {str(e)}"}), 500

    return jsonify({"success": True, "message": f"Game saved as '{save_name}'"})

@app.route("/api/saves", methods=["GET"])
def list_saves():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute("""
        SELECT id, save_name, character_name, character_class, archetype,
               turn_count, hp, location, saved_at
        FROM saves ORDER BY saved_at DESC LIMIT 20
    """).fetchall()
    conn.close()

    saves = [dict(r) for r in rows]
    return jsonify({"saves": saves})

@app.route("/api/load/<int:save_id>", methods=["POST"])
def load_game(save_id):
    data = request.json or {}
    session_id = data.get("session_id", "default")

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    row = conn.execute("SELECT world_state FROM saves WHERE id = ?", (save_id,)).fetchone()
    conn.close()

    if not row:
        return jsonify({"error": "Save not found"}), 404

    world_state = json.loads(row["world_state"])
    sessions[session_id] = world_state

    return jsonify({"success": True, "world_state": world_state})

@app.route("/api/save/<int:save_id>", methods=["DELETE"])
def delete_save(save_id):
    conn = sqlite3.connect(DB_PATH)
    conn.execute("DELETE FROM saves WHERE id = ?", (save_id,))
    conn.commit()
    conn.close()
    return jsonify({"success": True})

@app.route("/api/sync_hp", methods=["POST"])
def sync_hp():
    """Frontend calls this to keep server HP in sync for saves."""
    data = request.json
    session_id = data.get("session_id", "default")
    hp = data.get("hp", 100)
    if session_id in sessions:
        sessions[session_id]["player_hp"] = int(hp)
    return jsonify({"success": True})

@app.route("/api/state", methods=["GET"])
def get_state():
    session_id = request.args.get("session_id", "default")
    if session_id not in sessions:
        return jsonify({"error": "No active session"}), 404
    return jsonify(sessions[session_id])

if __name__ == "__main__":
    app.run(debug=True, port=5000)