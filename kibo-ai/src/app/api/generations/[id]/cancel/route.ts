import { NextResponse } from "next/server";
import { requireUser, toHttpError } from "@/lib/auth";
import { cancelQueuedGeneration, serializeGeneration } from "@/lib/generations/service";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const row = await cancelQueuedGeneration(user.id, (await params).id);
    return NextResponse.json({ generation: await serializeGeneration(row) });
  } catch (error) {
    const { status, message } = toHttpError(error);
    return NextResponse.json({ error: message }, { status });
  }
}
