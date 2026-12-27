# Kestrel Bay

An open-world city driving simulator for the browser. Three.js, TypeScript, Vite, Rapier physics and Web Audio.

## Play

- **Play in your browser: https://ijlaltauqir.github.io/kestrel-bay/**
- Offline: open `dist/index.html`. The build is one self-contained file, so double-clicking works.
- From source (Node 20.19 or newer):

```
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check and write dist/index.html
```

Use a desktop browser with hardware acceleration. If it feels slow, lower Settings, Graphics, Resolution first, then Quality.

## Controls

| Key | Action | Key | Action |
|---|---|---|---|
| W / S | Accelerate / brake, then reverse | M | Map (click a road for a route) |
| A / D | Steer | G | Interact: garage, start or quit a challenge |
| Space | Handbrake | , . / | Left, right, hazard lights |
| C | Chase, cockpit, cinematic camera | Z / X | Gear down / up in manual |
| E | Get in or out | T / Y | Next time of day / weather |
| F / H | Headlights / horn | V | Look back |
| R | Reset to the road | Drag, wheel | Look around, camera distance |
| Esc | Pause | Shift, U | Run on foot, hide the HUD |

A standard gamepad also works; its layout is listed under Settings, Controls.

## Code map

- `core/` GameManager (loop and state), Physics, InputManager, SaveManager
- `world/` cityPlan (the city as data), RoadSystem (graph, lanes, routes), RoadMesh, Terrain, CityGenerator, Buildings, Facades, PropLibrary, Props, TrafficSignals, Materials, Textures, WorldManager
- `vehicles/` VehicleSpecs, VehiclePhysics (suspension, tyres, engine, gearbox), VehicleModel, CarVisual, VehicleManager
- `traffic/`, `pedestrians/`, `environment/` (Sky, DayNightManager, WeatherManager), `audio/`, `camera/`, `gameplay/`, `render/`, `ui/`

The brief's `VehicleController` role is split between `InputManager`, which reads the driver, and `VehiclePhysics`, which applies the forces.

To tune a car, edit `src/vehicles/VehicleSpecs.ts`. To change the map, edit `src/world/cityPlan.ts` and run `npm run test:world`.

## Tests

```
npm run test:world      # road graph is connected, no dead-end lanes
npm run test:physics    # 0-100, braking, turning circle, roll, drift, walls
python3 tests/play.py   # plays the built game in headless Chrome (needs Python Playwright)
python3 tests/audio.py  # checks sound level and tone
```

## Substitutions and limits

- **All art is generated in code.** No licensed car models, textures or recordings were available, so bodywork, facades, trees and people are procedural and engine sounds are synthesised. Cars look clean rather than photoreal, and people are simple up close.
- **The ring highway meets city roads at traffic lights**, not slip roads.
- **Traffic does not change lanes**, though it will pull out around a stopped car on ordinary roads.
- **Pedestrians have their own crossing phase**, but there are no walk / don't-walk lamps.
- **Quay roads are dead ends**, so traffic does not use them.
- **Damage** is dents and up to 25% power loss. Parts do not come off.
- **People** jump clear of cars or get knocked over and stand up again. This is deliberately mild.
- Ambient occlusion is on Ultra only. Wet-road mirror reflections are off on Low.
