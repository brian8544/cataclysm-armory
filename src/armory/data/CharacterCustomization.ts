import * as fs from "fs";
const fsp = fs.promises;
import * as path from "path";
import fetch from "node-fetch";
import * as winston from "winston";

interface ICustomizationChoice {
	Id: number;
	Name: string;
	OrderIndex: number;
}

interface ICustomizationOption {
	Id: number;
	Name: string;
	Choices: ICustomizationChoice[];
}

interface ICustomizationData {
	Options: ICustomizationOption[];
}

export interface ICharacterAppearance {
	skin: number;
	face: number;
	hairStyle: number;
	hairColor: number;
	facialStyle: number;
}

export const ModelViewerCdnUrl = "https://wow.zamimg.com/modelviewer/cata/";

// ChrModel ids used by the Cataclysm model viewer, by race then gender
export const ChrModels: { [race: number]: [number, number] } = {
	1: [1, 2], // Human
	2: [3, 4], // Orc
	3: [5, 6], // Dwarf
	4: [7, 8], // Night Elf
	5: [9, 10], // Undead
	6: [11, 12], // Tauren
	7: [13, 14], // Gnome
	8: [15, 16], // Troll
	9: [17, 18], // Goblin
	10: [19, 20], // Blood Elf
	11: [21, 22], // Draenei
	22: [43, 44], // Worgen
};

export function getChrModelId(race: number, gender: number): number | undefined {
	return ChrModels[race]?.[gender];
}

export class CharacterCustomization {
	private data: { [chrModelId: number]: ICustomizationData } = {};

	public async loadData(logger: winston.Logger): Promise<void> {
		const dir = path.join(process.cwd(), "data", "meta", "charactercustomization");
		await fsp.mkdir(dir, { recursive: true });

		for (const chrModelId of Object.values(ChrModels).flat()) {
			const file = path.join(dir, `${chrModelId}.json`);
			try {
				let json: string;
				try {
					json = (await fsp.readFile(file)).toString();
				} catch {
					// Not available locally: download it once from the model viewer's CDN
					const res = await fetch(`${ModelViewerCdnUrl}meta/charactercustomization/${chrModelId}.json`);
					if (res.status !== 200) {
						throw new Error(`HTTP ${res.status}`);
					}
					json = await res.text();
					await fsp.writeFile(file, json);
				}
				this.data[chrModelId] = JSON.parse(json);
			} catch (err) {
				logger.warn(`Could not load character customization data for ChrModel ${chrModelId}: ${err}`);
			}
		}
	}

	/**
	 * Converts the appearance stored in the characters database into the viewer's customization options.
	 * The Cataclysm customization options match the 4.3.4 character creation screen,
	 * so each database value is the OrderIndex of the corresponding choice.
	 */
	public getCustomizationOptions(race: number, gender: number, appearance: ICharacterAppearance): { optionId: number; choiceId: number }[] {
		const data = this.data[getChrModelId(race, gender)];
		if (data === undefined) {
			return [];
		}

		const assigned: { [optionId: number]: number } = {};
		const remaining: ICustomizationOption[] = [];
		for (const option of data.Options) {
			switch (option.Name) {
				case "Skin Color":
					assigned[option.Id] = appearance.skin;
					break;
				case "Face":
					assigned[option.Id] = appearance.face;
					break;
				case "Hair Color":
				case "Horn Color":
					assigned[option.Id] = appearance.hairColor;
					break;
				default:
					remaining.push(option);
			}
		}
		// The remaining options are, in order, the hair style (or horn style) and the facial feature
		// (facial hair, piercings, earrings, tusks, horns, markings, features, ears...)
		if (remaining.length > 0) {
			assigned[remaining[0].Id] = appearance.hairStyle;
		}
		if (remaining.length > 1) {
			assigned[remaining[1].Id] = appearance.facialStyle;
		}

		const options = [];
		for (const option of data.Options) {
			const choice = option.Choices.find((ch) => ch.OrderIndex === assigned[option.Id]) ?? option.Choices[0];
			if (choice !== undefined) {
				options.push({ optionId: option.Id, choiceId: choice.Id });
			}
		}
		return options;
	}
}
