import { NextRequest, NextResponse } from 'next/server';
import { getProject, deleteProject, initDb } from '@/lib/db-server';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await initDb();
  const { id } = await params;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(project);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await initDb();
  const { id } = await params;
  await deleteProject(id);
  return NextResponse.json({ ok: true });
}
