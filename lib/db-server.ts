import { neon } from '@neondatabase/serverless';

function getSql() {
  return neon(process.env.DATABASE_URL!);
}

export async function initDb() {
  const sql = getSql();
  await sql`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS cues (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_url TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      fade_in REAL NOT NULL DEFAULT 0,
      fade_out REAL NOT NULL DEFAULT 0
    )
  `;
  // Migration for existing tables
  await sql`ALTER TABLE cues ADD COLUMN IF NOT EXISTS fade_in REAL NOT NULL DEFAULT 0`;
  await sql`ALTER TABLE cues ADD COLUMN IF NOT EXISTS fade_out REAL NOT NULL DEFAULT 0`;
}

export async function getProject(id: string) {
  const sql = getSql();
  const projects = await sql`SELECT * FROM projects WHERE id = ${id}`;
  if (!projects[0]) return null;
  const cues = await sql`SELECT * FROM cues WHERE project_id = ${id} ORDER BY position ASC`;
  return { ...projects[0], cues };
}

export async function getAllProjects() {
  const sql = getSql();
  const projects = await sql`SELECT * FROM projects ORDER BY created_at DESC`;
  const result = [];
  for (const p of projects) {
    const cues = await sql`SELECT * FROM cues WHERE project_id = ${p.id} ORDER BY position ASC`;
    result.push({ ...p, cues });
  }
  return result;
}

export async function createProject(id: string, name: string, createdAt: number) {
  const sql = getSql();
  await sql`INSERT INTO projects (id, name, created_at) VALUES (${id}, ${name}, ${createdAt})`;
}

export async function deleteProject(id: string) {
  const sql = getSql();
  await sql`DELETE FROM projects WHERE id = ${id}`;
}

export async function addCue(cue: {
  id: string; projectId: string; name: string;
  fileName: string; fileUrl: string; position: number;
  fadeIn?: number; fadeOut?: number;
}) {
  const sql = getSql();
  await sql`
    INSERT INTO cues (id, project_id, name, file_name, file_url, position, fade_in, fade_out)
    VALUES (${cue.id}, ${cue.projectId}, ${cue.name}, ${cue.fileName}, ${cue.fileUrl}, ${cue.position}, ${cue.fadeIn ?? 0}, ${cue.fadeOut ?? 0})
  `;
}

export async function updateCues(
  projectId: string,
  cues: Array<{ id: string; name: string; position: number; fade_in?: number; fade_out?: number }>
) {
  const sql = getSql();
  for (const cue of cues) {
    await sql`
      UPDATE cues
      SET name = ${cue.name}, position = ${cue.position},
          fade_in = ${cue.fade_in ?? 0}, fade_out = ${cue.fade_out ?? 0}
      WHERE id = ${cue.id} AND project_id = ${projectId}
    `;
  }
}

export async function deleteCue(id: string) {
  const sql = getSql();
  await sql`DELETE FROM cues WHERE id = ${id}`;
}
