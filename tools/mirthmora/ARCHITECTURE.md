# Architecture

MIRTHMORA keeps a deterministic TypeScript simulation separate from effects and browser services.

- `core/` holds board rules, the state machine, matching, effects, and seeded randomness. Commands return ordered events and a stable serializable snapshot.
- `board/` displays ordered resolution events in Phaser, previews swaps, and exposes a keyboard and screen-reader board surface. The HUD and audio follow the events as they appear. The board unlocks after playback and storage finish. A failed write restores the last checkpoint.
- `world/` contains the Three.js dioramas with quality management and illustrated fallback. Frozen Kingdom and Ocean of Secrets scene geometry loads when a player opens the corresponding map. `ui/` contains navigation and screens.
- `levels/` contains versioned world packs, replay catalogs, and the seeded Trail pool. Dev-only tools load content through the same validator and engine.
- `storage/` contains the IndexedDB player store, economy commands, reward journal, and recovery. A completed Trail board updates the saved path, score, and any milestone cosmetic in one transaction. A lost Trail board records the run in that same transaction.
- `platform/` contains web install and update support. Capacitor bundles the static game for native installation.

Use immutable IDs for released content. Save rules and content versions alongside RNG and tile IDs. Geometry, visual effects, audio, and decorative randomness belong outside the engine. Any future online implementation must validate seeded action histories and determine competitive scores and rewards on the server.

Asset IDs and level definitions are independent. Replace atlases and audio through their presentation modules. The game uses original sculpted gems, an illustrated environment, procedurally assembled 3D forest geometry, and generated audio.
