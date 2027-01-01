import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { companyBrainChunks, companyBrainDocuments } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { getRuntimeEnv } from "@/lib/runtime-env";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "text/plain", "text/markdown", "text/csv", "application/json",
]);

/**
 * Upload a text-based company knowledge source.
 * Original bytes are stored in R2; extracted text is indexed in D1.
 * PDF/Office parsing is intentionally not claimed until a real parser is added.
 */
export async function GET() {
  try {
    const actor = await requireActor();
    const rows = await getDb().select({
      id: companyBrainDocuments.id,
      fileName: companyBrainDocuments.fileName,
      contentType: companyBrainDocuments.contentType,
      status: companyBrainDocuments.status,
      createdAt: companyBrainDocuments.createdAt,
    }).from(companyBrainDocuments)
      .where(eq(companyBrainDocuments.ownerEmail, actor.email))
      .orderBy(desc(companyBrainDocuments.createdAt)).limit(200);
    return Response.json({ documents: rows });
  } catch (error) {
    return routeError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const { BUCKET } = getRuntimeEnv();
    if (!BUCKET) return Response.json({ error: "Company Brain storage is not configured" }, { status: 503 });
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Choose a document to upload" }, { status: 400 });
    if (!file.size || file.size > MAX_FILE_BYTES) return Response.json({ error: "Text documents must be between 1 byte and 8 MB" }, { status: 413 });
    const contentType = file.type.toLowerCase().split(";", 1)[0] || "text/plain";
    if (!ALLOWED_TYPES.has(contentType)) return Response.json({ error: "For this first release, upload TXT, Markdown, CSV or JSON files. PDF and Office extraction is not enabled yet." }, { status: 415 });
    const raw = await file.text();
    const extractedText = raw.replace(/\u0000/g, "").trim();
    if (!extractedText) return Response.json({ error: "The document contains no readable text" }, { status: 422 });
    if (extractedText.length > 500_000) return Response.json({ error: "Extracted document text exceeds the 500,000 character limit" }, { status: 413 });
    const id = crypto.randomUUID();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || "company-document.txt";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(actor.email.toLowerCase()));
    const namespace = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, "0")).join("").slice(0, 32);
    const objectKey = `company-brain/${namespace}/${id}/${safeName}`;
    await BUCKET.put(objectKey, file.stream(), {
      httpMetadata: { contentType },
      customMetadata: { documentId: id, ownerEmailHash: namespace },
    });
    const [document] = await getDb().insert(companyBrainDocuments).values({
      id, ownerEmail: actor.email, fileName: safeName, contentType, objectKey,
      extractedText, status: "indexed", updatedAt: new Date().toISOString(),
    }).returning({ id: companyBrainDocuments.id, fileName: companyBrainDocuments.fileName, status: companyBrainDocuments.status });
    return Response.json({ document }, { status: 201 });
  } catch (error) {
    return routeError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireActor();
    const id = new URL(request.url).searchParams.get("id");
    if (!id) return Response.json({ error: "Document id is required" }, { status: 400 });
    const db = getDb();
    const [document] = await db.select().from(companyBrainDocuments)
      .where(eq(companyBrainDocuments.id, id)).limit(1);
    if (!document || document.ownerEmail !== actor.email) return Response.json({ error: "Document not found" }, { status: 404 });
    const { BUCKET } = getRuntimeEnv();
    if (BUCKET) await BUCKET.delete(document.objectKey);
    await db.delete(companyBrainChunks).where(eq(companyBrainChunks.documentId, id));
    await db.delete(companyBrainDocuments).where(eq(companyBrainDocuments.id, id));
    return Response.json({ deleted: true });
  } catch (error) {
    return routeError(error);
  }
}
