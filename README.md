# National Railway Network

A local desktop game for designing and operating a railway network. The offline map covers the contiguous United States, with detailed coverage for the 39 U.S. cities above 500,000 residents in the July 2025 Census estimates. The New World picker lets you search the major-city and college-city catalogs. Construction uses geographic coordinates and meter-based geometry.

Select **U.S.** for the national view with state borders, major rivers, and lakes. Select **City** for main roads, then zoom further for local streets and building footprints. At close zoom, nearby carriageways blend into a single road surface. Ramps and access roads use narrower strokes. The **Map** tool has independent toggles for state borders, water, roads, buildings, terrain relief, and parks and woodland. The detailed city maps cover roughly 10 km across, with terrain relief extending beyond that area. For sources and redistribution terms, see [Offline map data](src/basemap/LICENSE.md).

The **Land-use colors** toggle controls the color fills for schools, colleges, and universities, shopping and commercial areas, hospitals, airports, national forests, and national parks. The Map tool shows the color key. Regional extracts extend roads, water, parks, and mapped land use to roughly 100 km across. Federal park and forest boundaries cover the contiguous U.S.

The **Terrain relief** toggle controls the offline terrain corridor between Washington, D.C. and New York.

The game reads offline map tiles for the viewport and a small margin around it. It loads the finer downtown tiles as you zoom in and releases decoded data as you move away.

### College map add-on

The optional `college-map-addon` folder adds detailed maps for 74 locations from the 2027 U.S. News National Universities top 100, including ties. Extract `college-map-addon.zip` into the game's user data directory and restart the game. On Windows the default destination for the extracted folder is `%APPDATA%\national-railway-network\college-map-addon`. Installed maps work offline. To remove them, move the folder out of the user data directory and restart.

Place names progress from major cities to smaller towns and neighborhoods as you zoom in. Country, state, and county borders appear at every map zoom. Zoom in for names on both sides of a border. Under **Map → Boundaries**, State borders, County borders, and ZIP Code areas have independent toggles. ZIP Code areas start off and appear at closer zoom levels.

## Run the game

Open a terminal in the project folder with Node.js and npm installed.

### Windows (PowerShell)

```powershell
npm.cmd ci
npm.cmd start
```

### macOS (Terminal)

```sh
npm ci
npm start
```

The current user-testing package is Windows-only. On macOS, use the commands above to launch the game from source. The macOS launch and test commands have yet to be verified on a Mac.

The first installation needs access to npm and the Electron release download. The game and saves work offline after installation. Start with **New World** or open one of the three save slots. **Tutorial** gives a tour of the interface in an Atlanta preview. Each tool has a first-use guide in your world, and **Help** lets you replay the tour or any tool guide.

For Codex development, restart the game once with `npm.cmd start` after installing the reload handler. Review and trust the project's Stop hook in Codex. After each completed turn, the running window reloads its renderer and resumes the active world and map view from memory. Changes to Electron's main process or preload still require a restart.

## Run tests

### Windows (PowerShell)

```powershell
npm.cmd test
npm.cmd run test:desktop
```

### macOS (Terminal)

```sh
npm test
npm run test:desktop
```

The desktop smoke test uses an isolated window and temporary saves. It exercises city selection, construction, route setup, map layers, and saving.
