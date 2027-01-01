import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { companyBrainChunks, companyBrainDocuments } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { getRuntimeEnv } from "@/lib/runtime-env";
import { routeError } from "@/lib/route-response";

export const dynamic = "force-dynamic";
const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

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
      .orderBy(desc(companyBrainDocuments.createdAt))
      .limit(100);
    return Response.json({ documents: rows });
  } catch (error) {
    return routeError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    const { BUCKET } = getRuntimeEnv();
    if (!BUCKET) return Response.json({ error: "Company Brain storage is unavailable" }, { status: 503 });
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Choose a document to upload" }, { status: 400 });
    if (!file.size || file.size > MAX_DOCUMENT_BYTES) return Response.json({ error: "Documents must be between 1 byte and 5 MB" }, { status: 413 });
    const contentType = file.type.toLowerCase().split(";", 1)[0] || "text/plain";
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const supportedExtension = ["txt", "md", "markdown", "csv", "json"].includes(extension);
    if (!ALLOWED_TYPES.has(contentType) && !supportedExtension) {
      return Response.json({ error: "Supported formats are TXT, Markdown, CSV and JSON" }, { status: 415 });
    }
    const extractedText = (await file.text()).replace(/\u0000/g, "").trim();
    if (!extractedText) return Response.json({ error: "The document contains no readable text" }, { status: 400 });
    const id = crypto.randomUUID();
    const namespace = await ownerNamespace(actor.email);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || `document-${id}.txt`;
    const objectKey = `company-brain/${namespace}/${id}/${safeName}`;
    await BUCKET.put(objectKey, file.stream(), {
      httpMetadata: { contentType },
      customMetadata: { documentId: id, ownerEmailHash: namespace },
    });
    const db = getDb();
    const [document] = await db.insert(companyBrainDocuments).values({
      id,
      ownerEmail: actor.email,
      fileName: file.name.slice(0, 180),
      contentType,
      objectKey,
      extractedText: extractedText.slice(0, 500_000),
      status: "indexed",
    }).returning({
      id: companyBrainDocuments.id,
      fileName: companyBrainDocuments.fileName,
      contentType: companyBrainDocuments.contentType,
      status: companyBrainDocuments.status,
      createdAt: companyBrainDocuments.createdAt,
    });
    const chunks = chunkDocument(extractedText);
    if (chunks.length) await db.insert(companyBrainChunks).values(chunks.map((content, chunkIndex) => ({
      id: crypto.randomUUID(),
      documentId: id,
      ownerEmail: actor.email,
      chunkIndex,
      content,
    })));
    return Response.json({ document }, { status: 201 });
  } catch (error) {
    return routeError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await requireActor();
    const id = new URL(request.url).searchParams.get("id")?.trim();
    if (!id) return Response.json({ error: "Document id is required" }, { status: 400 });
    const db = getDb();
    const [document] = await db.select().from(companyBrainDocuments)
      .where(and(eq(companyBrainDocuments.id, id), eq(companyBrainDocuments.ownerEmail, actor.email)))
      .limit(1);
    if (!document) return Response.json({ error: "Document not found" }, { status: 404 });
    const { BUCKET } = getRuntimeEnv();
    if (BUCKET) await BUCKET.delete(document.objectKey);
    await db.delete(companyBrainChunks).where(and(eq(companyBrainChunks.documentId, id), eq(companyBrainChunks.ownerEmail, actor.email)));\n    await db.delete(companyBrainDocuments).where(and(eq(companyBrainDocuments.id, id), eq(companyBrainDocuments.ownerEmail, actor.email)));
    return Response.json({ deleted: true, id });
  } catch (error) {
    return routeError(error);
  }
}

async function ownerNamespace(email: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.toLowerCase()));
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

function chunkDocument(value: string) {
  const text = value.replace(/\\r/g, "").trim();
  const chunks: string[] = [];
  const size = 1800;
  const overlap = 220;
  let start = 0;
  while (start < text.length && chunks.length < 1200) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const boundary = Math.max(text.lastIndexOf("\\n", end), text.lastIndexOf(". ", end), text.lastIndexOf(" ", end - 100));
      if (boundary > start + Math.floor(size * 0.55)) end = boundary + 1;
    }
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= text.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}
