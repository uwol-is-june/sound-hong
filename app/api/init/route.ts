import { NextResponse } from 'next/server';
import { initDb } from '@/lib/db-server';

export async function POST() {
  await initDb();
  return NextResponse.json({ ok: true });
}
