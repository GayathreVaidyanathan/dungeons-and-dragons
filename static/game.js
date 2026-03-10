// ═══════════════════════════════════════
//  DUNGEON MASTER ENGINE — Frontend Logic
// ═══════════════════════════════════════

const SESSION_ID = "session_" + Math.random().toString(36).slice(2, 9);

// Agent name → pipeline index map
const AGENT_PIPE_INDEX = {
  "World-Builder": 0,
  "Rules Keeper": 1,
  "Dungeon Master": 2,
  "NPC Voice": 3,
  "Story Arc": 4
};

// Agent name → card id slug
const AGENT_CARD_ID = {
  "World-Builder": "agent-World-Builder",
  "Rules Keeper": "agent-Rules-Keeper",
  "Dungeon Master": "agent-Dungeon-Master",
  "NPC Voice": "agent-NPC-Voice",
  "Story Arc": "agent-Story-Arc"
};

const AGENT_ICONS = {
  "World-Builder": "🌍",
  "Rules Keeper": "🎲",
  "Dungeon Master": "🎭",
  "NPC Voice": "👥",
  "Story Arc": "🧵"
};

// Typewriter speed per agent (ms per character)
// Dungeon Master is slowest for dramatic effect
const AGENT_TYPEWRITER_SPEED = {
  "World-Builder": 12,
  "Rules Keeper": 8,   // fast — it's mechanical
  "Dungeon Master": 22, // slow — most dramatic
  "NPC Voice": 18,
  "Story Arc": 15
};

// ── State ──
let selectedClass = "Ranger";
let selectedArchetype = "high_fantasy";
let isProcessing = false;
let turnCount = 0;
let activeTypewriters = []; // track all running typewriters

// ── Intro Screen Logic ──
document.querySelectorAll(".class-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".class-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    selectedClass = btn.dataset.class;
  });
});

document.querySelectorAll(".archetype-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".archetype-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    selectedArchetype = btn.dataset.archetype;
  });
});

document.getElementById("begin-btn").addEventListener("click", async () => {
  const name = document.getElementById("char-name").value.trim() || "Traveller";
  await startGame(name, selectedClass, selectedArchetype);
});

// ── Start Game ──
async function startGame(charName, charClass, archetype) {
  const btn = document.getElementById("begin-btn");
  btn.textContent = "Consulting the Fates...";
  btn.disabled = true;

  try {
    const res = await fetch("/api/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: SESSION_ID,
        archetype,
        character_name: charName,
        character_class: charClass
      })
    });

    const data = await res.json();
    if (!data.success) throw new Error("Failed to start");

    // Populate left panel
    document.getElementById("display-name").textContent = charName;
    document.getElementById("display-class").textContent = charClass;
    document.getElementById("display-world").textContent = data.world_state.tone;
    document.getElementById("display-location").textContent = data.world_state.current_location;

    // Render initial map
    MapEngine.render(data.world_state.locations_visited, data.world_state.current_location);

    // Opening text with typewriter effect
    typewriterHTML(
      document.getElementById("opening-text"),
      data.opening,
      15
    );

    // Switch screens
    document.getElementById("intro-screen").classList.remove("active");
    const gameScreen = document.getElementById("game-screen");
    gameScreen.classList.add("active");

    // Start ambient music for chosen archetype
    MusicEngine.start(archetype);
    document.getElementById("music-icon").textContent = "🎵";
    document.getElementById("music-label").textContent = "On";

    // Enable input after a short delay (let opening text breathe)
    setTimeout(() => {
      document.getElementById("action-input").disabled = false;
      document.getElementById("action-btn").disabled = false;
      document.getElementById("action-input").focus();
    }, 800);

  } catch (err) {
    btn.textContent = "Begin Your Legend";
    btn.disabled = false;
    alert("Something went wrong. Make sure Flask is running and your API key is set.");
  }
}

// ── Action Submission ──
document.getElementById("action-btn").addEventListener("click", submitAction);
document.getElementById("action-input").addEventListener("keydown", e => {
  if (e.key === "Enter" && !isProcessing) submitAction();
});

async function submitAction() {
  const input = document.getElementById("action-input");
  const action = input.value.trim();
  if (!action || isProcessing) return;

  // Stop any running typewriters from previous turn
  stopAllTypewriters();

  input.value = "";
  isProcessing = true;
  turnCount++;
  document.getElementById("turn-count").textContent = turnCount;
  setInputState(false);
  resetAgentStates();

  // Create turn block in scroll
  const scroll = document.getElementById("story-scroll");

  // Game-feel: pulse the act button + add turn separator
  pulseActionBtn();
  const currentTurn = (window._turnCount = (window._turnCount || 0) + 1);
  addTurnSeparator(scroll, currentTurn);

  const turnBlock = document.createElement("div");
  turnBlock.className = "turn-block";
  turnBlock.innerHTML = `<div class="player-action-display">⚔ You: ${escapeHtml(action)}</div>`;
  scroll.appendChild(turnBlock);
  scrollToBottom();

  // Stream responses
  await streamAgentResponses(action, turnBlock);

  isProcessing = false;
  setInputState(true);
  document.getElementById("action-input").focus();
}

async function streamAgentResponses(action, turnBlock) {
  return new Promise((resolve) => {
    const evtSource = new EventSource(`/api/action?_=${Date.now()}`);
    evtSource.close();

    fetchSSE("/api/action", { action, session_id: SESSION_ID }, (event) => {
      if (event.done) {
        resolve();
        return;
      }
      if (event.error) {
        appendErrorToTurn(turnBlock, event.error);
        resolve();
        return;
      }

      // Handle villain update (silent — no agent card)
      if (event.villain) {
        VillainSystem.updateThreat(event.threat, event.leak);
        return;
      }

      // Handle map update
      if (event.map_update) {
        MapEngine.render(event.locations, event.current);
        document.getElementById("display-location").textContent = event.current;
        return;
      }

      const { agent, role, text } = event;

      // 🎲 Intercept Rules Keeper — show dice animation first
      if (agent === "Rules Keeper") {
        const rollMatch = text.match(/d20 Roll:\s*(\d+)/i) ||
                          text.match(/rolled?\s+a?\s*(\d+)/i) ||
                          text.match(/roll(?:ed)?:\s*(\d+)/i);
        if (rollMatch) {
          const rollNum = parseInt(rollMatch[1]);
          DiceSystem.roll(rollNum).then(() => {
            appendAgentResponse(turnBlock, agent, role, text);
            setAgentState(agent, "done");
            activateNextAgent(agent);
            scrollToBottom();
          });
          return; // Don't fall through — wait for dice animation
        }
      }

      appendAgentResponse(turnBlock, agent, role, text);
      setAgentState(agent, "done");
      activateNextAgent(agent);
      scrollToBottom();
    });
  });
}

function fetchSSE(url, body, onMessage) {
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }).then(response => {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    activatePipeStep(0);
    setAgentState("World-Builder", "thinking");

    function read() {
      reader.read().then(({ done, value }) => {
        if (done) { onMessage({ done: true }); return; }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop();

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            try {
              const parsed = JSON.parse(line.slice(6));
              onMessage(parsed);
            } catch {}
          }
        }
        read();
      });
    }
    read();
  }).catch(err => {
    onMessage({ error: err.message });
  });
}

// ══════════════════════════════════════
//  TYPEWRITER ENGINE
// ══════════════════════════════════════

