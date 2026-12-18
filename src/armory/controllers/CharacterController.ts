import * as express from "express";
import { RowDataPacket } from "mysql2/promise";

import { Armory } from "../Armory";
import { IRealmConfig } from "../Config";
import { IEmblem, Utils } from "../Utils";
import { IAchievement as IAchievementDbc } from "../data/DbcReader";
import { getChrModelId, ModelViewerCdnUrl } from "../data/CharacterCustomization";

interface ICharacterData {
	guid: number;
	name: string;
	race: number;
	class: number;
	gender: number;
	level: number;
	skin: number;
	face: number;
	hairStyle: number;
	hairColor: number;
	facialStyle: number;
	playerFlags: number;
	online: number;
	guild: string;
	talentTree: string;
	activeTalentGroup: number;
}

interface IEquipmentData {
	slot: number;
	itemEntry: number;
	flags: number;
	enchantments: string | number[];
	randomPropertyType: number;
	randomPropertyId: number;
	classId: number;
	subclassId: number;
	quality: number;
	transmog?: number | null;
	reforge?: number;
	icon?: number;
	gems?: number[];
}

interface IMount {
	creatureDisplayId: number;
	spell: number;
	icon: string;
}

interface IAchievement {
	id: number;
	category: number;
	title: string;
	description: string;
	points: number;
	icon: string;
}

interface IArenaTeam {
	id: number;
	name: string;
	type: number;
	rating: number;
	seasonWins: number;
	seasonGames: number;
	background: number;
	emblemStyle: number;
	emblemColor: number;
	borderStyle: number;
	borderColor: number;
	emblem?: IEmblem;
}

const ItemClassGem = 3;
const SpellMechanicMounted = 21;

// Enchantment slots of the item_instance.enchantments column (3 values per slot: id, duration, charges)
const EnchantmentSlot = {
	Perm: 0,
	Temp: 1,
	Socket1: 2,
	Socket2: 3,
	Socket3: 4,
	Bonus: 5,
	Prismatic: 6,
	Reforge: 8,
	Transmogrify: 9,
};
const RaceDisplayName = {
	1: "Human",
	2: "Orc",
	3: "Dwarf",
	4: "Night Elf",
	5: "Undead",
	6: "Tauren",
	7: "Gnome",
	8: "Troll",
	9: "Goblin",
	10: "Blood Elf",
	11: "Draenei",
	22: "Worgen",
};
const ClassDisplayName = {
	1: "Warrior",
	2: "Paladin",
	3: "Hunter",
	4: "Rogue",
	5: "Priest",
	6: "Death Knight",
	7: "Shaman",
	8: "Mage",
	9: "Warlock",
	11: "Druid",
};

export class CharacterController {
	private armory: Armory;
	private items: { [key: number]: { classId: number; subclassId: number } };
	private itemModelDisplays: { [key: number]: [number, number] };
	private itemIcons: { [key: number]: number };
	private gemItems: { [key: number]: boolean };
	private enchantSrcItems: { [key: number]: number };
	private itemSocketBonuses: { [key: number]: number };
	private mountSpells: number[];
	private mountBySpellId: { [key: number]: IMount };
	private achievementById: { [key: number]: IAchievementDbc };

	public constructor(armory: Armory) {
		this.armory = armory;
	}

