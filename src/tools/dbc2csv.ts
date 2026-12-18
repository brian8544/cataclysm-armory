/*
 * Converts the 4.3.4 (build 15595) client DBC/DB2 files used by the armory into CSV files in the data/ directory.
 *
 * Usage: npm run dbc2csv -- <path to the server's dbc directory>
 * Example: npm run dbc2csv -- E:/CATADATADIR/dbc
 */
import * as fs from "fs";
import * as path from "path";
import "source-map-support/register";

export const ClientVersion = "4.3.4_15595";

// Column types: i = int32, u = uint32, f = float, s = string. A column named "" is read but not written.
type ColumnType = "i" | "u" | "f" | "s";
type Column = [string, ColumnType];

interface IDbcFile {
	fieldCount: number;
	recordCount: number;
	records: Buffer[];
	stringBlock: Buffer;
}

function readDbc(file: string): IDbcFile {
	const buf = fs.readFileSync(file);
	const magic = buf.toString("ascii", 0, 4);
	const recordCount = buf.readUInt32LE(4);
	const fieldCount = buf.readUInt32LE(8);
	const recordSize = buf.readUInt32LE(12);
	const stringBlockSize = buf.readUInt32LE(16);

	let offset: number;
	if (magic === "WDBC") {
		offset = 20;
	} else if (magic === "WDB2") {
		const minId = buf.readUInt32LE(32);
		const maxId = buf.readUInt32LE(36);
		offset = 48;
		if (maxId !== 0) {
			// Index table (uint32) + string length table (uint16) for every id in range
			offset += (maxId - minId + 1) * 6;
		}
	} else {
		throw new Error(`${file}: unsupported file format "${magic}"`);
	}

	const records: Buffer[] = [];
	for (let i = 0; i < recordCount; ++i) {
		records.push(buf.subarray(offset + i * recordSize, offset + (i + 1) * recordSize));
	}
	const stringBlock = buf.subarray(offset + recordCount * recordSize, offset + recordCount * recordSize + stringBlockSize);

	return { fieldCount, recordCount, records, stringBlock };
}

function readString(block: Buffer, offset: number): string {
	const end = block.indexOf(0, offset);
	return block.toString("utf8", offset, end === -1 ? undefined : end);
}

function readValue(dbc: IDbcFile, record: Buffer, index: number, type: ColumnType): string | number {
	const pos = index * 4;
	switch (type) {
		case "i":
			return record.readInt32LE(pos);
		case "u":
			return record.readUInt32LE(pos);
		case "f":
			return record.readFloatLE(pos);
		case "s":
			return readString(dbc.stringBlock, record.readUInt32LE(pos));
	}
}

