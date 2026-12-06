# Snake Arcade

Relatives' Snake game with ranked Classic, wraparound Zen practice, a 60-second Daily Sprint, an 8-stage Adventure, offline play, and Family and Global leaderboards. Each game mode keeps its own personal best. Sprint gets a seeded fruit route, including its golden fruit, and a new local best at midnight in South Africa.

Highlights:

- Smooth, animated snake with eyes that follow the fruit, blinking, a tongue flick and swallow bulges.
- Six arena themes: Neon, Meadow, Candy, Ocean, Lava and LCD. Each has its own snake skin, fruit glow, walls and ambient effects.
- Six fruit kinds worth 10 points, plus a timed golden fruit worth 50.
- Adventure: 8 named stages with walls and wraparound edges. Eat 10 fruit to clear a stage for a 50-point bonus.
- Countdown, streak sounds, particles, screen shake, callouts and a crash replay before the result screen.
- Optional generated music, vibration on supported phones, and 16 local trophies with lifetime stats.
- On phones in portrait, the board turns upright so it fills the screen. Controls follow what you see.

## Folder Structure

```
games/snake/
├── index.php              # Main game page (auth-protected)
├── manifest.json          # PWA manifest
├── sw.js                  # Service worker for offline support
├── schema.sql             # Database schema
├── README.md              # This file
└── assets/
    ├── css/
    │   └── snake.css      # Responsive cabinet and controls
    └── js/
        ├── snake.js       # Game loop, controls, and interface
        ├── engine.js      # Turns, collisions, fruit, golden fruit, stages, pace, and win conditions
        ├── renderer.js    # Canvas graphics, effects, fruit art, and theme palettes
        ├── audio.js       # Synthesized sound effects and optional music
        ├── progress.js    # Local trophies and lifetime stats
        ├── storage.js     # Local storage management
        └── api.js         # Server communication layer

api/
├── me.php                 # Returns current user info
└── games/snake/
    ├── submit_score.php   # Score submission with anti-cheat
    └── leaderboard.php    # Leaderboard data retrieval
```

## Integration Instructions

### 1. Database Setup

Run the SQL schema to create the required tables:

```bash
mysql -u your_user -p your_database < games/snake/schema.sql
```

Or execute the contents of `games/snake/schema.sql` in your MySQL client.

### 2. Database Configuration

Ensure you have a database config file at `/config/database.php`:

```php
<?php
return [
    'host' => 'localhost',
    'database' => 'your_database',
    'username' => 'your_user',
    'password' => 'your_password'
];
```

### 3. Session Requirements

The game expects these session variables to be set after user login:

```php
$_SESSION['user_id'] = 123;           // Required: User's ID
$_SESSION['display_name'] = 'John';   // Optional: Display name
$_SESSION['family_id'] = 55;          // Optional: Family group ID
```

### 4. Navigation Integration

Add a link to the snake game in your app navigation:

```html
<a href="/games/snake/">Snake Arcade</a>
```

For Android WebView, load the URL:
```java
webView.loadUrl("https://yoursite.com/games/snake/");
```

### 5. Offline Assets

After the first signed-in online visit, the service worker caches the game and its artwork for offline play. Update the matching asset version in `index.php` and `sw.js` when shipping changes to cached assets.

## Testing Checklist

### Mobile Testing
- [ ] Game loads correctly on mobile browser
- [ ] Game loads correctly in Android WebView
- [ ] Canvas is responsive and fits screen
- [ ] Tap or drag between D-pad buttons to steer
- [ ] Swipe controls work reliably
- [ ] No layout issues in portrait orientation
- [ ] No layout issues in landscape orientation
- [ ] Focus view fits the arena, score, and controls
- [ ] In portrait on a phone the board stands upright and swipes and the D-pad follow the screen
- [ ] Vibration works on Android and the Vibration switch turns it off

### Gameplay Testing

Run the turn, collision, wrapping, and scoring tests from the repository root.

```bash
node --test tests/snake.test.cjs
```

