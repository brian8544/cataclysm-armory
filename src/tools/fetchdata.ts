import * as fs from "fs";
const fsp = fs.promises;
import * as path from "path";

import * as pako from "pako";
import * as mkdirp from "mkdirp";
import * as glob from "glob";
import "source-map-support/register";
import * as prettyMs from "pretty-ms";
import * as cliProgress from "cli-progress";
import fetch, { Response } from "node-fetch";
import promisepool = require("@supercharge/promise-pool");

import { DbcManager, IMountDbc, IMountXDisplayDbc } from "../armory/data/DbcReader";
import { ChrModels } from "../armory/data/CharacterCustomization";
import { getItemMetaPath, ModelViewerBaseUrl } from "./buildappearances";

const baseUrl = ModelViewerBaseUrl;

const globAsync = (pattern: string, options?: glob.IOptions) => {
	return new Promise<string[]>((res, rej) => {
		glob(pattern, options, (err, matches) => {
			if (err) {
				rej(err);
			} else {
				res(matches);
			}
		});
	});
};

class Stopwatch {
	private startTime: number;

	public constructor() {
		this.start();
	}

	public start(): void {
		this.startTime = Date.now();
	}

	public stop(text?: string): void {
		const dt = Date.now() - this.startTime;
		const txt = text ?? "Done in {time}";
		console.log(txt.replace("{time}", prettyMs(dt)));
	}
}

class Progress {
	private bar: cliProgress.SingleBar;
	private stopwatch: Stopwatch;

	public constructor(text: string, operations: number) {
		this.bar = this.createProgressBar(text, operations);
		this.stopwatch = new Stopwatch();
	}

	public increment(step?: number): void {
		this.bar.increment(step);
	}

	public stop(): void {
		this.bar.stop();
		this.stopwatch.stop();
	}

	private createProgressBar(text: string, total: number): cliProgress.SingleBar {
		const progress = new cliProgress.SingleBar(
			{
				format: `${text} {bar} {percentage}% ({value} / {total})`,
			},
			cliProgress.Presets.shades_classic,
		);
		progress.start(total, 0);
		return progress;
	}
}

class HttpRequestError extends Error {
	public response: Response;

	public constructor(response: Response) {
		super(`Could not download ${response.url} (${response.status})`);
		this.name = "HttpRequestError";
		this.response = response;
		Object.setPrototypeOf(this, HttpRequestError.prototype);
	}
}

let dbc: DbcManager;
let dbcMountBySourceSpellId: { [key: number]: IMountDbc };
let dbcMountDisplayByMountId: { [key: number]: IMountXDisplayDbc };

const spellMechanicMounted = 21;

const modelsDownloadQueue = new Set<number>();
const texturesDownloadQueue = new Set<number>();
const bonesDownloadQueue = new Set<number>();

async function download(dir: string, file: string): Promise<string | unknown> {
	const dataDir = path.join(process.cwd(), "data");
	const fullPath = `${dir}/${file}`;

	const res = await fetch(`${baseUrl}/${fullPath}`);
	if (res.status !== 200) {
		throw new HttpRequestError(res);
	}

	await mkdirp(path.join(dataDir, dir));

	if (res.headers.get("Content-Type") === "application/json") {
		const json = await res.json();
		fsp.writeFile(path.join(dataDir, fullPath), JSON.stringify(json));
		return json;
	} else {
		const fileStream = fs.createWriteStream(path.join(dataDir, fullPath));
		await new Promise((resolve, rej) => {
			res.body.pipe(fileStream);
			res.body.on("error", rej);
			fileStream.on("finish", resolve);
		});

		return fileStream.path.toString();
	}
}

function queueTexturesAndModels(item): void {
	if (item.TextureFiles !== null) {
		for (const file of Object.values(item.TextureFiles).flat()) {
			if (file["FileDataId"] !== 0) {
				texturesDownloadQueue.add(file["FileDataId"]);
			}
		}
	}

	if (item.ModelFiles !== null) {
		for (const file of Object.values(item.ModelFiles)) {
			if (file["FileDataId"] !== 0) {
				modelsDownloadQueue.add(file["FileDataId"]);
			}
		}
	}

	if (typeof item.Model === "number" && item.Model !== 0) {
		modelsDownloadQueue.add(item.Model);
	}

	if (item.Textures !== null) {
		for (const key of Object.keys(item.Textures)) {
			if (item.Textures[key] !== 0) {
				texturesDownloadQueue.add(item.Textures[key]);
			}
		}
	}

	if (item.Textures2 !== null) {
		for (const key of Object.keys(item.Textures2)) {
			if (item.Textures2[key] !== 0) {
				texturesDownloadQueue.add(item.Textures2[key]);
			}
		}
	}
}

async function downloadRaces(): Promise<void> {
	const chrModelIds = Object.values(ChrModels).flat();

	const progress = new Progress("Downloading races data...", chrModelIds.length);

	await promisepool.PromisePool.for(chrModelIds)
		.withConcurrency(4)
		.process(async (chrModelId) => {
			const characterJson = await download("meta/character", `${chrModelId}.json`);
			modelsDownloadQueue.add(characterJson["Model"]);

			const customizationJson = await download("meta/charactercustomization", `${chrModelId}.json`);
			for (const option of customizationJson["Options"]) {
				for (const choice of option.Choices) {
					for (const element of choice.Elements) {
						if (
							element.SkinnedModel !== null &&
							typeof element.SkinnedModel.CollectionFileDataID === "number" &&
							element.SkinnedModel.CollectionFileDataID !== 0
						) {
							modelsDownloadQueue.add(element.SkinnedModel.CollectionFileDataID);
						}
						if (element.BoneSet !== null && typeof element.BoneSet.BoneFileDataID === "number" && element.BoneSet.BoneFileDataID !== 0) {
							bonesDownloadQueue.add(element.BoneSet.BoneFileDataID);
						}
					}
				}
			}

			const textureFiles = Object.values(customizationJson["TextureFiles"] ?? {}).flat();
			for (const file of textureFiles) {
				texturesDownloadQueue.add(file["FileDataId"]);
			}

			progress.increment();
		});

	progress.stop();
}