	public async load(): Promise<void> {
		this.items = {};
		for await (const item of this.armory.dbc.item()) {
			this.items[item.id] = { classId: item.classId, subclassId: item.subclassId };
		}

		this.itemModelDisplays = {};
		for await (const row of this.armory.dbc.itemModelDisplay()) {
			this.itemModelDisplays[row.itemId] = [row.inventoryType, row.displayId];
		}

		this.itemIcons = {};
		const itemIconsByDisplayInfoId: { [key: number]: number } = {};
		for await (const row of this.armory.dbc.itemDisplayInfo()) {
			itemIconsByDisplayInfoId[row.id] = row.inventoryIcon0;
		}
		for await (const item of this.armory.dbc.item()) {
			const icon = itemIconsByDisplayInfoId[item.displayInfoId];
			if (icon !== undefined) {
				this.itemIcons[item.id] = icon;
			}
		}

		this.gemItems = {};
		for await (const row of this.armory.dbc.item().filter((item) => item.classId === ItemClassGem)) {
			this.gemItems[row.id] = true;
		}

		this.enchantSrcItems = {};
		for await (const row of this.armory.dbc.spellItemEnchantment()) {
			this.enchantSrcItems[row.id] = row.srcItemId;
		}

		this.itemSocketBonuses = {};
		const [rows] = await this.armory.worldDb.query({
			sql: "SELECT entry, socketBonus FROM item_template WHERE socketBonus <> 0",
			timeout: this.armory.config.dbQueryTimeout,
		});
		for (const row of rows as RowDataPacket[]) {
			this.itemSocketBonuses[row.entry] = row.socketBonus;
		}

		const mountSpells = await this.armory.dbc
			.spell()
			.filter((m) => m.mechanic === SpellMechanicMounted)
			.toArray();
		this.mountSpells = mountSpells.map((spell) => spell.id);
		this.mountBySpellId = {};
		for (const spell of mountSpells) {
			const mount = await this.armory.dbc.mount().find((m) => m.sourceSpellId === spell.id);
			const icon = await this.armory.dbc.spellIcon().find((icon) => icon.id === spell.spellIconId);
			if (mount !== undefined) {
				const display = await this.armory.dbc.mountDisplay().find((d) => d.mountId === mount.id);
				if (display !== undefined) {
					this.mountBySpellId[spell.id] = {
						creatureDisplayId: display.creatureDisplayInfoId,
						spell: spell.id,
						icon: this.processSpellIconTexture(icon?.textureFilename ?? ""),
					};
				}
			}
		}

		this.achievementById = {};
		for await (const achievement of this.armory.dbc.achievement()) {
			this.achievementById[achievement.id] = achievement;
		}
	}

	public async character(req: express.Request, res: express.Response, next: express.NextFunction): Promise<void> {
		const realmName = req.params.realm;
		const charName = req.params.name;

		const realm = this.armory.getRealm(realmName);
		if (realm === undefined) {
			// Could not find realm
			return next(404);
		}

		const charData = await this.getCharacterData(realm, charName);
		if (charData === null) {
			// Could not find character
			return next(404);
		}

		const equipmentData = await this.getEquipmentData(realmName, charData.guid);
		const customization = this.armory.characterCustomization.getCustomizationOptions(charData.race, charData.gender, charData);
		const equipment = equipmentData.map((row) => {
			const enchantSlots = this.parseEnchantmentsString(row.enchantments as string);
			row.icon = this.itemIcons[row.itemEntry];
			row.gems = this.getGems(enchantSlots);
			row.enchantments = this.getEnchantments(row.itemEntry, enchantSlots);
			row.reforge = enchantSlots[EnchantmentSlot.Reforge] ?? 0;
			const transmog = enchantSlots[EnchantmentSlot.Transmogrify] ?? 0;
			row.transmog = transmog !== 0 && transmog !== row.itemEntry ? transmog : null;
			return row;
		});
		const mounts = await this.getMounts(realmName, charData.guid);
		const hasTransmogs = equipment.some((row) => row.transmog !== null);
		const transmogs: number[][] = hasTransmogs ? [] : undefined;
		const characterModelItems = await this.getModelViewerItems(equipmentData, charData.class, transmogs);

		res.render("character.hbs", {
			title: `Armory - ${charData.name}`,
			...this.makeSharedDataObject(realm, charData),
			contentPath: this.armory.config.useZamCdn ? ModelViewerCdnUrl : this.armory.config.websiteRoot + "/data/",
			data: {
				race: charData.race,
				gender: charData.gender,
				chrModelId: getChrModelId(charData.race, charData.gender),
				class: charData.class,
				flags: charData.playerFlags,
				characterModelItems,
				characterModelTransmogs: transmogs,
				customizationOptions: customization,
				equipment,
				mounts,
			},
		});

		this.armory.gc();
	}

