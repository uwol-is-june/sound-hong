import { NextRequest, NextResponse } from 'next/server';
import { getAllProjects, createProject, initDb } from '@/lib/db-server';

export async function GET() {
  await initDb();
  const projects = await getAllProjects();
  return NextResponse.json(projects);
}

export async function POST(req: NextRequest) {
  await initDb();
  const { id, name, createdAt } = await req.json();
  await createProject(id, name, createdAt);
  return NextResponse.json({ ok: true });
}