/**
 * Types out HTML-formatted text into an element character by character.
 * Skips over HTML tags instantly (types only visible text).
 * Returns a cancel function.
 */
function typewriterHTML(element, htmlText, speedMs = 20) {
  // First render the full HTML invisibly to get the structure right,
  // then we'll type out just the text nodes
  element.innerHTML = "";

  // Parse formatted text into segments: {type: 'text'|'tag', content}
  const segments = parseHTMLSegments(formatText(htmlText));

  let segIdx = 0;
  let charIdx = 0;
  let output = "";
  let cancelled = false;

  // Add blinking cursor
  const cursor = document.createElement("span");
  cursor.className = "typewriter-cursor";
  cursor.textContent = "▋";

  function tick() {
    if (cancelled) return;

    if (segIdx >= segments.length) {
      // Done — remove cursor
      if (cursor.parentNode) cursor.parentNode.removeChild(cursor);
      return;
    }

    const seg = segments[segIdx];

    if (seg.type === "tag") {
      // Dump entire HTML tag instantly, move to next segment
      output += seg.content;
      segIdx++;
      charIdx = 0;
      element.innerHTML = output + "▋";
      setTimeout(tick, 1);
    } else {
      // Type one character at a time
      if (charIdx < seg.content.length) {
        output += seg.content[charIdx];
        charIdx++;
        element.innerHTML = output + '<span class="typewriter-cursor">▋</span>';
        scrollToBottom();
        setTimeout(tick, speedMs);
      } else {
        segIdx++;
        charIdx = 0;
        setTimeout(tick, 1);
      }
    }
  }

  tick();

  // Return cancel function (dumps remaining text instantly)
  const cancel = () => {
    cancelled = true;
    element.innerHTML = formatText(htmlText);
  };

  activeTypewriters.push(cancel);
  return cancel;
}

/**
 * Splits HTML string into text segments and tag segments.
 * e.g. "Hello <strong>world</strong>!" →
 * [{type:'text', content:'Hello '}, {type:'tag', content:'<strong>'}, ...]
 */
function parseHTMLSegments(html) {
  const segments = [];
  const tagRegex = /<[^>]+>/g;
  let lastIndex = 0;
  let match;

  while ((match = tagRegex.exec(html)) !== null) {
    if (match.index > lastIndex) {
      // Text before this tag
      segments.push({ type: "text", content: html.slice(lastIndex, match.index) });
    }
    segments.push({ type: "tag", content: match[0] });
    lastIndex = match.index + match[0].length;
  }

  // Remaining text after last tag
  if (lastIndex < html.length) {
    segments.push({ type: "text", content: html.slice(lastIndex) });
  }

  return segments;
}

function stopAllTypewriters() {
  activeTypewriters.forEach(cancel => cancel());
  activeTypewriters = [];
}

// ── DOM Helpers ──
function appendAgentResponse(turnBlock, agentName, agentRole, text) {
  const slug = agentName.replace(/\s+/g, "-");
  const icon = AGENT_ICONS[agentName] || "🔮";
  const speed = AGENT_TYPEWRITER_SPEED[agentName] || 18;

  const div = document.createElement("div");
  div.className = `agent-response response-${slug}`;
  div.innerHTML = `
    <div class="agent-response-header">
      <span>${icon}</span>
      <span class="agent-response-name">${escapeHtml(agentName)}</span>
      <span class="agent-response-role">${escapeHtml(agentRole)}</span>
    </div>
    <div class="agent-response-text"></div>
  `;
  turnBlock.appendChild(div);

  // Detect dice roll, update health, play tension sting
  if (agentName === "Rules Keeper") {
    const rollMatch = text.match(/d20 Roll: \*\*(\d+)\*\*/);
    if (rollMatch) {
      const roll = parseInt(rollMatch[1]);
      const outcome = HealthSystem.applyRoll(roll);
      // Tension sting on critical hits
      if (roll === 20) MusicEngine.playTensionSting(true);
      if (roll === 1)  MusicEngine.playTensionSting(false);
    }
  }

  // Apply typewriter to the text container
  const textEl = div.querySelector(".agent-response-text");
  typewriterHTML(textEl, text, speed);
}

function appendErrorToTurn(turnBlock, errorMsg) {
  const div = document.createElement("div");
  div.className = "agent-response";
  div.innerHTML = `<div class="agent-response-text" style="color:#c0392b">⚠ Error: ${escapeHtml(errorMsg)}</div>`;
  turnBlock.appendChild(div);
}

function setAgentState(agentName, state) {
  const cardId = AGENT_CARD_ID[agentName];
  if (!cardId) return;
  const card = document.getElementById(cardId);
  if (!card) return;
  card.className = `agent-card ${state}`;
  const statusEl = card.querySelector(".agent-status");
  if (statusEl) {
    statusEl.className = `agent-status ${state}`;
    statusEl.textContent = state === "thinking" ? "thinking..." : state === "done" ? "done" : "idle";
  }
  const pipeIdx = AGENT_PIPE_INDEX[agentName];
  if (pipeIdx !== undefined) {
    const step = document.getElementById(`pipe-${pipeIdx}`);
    if (step) step.className = `pipe-step ${state === "done" ? "complete" : state === "thinking" ? "active" : ""}`;
  }
}

function activateNextAgent(currentAgent) {
  const ORDER = ["World-Builder", "Rules Keeper", "Dungeon Master", "NPC Voice", "Story Arc"];
  const idx = ORDER.indexOf(currentAgent);
  if (idx !== -1 && idx + 1 < ORDER.length) {
    setAgentState(ORDER[idx + 1], "thinking");
    activatePipeStep(idx + 1);
  }
}

function activatePipeStep(idx) {
  const step = document.getElementById(`pipe-${idx}`);
  if (step) step.className = "pipe-step active";
}

function resetAgentStates() {
  const agents = ["World-Builder", "Rules Keeper", "Dungeon Master", "NPC Voice", "Story Arc"];
  agents.forEach(a => setAgentState(a, "idle"));
  for (let i = 0; i < 5; i++) {
    const step = document.getElementById(`pipe-${i}`);
    if (step) step.className = "pipe-step";
  }
}

function setInputState(enabled) {
  document.getElementById("action-input").disabled = !enabled;
  document.getElementById("action-btn").disabled = !enabled;
}

function scrollToBottom() {
  const scroll = document.getElementById("story-scroll");
  scroll.scrollTop = scroll.scrollHeight;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatText(text) {
  text = text.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/\*(.*?)\*/g, "<em>$1</em>");
  text = text.replace(/\n/g, "<br>");
  return text;
}

// ══════════════════════════════════════
//  DICE ANIMATION SYSTEM — 3D Three.js d20
// ══════════════════════════════════════

