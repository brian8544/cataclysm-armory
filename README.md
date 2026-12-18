<div align="center">
	<h1 align="center">Cataclysm Armory</h1>
	<p align="center">
		A website to view the characters, guilds and arena teams of your <b>4.3.4 (build 15595)</b> TrinityCore-based server,
		such as SerenityCore.
	</p>
</div>

This is a port of [AzerothCore Armory](https://github.com/r-o-b-o-t-o/azerothcore-armory) by [r-o-b-o-t-o](https://github.com/r-o-b-o-t-o) to Cataclysm.

<details>
	<summary>View screenshots (from the original project)</summary>

![Main page](readme/img/index.png)
![Character page](readme/img/cayla.png)
![Character talents](readme/img/talents.png)
![Character achievements](readme/img/achievements.png)
![Guild page](readme/img/guild.png)
</details>

## What changed compared to AzerothCore Armory

* Reads the 4.3.4 TrinityCore database schema (`account_access.AccountID`/`SecurityLevel`, `characters.characterFlags`, `character_talent.talentGroup`, 9 glyph slots, ...).
* Client data (achievements, talents, glyphs, items, spells, enchantments) comes from the 4.3.4 DBC/DB2 files, see [Game data](#game-data).
* Goblins and Worgen are supported.
* Talent trees are shown in their in-game order and each specialization is labelled with its primary talent tree.
* Gems, enchantments, reforges and random suffixes are read from their enchantment slots and passed to the tooltips.
* Transmogrification is the native 4.3.4 one (stored in the item's enchantment slot 9), no module required.
* The 3D model viewer is Wowhead's Cataclysm viewer: character customizations map 1:1 to the database values, and items use the Cataclysm display ids.

## Getting Started

### Prerequisites

* [Node.js](https://nodejs.org/en/download/) 16 or newer
* A 4.3.4 TrinityCore-based server database (auth, characters and world)
* An [AoWoW](https://github.com/Sarjuuk/aowow) instance for icons, links and tooltips (`aowowUrl`). It should know about Cataclysm items and spells, otherwise Cataclysm content will show without icons and tooltips.
* *(Optional)* [Docker](https://www.docker.com/get-started)

### Installation

1. Clone the repository:
	```sh
	git clone https://github.com/brian8544/azerothcore-armory.git Cataclysm-Armory
	```
2. Install the dependencies and build:
	```sh
	cd Cataclysm-Armory/
	npm install
	npm run build
	```
3. Configure the application: copy `config.default.json` to `config.json` or `.env.example` to `.env` and edit the resulting file.
	See the [Configuration Reference](#configuration-reference) below for a description of all values.

### Game data

The `data/` directory already contains everything the armory needs, generated from a 4.3.4.15595 client:

| File                                    | Source                                                                                  |
|-----------------------------------------|-----------------------------------------------------------------------------------------|
| `*_4.3.4_15595.csv`                     | The server's `dbc` directory, converted with `npm run dbc2csv -- <dbc directory>`       |
| `ItemModelDisplay_4.3.4_15595.csv`      | Display id of every equippable item for the 3D viewer, built with `npm run buildappearances` |
| `Mount_*.csv`, `MountXDisplay_*.csv`    | Retail data, used to find the creature displayed for each mount spell                   |
| `ItemAppearance_*.csv`, `ItemModifiedAppearance_*.csv` | Retail data, only used by `npm run buildappearances`                     |

If your server uses modified client data, regenerate the files:
```sh
npm run build
npm run dbc2csv -- /path/to/server/data/dbc
npm run buildappearances
```

The character customization files of the 3D viewer are downloaded to `data/meta/charactercustomization/` the first time the armory starts.

### Configuration Reference

<details>
	<summary>Main configuration</summary>

| config.json                    | .env                                              | Type                          | Default value                              | Description |
|--------------------------------|---------------------------------------------------|-------------------------------|--------------------------------------------|-------------|
| `aowowUrl`                     | `CATA_ARMORY_AOWOW_URL`                           | String                        | `"https://wowgaming.altervista.org/aowow"` | The URL of the AoWoW database to use for icons, tooltips and links |
| `websiteUrl`                   | `CATA_ARMORY_WEBSITE_URL`                         | String                        | `"https://mywebsite.com"`                  | Your website's URL. Used to redirect to the homepage on error pages |
| `websiteName`                  | `CATA_ARMORY_WEBSITE_NAME`                        | String                        | `"My Website"`                             | Your website's name. Displayed in the redirect button on error pages |
| `websiteRoot`                  | `CATA_ARMORY_WEBSITE_ROOT`                        | String                        | `""`                                       | The root of your armory's URL. If your armory is hosted on, for example, `http://mywebsite.com/armory`, the `websiteRoot` value should be `"/armory"` |
| `iframeMode`                   | `CATA_ARMORY_IFRAME_MODE__`...                    | Object                        |                                            | Settings for the iframe mode |
| `iframeMode.enabled`           | `CATA_ARMORY_IFRAME_MODE__ENABLED`                | Boolean                       | `false`                                    | Set to `true` if you want to embed the armory in an iframe |
| `iframeMode.url`               | `CATA_ARMORY_IFRAME_MODE__URL`                    | String                        | `"https://mywebsite.com/armory"`           | Set this to the URL of the page that hosts the `iframe` |
| `loadDbcs`                     | `CATA_ARMORY_LOAD_DBCS`                           | Boolean                       | `true`                                     | Loads the data files from the `data` directory into memory when starting up. It is highly recommended to set this to `true`. Only use `false` to keep memory usage low, on a test server for example |
| `hideGameMasters`              | `CATA_ARMORY_HIDE_GAME_MASTERS`                   | Boolean                       | `true`                                     | Hides characters of accounts with a security level above 0 in `account_access` |
| `useZamCdn`                    | `CATA_ARMORY_USE_ZAM_CDN`                         | Boolean                       | `true`                                     | Loads the 3D model viewer's assets from Wowhead's CDN. Set to `false` to serve them from your `data` directory instead, after downloading them with `npm run fetchdata` (several GB) |
| `realms`                       | `CATA_ARMORY_REALMS__`...                         | Array of objects              |                                            | An array of realm configurations |
| `realms[0].name`               | `CATA_ARMORY_REALMS__0__NAME`                     | String                        | `"Cataclysm"`                              | The name of the realm. Will be used in the URLs, shown on the character pages and in the search page if you have multiple realms |
| `realms[0].realmId`            | `CATA_ARMORY_REALMS__0__REALM_ID`                 | Number                        | `1`                                        | The realm's ID, this must match the `id` column of the `realmlist` table in the auth database |
| `realms[0].authDatabase`       | `CATA_ARMORY_REALMS__0__AUTH_DATABASE`            | String                        | `"auth"`                                   | The name of the auth database. It must be on the same MySQL server as the characters database |
| `realms[0].charactersDatabase` | `CATA_ARMORY_REALMS__0__CHARACTERS_DATABASE__`... | Database configuration object |                                            | Configuration for the characters database. See "Database configuration" below |
| `worldDatabase`                | `CATA_ARMORY_WORLD_DATABASE__`...                 | Database configuration object |                                            | Configuration for the world database. This is shared between all realms at the moment. See "Database configuration" below |
| `dbQueryTimeout`               | `CATA_ARMORY_DB_QUERY_TIMEOUT`                    | Number                        | `10000`                                    | The maximum duration in milliseconds of a database query before it times out |
</details>

<details>
	<summary>Database configuration</summary>

| config.json | .env          | Type   | Default value | Description                                    |
|-------------|---------------|--------|---------------|------------------------------------------------|
| `host`      | ...`HOST`     | String | `"localhost"` | The hostname or IP address of the MySQL server |
| `port`      | ...`PORT`     | Number | `3306`        | The port that the MySQL server runs on         |
| `user`      | ...`USER`     | String | `trinity`     | The MySQL user used to connect to the database |
| `password`  | ...`PASSWORD` | String | `trinity`     | The password for the specified MySQL user      |
| `database`  | ...`DATABASE` | String |               | The name of the MySQL database                 |
</details>

## Usage

Build the application:
```sh
npm run build
```
Start the application:
```sh
npm start
```
Open a web browser and navigate to http://localhost:48733

Other useful npm scripts:
* `npm run clean`: cleans the build directory
* `npm run watch`: watches for changes and rebuilds automatically, useful for development
* `npm run dbc2csv -- <dbc directory>`: regenerates the client data CSV files
* `npm run buildappearances`: regenerates the item display ids used by the 3D viewer
* `npm run fetchdata`: downloads the 3D model viewer's assets to `data/`, to use with `useZamCdn: false`
* `npm run cleardata`: clears the data downloaded for the 3D model viewer

### With Docker

You can also use [Docker](https://www.docker.com/), simply use `docker-compose`:
```sh
cd Cataclysm-Armory/
docker-compose up -d
```
*Note: the Docker version supports only the `.env` file for configuration, not `config.json`*

### With an iframe

You might want to integrate the application directly into your existing website using an `iframe`.
1. Set `iframeMode`.`enabled` to `true` in your configuration.
2. Set `iframeMode`.`url` in your configuration to the URL in your website that the armory will be accessible from (the page hosting the `iframe`).
3. Embed the code snippet below into your page.  
Make sure you replace the URL `http://localhost:48733` with your Armory's URL (the same URL as `iframeMode`.`url`) at the end of the code snippet.
<details>
	<summary>Click to expand embed code</summary>

```html
<style>
	#armory-iframe {
		/*
		* Using min-width to set the width of the iFrame, works around an issue in iOS that can prevent the iFrame from sizing correctly.
		* See: https://github.com/davidjbradshaw/iframe-resizer
		*/
		width: 1px;
		min-width: 100%;

		border: none;
	}
</style>

<iframe id="armory-iframe"></iframe>

<script type="application/javascript" src="https://cdn.jsdelivr.net/npm/iframe-resizer@4.3.2/js/iframeResizer.min.js"></script>
<script type="application/javascript">
	let resizeSetup = false;
	window.addEventListener("message", (ev) => {
		if (ev.data.url !== undefined) {
			const url = ev.data.url.trim().replace(/^\//, "");
			window.history.replaceState(null, null, url === "" ? window.location.pathname : ("?" + url));
		} else if (ev.data === "contentLoaded") {
			if (!resizeSetup) {
				iFrameResize({ checkOrigin: false, autoResize: true }, "#armory-iframe");
				resizeSetup = true;
			} else {
				document.getElementById("armory-iframe").iFrameResizer.resize();
			}
		}
	});

	const iframe = document.getElementById("armory-iframe");
	const url = window.location.search.replace(/^\?/, "");
	iframe.src = "http://localhost:48733/" + url;
</script>
```
</details>


## Features

- [X] Characters list / search page
- [X] Character page
	- [X] Online/offline status
	- [X] Equipment with tooltips (gems, enchantments, reforges, random suffixes)
	- [X] 3D model, including mounts and transmogrifications
	- [X] Talent trees, including glyphs and dual spec support
	- [X] Achievements
	- [X] PvP statistics, including arena teams
	- [ ] Statistics (from the achievements panel in-game)
	- [ ] Reputations
	- [ ] Stats (from the character sheet, i.e. health, mana, etc)
- [X] Guild page
	- [X] Guild emblem
	- [X] Members list
	- [ ] Guild level, perks and achievements
- [X] Multiple realms support
- [X] Arena ladder
- [ ] Rated battleground ladder

## License

Distributed under the MIT License. See the [`LICENSE`](LICENSE) file for more information.
Based on [AzerothCore Armory](https://github.com/r-o-b-o-t-o/azerothcore-armory), Copyright (c) r-o-b-o-t-o.
