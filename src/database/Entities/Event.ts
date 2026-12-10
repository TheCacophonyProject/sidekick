import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import { z } from "zod";
import { removeEscapedQuotes } from "..";

const DBName = "events";

// SQLite schema. A key is only unique within a device, as each camera numbers its own events.
export const createEventSchema = `
CREATE TABLE IF NOT EXISTS ${DBName} (
  key TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  type TEXT NOT NULL,
  device TEXT NOT NULL,
  details TEXT NOT NULL,
  isUploaded BOOLEAN NOT NULL DEFAULT 0,
  isProd BOOLEAN NOT NULL DEFAULT 0,
  PRIMARY KEY (key, device)
);
`;

// Older versions had key as the only primary key, so events from a camera were dropped when
// another camera's event had the same key. Rebuild the table with the key and device.
export const migrateEventSchema = async (db: SQLiteDBConnection) => {
  const table = await db.query(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${DBName}';`
  );
  const sql: string = table.values?.[0]?.sql ?? "";
  if (!/key TEXT PRIMARY KEY/i.test(sql)) return;
  await db.execute(`
    ALTER TABLE ${DBName} RENAME TO ${DBName}_old;
    ${createEventSchema}
    INSERT INTO ${DBName} SELECT key, timestamp, type, device, details, isUploaded, isProd FROM ${DBName}_old;
    DROP TABLE ${DBName}_old;
  `);
};

const EventSchema = z.object({
  key: z.string(),
  timestamp: z.string(),
  type: z.string(),
  device: z.string(),
  details: z.string(),
  isUploaded: z.boolean(),
  isProd: z.boolean(),
});

export type Event = z.infer<typeof EventSchema>;

export const insertEvent = (db: SQLiteDBConnection) => async (event: Event) => {
  // check if event exists
  const sqlCheck = `SELECT * FROM ${DBName} WHERE key = ? AND device = ?;`;
  const existing = await db.query(sqlCheck, [event.key, event.device]);
  if (existing.values && existing.values.length > 0) return existing.values[0];

  const sql = `INSERT INTO ${DBName} (key, timestamp, type, device, details, isUploaded, isProd) VALUES (?, ?, ?, ?, ?, ?, ?);`;
  const values = [
    event.key,
    event.timestamp,
    event.type,
    event.device,
    event.details,
    event.isUploaded ? 1 : 0,
    event.isProd ? 1 : 0,
  ];
  return db.run(sql, values);
};

const EventsSchema = z.array(EventSchema);

export const getEvents =
  (db: SQLiteDBConnection) =>
  async (options?: { uploaded?: boolean; device?: string }) => {
    const sql = `SELECT * FROM ${DBName}`;
    const where = [];
    if (options?.uploaded !== undefined) {
      where.push(`isUploaded = ${options.uploaded ? 1 : 0}`);
    }
    if (options?.device !== undefined) {
      where.push(`device = '${options.device}'`);
    }
    const whereClause = where.length > 0 ? ` WHERE ${where.join(" AND ")}` : "";
    const result = await db.query(`${sql}${whereClause};`);
    const events = EventsSchema.safeParse(
      result.values?.map((v) => ({
        ...v,
        isUploaded: !!v.isUploaded,
        isProd: !!v.isProd,
        details: removeEscapedQuotes(v.details),
      })) ?? []
    );
    if (!events.success) return [];
    return events.data;
  };

export const updateEvent = (db: SQLiteDBConnection) => async (event: Event) => {
  const sql = `UPDATE ${DBName} SET isUploaded = ${
    event.isUploaded ? 1 : 0
  } WHERE key = ? AND device = ?;`;
  return db.run(sql, [event.key, event.device]);
};

/**
 * Updates multiple events in a batch
 * @param db SQLite database connection
 * @returns Promise that resolves when update is complete
 */
export const updateEvents =
  (db: SQLiteDBConnection) => async (events: Event[]) => {
    if (events.length === 0) return;

    // Create update statements for all events
    const statements = events.map((event) => ({
      statement: `UPDATE ${DBName} SET isUploaded = ? WHERE key = ? AND device = ?;`,
      values: [event.isUploaded ? 1 : 0, event.key, event.device],
    }));

    // Execute all updates in one batch
    return await db.executeSet(statements);
  };

export const deleteEvent = (db: SQLiteDBConnection) => async (event: Event) => {
  const sql = `DELETE FROM ${DBName} WHERE key = ? AND device = ?;`;
  return db.run(sql, [event.key, event.device]);
};

export const deleteEvents =
  (db: SQLiteDBConnection) => async (events: Event[]) => {
    if (events.length === 0) return;

    const statements = events.map((event) => ({
      statement: `DELETE FROM ${DBName} WHERE key = ? AND device = ?;`,
      values: [event.key, event.device],
    }));
    return await db.executeSet(statements);
  };
