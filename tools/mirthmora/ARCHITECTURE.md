# Architecture

MIRTHMORA keeps a deterministic TypeScript simulation separate from effects and browser services.

- `core/` holds board rules, the state machine, matching, effects, and seeded randomness. Commands return ordered events and a stable serializable snapshot.
- `board/` displays events in Phaser, handles input, and exposes a keyboard and screen-reader board surface.
- `world/` contains the Three.js diorama with quality management and illustrated fallback. `ui/` contains navigation and screens.
- `levels/` contains versioned campaign and replay content, validators, and catalogs. Dev-only tools load content through the same validator and engine.
- `storage/` contains the IndexedDB player store, economy commands, reward journal, and recovery. Persist snapshots at stable boundaries. Economy and save updates use one transaction.
- `platform/` contains web install and update support. Capacitor bundles the static game for native installation.

Use immutable IDs for released content. Save rules and content versions alongside RNG and tile IDs. Geometry, visual effects, audio, and decorative randomness belong outside the engine. Any future online implementation must validate seeded action histories and determine competitive scores and rewards on the server.

Asset IDs and level definitions are independent. Replace atlases and audio through their presentation modules. The game uses original sculpted gems, an illustrated environment, procedurally assembled 3D forest geometry, and generated audio.
