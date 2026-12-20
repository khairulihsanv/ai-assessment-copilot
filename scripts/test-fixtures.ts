/**
 * Test data for E2E and integration tests, written by the backend's own models
 * (apps/backend/scripts/test_fixtures.py), so tests never need a second ORM or schema copy.
 * Runs only against TEST_DATABASE_URL; the Python side refuses anything else.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";

export const FIXTURE_PASSWORD = "Password123!";

/** One row to insert. A value "$ref:<name>" is the id of an earlier row with that ref. */
export type FixtureRow = { ref?: string; model: string; values: Record<string, unknown> };
export type FixtureWhere = Record<string, unknown>;

const pythonBin = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
// Like the E2E harness, run from the repository root.
const backendDir = path.resolve(process.cwd(), "apps/backend");

function run<T>(command: "create" | "select" | "update" | "delete", payload: unknown): T {
  const out = execFileSync(pythonBin, ["-m", "scripts.test_fixtures", command], {
    cwd: backendDir,
    input: JSON.stringify(payload),
    env: process.env,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "inherit"],
  });
  return JSON.parse(out) as T;
}

/** Inserts rows in order, in one transaction. Returns the id of every row that has a ref. */
export const createRows = (rows: FixtureRow[]) => run<Record<string, string>>("create", rows);

export const selectRows = <T extends Record<string, unknown>>(
  model: string,
  where: FixtureWhere,
  fields: (keyof T & string)[],
) => run<T[]>("select", { model, where, fields });

export const updateRows = (model: string, where: FixtureWhere, values: Record<string, unknown>) =>
  run<{ updated: number }>("update", { model, where, values });

/** Deletes matching rows. Deleting users cascades to their classes, assignments and submissions. */
export const deleteRows = (model: string, where: FixtureWhere) =>
  run<{ deleted: number }>("delete", { model, where });