- [ ] Snake moves continuously after start
- [ ] D-pad controls change direction correctly
- [ ] Swipe controls change direction correctly
- [ ] Cannot reverse direction instantly (180-degree turn blocked)
- [ ] Eating food increases score by 10
- [ ] Golden fruit appears after a few fruit, blinks before it expires, and gives 50 points without growing the snake
- [ ] Snake grows when eating food
- [ ] Speed increases after eating multiple foods
- [ ] Wall collision ends game
- [ ] Zen wraps through the arena edges and keeps a local personal best
- [ ] Daily Sprint counts 60 seconds of play and pauses its timer while paused
- [ ] Self collision ends game
- [ ] Crash shows the replay, then the result screen with fruit, golden fruit, length and time
- [ ] Adventure shows the stage meter, clears a stage after 10 fruit, and moves to the next stage with new walls
- [ ] Trophies unlock with a toast and appear in the Trophy case
- [ ] Each theme in Customize changes the arena, snake and preview
- [ ] Music plays only when switched on and stops on pause and game over
- [ ] Pause/Resume works correctly
- [ ] Restart works correctly

### Offline Testing
1. Load the game while online
2. Turn off network (airplane mode)
3. Verify:
   - [ ] Game still loads from cache
   - [ ] Gameplay works completely offline
   - [ ] Score saves locally with "Saved locally" message
   - [ ] Sync indicator shows offline status
4. Turn network back on
5. Verify:
   - [ ] Queued scores sync automatically
   - [ ] Sync indicator updates to synced status

### Scoring & Leaderboards
- [ ] Personal best updates after high score
- [ ] Score submits to server when online
- [ ] Leaderboards load and display correctly
- [ ] Family leaderboard shows family members only
- [ ] Global leaderboard shows all users
- [ ] Tab switching (Today/Week) works
- [ ] Current user highlighted in leaderboards

### Anti-Cheat Validation
- [ ] Impossible scores are flagged (check database)
- [ ] Scores with unrealistic duration are flagged
- [ ] Future timestamps are rejected
- [ ] Very old scores are flagged

### Performance Testing
- [ ] Game runs smoothly at 60fps on mid-range device
- [ ] No memory leaks during extended play
- [ ] No lag when snake grows long
- [ ] Responsive UI updates

## API Reference

### GET /api/me.php

Returns current user information.

**Response (200):**
```json
{
  "user_id": 123,
  "display_name": "Adriaan",
  "family_id": 55
}
```

**Response (401):**
```json
{
  "error": "Not authenticated"
}
```

### POST /api/games/snake/submit_score.php

Submit a score.

**Request:**
```json
{
  "score": 150,
  "mode": "classic",
  "run_started_at": "2026-01-22T10:30:00.000Z",
  "run_ended_at": "2026-01-22T10:32:45.000Z",
  "device_id": "abc123...",
  "seed": "2026-W04"
}
```

**Response (200):**
```json
{
  "ok": true,
  "synced": true,
  "score_id": 456,
  "flagged": false
}
```

### GET /api/games/snake/leaderboard.php

Get leaderboard data.

**Query Parameters:**
- `range`: `today` or `week` (default: `today`)

**Response (200):**
```json
{
  "range": "today",
  "generated_at": "2026-01-22T12:00:00+00:00",
  "solo_personal_best": 350,
  "solo_today_best": 150,
  "family_today_top": [
    {"user_id": 123, "display_name": "Adriaan", "score": 150}
  ],
  "family_week_top": [...],
  "global_today_top": [...],
  "global_week_top": [...]
}
```

## Customization

### Adjusting Game Speed

The starting interval is defined in `engine.js`. Classic starts at 150 ms per move and Sprint starts at 130 ms. Both get 5 ms faster after every third fruit, down to a 65 ms interval. Golden fruit does not change the pace. Zen keeps a steady 190 ms interval. Adventure starts at 160 ms and gets 8 ms faster each stage, down to 96 ms.

### Adventure Stages

Stage maps are the `STAGES` strings in `engine.js`: 25 characters by 16 rows, with `#` for a wall. Keep row 8 open from column 4 to 15 for the starting lane. The tests check that every open cell can be reached.

### Score Checks

`submit_score.php` flags Classic scores that arrive faster than the game allows. Golden fruit adds 50 points at once, so the checks allow up to 3.5 ten-point units per second and 0.2 seconds per unit.

### Changing Grid Size

The arena has 25 columns and 16 rows. The engine dimensions and the CSS aspect ratios (25 / 16, and 16 / 25 for the upright phone board) should agree.

### Styling

Edit the theme palettes in `renderer.js` and the cabinet and arena colors in `snake.css`.
