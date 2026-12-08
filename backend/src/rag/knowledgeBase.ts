import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RagCitation } from "../types.ts";
import { getPgPool } from "../db/client.ts";

export interface KnowledgeDocument {
  id: string;
  title: string;
  docType: "official_advisory" | "bulletin" | "regulation" | "scientific_paper";
  source: string;
  publishedAt: string;
  version: string;
  content: string;
}

interface IndexedChunk {
  chunkId: string;
  docId: string;
  title: string;
  docType: KnowledgeDocument["docType"];
  publishedAt: string;
  version: string;
  source: string;
  content: string;
  vector: number[];
}

const DOC_TYPE_PRIORITY: Record<KnowledgeDocument["docType"], number> = {
  official_advisory: 1.35,
  bulletin: 1.25,
  regulation: 1.2,
  scientific_paper: 1.0,
};

const DIM = 384;
const inMemoryIndex: IndexedChunk[] = [];
let initialized = false;

/** Deterministic 384-dim feature-hashed embedding so vector retrieval works offline & in pgvector without external API lock-in. */
export function computeDeterministicEmbedding(text: string): number[] {
  const vec = new Array<number>(DIM).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % DIM;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
  }

  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  return vec.map((v) => +(v / norm).toFixed(6));
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return dot;
}

export function chunkText(text: string, maxChars = 460, overlapChars = 80): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return [clean];
  const chunks: string[] = [];
  let pos = 0;
  while (pos < clean.length) {
    const end = Math.min(clean.length, pos + maxChars);
    chunks.push(clean.slice(pos, end).trim());
    if (end >= clean.length) break;
    pos = Math.max(pos + 1, end - overlapChars);
  }
  return chunks;
}

export async function ingestDocument(doc: KnowledgeDocument): Promise<number> {
  const chunks = chunkText(doc.content);
  const pg = getPgPool();

  if (pg) {
    try {
      await pg.query(
        `INSERT INTO knowledge_documents (id, title, doc_type, source, published_at, version)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, published_at = EXCLUDED.published_at`,
        [doc.id, doc.title, doc.docType, doc.source, doc.publishedAt, doc.version],
      );
    } catch {
      // Fall back to in-memory index
    }
  }

  // Remove old chunks for this doc
  for (let i = inMemoryIndex.length - 1; i >= 0; i--) {
    if (inMemoryIndex[i].docId === doc.id) inMemoryIndex.splice(i, 1);
  }

  for (let idx = 0; idx < chunks.length; idx++) {
    const content = chunks[idx];
    const chunkId = `${doc.id}#${idx}`;
    const vector = computeDeterministicEmbedding(`${doc.title} ${content}`);
    inMemoryIndex.push({
      chunkId,
      docId: doc.id,
      title: doc.title,
      docType: doc.docType,
      publishedAt: doc.publishedAt,
      version: doc.version,
      source: doc.source,
      content,
      vector,
    });

    if (pg) {
      try {
        await pg.query(
          `INSERT INTO knowledge_chunks (id, doc_id, chunk_index, content, embedding)
           VALUES ($1, $2, $3, $4, $5::vector)
           ON CONFLICT (id) DO UPDATE SET content = EXCLUDED.content, embedding = EXCLUDED.embedding`,
          [chunkId, doc.id, idx, content, `[${vector.join(",")}]`],
        );
      } catch {
        // Ignore DB write failure if schema not migrated yet
      }
    }
  }
  return chunks.length;
}

export async function ensureKnowledgeBaseInitialized(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(join(dir, "..", "data", "knowledge", "marine_reference_docs.json"), "utf-8");
    const parsed = JSON.parse(raw) as { documents?: KnowledgeDocument[] };
    for (const doc of parsed.documents ?? []) {
      await ingestDocument(doc);
    }
  } catch (err) {
    console.error("[rag] Failed to seed knowledge base:", err);
  }
}

export async function retrieveMarineKnowledge(
  query: string,
  opts: { topK?: number; docTypes?: KnowledgeDocument["docType"][] } = {},
): Promise<RagCitation[]> {
  await ensureKnowledgeBaseInitialized();
  const topK = opts.topK ?? 3;
  const qVec = computeDeterministicEmbedding(query);
  const qTokens = new Set(
    query
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );

  const candidates = opts.docTypes
    ? inMemoryIndex.filter((c) => opts.docTypes!.includes(c.docType))
    : inMemoryIndex;

  const scored = candidates.map((c) => {
    const vecSim = cosineSimilarity(qVec, c.vector);
    const lower = `${c.title} ${c.content}`.toLowerCase();
    let kwHits = 0;
    for (const tok of qTokens) {
      if (lower.includes(tok)) kwHits++;
    }
    const kwScore = qTokens.size > 0 ? kwHits / qTokens.size : 0;
    const priorityBoost = DOC_TYPE_PRIORITY[c.docType] ?? 1.0;
    // Recency bonus: newer publishedAt scores slightly higher
    const year = parseInt(c.publishedAt.slice(0, 4), 10) || 2024;
    const recencyBoost = 1 + Math.max(0, year - 2024) * 0.05;
    const score = (0.55 * vecSim + 0.45 * kwScore) * priorityBoost * recencyBoost;
    return { chunk: c, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const seenDocs = new Set<string>();
  const results: RagCitation[] = [];

  for (const item of scored) {
    if (results.length >= topK) break;
    if (item.score <= 0.05 && results.length > 0) break;
    if (seenDocs.has(item.chunk.docId)) continue;
    seenDocs.add(item.chunk.docId);
    results.push({
      docId: item.chunk.docId,
      title: item.chunk.title,
      docType: item.chunk.docType,
      publishedAt: item.chunk.publishedAt,
      version: item.chunk.version,
      source: item.chunk.source,
      score: +item.score.toFixed(3),
      excerpt: item.chunk.content,
    });
  }

  return results;
}

export function getKnowledgeBaseStats(): { documents: number; chunks: number } {
  const docs = new Set(inMemoryIndex.map((c) => c.docId));
  return { documents: docs.size, chunks: inMemoryIndex.length };
}
