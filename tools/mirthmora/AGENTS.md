# MIRTHMORA workspace

Keep gameplay deterministic and independently testable. UI and effects consume engine snapshots and ordered events. Validate level and mode content through the shared validator. Write durable changes through the player store, including rewards and purchases. Preserve shipped content IDs and save versions.

Start with `npm run typecheck`, `npm test`, and `npm run build`. For gameplay or pack changes, run level validation and reproducible simulations. For UI changes, exercise the appropriate Playwright flow. Leave the project playable with an offline-capable static build.
