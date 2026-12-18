import { isRecord, readProperty } from "@app/shared-logic";

/** Task categories answered with a vote or a single value rather than the enrich form. */
export const answerCategories = [
  "assign_project_studio",
  "localize_character",
  "match_external_id",
  "review_wikipedia_credit",
  "confirm_work_credit",
  "report_duplicate_actor",
  "confirm_external_id",
] as const;

export type AnswerCategory = (typeof answerCategories)[number];

export function isAnswerCategory(value: unknown): value is AnswerCategory {
  return answerCategories.some((category) => category === value);
}

export interface MediaRef {
  kind: string;
  contentId: number;
}

export interface ActorRef {
  id: number;
  firstname: string;
  lastname: string;
}

export interface DuplicateActor extends ActorRef {
  tmdbId: number | null;
  wikidataId: string | null;
  nationality: string | null;
  dateOfBirth: string | null;
  workCount: number;
}

export type AnswerTask =
  | {
      category: "assign_project_studio";
      id: number;
      language: string;
      media: MediaRef;
      workCount: number;
    }
  | { category: "localize_character"; id: string; name: string; appearances: MediaRef[] }
  | {
      category: "match_external_id";
      id: number;
      firstname: string;
      lastname: string;
      workCount: number;
    }
  | {
      category: "review_wikipedia_credit";
      id: number;
      media: MediaRef;
      language: string;
      sourceCharacterName: string;
      originalActor: string;
      actor: string;
      roles: Array<{ id: string; name: string }>;
    }
  | {
      category: "confirm_work_credit";
      id: number;
      language: string;
      media: MediaRef;
      actor: ActorRef;
      role: string;
    }
  | { category: "report_duplicate_actor"; id: string; actors: DuplicateActor[] }
  | {
      category: "confirm_external_id";
      id: number;
      field: "tmdb_id" | "wikidata_id";
      value: string;
      foundName: string;
      actor: ActorRef;
    };

const str = (value: unknown, key: string): string | null => {
  const found = readProperty(value, key);
  return typeof found === "string" ? found : null;
};
const num = (value: unknown, key: string): number | null => {
  const found = readProperty(value, key);
  return typeof found === "number" && Number.isFinite(found) ? found : null;
};

function parseMedia(value: unknown, kindKey: string, idKey: string): MediaRef | null {
  const kind = str(value, kindKey);
  const contentId = num(value, idKey);
  return kind !== null && contentId !== null ? { kind, contentId } : null;
}

function parseActor(value: unknown): ActorRef | null {
  const id = num(value, "id");
  if (id === null) return null;
  return { id, firstname: str(value, "firstname") ?? "", lastname: str(value, "lastname") ?? "" };
}

function parseDuplicateActor(value: unknown): DuplicateActor | null {
  const actor = parseActor(value);
  if (!actor) return null;
  return {
    ...actor,
    tmdbId: num(value, "tmdb_id"),
    wikidataId: str(value, "wikidata_id"),
    nationality: str(value, "nationality"),
    dateOfBirth: str(value, "date_of_birth"),
    workCount: num(value, "work_count") ?? 0,
  };
}

const list = (value: unknown, key: string): unknown[] => {
  const found = readProperty(value, key);
  return Array.isArray(found) ? found : [];
};

/** Narrows the untyped task of a claim response; `null` means the shape is not the expected one. */
export function parseAnswerTask(category: AnswerCategory, value: unknown): AnswerTask | null {
  if (!isRecord(value)) return null;
  const numericId = num(value, "id");
  const textId = str(value, "id");

  switch (category) {
    case "assign_project_studio": {
      const media = parseMedia(value, "media_kind", "media_content_id");
      const language = str(value, "language");
      if (numericId === null || !media || language === null) return null;
      return {
        category,
        id: numericId,
        language,
        media,
        workCount: num(value, "work_count") ?? 0,
      };
    }
    case "localize_character": {
      const name = str(value, "name");
      if (textId === null || name === null) return null;
      const appearances = list(value, "appearances").flatMap((entry) => {
        const media = parseMedia(entry, "media_kind", "media_content_id");
        return media ? [media] : [];
      });
      return { category, id: textId, name, appearances };
    }
    case "match_external_id": {
      if (numericId === null) return null;
      return {
        category,
        id: numericId,
        firstname: str(value, "firstname") ?? "",
        lastname: str(value, "lastname") ?? "",
        workCount: num(value, "work_count") ?? 0,
      };
    }
    case "review_wikipedia_credit": {
      const media = parseMedia(value, "content_type", "content_id");
      const language = str(value, "language");
      const evidence = readProperty(value, "evidence");
      if (numericId === null || !media || language === null) return null;
      const roles = list(value, "roles").flatMap((entry) => {
        const id = str(entry, "id");
        const name = str(entry, "name");
        return id !== null && name !== null ? [{ id, name }] : [];
      });
      return {
        category,
        id: numericId,
        media,
        language,
        sourceCharacterName: str(evidence, "source_character_name") ?? "",
        originalActor: str(evidence, "original_actor") ?? "",
        actor: `${str(evidence, "firstname") ?? ""} ${str(evidence, "lastname") ?? ""}`.trim(),
        roles,
      };
    }
    case "confirm_work_credit": {
      const media = parseMedia(value, "media_kind", "media_content_id");
      const actor = parseActor(readProperty(value, "actor"));
      const language = str(value, "language");
      const role = str(value, "role");
      if (numericId === null || !media || !actor || language === null || role === null) return null;
      return { category, id: numericId, language, media, actor, role };
    }
    case "report_duplicate_actor": {
      const actors = list(value, "actors").flatMap((entry) => {
        const actor = parseDuplicateActor(entry);
        return actor ? [actor] : [];
      });
      if (textId === null || actors.length !== 2) return null;
      return { category, id: textId, actors };
    }
    case "confirm_external_id": {
      const field = str(value, "field");
      const idValue = str(value, "value");
      const actor = parseActor(readProperty(value, "actor"));
      if (
        numericId === null ||
        (field !== "tmdb_id" && field !== "wikidata_id") ||
        idValue === null ||
        !actor
      )
        return null;
      return {
        category,
        id: numericId,
        field,
        value: idValue,
        foundName: str(value, "found_name") ?? "",
        actor,
      };
    }
  }
}

/** Key under which a skipped task is remembered, matching the server's exclusion format. */
export function answerTaskKey(task: AnswerTask): string {
  return String(task.id);
}