const DiceSystem = (() => {
  const RESULT_TEXTS = {
    critical_success: ["The gods smile upon you!", "Fortune itself bends to your will!", "A legendary moment!"],
    strong_success:   ["Impressive. Very impressive.", "You exceed all expectations.", "A masterful move."],
    success:          ["Well done, adventurer.", "Your skill prevails.", "Fortune favors you."],
    partial:          ["A mixed result...", "Progress, but at a cost.", "Not quite enough."],
    fail:             ["The fates are cruel today.", "It doesn't go as planned.", "A setback."],
    critical_fail:    ["The dice gods are merciless!", "A catastrophic failure!", "Everything that could go wrong... did."],
  };

  function getOutcome(roll) {
    if (roll === 1)  return "critical_fail";
    if (roll <= 5)   return "fail";
    if (roll <= 10)  return "partial";
    if (roll <= 15)  return "success";
    if (roll <= 19)  return "strong_success";
    return "critical_success";
  }

  function getResultText(outcome) {
    const texts = RESULT_TEXTS[outcome] || ["The dice have spoken."];
    return texts[Math.floor(Math.random() * texts.length)];
  }

  function getOutcomeColor(outcome) {
    const colors = {
      critical_success: { emissive: 0xd4a820, glow: "#e8c97a" },
      strong_success:   { emissive: 0x2a6e2a, glow: "#4a9e4a" },
      success:          { emissive: 0x1a4e1a, glow: "#3a8e3a" },
      partial:          { emissive: 0x8a4010, glow: "#e07020" },
      fail:             { emissive: 0x6a1010, glow: "#c03020" },
      critical_fail:    { emissive: 0xaa0808, glow: "#ff2010" },
    };
    return colors[outcome] || colors.success;
  }

  // Build numbered face texture for each face
  function makeFaceTexture(number, outcome) {
    const size = 256;
    const cv = document.createElement("canvas");
    cv.width = size; cv.height = size;
    const ctx = cv.getContext("2d");

    // Background
    const grad = ctx.createRadialGradient(size/2, size/2, 10, size/2, size/2, size/2);
    const colors = {
      critical_success: ["#3a3000", "#1a1800"],
      strong_success:   ["#0a2a0a", "#051205"],
      success:          ["#0a200a", "#051005"],
      partial:          ["#2a1500", "#100800"],
      fail:             ["#200a0a", "#100505"],
      critical_fail:    ["#300505", "#150202"],
    };
    const [c1, c2] = (colors[outcome] || colors.success);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Triangle outline
    ctx.beginPath();
    ctx.moveTo(size/2, 12);
    ctx.lineTo(size - 12, size - 12);
    ctx.lineTo(12, size - 12);
    ctx.closePath();
    ctx.strokeStyle = "rgba(201,168,76,0.6)";
    ctx.lineWidth = 6;
    ctx.stroke();

    // Inner triangle
    ctx.beginPath();
    ctx.moveTo(size/2, 28);
    ctx.lineTo(size - 28, size - 28);
    ctx.lineTo(28, size - 28);
    ctx.closePath();
    ctx.strokeStyle = "rgba(201,168,76,0.2)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Number
    ctx.font = `bold ${number >= 10 ? 88 : 100}px 'Georgia', serif`;
    ctx.fillStyle = "#e8c97a";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(201,168,76,0.8)";
    ctx.shadowBlur = 20;
    ctx.fillText(String(number), size/2, size/2 + 14);

    // Dot under number (like real dice)
    if (number === 6 || number === 9) {
      ctx.fillStyle = "rgba(201,168,76,0.6)";
      ctx.beginPath();
      ctx.arc(size/2, size/2 + 55, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    return new THREE.CanvasTexture(cv);
  }

  // Create a fully textured d20 (icosahedron)
  function createD20(outcome) {
    const geo = new THREE.IcosahedronGeometry(1, 0); // d20 = icosahedron
    const faceCount = 20;

    // Each face gets its own material with a number
    const materials = [];
    for (let i = 0; i < faceCount; i++) {
      const num = (i % 20) + 1; // 1-20 distributed across faces
      materials.push(new THREE.MeshStandardMaterial({
        map: makeFaceTexture(num, outcome),
        roughness: 0.3,
        metalness: 0.7,
        emissive: new THREE.Color(getOutcomeColor(outcome).emissive),
        emissiveIntensity: 0.15,
      }));
    }

    // IcosahedronGeometry has groups — assign per face
    // Rebuild geometry with face groups
    const posAttr = geo.attributes.position;
    const faceGeo = new THREE.BufferGeometry();
    faceGeo.setAttribute("position", posAttr);
    faceGeo.setAttribute("normal", geo.attributes.normal);
    faceGeo.setAttribute("uv", geo.attributes.uv);

    // Add groups: icosahedron has 20 triangles = 60 indices
    for (let i = 0; i < faceCount; i++) {
      faceGeo.addGroup(i * 3, 3, i);
    }

    const mesh = new THREE.Mesh(faceGeo, materials);
    return mesh;
  }

  let renderer = null, scene = null, camera = null, animId = null;

  function initThree() {
    const canvas = document.getElementById("dice-canvas");
    if (!canvas) return false;

    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true
    });
    renderer.setSize(220, 220);
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.setClearColor(0x000000, 0);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 4);

    // Lighting
    const ambient = new THREE.AmbientLight(0x604020, 0.8);
    scene.add(ambient);

    const keyLight = new THREE.PointLight(0xffd080, 2.5, 20);
    keyLight.position.set(3, 4, 5);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0x4040c0, 1.2, 15);
    rimLight.position.set(-4, -2, 2);
    scene.add(rimLight);

    const fillLight = new THREE.PointLight(0xc9a84c, 0.8, 10);
    fillLight.position.set(0, -4, 3);
    scene.add(fillLight);

    return true;
  }

  function stopAnimation() {
    if (animId) { cancelAnimationFrame(animId); animId = null; }
    if (scene) {
      while (scene.children.length > 0) {
        const obj = scene.children[0];
        scene.remove(obj);
      }
    }
  }

  function roll(finalNumber) {
    return new Promise(resolve => {
      const overlay   = document.getElementById("dice-overlay");
      const labelEl   = document.getElementById("dice-label");
      const resultEl  = document.getElementById("dice-result-text");

      overlay.classList.add("active");
      labelEl.textContent = "Rolling...";
      resultEl.textContent = "";
      resultEl.classList.remove("visible");

      // Init Three.js if needed
      if (!renderer) {
        if (!initThree()) {
          // Fallback if Three.js not loaded yet
          setTimeout(() => {
            overlay.classList.remove("active");
            resolve("success");
          }, 1500);
          return;
        }
      }

      stopAnimation();

      // Re-add lights after clearing scene
      const ambient = new THREE.AmbientLight(0x604020, 0.8);
      scene.add(ambient);
      const keyLight = new THREE.PointLight(0xffd080, 2.5, 20);
      keyLight.position.set(3, 4, 5);
      scene.add(keyLight);
      const rimLight = new THREE.PointLight(0x4040c0, 1.2, 15);
      rimLight.position.set(-4, -2, 2);
      scene.add(rimLight);
      const fillLight = new THREE.PointLight(0xc9a84c, 0.8, 10);
      fillLight.position.set(0, -4, 3);
      scene.add(fillLight);

      // Start with neutral outcome die, switch to outcome color on landing
      const rollingDie = createD20("success");
      rollingDie.scale.set(0.1, 0.1, 0.1);
      scene.add(rollingDie);

      // Physics-like spin variables
      let spinX = (Math.random() - 0.5) * 25;
      let spinY = (Math.random() - 0.5) * 25;
      let spinZ = (Math.random() - 0.5) * 15;
      let scale = 0.1;
      const startTime = performance.now();
      const rollDuration = 1400;
      let landed = false;
      let landTime = null;
      let bounceDie = null;

      function animate(now) {
        animId = requestAnimationFrame(animate);
        const elapsed = now - startTime;
        const t = Math.min(elapsed / rollDuration, 1);

        if (!landed) {
          // Ease in scale
          scale = Math.min(1, scale + 0.06);
          rollingDie.scale.set(scale, scale, scale);

          // Decelerate spin
          const decel = 1 - t * 0.7;
          rollingDie.rotation.x += spinX * 0.016 * decel;
          rollingDie.rotation.y += spinY * 0.016 * decel;
          rollingDie.rotation.z += spinZ * 0.016 * decel;

          // Camera slight pull-back during roll
          camera.position.z = 4 + Math.sin(t * Math.PI) * 0.5;

          if (t >= 1) {
            landed = true;
            landTime = now;

            // Remove rolling die, add outcome die
            scene.remove(rollingDie);
            const outcome = getOutcome(finalNumber);
            bounceDie = createD20(outcome);
            bounceDie.scale.set(1, 1, 1);
            bounceDie.rotation.copy(rollingDie.rotation);
            scene.add(bounceDie);

            // Update emissive on landing
            bounceDie.material && bounceDie.material.forEach && bounceDie.material.forEach(m => {
              m.emissiveIntensity = 0.5;
            });

            // Update label
            labelEl.textContent = finalNumber === 20
              ? "✦ CRITICAL SUCCESS ✦"
              : finalNumber === 1
                ? "✦ CRITICAL FAILURE ✦"
                : `d20 — ${finalNumber}`;

            // Screen shake on criticals
            if (finalNumber === 1 || finalNumber === 20) {
              const gs = document.getElementById("game-screen");
              gs.classList.add("screen-shake");
              setTimeout(() => gs.classList.remove("screen-shake"), 700);
            }

            // Flavor text
            setTimeout(() => {
              resultEl.textContent = getResultText(outcome);
              resultEl.classList.add("visible");
            }, 250);

            // Auto-dismiss
            setTimeout(() => {
              overlay.classList.remove("active");
              stopAnimation();
              resolve(outcome);
            }, 2200);
          }
        } else if (bounceDie) {
          // Gentle settle spin after landing
          const settleT = (now - landTime) / 2200;
          bounceDie.rotation.y += 0.008 * (1 - Math.min(settleT, 1) * 0.9);
          bounceDie.rotation.x += 0.003 * (1 - Math.min(settleT, 1) * 0.9);

          // Pulse emissive glow
          const pulse = 0.3 + Math.sin(settleT * 8) * 0.15;
          if (Array.isArray(bounceDie.material)) {
            bounceDie.material.forEach(m => m.emissiveIntensity = pulse);
          }
        }

        renderer.render(scene, camera);
      }

      requestAnimationFrame(animate);
    });
  }

  return { roll };
})();

