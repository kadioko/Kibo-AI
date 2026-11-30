import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";
import { requireUser, toHttpError } from "@/lib/auth";
import { INPUTS_BUCKET } from "@/lib/generations/service";
import { mediaRoleSchema } from "@/lib/generations/validation";
import { AUDIO_TYPES, VIDEO_TYPES, maxMediaBytes, mediaTypes } from "@/lib/models/media";
import { createServiceClient } from "@/lib/supabase/server";

const uploadSchema = z.object({
  contentType: z.string().max(128),
  fileName: z.string().max(255).optional(),
  fileSize: z.number().int().positive().optional(),
  role: mediaRoleSchema.optional(),
});

/**
 * Issue a signed upload URL for reference media.
 * Body: { contentType, fileName? }. The client PUTs the file, then sends the
 * public URL form to /api/generations as an input asset.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const parsed = uploadSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid upload details" }, { status: 400 });
    }
    const { contentType, fileName, fileSize } = parsed.data;
    const role = parsed.data.role ?? (
      (VIDEO_TYPES as readonly string[]).includes(contentType) ? "video" :
      (AUDIO_TYPES as readonly string[]).includes(contentType) ? "audio" : "reference"
    );
    if (!mediaTypes(role).includes(contentType)) {
      return NextResponse.json({ error: "Unsupported file type for this input" }, { status: 400 });
    }
    const safeName = (fileName ?? "").replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "").slice(-100) || "upload";
    const path = `${user.id}/${randomUUID()}/${safeName}`;
    const db = await createServiceClient();
    const { data: bucket, error: bucketError } = await db.storage.getBucket(INPUTS_BUCKET);
    if (bucketError || !bucket?.public) {
      return NextResponse.json({ error: "Reference storage is unavailable." }, { status: 503 });
    }
    const maxBytes = Math.min(maxMediaBytes(role), bucket.file_size_limit ?? Infinity);
    if (fileSize !== undefined && fileSize > maxBytes) {
      const maxMb = Math.floor(maxBytes / 1_000_000);
      return NextResponse.json({ error: `This input can be up to ${maxMb} MB.` }, { status: 413 });
    }
    const { data, error } = await db.storage
      .from(INPUTS_BUCKET)
      .createSignedUploadUrl(path);
    if (error || !data) throw new Error(`Upload URL failed: ${error?.message ?? "unknown"}`);

    // kibo-inputs is a PUBLIC bucket (unguessable UUID paths) so the provider
    // can fetch reference media. kibo-outputs stays private + signed URLs.
    const { data: pub } = db.storage.from(INPUTS_BUCKET).getPublicUrl(path);
    return NextResponse.json({
      path,
      signedUrl: data.signedUrl,
      token: data.token,
      /** Send this URL as the input asset for the generation. */
      publicUrl: pub.publicUrl,
      maxBytes,
    });
  } catch (error) {
    const { status, message } = toHttpError(error);
    return NextResponse.json({ error: message }, { status });
  }
}