async function downloadItems(): Promise<void> {
	const rows = await dbc.itemModelDisplay().toArray();
	const files = Array.from(new Set(rows.map((row) => `${getItemMetaPath(row.inventoryType)}/${row.displayId}`)));

	const progress = new Progress("Downloading item data...", files.length);

	await promisepool.PromisePool.for(files)
		.withConcurrency(50)
		.process(async (file) => {
			const dir = path.dirname(file);
			try {
				const itemJson = await download(dir, `${path.basename(file)}.json`);
				queueTexturesAndModels(itemJson);
			} catch (err) {
				if (!(err instanceof HttpRequestError && err.response.status === 404)) {
					throw err;
				}
			}
			progress.increment();
		});

	progress.stop();
}

async function readDbcData(): Promise<void> {
	console.log("Reading DBC data...");

	dbc = new DbcManager();
	await dbc.loadAllFiles();

	dbcMountBySourceSpellId = {};
	for await (const row of dbc.mount()) {
		dbcMountBySourceSpellId[row.sourceSpellId] = row;
	}

	dbcMountDisplayByMountId = {};
	for await (const row of dbc.mountDisplay()) {
		if (!(row.mountId in dbcMountDisplayByMountId)) {
			dbcMountDisplayByMountId[row.mountId] = row;
		}
	}
}

async function downloadMounts(): Promise<void> {
	const mountSpells = await dbc
		.spell()
		.filter((spell) => spell.mechanic === spellMechanicMounted)
		.toArray();
	const progress = new Progress("Downloading mount data...", mountSpells.length);

	await promisepool.PromisePool.for(mountSpells)
		.withConcurrency(50)
		.process(async (spell) => {
			const mount = dbcMountBySourceSpellId[spell.id];
			if (mount === undefined) {
				progress.increment();
				return;
			}

			const display = dbcMountDisplayByMountId[mount.id];
			if (display !== undefined) {
				try {
					const json = await download("meta/npc", `${display.creatureDisplayInfoId}.json`);
					queueTexturesAndModels(json);
				} catch (err) {
					if (!(err instanceof HttpRequestError && err.response.status === 404)) {
						throw err;
					}
				}
			}

			progress.increment();
		});

	progress.stop();
}

async function downloadTextures(): Promise<void> {
	const progress = new Progress("Downloading textures...", texturesDownloadQueue.size);

	await promisepool.PromisePool.for(Array.from(texturesDownloadQueue))
		.withConcurrency(25)
		.process(async (fileDataId) => {
			await download("textures", `${fileDataId}.png`);
			progress.increment();
		});

	progress.stop();
}

async function downloadModels(): Promise<void> {
	const progress = new Progress("Downloading models...", modelsDownloadQueue.size);

	await promisepool.PromisePool.for(Array.from(modelsDownloadQueue))
		.withConcurrency(25)
		.process(async (fileDataId) => {
			await download("mo3", `${fileDataId}.mo3`);
			progress.increment();
		});

	progress.stop();
}

async function downloadBones(): Promise<void> {
	const progress = new Progress("Downloading bones...", bonesDownloadQueue.size);

	await promisepool.PromisePool.for(Array.from(bonesDownloadQueue))
		.withConcurrency(25)
		.process(async (fileDataId) => {
			try {
				await download("bone", `${fileDataId}.bone`);
				progress.increment();
			} catch (err) {
				if (err instanceof HttpRequestError && err.response.status === 404) {
					progress.increment();
					return;
				}
				throw err;
			}
		});

	progress.stop();
}

async function parseModels(): Promise<void> {
	const files = await globAsync("data/mo3/*.mo3");
	const progress = new Progress("Reading model files for texture references...", files.length);

	await promisepool.PromisePool.for(files)
		.withConcurrency(20)
		.process(async (file) => {
			const buffer = await fsp.readFile(file);

			const texturesOffset = buffer.readUInt32LE(60);
			const uncompressedSize = buffer.readUInt32LE(112);
			const compressedData = buffer.slice(116);
			const data = Buffer.from(pako.inflate(compressedData));
			if (data.length !== uncompressedSize) {
				throw `Unexpected data size ${data.length}, expected ${uncompressedSize}`;
			}

			const nbTextures = data.readInt32LE(texturesOffset);
			let offset = texturesOffset + 4;
			for (let i = 0; i < nbTextures; ++i) {
				const textureId = data.readUInt32LE(offset + 4 + 4);
				if (textureId !== 0) {
					texturesDownloadQueue.add(textureId);
				}

				offset += 4 + 4 + 4;
			}

			progress.increment();
		});

	progress.stop();
}

async function main(): Promise<void> {
	const sw = new Stopwatch();

	await readDbcData();
	await downloadRaces(); // Download info for all races
	await downloadItems(); // Download info for all armors and weapons
	await downloadMounts(); // Download info for all mounts
	await downloadModels(); // Download all queued models
	await parseModels(); // Read model files to find texture references
	await downloadTextures(); // Download all queued textures
	await downloadBones(); // Download all queued bones

	sw.stop("Everything done in {time}");
}

main();