	public async talents(req: express.Request, res: express.Response, next: express.NextFunction): Promise<void> {
		const realmName = req.params.realm;
		const charName = req.params.name;

		const realm = this.armory.getRealm(realmName);
		if (realm === undefined) {
			// Could not find realm
			return next(404);
		}

		const charData = await this.getCharacterData(realm, charName);
		if (charData === null) {
			// Could not find character
			return next(404);
		}

		res.render("character-talents.hbs", {
			title: `Armory - ${charData.name} - Talents`,
			...this.makeSharedDataObject(realm, charData),
			data: {
				talents: await this.getTalents(realm.name, charData.guid),
				trees: await this.getTalentTrees(charData.class),
				glyphs: await this.getGlyphs(realm.name, charData.guid),
				// Talent tab chosen as primary specialization for each talent group
				primaryTrees: (charData.talentTree ?? "").split(" ").map((tab) => parseInt(tab) || 0),
				activeTalentGroup: charData.activeTalentGroup,
			},
		});
	}

	public async achievements(req: express.Request, res: express.Response, next: express.NextFunction): Promise<void> {
		const realmName = req.params.realm;
		const charName = req.params.name;

		const realm = this.armory.getRealm(realmName);
		if (realm === undefined) {
			// Could not find realm
			return next(404);
		}

		const charData = await this.getCharacterData(realm, charName);
		if (charData === null) {
			// Could not find character
			return next(404);
		}

		res.render("character-achievements.hbs", {
			title: `Armory - ${charData.name} - Achievements`,
			...this.makeSharedDataObject(realm, charData),
		});
	}

	public async achievementsData(req: express.Request, res: express.Response, next: express.NextFunction): Promise<void> {
		const realmName = req.params.realm;
		const character = parseInt(req.params.character) || -1;

		const realm = this.armory.getRealm(realmName);
		if (realm === undefined) {
			// Could not find realm
			return next(404);
		}

		const charData = await this.getCharacterData(realm, character);
		if (charData === null) {
			// Could not find character
			return next(404);
		}

		res.json({
			categories: await this.armory.dbc.achievementCategory().toArray(),
			...(await this.getAchievements(realm.name, charData)),
		});
	}

	public async pvp(req: express.Request, res: express.Response, next: express.NextFunction): Promise<void> {
		const realmName = req.params.realm;
		const charName = req.params.name;

		const realm = this.armory.getRealm(realmName);
		if (realm === undefined) {
			// Could not find realm
			return next(404);
		}

		const charData = await this.getCharacterData(realm, charName);
		if (charData === null) {
			// Could not find character
			return next(404);
		}

		res.render("character-pvp.hbs", {
			title: `Armory - ${charData.name} - PvP`,
			realm: realm.name,
			...this.makeSharedDataObject(realm, charData),
			faction: Utils.getFactionFromRaceId(charData.race),
			kills: await this.getPvpKills(realm.name, charData.guid),
			arenaTeams: await this.getArenaTeams(realm.name, charData.guid),
		});
	}

	private makeSharedDataObject(realm: IRealmConfig, charData: ICharacterData) {
		return {
			realm: realm.name,
			name: charData.name,
			guid: charData.guid,
			race: RaceDisplayName[charData.race],
			class: ClassDisplayName[charData.class],
			level: charData.level,
			online: charData.online === 1,
			guild: charData.guild,
		};
	}