// ── Game Feel Helpers ──
function pulseActionBtn() {
  const btn = document.getElementById("action-btn");
  btn.classList.remove("btn-pulse");
  void btn.offsetWidth;
  btn.classList.add("btn-pulse");
}

function addTurnSeparator(scroll, turnNum) {
  const sep = document.createElement("div");
  sep.className = "turn-separator";
  sep.innerHTML = `<span class="turn-separator-text">— Turn ${turnNum} —</span>`;
  scroll.appendChild(sep);
}

// ══════════════════════════════════════
//  HEALTH SYSTEM
// ══════════════════════════════════════

const HealthSystem = (() => {
  let hp = 100;
  const maxHp = 100;

  // Damage/heal per roll range
  const ROLL_EFFECTS = {
    critical_fail:    { delta: -25, label: "Critical wound!", color: "#c0392b" },
    fail:             { delta: -10, label: "Wounded",         color: "#e07020" },
    partial:          { delta: -5,  label: "Grazed",          color: "#c9a84c" },
    success:          { delta: 0,   label: "Unscathed",       color: "#6a9e6a" },
    strong_success:   { delta: 0,   label: "Unscathed",       color: "#6a9e6a" },
    critical_success: { delta: 10,  label: "Healed!",         color: "#a8d8a8" },
  };

  function getRollOutcome(roll) {
    if (roll === 1)  return "critical_fail";
    if (roll <= 5)   return "fail";
    if (roll <= 10)  return "partial";
    if (roll <= 15)  return "success";
    if (roll <= 19)  return "strong_success";
    if (roll === 20) return "critical_success";
    return "success";
  }

  function applyRoll(roll) {
    const outcome = getRollOutcome(roll);
    const effect  = ROLL_EFFECTS[outcome];

    hp = Math.max(0, Math.min(maxHp, hp + effect.delta));
    updateUI(effect);

    if (effect.delta < 0)  flashVignette("damage");
    if (effect.delta > 0)  flashVignette("heal");

    if (hp <= 0) {
      setTimeout(() => triggerGameOver(), 1200);
    }

    return outcome;
  }

  function updateUI(effect) {
    const pct = (hp / maxHp) * 100;

    // Update numbers
    document.getElementById("hp-current").textContent = hp;

    // Update bar fill width
    const bar = document.getElementById("health-bar-fill");
    bar.style.width = pct + "%";

    // Color shifts green → yellow → orange → red
    if (pct > 60)      bar.style.background = "linear-gradient(90deg, #2d6a2d, #4a9e4a)";
    else if (pct > 35) bar.style.background = "linear-gradient(90deg, #8a6a00, #c9a84c)";
    else if (pct > 15) bar.style.background = "linear-gradient(90deg, #8a3a00, #e07020)";
    else               bar.style.background = "linear-gradient(90deg, #6a0a0a, #c0392b)";

    // Status text
    const statusEl = document.getElementById("health-status");
    statusEl.textContent = effect.label;
    statusEl.style.color = effect.color;

    // Pulse animation on change
    if (effect.delta !== 0) {
      bar.classList.remove("bar-pulse");
      void bar.offsetWidth; // reflow to restart animation
      bar.classList.add("bar-pulse");
    }
  }

  function flashVignette(type) {
    const vignette = document.getElementById("vignette-flash");
    if (!vignette) return;
    vignette.className = "vignette-flash " + type;
    void vignette.offsetWidth;
    vignette.classList.add("active");
    setTimeout(() => vignette.classList.remove("active"), 800);
  }

  function triggerGameOver() {
    // Stop music
    MusicEngine.stop();

    // Show game over screen
    document.getElementById("game-screen").classList.remove("active");
    const goScreen = document.getElementById("gameover-screen");
    goScreen.classList.add("active");

    // Play death sting
    MusicEngine.playTensionSting(false);
  }

  function reset() {
    hp = maxHp;
    updateUI({ delta: 0, label: "Unscathed", color: "#6a9e6a" });
    document.getElementById("health-bar-fill").style.width = "100%";
    document.getElementById("health-bar-fill").style.background =
      "linear-gradient(90deg, #2d6a2d, #4a9e4a)";
  }

  function getHp() { return hp; }

  return { applyRoll, reset, getHp };
})();

// ── Restart button ──
document.getElementById("restart-btn").addEventListener("click", () => {
  document.getElementById("gameover-screen").classList.remove("active");
  document.getElementById("intro-screen").classList.add("active");
  HealthSystem.reset();
  VillainSystem.reset();
  MapEngine.reset();
  window._turnCount = 0;
});

// ══════════════════════════════════════
//  MAP ENGINE — Illustrated Fantasy Map
// ══════════════════════════════════════

