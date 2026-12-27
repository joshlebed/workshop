import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it } from "vitest";

it("moves backfilled credits and conversations without an invitation, keeping unmatched scores", async () => {
  const db = new PGlite();
  try {
    const migrations = readMigrationFiles({ migrationsFolder: "./drizzle" });
    const migration = migrations[85];
    if (!migration) throw Error("Missing shared score migration");
    for (const step of migrations.slice(0, 85)) await db.exec(step.sql.join("\n"));
    const game = (await db.query<{ id: string }>("SELECT id FROM games LIMIT 1")).rows[0]?.id;
    const owner = randomUUID(),
      mate = randomUUID(),
      friend = randomUUID(),
      group = randomUUID();
    await db.query("INSERT INTO users (id,display_name) VALUES ($1,'A'),($2,'B'),($3,'C')", [
      owner,
      mate,
      friend,
    ]);
    await db.query(
      `INSERT INTO game_scores
      (game_id, user_id, period_key, score_raw, score_value,entry_source,play_group,note,note_spoiler)
      VALUES ($1,$2,'2026-12-25','Wordle 3',3,'share_extension',$4,'Original',true),
      ($1,$3,'2026-12-25','Wordle 3',3,'crosspost',$4,'Teammate',true),
      ($1,$3,'2026-12-26','Wordle 4',4,'crosspost',gen_random_uuid(),NULL,false),
      ($1,$2,'2026-12-27','Wordle 1',1,'paste',$4,NULL,false),
      ($1,$3,'2026-12-27','Wordle 5',5,'crosspost',$4,NULL,false)`,
      [game, owner, mate, group],
    );
    await db.query(
      `INSERT INTO game_score_comments (game_id,period_key,score_user_id,author_id,request_id,body)
      VALUES ($1,'2026-12-25',$2,$4,'first-reply','One'),($1,'2026-12-25',$3,$4,'second-reply','Two')`,
      [game, owner, mate, friend],
    );
    await db.query(
      `INSERT INTO game_score_reactions (game_id,period_key,score_user_id,reactor_user_id,emoji,updated_at)
      VALUES ($1,'2026-12-25',$2,$4,'👍','2026-12-25'),($1,'2026-12-25',$3,$4,'🔥','2026-12-26')`,
      [game, owner, mate, friend],
    );
    await db.transaction(async (tx) => {
      for (const statement of migration.sql) await tx.exec(statement);
    });
    const rows = async (query: string) => (await db.query(query)).rows;
    expect(
      await rows(
        "SELECT user_id,note,note_friends_only,note_spoiler FROM game_scores WHERE period_key='2026-12-25'",
      ),
    ).toEqual([{ user_id: owner, note: "Original", note_friends_only: true, note_spoiler: true }]);
    expect(
      await rows(
        "SELECT user_id,owner_id,entry_source FROM game_score_credits WHERE user_id<>owner_id",
      ),
    ).toEqual([{ user_id: mate, owner_id: owner, entry_source: "crosspost" }]);
    expect(await rows("SELECT 1 FROM game_score_credits")).toHaveLength(5);
    expect(await rows("SELECT emoji,score_user_id FROM game_score_reactions")).toEqual([
      { emoji: "🔥", score_user_id: owner },
    ]);
    expect(
      await rows(
        "SELECT score_user_id,original_owner_id,body,shared,spoiler FROM game_score_comments ORDER BY body",
      ),
    ).toEqual([
      { score_user_id: owner, original_owner_id: null, body: "One", shared: false, spoiler: false },
      {
        score_user_id: owner,
        original_owner_id: mate,
        body: "Teammate",
        shared: false,
        spoiler: true,
      },
      { score_user_id: owner, original_owner_id: mate, body: "Two", shared: false, spoiler: false },
    ]);
    await db.query("DELETE FROM game_scores WHERE user_id=$1 AND period_key='2026-12-25'", [owner]);
    expect(await rows("SELECT 1 FROM game_score_credits")).toHaveLength(3);
    expect(await rows("SELECT 1 FROM game_score_comments")).toHaveLength(0);
    expect(await rows("SELECT 1 FROM game_score_reactions")).toHaveLength(0);
  } finally {
    await db.close();
  }
}, 60000);