	private async getCharacterData(realm: IRealmConfig, character: string | number): Promise<ICharacterData> {
		const where = typeof character === "string" ? "LOWER(`characters`.`name`) = LOWER(?)" : "`characters`.`guid` = ?";
		const [rows] = await this.armory.getCharactersDb(realm.name).query({
			sql: `
				SELECT \`characters\`.\`guid\`, \`characters\`.\`name\`, \`characters\`.\`race\`, \`characters\`.\`class\`, \`characters\`.\`gender\`, \`characters\`.\`level\`, \`characters\`.\`skin\`, \`characters\`.\`face\`, \`characters\`.\`hairStyle\`, \`characters\`.\`hairColor\`, \`characters\`.\`facialStyle\`, \`characters\`.\`characterFlags\` AS \`playerFlags\`, \`characters\`.\`online\`, \`characters\`.\`talentTree\`, \`characters\`.\`activeTalentGroup\`, \`guild\`.\`name\` AS \`guild\`
				FROM \`characters\`
				LEFT JOIN \`guild_member\` ON \`guild_member\`.\`guid\` = \`characters\`.\`guid\`
				LEFT JOIN \`guild\` ON \`guild\`.\`guildid\` = \`guild_member\`.\`guildid\`
				LEFT JOIN \`${realm.authDatabase}\`.\`account_access\` ON \`account_access\`.\`AccountID\` = \`characters\`.\`account\` AND \`account_access\`.\`RealmID\` IN (-1, ${realm.realmId}) AND \`account_access\`.\`SecurityLevel\` > 0
				WHERE
					${where}
					AND \`characters\`.\`deleteInfos_Account\` IS NULL
					AND (\`account_access\`.\`AccountID\` IS NULL OR ? = 0)
			`,
			values: [character, this.armory.config.hideGameMasters ? 1 : 0],
			timeout: this.armory.config.dbQueryTimeout,
		});

		if ((rows as RowDataPacket[]).length === 0) {
			return null;
		}
		return rows[0];
	}

	private async getEquipmentData(realm: string, charGuid: number): Promise<IEquipmentData[]> {
		let [rows] = await this.armory.getCharactersDb(realm).query({
			sql: `
				SELECT
					character_inventory.slot, item_instance.itemEntry, item_instance.flags, item_instance.enchantments,
					item_instance.randomPropertyType, item_instance.randomPropertyId
				FROM character_inventory
				JOIN item_instance ON item_instance.guid = character_inventory.item
				WHERE character_inventory.guid = ? AND character_inventory.bag = 0 AND character_inventory.slot IN (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18)
			`,
			values: [charGuid],
			timeout: this.armory.config.dbQueryTimeout,
		});

		const data = rows as RowDataPacket[] as IEquipmentData[];
		if (data.length === 0) {
			return [];
		}

		for (const row of data) {
			const item = this.items[row.itemEntry];
			row.classId = item?.classId ?? 0;
			row.subclassId = item?.subclassId ?? 0;
		}

		[rows] = await this.armory.worldDb.query({
			sql: "SELECT entry, Quality AS quality, class AS classId, subclass AS subclassId FROM item_template WHERE entry IN (?)",
			values: [data.map((row) => row.itemEntry)],
			timeout: this.armory.config.dbQueryTimeout,
		});
		for (const row of rows as RowDataPacket[]) {
			for (const item of data.filter((item) => item.itemEntry === row.entry)) {
				item.quality = row.quality;
				if (!(item.itemEntry in this.items)) {
					// Custom item that is not in the client data
					item.classId = row.classId;
					item.subclassId = row.subclassId;
				}
			}
		}

		return data;
	}

	private async getMounts(realm: string, charGuid: number): Promise<IMount[]> {
		const [rows] = await this.armory.getCharactersDb(realm).query({
			sql: `
				SELECT spell
				FROM character_spell
				WHERE guid = ? AND spell IN (?)
			`,
			values: [charGuid, this.mountSpells],
			timeout: this.armory.config.dbQueryTimeout,
		});

		return (rows as RowDataPacket[]).map((row) => this.mountBySpellId[row.spell]).filter((m) => m !== undefined);
	}