function csvEscape(value: string | number): string {
	const str = value.toString();
	if (/[",\r\n]/.test(str)) {
		return `"${str.replace(/"/g, '""')}"`;
	}
	return str;
}

function readTable(dbcDir: string, file: string, columns: Column[]): (string | number)[][] {
	const dbc = readDbc(path.join(dbcDir, file));
	if (dbc.fieldCount !== columns.length) {
		throw new Error(`${file}: expected ${columns.length} fields, found ${dbc.fieldCount}`);
	}

	return dbc.records.map((record) => columns.map(([, type], idx) => readValue(dbc, record, idx, type)));
}

function writeCsv(name: string, headers: string[], rows: (string | number)[][]): void {
	const out = path.join(process.cwd(), "data", `${name}_${ClientVersion}.csv`);
	const lines = [headers.join(","), ...rows.map((row) => row.map(csvEscape).join(","))];
	fs.writeFileSync(out, lines.join("\n") + "\n");
	console.log(`Wrote ${rows.length} rows to ${path.relative(process.cwd(), out)}`);
}

function convert(dbcDir: string, file: string, name: string, columns: Column[]): void {
	const rows = readTable(dbcDir, file, columns);
	const keep = columns.map(([colName], idx) => (colName === "" ? -1 : idx)).filter((idx) => idx !== -1);
	writeCsv(
		name,
		keep.map((idx) => columns[idx][0]),
		rows.map((row) => keep.map((idx) => row[idx])),
	);
}

const u = (name: string): Column => [name, "u"];
const i = (name: string): Column => [name, "i"];
const s = (name: string): Column => [name, "s"];
const skip = (count: number, type: ColumnType = "u"): Column[] => Array.from({ length: count }, () => ["", type] as Column);

function main(): void {
	const dbcDir = process.argv[2];
	if (dbcDir === undefined || !fs.existsSync(dbcDir)) {
		console.error("Usage: npm run dbc2csv -- <path to the dbc directory>");
		process.exit(1);
	}

	convert(dbcDir, "Achievement.dbc", "Achievement", [
		u("ID"),
		i("Faction"),
		i("Instance_ID"),
		u("Supercedes"),
		s("Title_lang[0]"),
		s("Description_lang[0]"),
		u("Category"),
		u("Points"),
		u("Ui_order"),
		u("Flags"),
		u("IconID"),
		s("Reward_lang[0]"),
		u("Minimum_criteria"),
		u("Shares_criteria"),
	]);

	convert(dbcDir, "Achievement_Category.dbc", "AchievementCategory", [i("ID"), i("Parent"), s("Name_lang[0]"), u("Ui_order")]);

	convert(dbcDir, "GlyphProperties.dbc", "GlyphProperties", [u("ID"), u("SpellID"), u("GlyphSlotFlags"), u("SpellIconID")]);

	convert(dbcDir, "Item.db2", "Item", [
		u("ID"),
		u("ClassID"),
		u("SubclassID"),
		i("Sound_override_subclassID"),
		i("Material"),
		u("DisplayInfoID"),
		u("InventoryType"),
		u("SheatheType"),
	]);

	convert(dbcDir, "ItemDisplayInfo.dbc", "ItemDisplayInfo", [
		u("ID"),
		["", "s"],
		["", "s"],
		["", "s"],
		["", "s"],
		s("InventoryIcon[0]"),
		...skip(19),
	]);

	// Spell mechanics are stored in SpellCategories.dbc since Cataclysm
	const mechanics: { [key: number]: number } = {};
	for (const row of readTable(dbcDir, "SpellCategories.dbc", [
		u("ID"),
		u("Category"),
		u("DefenseType"),
		u("DispelType"),
		u("Mechanic"),
		u("PreventionType"),
		u("StartRecoveryCategory"),
	])) {
		mechanics[row[0] as number] = row[4] as number;
	}
	const spellColumns: Column[] = [
		u("ID"),
		...skip(18),
		u("SpellIconID"),
		u("ActiveIconID"),
		s("Name_lang[0]"),
		...skip(13),
		u("CategoriesID"),
		...skip(12),
	];
	const spellRows = readTable(dbcDir, "Spell.dbc", spellColumns);
	writeCsv(
		"Spell",
		["ID", "Mechanic", "SpellIconID", "Name_lang[0]"],
		spellRows.map((row) => [row[0], mechanics[row[35] as number] ?? 0, row[19], row[21]]),
	);

	convert(dbcDir, "SpellIcon.dbc", "SpellIcon", [u("ID"), s("TextureFilename")]);

	convert(dbcDir, "SpellItemEnchantment.dbc", "SpellItemEnchantment", [
		u("ID"),
		u("Charges"),
		u("Effect[0]"),
		u("Effect[1]"),
		u("Effect[2]"),
		i("EffectPointsMin[0]"),
		i("EffectPointsMin[1]"),
		i("EffectPointsMin[2]"),
		i("EffectPointsMax[0]"),
		i("EffectPointsMax[1]"),
		i("EffectPointsMax[2]"),
		u("EffectArg[0]"),
		u("EffectArg[1]"),
		u("EffectArg[2]"),
		s("Name_lang[0]"),
		u("ItemVisual"),
		u("Flags"),
		u("Src_itemID"),
		u("Condition_ID"),
		u("RequiredSkillID"),
		u("RequiredSkillRank"),
		u("MinLevel"),
		u("ItemLevel"),
	]);

	convert(dbcDir, "Talent.dbc", "Talent", [
		u("ID"),
		u("TabID"),
		u("TierID"),
		u("ColumnIndex"),
		u("SpellRank[0]"),
		u("SpellRank[1]"),
		u("SpellRank[2]"),
		u("SpellRank[3]"),
		u("SpellRank[4]"),
		u("PrereqTalent[0]"),
		u("PrereqTalent[1]"),
		u("PrereqTalent[2]"),
		u("PrereqRank[0]"),
		u("PrereqRank[1]"),
		u("PrereqRank[2]"),
		u("Flags"),
		u("RequiredSpellID"),
		u("CategoryMask[0]"),
		u("CategoryMask[1]"),
	]);

	convert(dbcDir, "TalentTab.dbc", "TalentTab", [
		u("ID"),
		s("Name_lang[0]"),
		u("SpellIconID"),
		u("ClassMask"),
		u("PetTalentMask"),
		u("OrderIndex"),
		s("BackgroundFile"),
		s("Description_lang[0]"),
		u("RoleMask"),
		u("MasterySpellID[0]"),
		u("MasterySpellID[1]"),
	]);
}

if (require.main === module) {
	main();
}
