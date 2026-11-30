import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, toHttpError } from "@/lib/auth";
import { getLibraryAsset } from "@/lib/generations/service";
import { createServiceClient } from "@/lib/supabase/server";

export async function GET(_request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  try {
    const user = await requireUser();
    const id = z.uuid().safeParse((await params).assetId);
    if (!id.success) return NextResponse.json({ error: "Invalid file ID" }, { status: 400 });
    const asset = await getLibraryAsset(createServiceClient(), user.id, id.data);
    return NextResponse.json({ asset });
  } catch (error) {
    const { status, message } = toHttpError(error);
    return NextResponse.json({ error: message }, { status });
  }
}
