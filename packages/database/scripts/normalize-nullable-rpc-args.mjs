import { readFile, writeFile } from "node:fs/promises";

const filePath = new URL("../src/database.types.ts", import.meta.url);
// These SQL functions intentionally accept NULL for the listed arguments,
// while Supabase CLI generates every declared function argument as non-null.
// Keep this map narrow and fail if a generated signature changes.
const nullableArguments = {
  controlled_save_studio: {
    p_expected_updated_at: "string",
    p_studio_id: "number",
  },
  controlled_save_toy_metadata: {
    p_expected_updated_at: "string",
  },
  find_or_create_dubbing_project: {
    p_voice_actor_id: "number",
  },
  find_work_role_identity_matches: {
    p_character_id: "number",
    p_character_name: "string",
  },
  update_work_review_status_controlled: {
    p_request_id: "string",
  },
  // NULL unlinks a role from its global character.
  set_game_character_character: {
    p_character_id: "string",
  },
  api_set_game_character_character: {
    p_character_id: "string",
  },
  api_set_movie_character_character: {
    p_character_id: "string",
  },
  api_set_show_character_character: {
    p_character_id: "string",
  },
  resolve_wikipedia_credit_review: {
    p_actor_id: "number",
    p_existing_work_id: "number",
    p_role_id: "string",
    p_role_name: "string",
    p_voice_actor_id: "number",
  },
  save_admin_credit_import: {
    p_character_name: "string",
    p_voice_actor_firstname: "string",
    p_voice_actor_id: "number",
    p_voice_actor_lastname: "string",
    p_work_actor_id: "number",
  },
};

// Supabase CLI cannot infer nullable columns from a RETURNS TABLE function.
// Keep only result fields that the SQL function can intentionally return NULL.
const nullableReturns = {
  api_create_dubbing_project: {
    audit_log_id: "string",
  },
  update_work_review_status_controlled: {
    audit_log_id: "string",
  },
  // Unlinking a role returns NULL as its character.
  set_game_character_character: {
    character_id: "string",
  },
};

let types = await readFile(filePath, "utf8");

for (const [functionName, argumentTypes] of Object.entries(nullableArguments)) {
  const functionPattern = new RegExp(
    `(\\b${functionName}:\\s*\\{\\s*Args:\\s*\\{)([\\s\\S]*?)(\\}\\s*;?\\s*Returns:)`,
    "m",
  );
  const functionMatch = functionPattern.exec(types);

  if (!functionMatch) {
    throw new Error(`Generated types do not contain ${functionName}.Args.`);
  }

  let args = functionMatch[2];

  for (const [argumentName, expectedType] of Object.entries(argumentTypes)) {
    const argumentPattern = new RegExp(`\\b${argumentName}:\\s*([^;\\n}]+)`, "m");
    const argumentMatch = argumentPattern.exec(args);

    if (!argumentMatch || argumentMatch[1].trim() !== expectedType) {
      throw new Error(
        `Expected ${functionName}.${argumentName} to be generated as ${expectedType}.`,
      );
    }

    args = args.replace(argumentPattern, `${argumentName}: ${expectedType} | null`);
  }

  types = [
    types.slice(0, functionMatch.index),
    functionMatch[1],
    args,
    functionMatch[3],
    types.slice(functionMatch.index + functionMatch[0].length),
  ].join("");
}

for (const [functionName, returnTypes] of Object.entries(nullableReturns)) {
  const functionPattern = new RegExp(
    `(\\b${functionName}:\\s*\\{[\\s\\S]*?\\bReturns:\\s*\\{)([\\s\\S]*?)(\\}\\[\\])`,
    "m",
  );
  const functionMatch = functionPattern.exec(types);

  if (!functionMatch) {
    throw new Error(`Generated types do not contain ${functionName}.Returns.`);
  }

  let returns = functionMatch[2];

  for (const [columnName, expectedType] of Object.entries(returnTypes)) {
    const columnPattern = new RegExp(`\\b${columnName}:\\s*([^;\\n}]+)`, "m");
    const columnMatch = columnPattern.exec(returns);

    if (!columnMatch || columnMatch[1].trim() !== expectedType) {
      throw new Error(`Expected ${functionName}.${columnName} to be generated as ${expectedType}.`);
    }

    returns = returns.replace(columnPattern, `${columnName}: ${expectedType} | null`);
  }

  types = [
    types.slice(0, functionMatch.index),
    functionMatch[1],
    returns,
    functionMatch[3],
    types.slice(functionMatch.index + functionMatch[0].length),
  ].join("");
}

await writeFile(filePath, types);