	private async getModelViewerItems(equipmentData: IEquipmentData[], charClass: number, transmogOut?: number[][]): Promise<number[][]> {
		if (charClass !== 3) {
			// Keep ranged weapon only if the character is a hunter
			equipmentData = equipmentData.filter((row) => row.slot !== 17);
		}
		const visibleEquipment = equipmentData.filter(
			(item) =>
				[0, 2, 3, 4, 5, 6, 7, 8, 9, 14, 15, 16, 17, 18].includes(item.slot) && // visible slots
				item.itemEntry !== 5976, // filter out Guild Tabard (displays blank otherwise)
		);

		const items: number[][] = [];
		for (const equipment of visibleEquipment) {
			const display = this.itemModelDisplays[equipment.itemEntry];
			if (display === undefined) {
				continue;
			}
			items.push([...display]);

			if (transmogOut !== undefined) {
				const transmogDisplay = equipment.transmog ? this.itemModelDisplays[equipment.transmog] : undefined;
				transmogOut.push([...(transmogDisplay ?? display)]);
			}
		}

		return items;
	}

	/** Returns the enchantment id stored in each enchantment slot */
	private parseEnchantmentsString(enchantments: string): number[] {
		const values = (enchantments ?? "")
			.trim()
			.split(/\s+/)
			.map((value) => parseInt(value) || 0);
		const slots: number[] = [];
		for (let i = 0; i < values.length; i += 3) {
			slots.push(values[i]);
		}
		return slots;
	}

	private getGems(enchantSlots: number[]): number[] {
		return [EnchantmentSlot.Socket1, EnchantmentSlot.Socket2, EnchantmentSlot.Socket3, EnchantmentSlot.Prismatic]
			.map((slot) => enchantSlots[slot] ?? 0)
			.filter((enchant) => enchant !== 0 && this.enchantSrcItems[enchant] in this.gemItems)
			.map((enchant) => this.enchantSrcItems[enchant]);
	}

	private getEnchantments(item: number, enchantSlots: number[]): number[] {
		const socketBonus = this.itemSocketBonuses[item];
		return [EnchantmentSlot.Perm, EnchantmentSlot.Temp, EnchantmentSlot.Prismatic]
			.map((slot) => enchantSlots[slot] ?? 0)
			.filter(
				(enchant) =>
					enchant !== 0 && enchant in this.enchantSrcItems && !(this.enchantSrcItems[enchant] in this.gemItems) && enchant !== socketBonus,
			);
	}

	private async getTalents(realm: string, character: number): Promise<number[][]> {
		const [rows] = await this.armory.getCharactersDb(realm).query({
			sql: `
				SELECT spell, talentGroup
				FROM character_talent
				WHERE guid = ?
			`,
			values: [character],
			timeout: this.armory.config.dbQueryTimeout,
		});

		const talents: number[][] = [[], []];
		for (const row of rows as RowDataPacket[]) {
			if (row.talentGroup === 0 || row.talentGroup === 1) {
				talents[row.talentGroup].push(row.spell);
			}
		}

		return talents;
	}

	private async getTalentTrees(classId: number) {
		const tabs = await this.armory.dbc
			.talentTab()
			.filter((tab) => tab.classMask === Math.pow(2, classId - 1))
			.toArray();
		tabs.sort((a, b) => a.orderIndex - b.orderIndex);
		const items = tabs.map(async (tab) => {
			const icon = await this.armory.dbc.spellIcon().find((icon) => icon.id === tab.spellIconId);
			const spells = await this.armory.dbc
				.talent()
				.filter((row) => row.tabId === tab.id)
				.map(async (row) => {
					const spell = await this.armory.dbc.spell().find((spell) => spell.id === row.spellRank0);
					const icon = await this.armory.dbc.spellIcon().find((icon) => icon.id === spell?.spellIconId);
					return { ...row, icon: this.processSpellIconTexture(icon?.textureFilename ?? "") };
				})
				.toArray();
			return {
				id: tab.id,
				name: tab.nameLang0,
				icon: this.processSpellIconTexture(icon?.textureFilename ?? ""),
				spells: await Promise.all(spells),
			};
		});
		return await Promise.all(items);
	}