const MapEngine = (() => {

  // Location type detection from name keywords
  const LOCATION_TYPES = {
    forest:  ["forest","wood","woods","grove","thicket","tree","jungle"],
    castle:  ["castle","citadel","fortress","keep","tower","palace","fort"],
    tavern:  ["tavern","inn","pub","bar","alehouse","lodge"],
    town:    ["town","city","village","hamlet","settlement","gate","market"],
    dungeon: ["dungeon","cave","cavern","crypt","tomb","ruins","ruin","underground"],
    church:  ["chapel","church","temple","shrine","cathedral","sanctum"],
    water:   ["port","harbor","dock","sea","lake","river","bay","coast","shore"],
    camp:    ["camp","clearing","field","plain","meadow","crossroads"],
  };

  // Per-type drawing functions
  const TYPE_COLORS = {
    forest:  { fill: "#1a3a1a", stroke: "#2d6a2d", icon: "🌲" },
    castle:  { fill: "#3a2a1a", stroke: "#8a6a3a", icon: "🏰" },
    tavern:  { fill: "#3a2010", stroke: "#9a5020", icon: "🍺" },
    town:    { fill: "#2a2a1a", stroke: "#7a7a3a", icon: "🏘" },
    dungeon: { fill: "#1a1a2a", stroke: "#4a4a8a", icon: "💀" },
    church:  { fill: "#2a1a3a", stroke: "#6a4a8a", icon: "⛪" },
    water:   { fill: "#1a2a3a", stroke: "#3a6a9a", icon: "⚓" },
    camp:    { fill: "#2a1a10", stroke: "#7a5a30", icon: "⚔" },
    default: { fill: "#2a1a08", stroke: "#c9a84c", icon: "📍" },
  };

  let iconMap = {};

  function detectType(name) {
    const lower = name.toLowerCase();
    for (const [type, keywords] of Object.entries(LOCATION_TYPES)) {
      if (keywords.some(kw => lower.includes(kw))) return type;
    }
    return "default";
  }

  function render(locations, currentName) {
    const canvas = document.getElementById("map-canvas");
    if (!canvas || !locations || locations.length === 0) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;

    ctx.clearRect(0, 0, W, H);

    // ── 1. PARCHMENT BACKGROUND ──
    drawParchment(ctx, W, H);

    // ── 2. DECORATIVE BORDER ──
    drawBorder(ctx, W, H);

    // ── 3. COMPASS ROSE ──
    drawCompass(ctx, W - 28, 28, 14);

    // ── 4. TITLE ──
    ctx.font = "bold 6px 'Cinzel', serif";
    ctx.fillStyle = "rgba(201,168,76,0.5)";
    ctx.textAlign = "center";
    ctx.fillText("✦ KNOWN LANDS ✦", W / 2, 14);

    if (locations.length === 0) return;

    const positions = computePositions(locations, W, H);

    // ── 5. TERRAIN FILLS between connected nodes ──
    drawTerrain(ctx, locations, positions);

    // ── 6. PATHS between locations ──
    drawPaths(ctx, locations, positions, currentName);

    // ── 7. LOCATION NODES ──
    locations.forEach(loc => {
      drawLocationNode(ctx, loc, positions[loc.id], loc.name === currentName ||
        (currentName && currentName.startsWith(loc.name)));
    });
  }

  function drawParchment(ctx, W, H) {
    // Base warm dark parchment
    const base = ctx.createLinearGradient(0, 0, W, H);
    base.addColorStop(0,   "#1e1408");
    base.addColorStop(0.4, "#231808");
    base.addColorStop(1,   "#180f05");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, W, H);

    // Aged vignette — darker edges
    const vignette = ctx.createRadialGradient(W/2, H/2, H*0.2, W/2, H/2, H*0.85);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);

    // Fine grain texture
    for (let i = 0; i < 1200; i++) {
      const x = Math.random() * W;
      const y = Math.random() * H;
      const a = Math.random() * 0.045;
      ctx.fillStyle = `rgba(200,160,80,${a})`;
      ctx.fillRect(x, y, Math.random() < 0.5 ? 1 : 2, 1);
    }

    // Ink stain blotches for aged effect
    for (let i = 0; i < 5; i++) {
      const x = Math.random() * W;
      const y = Math.random() * H;
      const r = 4 + Math.random() * 12;
      const stain = ctx.createRadialGradient(x, y, 0, x, y, r);
      stain.addColorStop(0, "rgba(100,60,10,0.08)");
      stain.addColorStop(1, "rgba(100,60,10,0)");
      ctx.fillStyle = stain;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.6, Math.random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawBorder(ctx, W, H) {
    const pad = 4;

    // Outer border
    ctx.strokeStyle = "rgba(201,168,76,0.5)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(pad, pad, W - pad*2, H - pad*2);

    // Inner border
    ctx.strokeStyle = "rgba(201,168,76,0.2)";
    ctx.lineWidth = 0.5;
    ctx.strokeRect(pad + 3, pad + 3, W - (pad+3)*2, H - (pad+3)*2);

    // Corner ornaments
    const corners = [
      [pad, pad], [W-pad, pad], [pad, H-pad], [W-pad, H-pad]
    ];
    ctx.fillStyle = "rgba(201,168,76,0.7)";
    corners.forEach(([x, y]) => {
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    });

    // Decorative midpoint ticks on border
    const midPoints = [
      [W/2, pad], [W/2, H-pad], [pad, H/2], [W-pad, H/2]
    ];
    midPoints.forEach(([x, y]) => {
      ctx.fillStyle = "rgba(201,168,76,0.5)";
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawCompass(ctx, cx, cy, size) {
    const dirs = [
      { label: "N", angle: -Math.PI/2, major: true },
      { label: "S", angle:  Math.PI/2, major: true },
      { label: "E", angle:  0,         major: true },
      { label: "W", angle:  Math.PI,   major: true },
      { angle: -Math.PI/4,  major: false },
      { angle:  Math.PI/4,  major: false },
      { angle:  3*Math.PI/4,major: false },
      { angle: -3*Math.PI/4,major: false },
    ];

    // Outer ring
    ctx.beginPath();
    ctx.arc(cx, cy, size, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(201,168,76,0.3)";
    ctx.lineWidth = 0.5;
    ctx.stroke();

    // Center dot
    ctx.beginPath();
    ctx.arc(cx, cy, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(201,168,76,0.8)";
    ctx.fill();

    dirs.forEach(({ label, angle, major }) => {
      const len = major ? size : size * 0.6;
      const x2 = cx + Math.cos(angle) * len;
      const y2 = cy + Math.sin(angle) * len;

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = major
        ? "rgba(201,168,76,0.7)"
        : "rgba(201,168,76,0.3)";
      ctx.lineWidth = major ? 1 : 0.5;
      ctx.stroke();

      if (label) {
        const lx = cx + Math.cos(angle) * (size + 5);
        const ly = cy + Math.sin(angle) * (size + 5);
        ctx.font = "bold 5px 'Cinzel', serif";
        ctx.fillStyle = "rgba(201,168,76,0.8)";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, lx, ly);
      }
    });
  }

  function drawTerrain(ctx, locations, positions) {
    // Draw soft terrain halos around each node based on type
    locations.forEach(loc => {
      const pos = positions[loc.id];
      if (!pos) return;
      const type = detectType(loc.name);
      const colors = TYPE_COLORS[type] || TYPE_COLORS.default;

      const halo = ctx.createRadialGradient(pos.x, pos.y, 5, pos.x, pos.y, 28);
      halo.addColorStop(0, colors.fill + "55");
      halo.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 28, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawPaths(ctx, locations, positions, currentName) {
    const drawn = new Set();
    locations.forEach(loc => {
      const from = positions[loc.id];
      if (!from) return;
      loc.connections.forEach(connId => {
        const key = [loc.id, connId].sort().join("-");
        if (drawn.has(key)) return;
        drawn.add(key);

        const to = positions[connId];
        if (!to) return;

        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const mx = (from.x + to.x) / 2 + dy * 0.15;
        const my = (from.y + to.y) / 2 - dx * 0.15;

        // Road shadow
        ctx.beginPath();
        ctx.moveTo(from.x, from.y + 1);
        ctx.quadraticCurveTo(mx, my + 1, to.x, to.y + 1);
        ctx.strokeStyle = "rgba(0,0,0,0.3)";
        ctx.lineWidth = 2.5;
        ctx.setLineDash([]);
        ctx.stroke();

        // Main road — double line for major path feel
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.quadraticCurveTo(mx, my, to.x, to.y);
        ctx.strokeStyle = "rgba(180,140,60,0.5)";
        ctx.lineWidth = 2;
        ctx.setLineDash([]);
        ctx.stroke();

        // Dashed center line
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.quadraticCurveTo(mx, my, to.x, to.y);
        ctx.strokeStyle = "rgba(201,168,76,0.25)";
        ctx.lineWidth = 0.5;
        ctx.setLineDash([3, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
      });
    });
  }

  function drawLocationNode(ctx, loc, pos, isCurrent) {
    if (!pos) return;
    const type = detectType(loc.name);
    const colors = TYPE_COLORS[type] || TYPE_COLORS.default;
    const icon = colors.icon;
    const r = isCurrent ? 11 : 8;

    // Drop shadow
    ctx.beginPath();
    ctx.arc(pos.x + 1, pos.y + 1, r, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.fill();

    // Outer glow for current
    if (isCurrent) {
      const glow = ctx.createRadialGradient(pos.x, pos.y, r*0.5, pos.x, pos.y, r*2.2);
      glow.addColorStop(0, "rgba(201,168,76,0.4)");
      glow.addColorStop(1, "rgba(201,168,76,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r * 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Pulsing ring
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r + 3, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(201,168,76,0.4)";
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    // Node fill — type-colored
    const nodeFill = ctx.createRadialGradient(pos.x - r*0.3, pos.y - r*0.3, 1, pos.x, pos.y, r);
    nodeFill.addColorStop(0, isCurrent ? "#e8c97a" : colors.stroke);
    nodeFill.addColorStop(1, isCurrent ? "#9a7030" : colors.fill);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fillStyle = nodeFill;
    ctx.fill();

    // Node border
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.strokeStyle = isCurrent ? "#e8c97a" : colors.stroke;
    ctx.lineWidth = isCurrent ? 1.5 : 1;
    ctx.stroke();

    // Inner ring detail
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r * 0.65, 0, Math.PI * 2);
    ctx.strokeStyle = isCurrent
      ? "rgba(255,255,200,0.4)"
      : "rgba(255,255,255,0.08)";
    ctx.lineWidth = 0.5;
    ctx.stroke();

    // Icon
    ctx.font = `${isCurrent ? r*1.0 : r*0.9}px serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(icon, pos.x, pos.y);

    // Location name with background pill
    const shortName = loc.name.length > 13 ? loc.name.slice(0, 12) + "…" : loc.name;
    ctx.font = isCurrent ? "bold 6px 'Cinzel', serif" : "5.5px 'Cinzel', serif";
    const textW = ctx.measureText(shortName).width;

    // Label background
    ctx.fillStyle = "rgba(15,10,5,0.75)";
    ctx.beginPath();
    ctx.roundRect(pos.x - textW/2 - 2, pos.y + r + 1, textW + 4, 8, 1);
    ctx.fill();

    // Label text
    ctx.fillStyle = isCurrent ? "#e8c97a" : "rgba(201,168,76,0.75)";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(shortName, pos.x, pos.y + r + 2);
  }

  function computePositions(locations, W, H) {
    const positions = {};
    const padding = 32;
    const usableW = W - padding * 2;
    const usableH = H - padding * 2;

    if (locations.length === 1) {
      positions[locations[0].id] = { x: W/2, y: H/2 };
      return positions;
    }

    // BFS level assignment from root
    const levels = {};
    const visited = new Set();

    function assignLevel(id, level) {
      if (visited.has(id)) return;
      visited.add(id);
      if (!levels[level]) levels[level] = [];
      levels[level].push(id);
      const loc = locations.find(l => l.id === id);
      if (loc) loc.connections.forEach(cid => assignLevel(cid, level + 1));
    }

    assignLevel(locations[0].id, 0);

    // Unvisited nodes at the end
    locations.forEach(loc => {
      if (!visited.has(loc.id)) {
        const maxLevel = Math.max(...Object.keys(levels).map(Number));
        const nextLevel = maxLevel + 1;
        if (!levels[nextLevel]) levels[nextLevel] = [];
        levels[nextLevel].push(loc.id);
        visited.add(loc.id);
      }
    });

    const numLevels = Object.keys(levels).length;

    Object.entries(levels).forEach(([level, ids]) => {
      const t = numLevels === 1 ? 0.5 : parseInt(level) / (numLevels - 1);
      const y = padding + t * usableH;
      ids.forEach((id, i) => {
        const x = padding + ((i + 1) / (ids.length + 1)) * usableW;
        // Slight organic offset
        const ox = (Math.random() - 0.5) * 8;
        const oy = (Math.random() - 0.5) * 6;
        positions[id] = { x: x + ox, y: y + oy };
      });
    });

    return positions;
  }

  function reset() {
    iconMap = {};
    const canvas = document.getElementById("map-canvas");
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  return { render, reset };
})();

// ══════════════════════════════════════
//  VILLAIN SYSTEM
// ══════════════════════════════════════

const VillainSystem = (() => {
  let threat = 0;

  const THREAT_STAGES = [
    { min: 0,   max: 24,  label: "All is quiet...",     color: "#4a3728" },
    { min: 25,  max: 49,  label: "Something stirs...",  color: "#8a6020" },
    { min: 50,  max: 74,  label: "Danger approaches",   color: "#c07020" },
    { min: 75,  max: 89,  label: "They are near!",      color: "#c0392b" },
    { min: 90,  max: 99,  label: "⚠ IMMINENT THREAT",   color: "#e03020" },
    { min: 100, max: 100, label: "☠ THE VILLAIN STRIKES", color: "#ff2010" },
  ];

  function getStage(t) {
    return THREAT_STAGES.find(s => t >= s.min && t <= s.max) || THREAT_STAGES[0];
  }

  function updateThreat(newThreat, leak) {
    const old = threat;
    threat = newThreat;

    // Animate bar
    const bar = document.getElementById("threat-bar-fill");
    const valueEl = document.getElementById("threat-value");
    const statusEl = document.getElementById("threat-status");

    if (!bar) return;

    // Animate number counting up
    animateNumber(valueEl, old, newThreat, 600);

    bar.style.width = newThreat + "%";

    const stage = getStage(newThreat);
    statusEl.textContent = stage.label;
    statusEl.style.color = stage.color;

    // Bar color shifts as threat rises
    if (newThreat < 25)      bar.style.background = "linear-gradient(90deg, #2a1a08, #4a3020)";
    else if (newThreat < 50) bar.style.background = "linear-gradient(90deg, #5a3010, #9a6020)";
    else if (newThreat < 75) bar.style.background = "linear-gradient(90deg, #7a3010, #c07020)";
    else if (newThreat < 90) bar.style.background = "linear-gradient(90deg, #8a1010, #c03020)";
    else                     bar.style.background = "linear-gradient(90deg, #aa0808, #ff2010)";

    // Pulse on update
    bar.classList.remove("threat-pulse");
    void bar.offsetWidth;
    bar.classList.add("threat-pulse");

    // Show villain leak omen if provided
    if (leak) showLeak(leak);

    // At 100 — villain strikes!
    if (newThreat >= 100) {
      setTimeout(() => triggerVillainStrike(), 1500);
    }
  }

  function showLeak(text) {
    const leakEl = document.getElementById("villain-leak");
    if (!leakEl) return;
    leakEl.textContent = "👁 " + text;
    leakEl.style.display = "block";
    leakEl.classList.remove("leak-fade");
    void leakEl.offsetWidth;
    leakEl.classList.add("leak-fade");
  }

  function triggerVillainStrike() {
    // Flash the whole screen dark red
    const vignette = document.getElementById("vignette-flash");
    if (vignette) {
      vignette.className = "vignette-flash damage active";
      setTimeout(() => vignette.classList.remove("active"), 1200);
    }

    // Append dramatic villain message to story
    const scroll = document.getElementById("story-scroll");
    const strikeBlock = document.createElement("div");
    strikeBlock.className = "villain-strike-block";
    strikeBlock.innerHTML = `
      <div class="villain-strike-header">👿 THE VILLAIN STRIKES</div>
      <div class="villain-strike-text">
        From the shadows, your enemy makes their move. The trap has been sprung.
        Everything you have done has led to this moment — and they were ready for all of it.
      </div>
    `;
    scroll.appendChild(strikeBlock);
    scroll.scrollTop = scroll.scrollHeight;

    // Play tension sting
    MusicEngine.playTensionSting(false);

    // Reset threat for next arc
    threat = 0;
    setTimeout(() => {
      document.getElementById("threat-bar-fill").style.width = "0%";
      document.getElementById("threat-value").textContent = "0";
      document.getElementById("threat-status").textContent = "All is quiet...";
    }, 2000);
  }

  function animateNumber(el, from, to, duration) {
    const start = performance.now();
    function step(now) {
      const progress = Math.min((now - start) / duration, 1);
      el.textContent = Math.round(from + (to - from) * progress);
      if (progress < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function reset() {
    threat = 0;
    const bar = document.getElementById("threat-bar-fill");
    if (bar) bar.style.width = "0%";
    const v = document.getElementById("threat-value");
    if (v) v.textContent = "0";
    const s = document.getElementById("threat-status");
    if (s) { s.textContent = "All is quiet..."; s.style.color = "#4a3728"; }
  }

  return { updateThreat, reset };
})();

// ══════════════════════════════════════
//  AMBIENT MUSIC ENGINE v2 — Cinematic
// ══════════════════════════════════════

const MusicEngine = (() => {
  let audioCtx = null;
  let masterGain = null;
  let activeNodes = [];
  let isPlaying = false;
  let currentArchetype = "high_fantasy";
  let targetVolume = 0.4;

  // Archetype cinematic profiles
  const PROFILES = {
    high_fantasy: {
      label: "⚔️ Noble & Heroic",
      // Deep detuned drones — two oscillators per note slightly apart = chorus beat
      drones: [
        { freq: 55.0,  detune: 0,   gain: 0.22, type: "sine" },      // sub-bass A1
        { freq: 55.0,  detune: 1.5, gain: 0.16, type: "sine" },      // detuned twin
        { freq: 110.0, detune: 0,   gain: 0.12, type: "triangle" },  // A2 warmth
        { freq: 110.0, detune: 2.0, gain: 0.08, type: "triangle" },  // detuned twin
        { freq: 165.0, detune: 0,   gain: 0.06, type: "sine" },      // E3 fifth
      ],
      noiseGain: 0.025,        // soft wind
      filterFreq: 700,
      filterQ: 0.8,
      tremoloRate: 0.06,       // slow heartbeat pulse
      tremoloDepth: 0.12,
      reverbTime: 5.0,
      reverbWet: 0.55
    },
    dark_gritty: {
      label: "🌑 Dark & Dreadful",
      drones: [
        { freq: 41.2,  detune: 0,   gain: 0.28, type: "sawtooth" },  // deep E1 — oppressive
        { freq: 41.2,  detune: 2.5, gain: 0.20, type: "sawtooth" },  // detuned — dissonant buzz
        { freq: 61.7,  detune: 0,   gain: 0.14, type: "sine" },      // B1 tritone
        { freq: 61.7,  detune: 1.8, gain: 0.10, type: "sine" },      // detuned twin
        { freq: 82.4,  detune: 0,   gain: 0.07, type: "triangle" },  // E2 overtone
      ],
      noiseGain: 0.055,        // heavy rumble
      filterFreq: 280,
      filterQ: 3.5,
      tremoloRate: 0.04,       // very slow dread pulse
      tremoloDepth: 0.22,
      reverbTime: 7.0,
      reverbWet: 0.65
    },
    seafaring: {
      label: "🌊 Wind & Open Seas",
      drones: [
        { freq: 73.4,  detune: 0,   gain: 0.15, type: "sine" },      // D2 open
        { freq: 73.4,  detune: 3.0, gain: 0.12, type: "sine" },      // detuned — wave shimmer
        { freq: 110.0, detune: 0,   gain: 0.10, type: "triangle" },  // A2 fifth
        { freq: 146.8, detune: 1.5, gain: 0.07, type: "sine" },      // D3 high air
        { freq: 220.0, detune: 0,   gain: 0.04, type: "sine" },      // A3 sparkle
      ],
      noiseGain: 0.08,         // strongest wind/sea noise
      filterFreq: 1800,
      filterQ: 0.5,
      tremoloRate: 0.14,       // faster — like waves
      tremoloDepth: 0.18,
      reverbTime: 4.5,
      reverbWet: 0.50
    },
    whimsical: {
      label: "🍄 Strange & Wandering",
      drones: [
        { freq: 130.8, detune: 0,   gain: 0.12, type: "triangle" },  // C3
        { freq: 130.8, detune: 4.0, gain: 0.09, type: "triangle" },  // detuned — sparkle
        { freq: 196.0, detune: 0,   gain: 0.10, type: "sine" },      // G3 fifth
        { freq: 261.6, detune: 2.0, gain: 0.07, type: "triangle" },  // C4 bright
        { freq: 392.0, detune: 0,   gain: 0.05, type: "sine" },      // G4 high shimmer
      ],
      noiseGain: 0.018,        // barely-there fairy dust
      filterFreq: 2400,
      filterQ: 0.4,
      tremoloRate: 0.20,       // fast playful flutter
      tremoloDepth: 0.15,
      reverbTime: 3.0,
      reverbWet: 0.45
    }
  };

  function init() {
    if (audioCtx) return;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.setValueAtTime(0, audioCtx.currentTime);
    masterGain.connect(audioCtx.destination);
  }

  // Cinematic reverb — long, lush, stone-hall feel
  function createReverb(time, wet) {
    const convolver = audioCtx.createConvolver();
    const sr = audioCtx.sampleRate;
    const len = sr * time;
    const buf = audioCtx.createBuffer(2, len, sr);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        // Exponential decay with early reflections
        const decay = Math.pow(1 - i / len, 1.8);
        const early = i < sr * 0.08 ? 1.5 : 1.0; // boost early reflections
        d[i] = (Math.random() * 2 - 1) * decay * early;
      }
    }
    convolver.buffer = buf;

    const wetGain = audioCtx.createGain();
    wetGain.gain.setValueAtTime(wet, audioCtx.currentTime);
    convolver.connect(wetGain);
    wetGain.connect(masterGain);
    return convolver;
  }

  // Pink noise — much more natural than white noise
  function createPinkNoise(gainVal) {
    const bufSize = audioCtx.sampleRate * 2;
    const buf = audioCtx.createBuffer(1, bufSize, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    let b0=0, b1=0, b2=0, b3=0, b4=0, b5=0, b6=0;
    for (let i = 0; i < bufSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886*b0 + white*0.0555179;
      b1 = 0.99332*b1 + white*0.0750759;
      b2 = 0.96900*b2 + white*0.1538520;
      b3 = 0.86650*b3 + white*0.3104856;
      b4 = 0.55000*b4 + white*0.5329522;
      b5 = -0.7616*b5 - white*0.0168980;
      data[i] = (b0+b1+b2+b3+b4+b5+b6 + white*0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(gainVal, audioCtx.currentTime);
    // Low-pass so it sounds like wind, not static
    const f = audioCtx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(400, audioCtx.currentTime);
    src.connect(f);
    f.connect(g);
    src.start();
    activeNodes.push(src);
    return g;
  }

  function start(archetype) {
    if (isPlaying) stop(true);
    init();
    if (audioCtx.state === "suspended") audioCtx.resume();
    currentArchetype = archetype || currentArchetype;

    const profile = PROFILES[currentArchetype];
    const now = audioCtx.currentTime;

    // Reverb
    const reverb = createReverb(profile.reverbTime, profile.reverbWet);

    // Main filter — shapes overall tone
    const filter = audioCtx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(profile.filterFreq, now);
    filter.Q.setValueAtTime(profile.filterQ, now);
    filter.connect(masterGain);
    filter.connect(reverb);

    // Tremolo LFO — the slow heartbeat pulse
    const tremoloLFO = audioCtx.createOscillator();
    const tremoloGain = audioCtx.createGain();
    tremoloLFO.type = "sine";
    tremoloLFO.frequency.setValueAtTime(profile.tremoloRate, now);
    tremoloGain.gain.setValueAtTime(profile.tremoloDepth, now);
    tremoloLFO.connect(tremoloGain);
    tremoloLFO.start(now);
    activeNodes.push(tremoloLFO);

    // Each drone oscillator
    profile.drones.forEach(({ freq, detune, gain, type }) => {
      const osc = audioCtx.createOscillator();
      const oscGain = audioCtx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.setValueAtTime(detune * 100, now); // detune in cents

      // Slow pitch drift (organic, not robotic)
      const driftLFO = audioCtx.createOscillator();
      const driftGain = audioCtx.createGain();
      driftLFO.frequency.setValueAtTime(0.03 + Math.random() * 0.04, now);
      driftGain.gain.setValueAtTime(3 + Math.random() * 4, now);
      driftLFO.connect(driftGain);
      driftGain.connect(osc.frequency);
      driftLFO.start(now);
      activeNodes.push(driftLFO);

      // Tremolo modulates gain
      tremoloGain.connect(oscGain.gain);
      oscGain.gain.setValueAtTime(gain, now);

      osc.connect(oscGain);
      oscGain.connect(filter);
      osc.start(now);
      activeNodes.push(osc);
    });

    // Pink noise — wind/rumble layer
    const noise = createPinkNoise(profile.noiseGain);
    noise.connect(filter);
    noise.connect(reverb);

    // Fade in slowly — 4 seconds for dramatic entrance
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(0, now);
    masterGain.gain.linearRampToValueAtTime(targetVolume, now + 4.0);

    isPlaying = true;
    updateMoodLabel(profile.label);
  }

  function stop(immediate = false) {
    if (!audioCtx || !isPlaying) return;
    const now = audioCtx.currentTime;
    const fadeTime = immediate ? 0.3 : 2.0;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(masterGain.gain.value, now);
    masterGain.gain.linearRampToValueAtTime(0, now + fadeTime);
    setTimeout(() => {
      activeNodes.forEach(n => { try { n.stop(); n.disconnect(); } catch(e) {} });
      activeNodes = [];
    }, (fadeTime + 0.2) * 1000);
    isPlaying = false;
    updateMoodLabel("— silent —");
  }

  function setVolume(vol) {
    targetVolume = vol;
    if (audioCtx && isPlaying) {
      const now = audioCtx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(masterGain.gain.value, now);
      masterGain.gain.linearRampToValueAtTime(vol, now + 0.4);
    }
  }

  // Critical roll tension sting
  function playTensionSting(isCriticalSuccess) {
    if (!audioCtx) return;
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;

    if (isCriticalSuccess) {
      // Bright rising chord — triumph
      [523.3, 659.3, 783.9].forEach((freq, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = "triangle";
        o.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0, now);
        g.gain.linearRampToValueAtTime(0.12, now + 0.05 + i * 0.06);
        g.gain.exponentialRampToValueAtTime(0.001, now + 2.5);
        o.connect(g); g.connect(masterGain);
        o.start(now + i * 0.06);
        o.stop(now + 2.5);
      });
    } else {
      // Dark descending growl — critical fail
      [110.0, 82.4, 55.0].forEach((freq, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = "sawtooth";
        o.frequency.setValueAtTime(freq * 1.5, now + i * 0.1);
        o.frequency.linearRampToValueAtTime(freq * 0.7, now + i * 0.1 + 1.5);
        g.gain.setValueAtTime(0, now + i * 0.1);
        g.gain.linearRampToValueAtTime(0.18, now + i * 0.1 + 0.08);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.1 + 2.0);
        o.connect(g); g.connect(masterGain);
        o.start(now + i * 0.1);
        o.stop(now + i * 0.1 + 2.0);
      });
    }
  }

  function updateMoodLabel(text) {
    const el = document.getElementById("music-mood");
    if (el) el.textContent = text;
  }

  function getIsPlaying() { return isPlaying; }

  return { start, stop, setVolume, playTensionSting, getIsPlaying };
})();

// ── Music Controls ──
document.getElementById("music-toggle").addEventListener("click", () => {
  if (MusicEngine.getIsPlaying()) {
    MusicEngine.stop();
    document.getElementById("music-icon").textContent = "🔇";
    document.getElementById("music-label").textContent = "Off";
  } else {
    MusicEngine.start(selectedArchetype);
    document.getElementById("music-icon").textContent = "🎵";
    document.getElementById("music-label").textContent = "On";
  }
});

document.getElementById("volume-slider").addEventListener("input", (e) => {
  MusicEngine.setVolume(e.target.value / 100);
});
