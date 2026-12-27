import { NextRequest, NextResponse } from 'next/server';
import { del } from '@vercel/blob';
import { deleteCueFile, getCueFileUrl, initDb } from '@/lib/db-server';

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; cueId: string; fileId: string }> }
) {
  await initDb();
  const { fileId } = await params;
  const url = await getCueFileUrl(fileId);
  if (url) await del(url).catch(() => {});
  await deleteCueFile(fileId);
  return NextResponse.json({ ok: true });
}
