import { NextResponse } from "next/server";
import { requireUser, toHttpError } from "@/lib/auth";
import { quoteGeneration } from "@/lib/generations/service";
import { estimateSchema } from "@/lib/generations/validation";

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const json = await request.json();
    const parsed = estimateSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const estimate = await quoteGeneration(user.id, parsed.data);
    return NextResponse.json({ estimate });
  } catch (error) {
    const { status, message } = toHttpError(error);
    return NextResponse.json({ error: message }, { status });
  }
}
