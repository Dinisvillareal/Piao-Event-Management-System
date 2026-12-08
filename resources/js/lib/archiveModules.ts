// What the archive and restore pop-ups say for each module: the noun in the title, and a reason list that fits the
// record. A reason is a record too (Activity Log, Archive list), so the pop-up saves the English text of the chosen
// one whatever language the screen is in. Keys live in i18n/locales/feedbackExtras.ts.
export type ArchiveModule =
  | "event" | "resident" | "household" | "membership" | "inventory_item" | "expense"
  | "age_bracket" | "civil_status" | "current_status";

interface ModuleWording {
  /** Lower-case noun used inside "Archive this {noun}?". */
  noun: string;
  archive: string[];
  restore: string[];
}

const MISTAKE = "arcWhyMistake";
const OTHER = "arcWhyOther";

export const ARCHIVE_MODULES: Record<ArchiveModule, ModuleWording> = {
  event: {
    noun: "arcNounEvent",
    archive: ["arcCancelWeather", "arcCancelVenue", "arcCancelOfficials", "arcCancelLow", MISTAKE, OTHER],
    restore: ["arcREvResched", "arcREvMistake", "arcBackNeeded", OTHER],
  },
  resident: {
    noun: "arcNounResident",
    archive: ["arcAResMoved", "arcAResGone", "arcADup", MISTAKE, OTHER],
    restore: ["arcRResBack", "arcBackMistake", "arcBackNeeded", OTHER],
  },
  household: {
    noun: "arcNounHousehold",
    archive: ["arcAHhMoved", "arcAHhMerged", "arcADup", MISTAKE, OTHER],
    restore: ["arcRHhBack", "arcBackMistake", "arcBackNeeded", OTHER],
  },
  membership: {
    noun: "arcNounMembership",
    archive: ["arcAMemEnded", "arcAMemStopped", "arcADup", MISTAKE, OTHER],
    restore: ["arcRMemBack", "arcBackMistake", "arcBackNeeded", OTHER],
  },
  inventory_item: {
    noun: "arcNounInventory",
    archive: ["arcAInvBroken", "arcAInvGone", "arcWhyNotNeeded", "arcADup", MISTAKE, OTHER],
    restore: ["arcRInvFixed", "arcBackMistake", "arcBackNeeded", OTHER],
  },
  expense: {
    noun: "arcNounExpense",
    archive: ["arcAExpAmount", "arcAExpDup", "arcAExpEvent", MISTAKE, OTHER],
    restore: ["arcRExpRight", "arcBackMistake", "arcRExpReport", OTHER],
  },
  age_bracket: {
    noun: "arcNounAge",
    archive: ["arcAAgeOverlap", "arcAAgeUnused", MISTAKE, OTHER],
    restore: ["arcRUsedAgain", "arcBackMistake", "arcBackNeeded", OTHER],
  },
  civil_status: {
    noun: "arcNounCivil",
    archive: ["arcAStatusUnused", "arcADup", MISTAKE, OTHER],
    restore: ["arcRUsedAgain", "arcBackMistake", "arcBackNeeded", OTHER],
  },
  current_status: {
    noun: "arcNounCurrent",
    archive: ["arcAStatusUnused", "arcADup", MISTAKE, OTHER],
    restore: ["arcRUsedAgain", "arcBackMistake", "arcBackNeeded", OTHER],
  },
};

/** The Archive screen's record types -> pop-up module ("notification" is an event's announcement). */
export function archiveModuleOf(type: string): ArchiveModule | undefined {
  if (type === "notification") return "event";
  if (type === "user") return "resident";
  return type in ARCHIVE_MODULES ? (type as ArchiveModule) : undefined;
}
