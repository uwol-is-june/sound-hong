import { NextRequest, NextResponse } from 'next/server';
import { addCue, updateCues, initDb } from '@/lib/db-server';

// Add a new cue (file already uploaded to Blob by client)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await initDb();
  const { id: projectId } = await params;
  const { cueId, name, fileName, fileUrl, position } = await req.json();

  await addCue({ id: cueId, projectId, name, fileName, fileUrl, position });
  return NextResponse.json({ ok: true });
}

// Reorder / rename cues (bulk update)
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await initDb();
  const { id: projectId } = await params;
  const { cues } = await req.json();
  await updateCues(projectId, cues);
  return NextResponse.json({ ok: true });
}