	private processSpellIconTexture(texturePath: string): string {
		return texturePath.toLowerCase().replace("interface\\icons\\", "").replace("interface\\spellbook\\", "").replace(/\.$/, "");
	}

	private async getGlyphs(realm: string, character: number): Promise<number[][]> {
		const [rows] = await this.armory.getCharactersDb(realm).query({
			sql: `
				SELECT guid, talentGroup, glyph1, glyph2, glyph3, glyph4, glyph5, glyph6, glyph7, glyph8, glyph9
				FROM character_glyphs
				WHERE guid = ?
			`,
			values: [character],
			timeout: this.armory.config.dbQueryTimeout,
		});

		const glyphs: number[][] = [[], []];
		for (const row of rows as RowDataPacket[]) {
			const glyphIds = [row.glyph1, row.glyph2, row.glyph3, row.glyph4, row.glyph5, row.glyph6, row.glyph7, row.glyph8, row.glyph9].filter(
				(id) => id !== 0 && id !== null,
			);
			for (const glyphId of glyphIds) {
				const glyph = await this.armory.dbc.glyphProperties().find((g) => g.id === glyphId);
				if (glyph === undefined) {
					continue;
				}
				glyphs[row.talentGroup]?.push(glyph.spellId);
			}
		}

		return glyphs;
	}

	private async getAchievements(
		realm: string,
		charData: ICharacterData,
	): Promise<{ achievements: IAchievement[]; earned: { [key: number]: number } }> {
		const promises = await this.armory.dbc
			.achievement()
			.filter((ach) => ach.faction === -1 || ach.faction === Utils.getFactionFromRaceId(charData.race))
			.map(async (ach) => {
				const icon = await this.armory.dbc.spellIcon().find((icon) => icon.id === ach.iconId);
				return {
					id: ach.id,
					category: ach.category,
					title: ach.titleLang0,
					description: ach.descriptionLang0,
					points: ach.points,
					icon: this.processSpellIconTexture(icon?.textureFilename ?? ""),
				};
			})
			.toArray();
		const achievements = await Promise.all(promises);

		const [rows] = await this.armory.getCharactersDb(realm).query({
			sql: `
				SELECT achievement, date
				FROM character_achievement
				WHERE guid = ?
			`,
			values: [charData.guid],
			timeout: this.armory.config.dbQueryTimeout,
		});
		const earned: { [key: number]: number } = {};
		for (const row of rows as RowDataPacket[]) {
			earned[row.achievement] = row.date;
		}

		return {
			achievements,
			earned,
		};
	}

	private async getPvpKills(realm: string, charGuid: number): Promise<{ total: number; today: number; yesterday: number }> {
		const [rows] = await this.armory.getCharactersDb(realm).query({
			sql: `
				SELECT totalKills, todayKills, yesterdayKills
				FROM characters
				WHERE guid = ?
			`,
			values: [charGuid],
			timeout: this.armory.config.dbQueryTimeout,
		});
		const row = rows[0];

		return {
			total: row.totalKills,
			today: row.todayKills,
			yesterday: row.yesterdayKills,
		};
	}

	private async getArenaTeams(realm: string, charGuid: number): Promise<IArenaTeam[]> {
		const [rows] = await this.armory.getCharactersDb(realm).query({
			sql: `
				SELECT
					arena_team.arenaTeamId AS id, arena_team.name, arena_team.type, arena_team.rating, arena_team.seasonWins, arena_team.seasonGames,
					arena_team.backgroundColor AS background, arena_team.emblemStyle, arena_team.emblemColor, arena_team.borderStyle, arena_team.borderColor
				FROM arena_team_member
				LEFT JOIN arena_team ON arena_team_member.arenaTeamId = arena_team.arenaTeamId
				WHERE guid = ?
				ORDER BY arena_team.type ASC
			`,
			values: [charGuid],
			timeout: this.armory.config.dbQueryTimeout,
		});

		return (rows as IArenaTeam[]).map((row) => {
			row.emblem = Utils.makeEmblemObject(row, false);
			return row;
		});
	}
}
